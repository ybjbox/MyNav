import test from "node:test";
import assert from "node:assert/strict";
import workerEntry from "../worker/entry.ts";
import { login } from "../worker/handlers.ts";
import { hashPassword, isExtensionOrigin, requireAdmin, signCollectorToken } from "../worker/_shared.ts";
import { apiUrl, getApiBase, isExtensionRuntime } from "../frontend/src/api/client.ts";

async function createAuthMockEnv() {
  const pwHash = await hashPassword("secret-pass", 10000);
  const kvMap = new Map<string, string>();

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
        return { results: [] as T[] };
      },
    };
    return stmt;
  };

  return {
    JWT_SECRET: "test-jwt-secret",
    DB: {
      prepare,
      async exec() {
        return { count: 0, duration: 0 };
      },
    },
    KV: {
      async get(key: string) {
        return kvMap.get(key) ?? null;
      },
      async put(key: string, val: string) {
        kvMap.set(key, val);
      },
    },
    ASSETS: {
      async fetch() {
        return new Response("ok", { status: 200 });
      },
    },
  } as unknown as Parameters<typeof workerEntry.fetch>[1];
}

test("isExtensionOrigin accepts valid extension schemes and rejects web origins", () => {
  assert.equal(isExtensionOrigin("chrome-extension://abcdefghijklmnopabcdefghijklmnop"), true);
  assert.equal(isExtensionOrigin("moz-extension://1234-5678-abcd"), true);
  assert.equal(isExtensionOrigin("safari-web-extension://example_id.1"), true);

  assert.equal(isExtensionOrigin(null), false);
  assert.equal(isExtensionOrigin(""), false);
  assert.equal(isExtensionOrigin("https://nav.403333.xyz"), false);
  assert.equal(isExtensionOrigin("https://evil.com"), false);
  assert.equal(isExtensionOrigin("http://localhost:3000"), false);
  assert.equal(isExtensionOrigin("chrome-extension://bad/path"), false);
});

test("Worker CORS preflight and responses allow extension origins and reject arbitrary web origins", async () => {
  const env = await createAuthMockEnv();
  const extOrigin = "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef";

  const preflight = await workerEntry.fetch(
    new Request("https://nav.403333.xyz/api/config", {
      method: "OPTIONS",
      headers: { origin: extOrigin },
    }),
    env,
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), extOrigin);
  assert.match(preflight.headers.get("access-control-allow-headers") || "", /authorization/i);
  assert.match(preflight.headers.get("vary") || "", /Origin/i);

  const webPreflight = await workerEntry.fetch(
    new Request("https://nav.403333.xyz/api/config", {
      method: "OPTIONS",
      headers: { origin: "https://evil.com" },
    }),
    env,
  );
  assert.equal(webPreflight.status, 404);
  assert.equal(webPreflight.headers.get("access-control-allow-origin"), null);
});

test("login issues Bearer token only for extension origins and requireAdmin verifies web JWT vs collector JWT", async () => {
  const env = await createAuthMockEnv();
  const extOrigin = "chrome-extension://abcdefghijklmnopqrstuvwxyzabcdef";

  // 1. 普通网页登录不回传 JSON token
  const webLoginRes = await login(
    new Request("https://nav.403333.xyz/api/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://nav.403333.xyz" },
      body: JSON.stringify({ username: "admin", password: "secret-pass" }),
    }),
    env,
  );
  assert.equal(webLoginRes.status, 200);
  const webBody = (await webLoginRes.json()) as { ok: boolean; token?: string };
  assert.equal(webBody.ok, true);
  assert.equal(webBody.token, undefined);

  // 2. 扩展登录返回可用于 Bearer 鉴权的 web JWT
  const extLoginRes = await login(
    new Request("https://nav.403333.xyz/api/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: extOrigin },
      body: JSON.stringify({ username: "admin", password: "secret-pass" }),
    }),
    env,
  );
  assert.equal(extLoginRes.status, 200);
  const extBody = (await extLoginRes.json()) as { ok: boolean; token?: string };
  assert.equal(extBody.ok, true);
  assert.ok(extBody.token && extBody.token.includes("."));

  // 3. requireAdmin 接受扩展 Bearer web JWT
  const okAuth = await requireAdmin(
    new Request("https://nav.403333.xyz/api/config", {
      headers: { authorization: `Bearer ${extBody.token}` },
    }),
    env,
  );
  assert.equal(okAuth.authed, true);
  assert.equal(okAuth.username, "admin");

  // 4. requireAdmin 拒绝 collector 专用 JWT
  const collectorTok = await signCollectorToken(env, { username: "admin", role: "admin", token_version: 1 });
  const badAuth = await requireAdmin(
    new Request("https://nav.403333.xyz/api/config", {
      headers: { authorization: `Bearer ${collectorTok}` },
    }),
    env,
  );
  assert.equal(badAuth.authed, false);
});

test("frontend apiUrl resolves relative paths on web and prefixes default API base inside extension runtime", () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  try {
    (globalThis as { window?: unknown }).window = { location: { protocol: "https:", hostname: "nav.403333.xyz" } };
    assert.equal(isExtensionRuntime(), false);
    assert.equal(getApiBase(), "");
    assert.equal(apiUrl("/api/config"), "/api/config");

    (globalThis as { window?: unknown }).window = { location: { protocol: "chrome-extension:", hostname: "abcdef" } };
    assert.equal(isExtensionRuntime(), true);
    assert.equal(getApiBase(), "https://nav.403333.xyz");
    assert.equal(apiUrl("/api/config"), "https://nav.403333.xyz/api/config");
    assert.equal(apiUrl("https://other.example.com/x"), "https://other.example.com/x");
  } finally {
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
  }
});
