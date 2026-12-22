import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NavHub } from "../worker/hub.ts";
import { login, session } from "../worker/handlers.ts";
import { SESSION_TTL_SEC, hashPassword, signSession } from "../worker/_shared.ts";
import {
  TURNSTILE_ACTION_LOGIN,
  TURNSTILE_SITEVERIFY_URL,
  getPublicTurnstileSiteKey,
  verifyTurnstileToken,
} from "../worker/turnstile.ts";

function createMockRateLimitHub() {
  const rateLimits = new Map<string, { k: string; count: number; reset_at: number }>();
  const exec = (sql: string, ...params: unknown[]) => {
    let rows: unknown[] = [];
    if (sql.startsWith("DELETE FROM rate_limits WHERE reset_at <=")) {
      const now = Number(params[0]);
      for (const [k, v] of rateLimits) if (v.reset_at <= now) rateLimits.delete(k);
    } else if (sql.startsWith("DELETE FROM rate_limits WHERE k =")) {
      rateLimits.delete(String(params[0]));
    } else if (sql.startsWith("SELECT count, reset_at FROM rate_limits")) {
      const r = rateLimits.get(String(params[0]));
      if (r) rows = [{ count: r.count, reset_at: r.reset_at }];
    } else if (sql.startsWith("UPDATE rate_limits SET count = count + 1, reset_at =")) {
      const r = rateLimits.get(String(params[1]));
      if (r) {
        r.count += 1;
        r.reset_at = Number(params[0]);
      }
    } else if (sql.startsWith("UPDATE rate_limits SET count = count + 1")) {
      const r = rateLimits.get(String(params[0]));
      if (r) r.count += 1;
    } else if (sql.startsWith("INSERT INTO rate_limits")) {
      rateLimits.set(String(params[0]), {
        k: String(params[0]),
        count: 1,
        reset_at: Number(params[1]),
      });
    }
    return { toArray: () => rows };
  };
  const state = {
    blockConcurrencyWhile: (fn: () => Promise<void>) => fn(),
    storage: { sql: { exec } },
    getWebSockets: () => [],
    acceptWebSocket: () => {},
  } as unknown as DurableObjectState;
  return new NavHub(state, {} as never);
}

