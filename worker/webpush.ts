/* Web Push 原生系统推送（RFC 8292 VAPID ES256 + RFC 8291 aes128gcm）
 * 零外部 npm 依赖、纯 Web Crypto API，订阅与密钥持久化在 D1（零 KV 写入）。 */
import { Env, err, json, requireAdmin } from "./_shared";

const textEnc = new TextEncoder();
const pushTablesReady = new WeakSet<object>();

export function b64urlEncode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const clean = s.trim();
  const padded = clean.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function ensurePushTables(env: Env): Promise<void> {
  if (!env.DB) return;
  if (pushTablesReady.has(env.DB)) return;
  await env.DB.exec(
    "CREATE TABLE IF NOT EXISTS push_vapid (id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL, private_jwk TEXT NOT NULL, created_at INTEGER NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, user_agent TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);" +
      "CREATE INDEX IF NOT EXISTS idx_push_subscriptions_updated ON push_subscriptions (updated_at);",
  );
  pushTablesReady.add(env.DB);
}

/** 校验 Web Push Endpoint，防止 SSRF 打到内网/回环/元数据地址 */
export function isValidPushEndpoint(raw: string): boolean {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal")) {
    return false;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split(".").map((x) => Number(x));
    const [a, b] = parts;
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
  }
  if (host.includes(":")) {
    const h = host;
    if (h === "::" || h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) {
      return false;
    }
  }
  return true;
}

export interface VapidKeyBundle {
  publicKey: string;
  privateKey: CryptoKey;
  subject: string;
}

export async function getOrCreateVapidKeys(env: Env): Promise<VapidKeyBundle> {
  const subject = (env.VAPID_SUBJECT || "").trim() || "https://nav.403333.xyz";
  const envPub = (env.VAPID_PUBLIC_KEY || "").trim();
  const envPriv = (env.VAPID_PRIVATE_KEY || "").trim();
  if (envPub && envPriv) {
    const pubBytes = b64urlDecode(envPub);
    if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
      throw new Error("VAPID_PUBLIC_KEY 格式无效（需为 65 字节未压缩 P-256 公钥）");
    }
    let jwk: JsonWebKey;
    if (envPriv.startsWith("{")) {
      jwk = JSON.parse(envPriv) as JsonWebKey;
    } else {
      const privBytes = b64urlDecode(envPriv);
      if (privBytes.byteLength !== 32) {
        throw new Error("VAPID_PRIVATE_KEY 格式无效（需为 32 字节 Base64URL 私钥或 JWK）");
      }
      jwk = {
        kty: "EC",
        crv: "P-256",
        x: b64urlEncode(pubBytes.subarray(1, 33)),
        y: b64urlEncode(pubBytes.subarray(33, 65)),
        d: b64urlEncode(privBytes),
      };
    }
    const privateKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    return { publicKey: envPub, privateKey, subject };
  }

  await ensurePushTables(env);
  let row = await env.DB.prepare("SELECT public_key, private_jwk FROM push_vapid WHERE id = 1")
    .first<{ public_key: string; private_jwk: string }>();

  if (!row) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const rawPub = await crypto.subtle.exportKey("raw", pair.publicKey);
    const privJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const publicKey = b64urlEncode(rawPub);
    await env.DB.prepare("INSERT OR IGNORE INTO push_vapid (id, public_key, private_jwk, created_at) VALUES (1, ?, ?, ?)")
      .bind(publicKey, JSON.stringify(privJwk), Date.now())
      .run();
    row = await env.DB.prepare("SELECT public_key, private_jwk FROM push_vapid WHERE id = 1")
      .first<{ public_key: string; private_jwk: string }>();
  }

  if (!row) {
    throw new Error("无法读取或初始化 VAPID 密钥");
  }
  const jwk = JSON.parse(row.private_jwk) as JsonWebKey;
  const privateKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { publicKey: row.public_key, privateKey, subject };
}

