import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import { Env, signSession } from "../worker/_shared";
import {
  b64urlDecode,
  b64urlEncode,
  encryptWebPushPayload,
  getOrCreateVapidKeys,
  isValidPushEndpoint,
  pushStatus,
  pushSubscribe,
  pushUnsubscribe,
  sendWebPushToAll,
  signVapidJwt,
} from "../worker/webpush";
import {
  countActiveAlerts,
  shouldTriggerForegroundRecheck,
  urlBase64ToUint8Array,
} from "../frontend/src/lib/pwa";
import {
  BOOT_CONFIG_KEY,
  BOOT_MONITOR_KEY,
  clearBootCache,
  loadBootConfig,
  saveBootConfig,
  sanitizeConfigForBootCache,
  updateBootInLanHint,
} from "../frontend/src/lib/bootCache";
import { cloneConfig, defaultConfig } from "../frontend/src/lib/defaultConfig";

const cryptoSubtle = webcrypto.subtle;

interface SubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string;
  created_at: number;
  updated_at: number;
}

function createMockDb() {
  let vapidRow: { public_key: string; private_jwk: string; created_at: number } | null = null;
  const subs = new Map<string, SubRow>();

  const makeStmt = (sql: string, args: unknown[] = []) => ({
    bind: (...nextArgs: unknown[]) => makeStmt(sql, nextArgs),
    first: async <T,>(): Promise<T | null> => {
      if (sql.includes("FROM users WHERE username")) {
        return { token_version: 1, role: "admin" } as unknown as T;
      }
      if (sql.includes("SELECT public_key, private_jwk FROM push_vapid")) {
        return (vapidRow ? { public_key: vapidRow.public_key, private_jwk: vapidRow.private_jwk } : null) as T | null;
      }
      if (sql.includes("SELECT 1 AS ok FROM push_subscriptions")) {
        return (subs.size > 0 ? { ok: 1 } : null) as T | null;
      }
      if (sql.includes("SELECT COUNT(*) AS cnt FROM push_subscriptions")) {
        return { cnt: subs.size } as unknown as T;
      }
      return null;
    },
    all: async <T,>(): Promise<{ results: T[] }> => {
      if (sql.includes("SELECT endpoint, p256dh, auth FROM push_subscriptions")) {
        const list = [...subs.values()]
          .sort((a, b) => b.updated_at - a.updated_at)
          .slice(0, 20)
          .map((s) => ({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }));
        return { results: list as unknown as T[] };
      }
      return { results: [] };
    },
    run: async () => {
      if (sql.startsWith("INSERT OR IGNORE INTO push_vapid")) {
        if (!vapidRow) {
          vapidRow = {
            public_key: String(args[0]),
            private_jwk: String(args[1]),
            created_at: Number(args[2]),
          };
        }
      } else if (sql.startsWith("INSERT INTO push_subscriptions")) {
        const endpoint = String(args[0]);
        const prev = subs.get(endpoint);
        subs.set(endpoint, {
          endpoint,
          p256dh: String(args[1]),
          auth: String(args[2]),
          user_agent: String(args[3]),
          created_at: prev ? prev.created_at : Number(args[4]),
          updated_at: Number(args[5]),
        });
      } else if (sql.startsWith("DELETE FROM push_subscriptions WHERE endpoint = ?")) {
        subs.delete(String(args[0]));
      } else if (sql.startsWith("DELETE FROM push_subscriptions WHERE endpoint NOT IN")) {
        const keep = new Set(
          [...subs.values()]
            .sort((a, b) => b.updated_at - a.updated_at)
            .slice(0, 20)
            .map((s) => s.endpoint),
        );
        for (const key of [...subs.keys()]) {
          if (!keep.has(key)) subs.delete(key);
        }
      }
      return { success: true };
    },
  });

  return {
    subs,
    db: {
      exec: async () => ({ count: 0, duration: 0 }),
      prepare: (sql: string) => makeStmt(sql),
      batch: async () => [],
      dump: async () => new ArrayBuffer(0),
    } as unknown as D1Database,
  };
}

