import test from "node:test";
import assert from "node:assert/strict";
import { ingest, session } from "../worker/handlers.ts";
import { signCollectorToken, signSession } from "../worker/_shared.ts";

interface LatestRow {
  source: string;
  updated_at: number;
  snapshot: string;
  lan_ip_hashes: string;
}

function createMockEnv() {
  const latestMap = new Map<string, LatestRow>();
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
        return null;
      },
      async put() {
        kvPutCalls += 1;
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

  // 2. 不匹配的外网 IP -> inLanHint=false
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
