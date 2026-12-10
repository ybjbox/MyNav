import test from "node:test";
import assert from "node:assert/strict";
import { collectorConfig, ingest, latest } from "../worker/handlers.ts";
import { signCollectorToken, signSession } from "../worker/_shared.ts";

function createCollectorTestEnv(initialConfig: Record<string, unknown>) {
  const kv = new Map<string, string>([["config", JSON.stringify(initialConfig)]]);
  const latestMap = new Map<string, { source: string; updated_at: number; snapshot: string; lan_ip_hashes: string }>();

  const env = {
    JWT_SECRET: "test-jwt-secret",
    COLLECTOR_TOKEN: "test-collector-secret",
    KV: {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => {
        kv.set(k, v);
      },
    },
    DB: {
      exec: async () => ({}),
      prepare(sql: string) {
        let params: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            params = args;
            return this;
          },
          first: async () => {
            if (sql.includes("FROM users")) {
              return { token_version: 1, role: "admin" };
            }
            return null;
          },
          all: async () => {
            if (sql.includes("SELECT source, updated_at, snapshot FROM latest")) {
              return { results: [...latestMap.values()] };
            }
            return { results: [] };
          },
          run: async () => ({ meta: { changes: 0 } }),
          _sql: sql,
          _getParams: () => params,
        };
      },
      batch: async (stmts: Array<{ _sql?: string; _getParams?: () => unknown[] }>) => {
        for (const st of stmts) {
          const sql = st._sql || "";
          const params = st._getParams ? st._getParams() : [];
          if (sql.includes("INSERT INTO latest")) {
            const [source, updatedAt, snapshot, lanHashes] = params as [string, number, string, string];
            latestMap.set(source, { source, updated_at: updatedAt, snapshot, lan_ip_hashes: lanHashes });
          }
        }
        return [];
      },
    },
  };

  return env as unknown as Parameters<typeof collectorConfig>[1];
}

test("collectorConfig emits HTTP and TCP checks including folder children", async () => {
  const env = createCollectorTestEnv({
    version: 7,
    monitor: { thresholds: { cpu: 85, mem: 85, disk: 90, downMinutes: 3, temp: 75, conn: 4000 } },
    groups: [
      {
        id: "g1",
        name: "G1",
        services: [
          {
            id: "s1",
            name: "fnOS",
            url: "https://nas.example.com",
            check: { type: "http", host: "nas.example.com", port: 443, url: "https://nas.example.com", expectStatus: 200 },
          },
          {
            id: "s2",
            name: "Router",
            url: "http://10.0.0.1",
            check: { type: "tcp", host: "10.0.0.1", port: 80 },
          },
          {
            id: "f1",
            name: "Tools",
            url: "",
            children: [
              {
                id: "c1",
                name: "Alist",
                url: "http://10.0.0.2:5244",
                check: { type: "http", host: "10.0.0.2", port: 5244, url: "http://10.0.0.2:5244/ping" },
              },
            ],
          },
        ],
      },
    ],
  });

  const cToken = await signCollectorToken(env, { username: "admin", role: "admin", token_version: 1 });
  const res = await collectorConfig(
    new Request("https://nav.403333.xyz/api/collector-config", {
      headers: { authorization: `Bearer ${cToken}` },
    }),
    env,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    config_version: number;
    checks: Array<{ name: string; type: string; url?: string; expect_status?: number; host?: string; port?: number }>;
  };
  assert.equal(body.config_version, 7);
  assert.equal(body.checks.length, 3);
  assert.deepEqual(body.checks[0], {
    name: "fnOS",
    type: "http",
    url: "https://nas.example.com",
    host: "nas.example.com",
    port: 443,
    expect_status: 200,
  });
  assert.deepEqual(body.checks[1], {
    name: "Router",
    type: "tcp",
    host: "10.0.0.1",
    port: 80,
  });
  assert.deepEqual(body.checks[2], {
    name: "Alist",
    type: "http",
    url: "http://10.0.0.2:5244/ping",
    host: "10.0.0.2",
    port: 5244,
  });
});

test("ingest and latest preserve new router, OpenClash, and HTTP/SSL service telemetry fields", async () => {
  const env = createCollectorTestEnv({ version: 1, monitor: { thresholds: {} }, groups: [] });
  const cToken = await signCollectorToken(env, { username: "admin", role: "admin", token_version: 1 });
  const now = Date.now();

  const ingestRes = await ingest(
    new Request("https://nav.403333.xyz/api/ingest", {
      method: "POST",
      headers: {
        authorization: `Bearer ${cToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ts: now,
        source: "router",
        devices: [
          {
            id: "router",
            name: "主路由",
            kind: "router",
            status: "online",
            clients: 11,
            wan_uptime_s: 508613,
            net_latency_ms: 15.1,
            net_loss_pct: 0,
          },
          {
            id: "openclash",
            name: "OpenClash",
            kind: "service",
            status: "online",
            proxy_node: "日本智能",
            proxy_delay_ms: 188,
            proxy_mode: "rule",
            proxy_rules: 312,
          },
        ],
        services: [
          {
            name: "fnOS",
            status: "online",
            latency_ms: 18,
            check_type: "http",
            status_code: 200,
            cert_days: 62,
          },
        ],
        alerts: [],
      }),
    }),
    env,
  );
  assert.equal(ingestRes.status, 200);

  const sessionToken = await signSession(env, { username: "admin", role: "admin", token_version: 1 });
  const latestRes = await latest(
    new Request("https://nav.403333.xyz/api/latest", {
      headers: { cookie: `nav_session=${sessionToken}` },
    }),
    env,
  );
  assert.equal(latestRes.status, 200);
  const snap = (await latestRes.json()) as {
    devices: Array<Record<string, unknown>>;
    services: Array<Record<string, unknown>>;
  };
  assert.equal(snap.devices[0].clients, 11);
  assert.equal(snap.devices[0].wan_uptime_s, 508613);
  assert.equal(snap.devices[0].net_latency_ms, 15.1);
  assert.equal(snap.devices[0].net_loss_pct, 0);
  assert.equal(snap.devices[1].proxy_node, "日本智能");
  assert.equal(snap.devices[1].proxy_delay_ms, 188);
  assert.equal(snap.devices[1].proxy_mode, "rule");
  assert.equal(snap.devices[1].proxy_rules, 312);
  assert.equal(snap.services[0].check_type, "http");
  assert.equal(snap.services[0].status_code, 200);
  assert.equal(snap.services[0].cert_days, 62);
});