function createMockEnv(db: D1Database, extra?: Partial<Env>): Env {
  return {
    DB: db,
    KV: { get: async () => null, put: async () => {}, delete: async () => {} } as unknown as KVNamespace,
    JWT_SECRET: "test-jwt-secret-0123456789abcdef",
    ...extra,
  };
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

test("isValidPushEndpoint allows push services and blocks SSRF targets", () => {
  assert.equal(isValidPushEndpoint("https://web.push.apple.com/QHS8abc123"), true);
  assert.equal(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isValidPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz"), true);

  assert.equal(isValidPushEndpoint("http://web.push.apple.com/abc"), false);
  assert.equal(isValidPushEndpoint("https://localhost/push"), false);
  assert.equal(isValidPushEndpoint("https://router.local/push"), false);
  assert.equal(isValidPushEndpoint("https://nas.lan/push"), false);
  assert.equal(isValidPushEndpoint("https://127.0.0.1/push"), false);
  assert.equal(isValidPushEndpoint("https://10.0.0.1/push"), false);
  assert.equal(isValidPushEndpoint("https://192.168.1.2/push"), false);
  assert.equal(isValidPushEndpoint("https://172.16.5.4/push"), false);
  assert.equal(isValidPushEndpoint("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(isValidPushEndpoint("https://[::1]/push"), false);
  assert.equal(isValidPushEndpoint("https://[fe80::1]/push"), false);
});

test("getOrCreateVapidKeys persists across calls and supports env override", async () => {
  const { db } = createMockDb();
  const env = createMockEnv(db);

  const first = await getOrCreateVapidKeys(env);
  const second = await getOrCreateVapidKeys(env);
  assert.equal(first.publicKey, second.publicKey);
  assert.equal(b64urlDecode(first.publicKey).byteLength, 65);
  assert.equal(first.subject, "https://nav.403333.xyz");

  const pair = (await cryptoSubtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const rawPub = b64urlEncode(await cryptoSubtle.exportKey("raw", pair.publicKey));
  const jwk = await cryptoSubtle.exportKey("jwk", pair.privateKey);
  const overrideEnv = createMockEnv(db, {
    VAPID_PUBLIC_KEY: rawPub,
    VAPID_PRIVATE_KEY: jwk.d!,
    VAPID_SUBJECT: "mailto:admin@example.com",
  });
  const overridden = await getOrCreateVapidKeys(overrideEnv);
  assert.equal(overridden.publicKey, rawPub);
  assert.equal(overridden.subject, "mailto:admin@example.com");
});

test("signVapidJwt produces valid RFC 8292 ES256 token verifiable with raw public key", async () => {
  const { db } = createMockDb();
  const env = createMockEnv(db);
  const vapid = await getOrCreateVapidKeys(env);

  const jwt = await signVapidJwt("https://web.push.apple.com/QHS-device-1", vapid, 3600);
  const parts = jwt.split(".");
  assert.equal(parts.length, 3);

  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0]))) as { typ: string; alg: string };
  const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))) as { aud: string; exp: number; sub: string };
  assert.equal(header.typ, "JWT");
  assert.equal(header.alg, "ES256");
  assert.equal(payload.aud, "https://web.push.apple.com");
  assert.equal(payload.sub, "https://nav.403333.xyz");
  assert.ok(payload.exp > Math.floor(Date.now() / 1000));

  const pubKey = await cryptoSubtle.importKey(
    "raw",
    b64urlDecode(vapid.publicKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const ok = await cryptoSubtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    pubKey,
    b64urlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  assert.equal(ok, true);
});

test("encryptWebPushPayload RFC 8291 aes128gcm round-trip decrypts cleanly on client", async () => {
  const uaKeys = (await cryptoSubtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const uaPubRaw = new Uint8Array(await cryptoSubtle.exportKey("raw", uaKeys.publicKey));
  const authSecret = webcrypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

  const message = JSON.stringify({ title: "MyNav 告警", body: "路由器 CPU 超过 90%", url: "/#monitor", badge: 2 });
  const encrypted = await encryptWebPushPayload(
    new TextEncoder().encode(message),
    b64urlEncode(uaPubRaw),
    b64urlEncode(authSecret),
  );

  // 解析 RFC 8188 header: salt(16) || rs(4) || idlen(1=65) || asPub(65)
  assert.ok(encrypted.byteLength > 86);
  const salt = encrypted.slice(0, 16);
  const rs = new DataView(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength).getUint32(16, false);
  const idlen = encrypted[20];
  assert.equal(rs, 4096);
  assert.equal(idlen, 65);
  const asPubRaw = encrypted.slice(21, 86);
  const ciphertext = encrypted.slice(86);

  const asPubKey = await cryptoSubtle.importKey("raw", asPubRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sharedSecret = await cryptoSubtle.deriveBits({ name: "ECDH", public: asPubKey }, uaKeys.privateKey, 256);
  const sharedKey = await cryptoSubtle.importKey("raw", sharedSecret, "HKDF", false, ["deriveBits"]);

  const enc = new TextEncoder();
  const keyInfo = concatBytes(enc.encode("WebPush: info\0"), uaPubRaw, asPubRaw);
  const ikm = await cryptoSubtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: authSecret, info: keyInfo },
    sharedKey,
    256,
  );
  const prkKey = await cryptoSubtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const cekBits = await cryptoSubtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("Content-Encoding: aes128gcm\0") },
    prkKey,
    128,
  );
  const nonceBits = await cryptoSubtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("Content-Encoding: nonce\0") },
    prkKey,
    96,
  );

  const cek = await cryptoSubtle.importKey("raw", cekBits, "AES-GCM", false, ["decrypt"]);
  const decryptedPadded = new Uint8Array(
    await cryptoSubtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(nonceBits), tagLength: 128 }, cek, ciphertext),
  );
  assert.equal(decryptedPadded[decryptedPadded.length - 1], 0x02);
  const decryptedText = new TextDecoder().decode(decryptedPadded.subarray(0, decryptedPadded.length - 1));
  assert.equal(decryptedText, message);
});

