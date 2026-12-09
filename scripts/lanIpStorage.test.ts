import test from "node:test";
import assert from "node:assert/strict";
import { ingest, session, verifyNetwork } from "../worker/handlers.ts";
import { signCollectorToken, signSession } from "../worker/_shared.ts";

interface LatestRow {
  source: string;
  updated_at: number;
  snapshot: string;
  lan_ip_hashes: string;
}

function createMockEnv(enableKvRateLimit = false) {
  const latestMap = new Map<string, LatestRow>();
  const kvMap = new Map<string, string>();
  let kvPutCalls = 0;
  let kvGetLanCalls = 0;

  const prepare = (sql: string) => {
    let bound: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) {
        bound = args;
        return stmt;
      },
      async run() {
        if (sql.startsWith("INSERT INTO latest")) {
          const [source, updatedAt, snapshot, lanHashes] = bound as [string, number, string, string];
          latestMap.set(source, {
            source,
            updated_at: updatedAt,
            snapshot,
            lan_ip_hashes: lanHashes,
          });
        }
        return { success: true };
      },
      async first<T>() {
        if (sql.includes("FROM users")) {
          return { id: 1, username: "admin", role: "admin", token_version: 1 } as T;
        }
        return null as T;
      },
      async all<T>() {
        if (sql.includes("FROM latest")) {
          return { results: [...latestMap.values()] as unknown as T[] };
        }
        return { results: [] as T[] };
      },
    };
    return stmt;
  };

  const env = {
    JWT_SECRET: "test-jwt-secret",
    DB: {
      prepare,
      async exec() {
        return { count: 0, duration: 0 };
      },
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      },
    },
    KV: {
      async get(key: string) {
        if (key === "lan:ip_hashes") kvGetLanCalls += 1;
        return enableKvRateLimit ? (kvMap.get(key) ?? null) : null;
      },
      async put(key: string, value: string) {
        kvPutCalls += 1;
        if (enableKvRateLimit) kvMap.set(key, value);
      },
    },
  };

  return {
    env: env as unknown as Parameters<typeof ingest>[1],
    latestMap,
    getKvPutCalls: () => kvPutCalls,
    getKvGetLanCalls: () => kvGetLanCalls,
  };
}