/** 生成符合 RFC 8292 的 VAPID JWT（ES256 原始 64 字节 r||s 签名） */
export async function signVapidJwt(endpoint: string, vapid: VapidKeyBundle, ttlSec = 12 * 3600): Promise<string> {
  const origin = new URL(endpoint).origin;
  const header = b64urlEncode(textEnc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = b64urlEncode(
    textEnc.encode(
      JSON.stringify({
        aud: origin,
        exp: Math.floor(Date.now() / 1000) + ttlSec,
        sub: vapid.subject,
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapid.privateKey, textEnc.encode(signingInput));
  return `${signingInput}.${b64urlEncode(sig)}`;
}

/** 按 RFC 8291 (aes128gcm) + RFC 8188 加密 Web Push 消息体 */
export async function encryptWebPushPayload(
  plaintext: Uint8Array,
  uaPublicB64: string,
  authB64: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = b64urlDecode(uaPublicB64);
  const authSecret = b64urlDecode(authB64);
  if (uaPublic.byteLength !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("订阅 p256dh 公钥无效");
  }
  if (authSecret.byteLength !== 16) {
    throw new Error("订阅 auth 密钥无效");
  }

  const asKeyPair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);

  const ecdhSecret = await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeyPair.privateKey, 256);
  const ecdhSecretKey = await crypto.subtle.importKey("raw", ecdhSecret, "HKDF", false, ["deriveBits"]);

  const keyInfo = concatBytes(textEnc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: authSecret, info: keyInfo },
    ecdhSecretKey,
    256,
  );

  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const prkKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);

  const cekBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: textEnc.encode("Content-Encoding: aes128gcm\0") },
    prkKey,
    128,
  );
  const nonceBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: textEnc.encode("Content-Encoding: nonce\0") },
    prkKey,
    96,
  );

  const cek = await crypto.subtle.importKey("raw", cekBits, "AES-GCM", false, ["encrypt"]);
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: new Uint8Array(nonceBits), tagLength: 128 },
      cek,
      paddedPlaintext,
    ),
  );

  // RFC 8188 Content Coding Header: salt(16) || rs=4096(4) || idlen=65(1) || asPublic(65)
  const header = new Uint8Array(new ArrayBuffer(21 + asPublic.byteLength));
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.byteLength;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

export interface WebPushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  badge?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
}

export interface WebPushSendResult {
  total: number;
  sent: number;
  failed: number;
  pruned: number;
  errors: string[];
}

export async function hasPushSubscriptions(env: Env): Promise<boolean> {
  if (!env.DB) return false;
  try {
    await ensurePushTables(env);
    const row = await env.DB.prepare("SELECT 1 AS ok FROM push_subscriptions LIMIT 1").first<{ ok: number }>();
    return Boolean(row?.ok);
  } catch {
    return false;
  }
}

function buildCompactPushJson(payload: WebPushPayload): Uint8Array {
  const base = {
    title: (payload.title || "MyNav 通知").slice(0, 120),
    body: (payload.body || "").slice(0, 400),
    tag: payload.tag ? payload.tag.slice(0, 64) : undefined,
    url: payload.url || "/",
    badge: typeof payload.badge === "number" ? Math.max(0, Math.floor(payload.badge)) : undefined,
    ts: Date.now(),
  };
  let bytes = textEnc.encode(JSON.stringify(base));
  if (bytes.byteLength > 3000) {
    base.body = base.body.slice(0, 120) + "…";
    bytes = textEnc.encode(JSON.stringify(base));
  }
  return bytes;
}