async function createTurnstileMockEnv(
  overrides: Partial<Record<"TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET" | "TURNSTILE_HOSTNAMES", string | undefined>> = {},
  lanIps: string[] = [],
) {
  const pwHash = await hashPassword("secret-pass", 10000);
  const hub = createMockRateLimitHub();
  const jwtSecret = "test-jwt-secret";
  const lanHashes: string[] = [];
  for (const ip of lanIps) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${jwtSecret}:lan-ip:${ip}`));
    lanHashes.push(Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join(""));
  }
  const latestRows = lanHashes.length
    ? [{ updated_at: Date.now(), lan_ip_hashes: JSON.stringify(lanHashes) }]
    : [];
  const prepare = (sql: string) => {
    let bound: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) {
        bound = args;
        return stmt;
      },
      async run() {
        return { success: true };
      },
      async first<T>() {
        if (sql.includes("FROM users") && sql.includes("password_hash")) {
          if (bound[0] === "admin") {
            return { id: 1, username: "admin", password_hash: pwHash, role: "admin", token_version: 1 } as T;
          }
          return null as T;
        }
        if (sql.includes("FROM users")) {
          if (bound[0] === "admin") {
            return { id: 1, username: "admin", role: "admin", token_version: 1 } as T;
          }
          return null as T;
        }
        return null as T;
      },
      async all<T>() {
        if (sql.includes("FROM latest")) {
          return { results: latestRows as unknown as T[] };
        }
        return { results: [] as T[] };
      },
    };
    return stmt;
  };

  return {
    JWT_SECRET: jwtSecret,
    TURNSTILE_SITE_KEY: "0x4AAAAAAGoX390UgQQ1YoKM",
    TURNSTILE_SECRET: "test-turnstile-secret",
    TURNSTILE_HOSTNAMES: "nav.403333.xyz",
    ...overrides,
    NAV_HUB: {
      getByName: () => hub,
      idFromName: () => "main",
      get: () => hub,
    },
    DB: {
      prepare,
      async exec() {
        return { count: 0, duration: 0 };
      },
    },
    KV: {
      async get() {
        return null;
      },
      async put() {},
    },
  } as unknown as Parameters<typeof login>[1];
}

test("verifyTurnstileToken enforces token sanity, action, hostname allowlist, and fails closed", async () => {
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;

  try {
    const baseEnv = await createTurnstileMockEnv();
    const baseReq = new Request("https://nav.403333.xyz/api/login", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.10" },
    });

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ success: true, action: "login", hostname: "nav.403333.xyz" }), { status: 200 });
    }) as typeof fetch;

    // 1. 空令牌与超长令牌不触发远端 siteverify
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "")).ok, false);
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "x".repeat(2049))).ok, false);
    assert.equal(fetchCalls, 0);

    // 2. 空 hostname 白名单 fail-closed
    const noHostsEnv = await createTurnstileMockEnv({ TURNSTILE_HOSTNAMES: "" });
    assert.equal((await verifyTurnstileToken(noHostsEnv, baseReq, "valid-token")).ok, false);
    assert.equal(fetchCalls, 0);

    // 3. 合法响应通过校验，且发送了标准表单参数
    let capturedBody = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls += 1;
      assert.equal(String(input), TURNSTILE_SITEVERIFY_URL);
      assert.equal(init?.method, "POST");
      capturedBody = String(init?.body || "");
      return new Response(JSON.stringify({ success: true, action: TURNSTILE_ACTION_LOGIN, hostname: "nav.403333.xyz" }), { status: 200 });
    }) as typeof fetch;
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "tok-123")).ok, true);
    assert.equal(fetchCalls, 1);
    assert.match(capturedBody, /secret=test-turnstile-secret/);
    assert.match(capturedBody, /response=tok-123/);
    assert.match(capturedBody, /remoteip=203\.0\.113\.10/);

    // 4. action 不匹配或 hostname 不在白名单拒绝（含生产环境拒绝 localhost）
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: true, action: "signup", hostname: "nav.403333.xyz" }), { status: 200 })) as typeof fetch;
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "tok-action-bad")).ok, false);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: true, action: "login", hostname: "localhost" }), { status: 200 })) as typeof fetch;
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "tok-host-bad")).ok, false);

    // 5. 非 200 或网络异常 fail-closed
    globalThis.fetch = (async () => new Response("error", { status: 502 })) as typeof fetch;
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "tok-502")).ok, false);

    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;
    assert.equal((await verifyTurnstileToken(baseEnv, baseReq, "tok-net-err")).ok, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("login uses on-demand Turnstile after 2 external failures, exempts home LAN & MV3 extension, and renews 30d sessions", async () => {
  const origFetch = globalThis.fetch;
  let siteverifyCalls = 0;

  try {
    const env = await createTurnstileMockEnv({}, ["171.105.202.79"]);
    const envNoSecret = await createTurnstileMockEnv({ TURNSTILE_SECRET: "" });
    assert.equal(getPublicTurnstileSiteKey(env), "0x4AAAAAAGoX390UgQQ1YoKM");
    assert.equal(getPublicTurnstileSiteKey(envNoSecret), null);

    // 1. /api/session 仅在密钥和 sitekey 齐全时暴露公钥，且正常初始访问 turnstileRequired=false
    const sessWithTs = (await (
      await session(new Request("https://nav.403333.xyz/api/session", { headers: { "cf-connecting-ip": "198.51.100.1" } }), env)
    ).json()) as { turnstileSiteKey?: string | null; turnstileRequired?: boolean };
    const sessWithoutTs = (await (await session(new Request("https://nav.403333.xyz/api/session"), envNoSecret)).json()) as {
      turnstileSiteKey?: string | null;
      turnstileRequired?: boolean;
    };
    assert.equal(sessWithTs.turnstileSiteKey, "0x4AAAAAAGoX390UgQQ1YoKM");
    assert.equal(sessWithTs.turnstileRequired, false);
    assert.equal(sessWithoutTs.turnstileSiteKey, null);
    assert.equal(sessWithoutTs.turnstileRequired, false);

    // 2. 外网首次正常登录无需 Turnstile（0 次 siteverify）并下发 30 天 HttpOnly Cookie
    const cleanWebRes = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": "198.51.100.9" },
        body: JSON.stringify({ username: "admin", password: "secret-pass" }),
      }),
      env,
    );
    assert.equal(cleanWebRes.status, 200);
    assert.equal(siteverifyCalls, 0);
    const cookieHeader = cleanWebRes.headers.get("set-cookie") || "";
    assert.match(cookieHeader, /nav_session=/);
    assert.ok(cookieHeader.includes(`Max-Age=${SESSION_TTL_SEC}`));

    // 3. 外网连续输错 2 次密码后自动触发 Turnstile，缺失令牌返回 403
    const extIp = "198.51.100.1";
    const fail1 = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": extIp },
        body: JSON.stringify({ username: "admin", password: "wrong-1" }),
      }),
      env,
    );
    assert.equal(fail1.status, 401);
    assert.equal(((await fail1.json()) as { turnstileRequired?: boolean }).turnstileRequired, false);

    const fail2 = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": extIp },
        body: JSON.stringify({ username: "admin", password: "wrong-2" }),
      }),
      env,
    );
    assert.equal(fail2.status, 401);
    assert.equal(((await fail2.json()) as { turnstileRequired?: boolean }).turnstileRequired, true);

    const sessAfterFails = (await (
      await session(new Request("https://nav.403333.xyz/api/session", { headers: { "cf-connecting-ip": extIp } }), env)
    ).json()) as { turnstileRequired?: boolean };
    assert.equal(sessAfterFails.turnstileRequired, true);

    const missingTokenRes = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": extIp },
        body: JSON.stringify({ username: "admin", password: "secret-pass" }),
      }),
      env,
    );
    assert.equal(missingTokenRes.status, 403);
    assert.equal(((await missingTokenRes.json()) as { turnstileRequired?: boolean }).turnstileRequired, true);

    // 4. 触发 Turnstile 后，令牌被 siteverify 拒绝/重放返回 403
    globalThis.fetch = (async () => {
      siteverifyCalls += 1;
      return new Response(JSON.stringify({ success: false, "error-codes": ["timeout-or-duplicate"] }), { status: 200 });
    }) as typeof fetch;
    const replayRes = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": extIp },
        body: JSON.stringify({ username: "admin", password: "secret-pass", "cf-turnstile-response": "used-token" }),
      }),
      env,
    );
    assert.equal(replayRes.status, 403);
    assert.equal(siteverifyCalls, 1);

    // 5. 合法令牌登录成功后清空失败计数
    globalThis.fetch = (async () => {
      siteverifyCalls += 1;
      return new Response(JSON.stringify({ success: true, action: "login", hostname: "nav.403333.xyz" }), { status: 200 });
    }) as typeof fetch;
    const okWebRes = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": extIp },
        body: JSON.stringify({ username: "admin", password: "secret-pass", "cf-turnstile-response": "fresh-token" }),
      }),
      env,
    );
    assert.equal(okWebRes.status, 200);
    assert.match(okWebRes.headers.get("set-cookie") || "", /nav_session=/);
    const okWebJson = (await okWebRes.json()) as { ok: boolean; token?: string };
    assert.equal(okWebJson.ok, true);
    assert.equal(okWebJson.token, undefined);

    const sessAfterReset = (await (
      await session(new Request("https://nav.403333.xyz/api/session", { headers: { "cf-connecting-ip": extIp } }), env)
    ).json()) as { turnstileRequired?: boolean };
    assert.equal(sessAfterReset.turnstileRequired, false);

    // 6. 家宽公网 IP（inLanHint=true）即使多次输错密码也豁免 Turnstile（0 次 siteverify）
    const beforeLanCalls = siteverifyCalls;
    for (let i = 1; i <= 3; i += 1) {
      const lanFail = await login(
        new Request("https://nav.403333.xyz/api/login", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": "171.105.202.79" },
          body: JSON.stringify({ username: "admin", password: `bad-${i}` }),
        }),
        env,
      );
      assert.equal(lanFail.status, 401);
    }
    const lanOk = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://nav.403333.xyz", "cf-connecting-ip": "171.105.202.79" },
        body: JSON.stringify({ username: "admin", password: "secret-pass" }),
      }),
      env,
    );
    assert.equal(lanOk.status, 200);
    assert.equal(siteverifyCalls, beforeLanCalls);

    // 7. 30 天会话静默续期：剩余不足 15 天自动续签 Cookie，新签 30 天会话不重复下发
    const expiringJwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 }, 10);
    const renewRes = await session(
      new Request("https://nav.403333.xyz/api/session", { headers: { cookie: `nav_session=${expiringJwt}` } }),
      env,
    );
    assert.equal(renewRes.status, 200);
    assert.ok((renewRes.headers.get("set-cookie") || "").includes(`Max-Age=${SESSION_TTL_SEC}`));

    const freshJwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 }, 30);
    const noRenewRes = await session(
      new Request("https://nav.403333.xyz/api/session", { headers: { cookie: `nav_session=${freshJwt}` } }),
      env,
    );
    assert.equal(noRenewRes.headers.get("set-cookie"), null);

    // 8. MV3 扩展登录豁免 Turnstile（0 次 siteverify 调用）并受 DO SQLite 严格 5 次/15 分钟限流保护
    const beforeExtCalls = siteverifyCalls;
    const extOrigin = "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef";
    for (let i = 1; i <= 5; i += 1) {
      const extRes = await login(
        new Request("https://nav.403333.xyz/api/login", {
          method: "POST",
          headers: { "content-type": "application/json", origin: extOrigin, "cf-connecting-ip": "198.51.100.4" },
          body: JSON.stringify({ username: "admin", password: "secret-pass" }),
        }),
        env,
      );
      assert.equal(extRes.status, 200);
      const extBody = (await extRes.json()) as { ok: boolean; token?: string };
      assert.equal(extBody.ok, true);
      assert.ok(extBody.token && extBody.token.includes("."));
    }
    const blockedExtRes = await login(
      new Request("https://nav.403333.xyz/api/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: extOrigin, "cf-connecting-ip": "198.51.100.4" },
        body: JSON.stringify({ username: "admin", password: "secret-pass" }),
      }),
      env,
    );
    assert.equal(blockedExtRes.status, 429);
    assert.equal(siteverifyCalls, beforeExtCalls);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("CSP, wrangler.toml vars, and MV3 extension manifest maintain Turnstile boundaries", () => {
  const entrySrc = fs.readFileSync(path.resolve("worker/entry.ts"), "utf8");
  assert.match(entrySrc, /script-src[^"]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(entrySrc, /frame-src[^"]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(entrySrc, /connect-src[^"]*https:\/\/challenges\.cloudflare\.com/);

  const headersSrc = fs.readFileSync(path.resolve("frontend/public/_headers"), "utf8");
  assert.match(headersSrc, /script-src[^"]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(headersSrc, /frame-src[^"]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(headersSrc, /connect-src[^"]*https:\/\/challenges\.cloudflare\.com/);

  const wranglerSrc = fs.readFileSync(path.resolve("wrangler.toml"), "utf8");
  assert.match(wranglerSrc, /TURNSTILE_SITE_KEY\s*=\s*"0x4AAAAAAGoX390UgQQ1YoKM"/);
  const hostLine = wranglerSrc.match(/TURNSTILE_HOSTNAMES\s*=\s*"([^"]+)"/)?.[1] || "";
  assert.equal(hostLine, "nav.403333.xyz");
  assert.doesNotMatch(hostLine, /localhost|127\.0\.0\.1/);

  const buildExtSrc = fs.readFileSync(path.resolve("scripts/build-extension.mjs"), "utf8");
  assert.match(buildExtSrc, /extension_pages:\s*"script-src 'self'; object-src 'self'"/);
  assert.doesNotMatch(buildExtSrc, /challenges\.cloudflare\.com/);

  const boxSrc = fs.readFileSync(path.resolve("frontend/src/components/TurnstileBox.tsx"), "utf8");
  assert.ok(boxSrc.includes("SCRIPT_LOAD_TIMEOUT_MS") && boxSrc.includes('setStatus("error")'));
});