test("ingest stores lan_ip_hashes in D1 latest with zero KV writes and session matches inLanHint", async () => {
  const { env, latestMap, getKvPutCalls, getKvGetLanCalls } = createMockEnv();
  const collectorJwt = await signCollectorToken(env, { username: "admin", role: "admin", token_version: 1 });
  const adminJwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  const ingestReq = new Request("https://nav.403333.xyz/api/ingest", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${collectorJwt}`,
      "cf-connecting-ip": "198.51.100.20",
    },
    body: JSON.stringify({
      ts: Date.now(),
      source: "router",
      wan_ips: ["180.140.12.34", "240e:3b0:1234::1"],
      devices: [],
      services: [],
      alerts: [],
    }),
  });

  const ingestRes = await ingest(ingestReq, env);
  assert.equal(ingestRes.status, 200);
  assert.equal(getKvPutCalls(), 0);

  const row = latestMap.get("router");
  assert.ok(row);
  const storedHashes = JSON.parse(row.lan_ip_hashes) as string[];
  assert.equal(storedHashes.length, 3);

  // 1. 匹配上报的 wan_ips IPv4 -> inLanHint=true
  const sessMatch = await session(
    new Request("https://nav.403333.xyz/api/session", {
      headers: {
        cookie: `nav_session=${adminJwt}`,
        "cf-connecting-ip": "180.140.12.34",
      },
    }),
    env,
  );
  const bodyMatch = (await sessMatch.json()) as { collectorConfigured: boolean; inLanHint: boolean };
  assert.equal(bodyMatch.collectorConfigured, true);
  assert.equal(bodyMatch.inLanHint, true);
  assert.equal(getKvGetLanCalls(), 0);

  // 1b. 未登录访客在同宽带出口下也应返回 inLanHint=true
  const guestMatch = await session(
    new Request("https://nav.403333.xyz/api/session", {
      headers: {
        "cf-connecting-ip": "180.140.12.34",
      },
    }),
    env,
  );
  const bodyGuestMatch = (await guestMatch.json()) as { authenticated: boolean; inLanHint: boolean };
  assert.equal(bodyGuestMatch.authenticated, false);
  assert.equal(bodyGuestMatch.inLanHint, true);

  // 2. 不匹配的外网 IP -> inLanHint=false (已登录与未登录均返回 false)
  const sessMiss = await session(
    new Request("https://nav.403333.xyz/api/session", {
      headers: {
        cookie: `nav_session=${adminJwt}`,
        "cf-connecting-ip": "203.0.114.99",
      },
    }),
    env,
  );
  const bodyMiss = (await sessMiss.json()) as { inLanHint: boolean };
  assert.equal(bodyMiss.inLanHint, false);

  const guestMiss = await session(
    new Request("https://nav.403333.xyz/api/session", {
      headers: {
        "cf-connecting-ip": "203.0.114.99",
      },
    }),
    env,
  );
  assert.equal(((await guestMiss.json()) as { inLanHint: boolean }).inLanHint, false);

  // 3. 超过 15 分钟过期窗口 -> inLanHint=false
  row.updated_at = Date.now() - 16 * 60 * 1000;
  const sessExpired = await session(
    new Request("https://nav.403333.xyz/api/session", {
      headers: {
        cookie: `nav_session=${adminJwt}`,
        "cf-connecting-ip": "180.140.12.34",
      },
    }),
    env,
  );
  const bodyExpired = (await sessExpired.json()) as { inLanHint: boolean };
  assert.equal(bodyExpired.inLanHint, false);
});

test("verifyNetwork validates direct public IP against latest.lan_ip_hashes with rate limit", async () => {
  const { env, latestMap } = createMockEnv(true);
  const collectorJwt = await signCollectorToken(env, { username: "admin", role: "admin", token_version: 1 });

  await ingest(
    new Request("https://nav.403333.xyz/api/ingest", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${collectorJwt}`,
        "cf-connecting-ip": "104.28.162.80",
      },
      body: JSON.stringify({
        ts: Date.now(),
        source: "router",
        wan_ips: ["180.140.129.66"],
        devices: [],
        services: [],
        alerts: [],
      }),
    }),
    env,
  );

  const postVerify = (ip: string, cfIp = "104.28.162.80") =>
    verifyNetwork(
      new Request("https://nav.403333.xyz/api/network/verify", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": cfIp },
        body: JSON.stringify({ ip }),
      }),
      env,
    );

  // 1. 匹配家宽直连 IPv4 -> inLan=true
  const okRes = await postVerify("180.140.129.66");
  assert.equal(okRes.status, 200);
  assert.deepEqual(await okRes.json(), { inLan: true });

  // 2. 不匹配的公网 IP -> inLan=false
  const missRes = await postVerify("114.114.114.114");
  assert.equal(missRes.status, 200);
  assert.deepEqual(await missRes.json(), { inLan: false });

  // 3. 私网 / Fake-IP 直接拒绝 -> inLan=false
  for (const invalidIp of ["10.0.0.44", "192.168.1.2", "198.18.0.230", "127.0.0.1"]) {
    const r = await postVerify(invalidIp);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { inLan: false });
  }

  // 4. 超过 15 分钟 TTL -> inLan=false
  const row = latestMap.get("router")!;
  row.updated_at = Date.now() - 16 * 60 * 1000;
  const expiredRes = await postVerify("180.140.129.66");
  assert.equal(expiredRes.status, 200);
  assert.deepEqual(await expiredRes.json(), { inLan: false });

  // 5. 同 IP 超过 30 次/15 分钟限流 -> 429
  const rateIp = "203.0.114.77";
  for (let i = 0; i < 30; i += 1) {
    const r = await postVerify("114.114.114.114", rateIp);
    assert.equal(r.status, 200);
  }
  const throttled = await postVerify("114.114.114.114", rateIp);
  assert.equal(throttled.status, 429);
});