test("pushSubscribe, pushStatus, sendWebPushToAll (including 410 prune), and pushUnsubscribe work end-to-end", async () => {
  const { db, subs } = createMockDb();
  const env = createMockEnv(db);
  const sessionToken = await signSession(env, { username: "admin", role: "admin", token_version: 1 });
  const cookieHeader = `nav_session=${sessionToken}`;

  const genSubKeys = async () => {
    const pair = (await cryptoSubtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = b64urlEncode(await cryptoSubtle.exportKey("raw", pair.publicKey));
    const auth = b64urlEncode(webcrypto.getRandomValues(new Uint8Array(new ArrayBuffer(16))));
    return { p256dh, auth };
  };

  const keys1 = await genSubKeys();
  const keys2 = await genSubKeys();
  const ep1 = "https://web.push.apple.com/device-active";
  const ep2 = "https://fcm.googleapis.com/fcm/send/device-gone";

  for (const [endpoint, keys] of [
    [ep1, keys1],
    [ep2, keys2],
  ] as const) {
    const res = await pushSubscribe(
      new Request("https://nav.403333.xyz/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: cookieHeader, "user-agent": "TestUA/1.0" },
        body: JSON.stringify({ endpoint, keys }),
      }),
      env,
    );
    assert.equal(res.status, 200);
  }

  const statusRes = await pushStatus(
    new Request("https://nav.403333.xyz/api/push/status", { headers: { cookie: cookieHeader } }),
    env,
  );
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as { supported: boolean; publicKey: string; subscribedCount: number };
  assert.equal(statusJson.supported, true);
  assert.equal(statusJson.subscribedCount, 2);
  assert.ok(statusJson.publicKey.length > 40);

  const origFetch = globalThis.fetch;
  const calls: { url: string; auth: string; encoding: string; bodyLen: number }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const body = init?.body as Uint8Array;
    calls.push({
      url,
      auth: headers.get("Authorization") || "",
      encoding: headers.get("Content-Encoding") || "",
      bodyLen: body?.byteLength || 0,
    });
    if (url === ep2) {
      return new Response("Gone", { status: 410 });
    }
    return new Response("", { status: 201 });
  }) as typeof fetch;

  try {
    const sendRes = await sendWebPushToAll(env, {
      title: "测试告警",
      body: "Router offline",
      tag: "test",
      url: "/#monitor",
      badge: 1,
    });
    assert.equal(sendRes.total, 2);
    assert.equal(sendRes.sent, 1);
    assert.equal(sendRes.pruned, 1);
    assert.equal(sendRes.failed, 0);
    assert.equal(calls.length, 2);
    for (const c of calls) {
      assert.ok(c.auth.startsWith("vapid t="));
      assert.ok(c.auth.includes(`, k=${statusJson.publicKey}`));
      assert.equal(c.encoding, "aes128gcm");
      assert.ok(c.bodyLen > 86);
    }
    assert.equal(subs.size, 1);
    assert.equal(subs.has(ep1), true);
    assert.equal(subs.has(ep2), false);
  } finally {
    globalThis.fetch = origFetch;
  }

  const unsubRes = await pushUnsubscribe(
    new Request("https://nav.403333.xyz/api/push/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookieHeader },
      body: JSON.stringify({ endpoint: ep1 }),
    }),
    env,
  );
  assert.equal(unsubRes.status, 200);
  const unsubJson = (await unsubRes.json()) as { ok: true; subscribedCount: number };
  assert.equal(unsubJson.subscribedCount, 0);
});

test("Service Worker script covers App Shell, safe API cache only, push & notificationclick", () => {
  const sw = fs.readFileSync(path.resolve("frontend/public/sw.js"), "utf8");
  assert.ok(sw.includes('SHELL_CACHE = "mynav-shell-v2"'));
  assert.ok(sw.includes('PRECACHE_URLS = ["/", "/manifest.json", "/favicon.svg", "/apple-touch-icon.png"]'));
  assert.ok(sw.includes('SWR_API_PATHS = new Set(["/api/icons"])'));
  assert.ok(sw.includes('NETWORK_FIRST_API_PATHS = new Set(["/api/config"])'));
  assert.ok(sw.includes('"/assets/"'));
  assert.ok(sw.includes("CLEAR_API_CACHE"));
  assert.ok(sw.includes('self.addEventListener("push"'));
  assert.ok(sw.includes('self.addEventListener("notificationclick"'));
  assert.ok(sw.includes("setAppBadge"));
  assert.ok(sw.includes("clearAppBadge"));
  assert.equal(sw.includes('"/api/login"'), false);
  assert.equal(sw.includes('"/api/latest"'), false);
});