export async function sendWebPushToAll(env: Env, payload: WebPushPayload): Promise<WebPushSendResult> {
  await ensurePushTables(env);
  const rowsRes = await env.DB.prepare(
    "SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY updated_at DESC LIMIT 20",
  ).all<{ endpoint: string; p256dh: string; auth: string }>();
  const subs = rowsRes.results || [];
  if (subs.length === 0) {
    return { total: 0, sent: 0, failed: 0, pruned: 0, errors: [] };
  }

  const vapid = await getOrCreateVapidKeys(env);
  const plaintext = buildCompactPushJson(payload);
  const urgency = payload.urgency || "high";

  let sent = 0;
  let failed = 0;
  let pruned = 0;
  const errors: string[] = [];

  await Promise.all(
    subs.map(async (sub) => {
      try {
        if (!isValidPushEndpoint(sub.endpoint)) {
          await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
          pruned++;
          return;
        }
        const [jwt, encrypted] = await Promise.all([
          signVapidJwt(sub.endpoint, vapid),
          encryptWebPushPayload(plaintext, sub.p256dh, sub.auth),
        ]);
        const res = await fetch(sub.endpoint, {
          method: "POST",
          headers: {
            Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
            "Content-Type": "application/octet-stream",
            "Content-Encoding": "aes128gcm",
            TTL: "3600",
            Urgency: urgency,
          },
          body: encrypted,
          signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(6000) : undefined,
        });
        if (res.ok) {
          sent++;
          return;
        }
        if (res.status === 404 || res.status === 410) {
          await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
          pruned++;
          errors.push(`已清理失效订阅 (${res.status})`);
          return;
        }
        failed++;
        const msg = await res.text().catch(() => "");
        errors.push(`HTTP ${res.status}${msg ? `: ${msg.slice(0, 80)}` : ""}`);
      } catch (e) {
        failed++;
        errors.push((e as Error).message || "发送异常");
      }
    }),
  );

  return { total: subs.length, sent, failed, pruned, errors };
}

async function getSubscribedCount(env: Env): Promise<number> {
  await ensurePushTables(env);
  const row = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM push_subscriptions").first<{ cnt: number }>();
  return Number(row?.cnt || 0);
}

/* ---------- HTTP 接口（仅管理员） ---------- */

export async function pushStatus(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  const vapid = await getOrCreateVapidKeys(env);
  const subscribedCount = await getSubscribedCount(env);
  return json({ supported: true, publicKey: vapid.publicKey, subscribedCount });
}

export async function pushSubscribe(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");

  let body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  try {
    body = await req.json();
  } catch {
    return err(400, "JSON 解析失败");
  }

  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
  const auth = typeof body?.keys?.auth === "string" ? body.keys.auth.trim() : "";
  if (!isValidPushEndpoint(endpoint)) {
    return err(400, "Push Endpoint 地址不合法");
  }
  try {
    const pubBytes = b64urlDecode(p256dh);
    const authBytes = b64urlDecode(auth);
    if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04 || authBytes.byteLength !== 16) {
      return err(400, "Push 加密密钥长度不合法");
    }
  } catch {
    return err(400, "Push 密钥解码失败");
  }

  await ensurePushTables(env);
  const now = Date.now();
  const ua = (req.headers.get("user-agent") || "").slice(0, 240);
  await env.DB.prepare(
    "INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, updated_at = excluded.updated_at",
  )
    .bind(endpoint, p256dh, auth, ua, now, now)
    .run();

  // 最多保留最近活跃的 20 台设备，自动淘汰最旧记录
  await env.DB.prepare(
    "DELETE FROM push_subscriptions WHERE endpoint NOT IN (SELECT endpoint FROM push_subscriptions ORDER BY updated_at DESC LIMIT 20)",
  ).run();

  const subscribedCount = await getSubscribedCount(env);
  return json({ ok: true, subscribedCount });
}

export async function pushUnsubscribe(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");

  let body: { endpoint?: unknown };
  try {
    body = await req.json();
  } catch {
    return err(400, "JSON 解析失败");
  }
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  if (!endpoint) return err(400, "缺少推送订阅地址，请刷新页面后重试");

  await ensurePushTables(env);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
  const subscribedCount = await getSubscribedCount(env);
  return json({ ok: true, subscribedCount });
}

export async function pushTest(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");

  const result = await sendWebPushToAll(env, {
    title: "MyNav 推送测试",
    body: "你的设备已接入原生系统推送，监控告警与失联提醒将第一时间送达。",
    tag: "mynav-test",
    url: "/",
    badge: 0,
    urgency: "high",
  });
  if (result.total === 0) {
    return err(400, "尚未有任何设备订阅推送");
  }
  return json({ ok: result.sent > 0, ...result });
}