test("bootCache strips secrets, respects private nav gate, and wipes cleanly on clearBootCache", () => {
  const storeMap = new Map<string, string>();
  const origStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() {
      return storeMap.size;
    },
    clear: () => storeMap.clear(),
    getItem: (k: string) => storeMap.get(k) ?? null,
    key: (i: number) => [...storeMap.keys()][i] ?? null,
    removeItem: (k: string) => {
      storeMap.delete(k);
    },
    setItem: (k: string, v: string) => {
      storeMap.set(k, String(v));
    },
  };

  try {
    const sample = cloneConfig(defaultConfig);
    sample.site.wallpaper = "sunset";
    sample.site.weather.qweatherKey = "secret-qweather-key";
    sample.monitor.aiCustom = { baseUrl: "https://ai.example.com/v1", apiKey: "sk-secret", model: "gpt-4.1" };
    sample.monitor.staleAlert = {
      enabled: true,
      bark: { url: "https://api.day.app", key: "secret-bark-key" },
      telegram: { token: "123:secret-tg-token", chatId: "1001" },
      webhook: { url: "https://hooks.example.com/secret-token", template: "{}" },
    };

    const sanitized = sanitizeConfigForBootCache(sample);
    assert.equal(sanitized.site.wallpaper, "sunset");
    assert.equal(sanitized.site.weather.qweatherKey, "");
    assert.equal(sanitized.monitor.aiCustom?.apiKey, "");
    assert.equal(sanitized.monitor.staleAlert?.bark.key, "");
    assert.equal(sanitized.monitor.staleAlert?.telegram.token, "");
    assert.equal(sanitized.monitor.staleAlert?.webhook.url, "");

    saveBootConfig({ config: sample, authenticated: true, inLanHint: false });
    updateBootInLanHint(true);
    const loaded = loadBootConfig();
    assert.ok(loaded);
    assert.equal(loaded.authenticated, true);
    assert.equal(loaded.inLanHint, true);
    assert.equal(loaded.config.site.wallpaper, "sunset");
    assert.equal(loaded.config.monitor.aiCustom?.apiKey, "");

    // 私密站点未认证记录绝不直接绕过登录墙
    sample.privacy.publicNav = false;
    saveBootConfig({ config: sample, authenticated: false });
    assert.equal(loadBootConfig(), null);

    storeMap.set(BOOT_MONITOR_KEY, JSON.stringify({ ts: 1, devices: [], services: [], alerts: [] }));
    clearBootCache();
    assert.equal(storeMap.has(BOOT_CONFIG_KEY), false);
    assert.equal(storeMap.has(BOOT_MONITOR_KEY), false);
  } finally {
    if (origStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = origStorage;
    }
  }
});

test("PWA helpers compute active badge counts, foreground throttle, and VAPID key decoding", () => {
  assert.equal(countActiveAlerts(null, false), 0);
  assert.equal(
    countActiveAlerts(
      {
        ts: 1,
        devices: [],
        services: [],
        alerts: [
          { id: "a1", device: "r1", rule: "cpu", severity: "warn", message: "high", first_seen: 1, last_seen: 2 },
          { id: "a2", device: "r1", rule: "mem", severity: "warn", message: "ok", first_seen: 1, last_seen: 2, resolved_at: 3 },
        ],
        sources: [
          { id: "openwrt", updated_at: 1, stale: true },
          { id: "nas", updated_at: 2, stale: false },
        ],
      },
      false,
    ),
    2,
  );
  assert.equal(
    countActiveAlerts(
      {
        ts: 1,
        devices: [],
        services: [],
        alerts: [{ id: "a1", device: "r1", rule: "cpu", severity: "warn", message: "high", first_seen: 1, last_seen: 2 }],
      },
      true,
    ),
    0,
  );

  assert.equal(shouldTriggerForegroundRecheck(0, 1000, 15000), true);
  assert.equal(shouldTriggerForegroundRecheck(10000, 20000, 15000), false);
  assert.equal(shouldTriggerForegroundRecheck(10000, 25000, 15000), true);

  const raw = urlBase64ToUint8Array("AQAB");
  assert.deepEqual([...raw], [1, 0, 1]);
});
