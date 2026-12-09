import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import workerEntry from "../worker/entry.ts";
import { NavHub } from "../worker/hub.ts";
import { rateLimited } from "../worker/_shared.ts";
import { ingest, putConfig, putTodos } from "../worker/handlers.ts";
import { signCollectorToken, signSession } from "../worker/_shared.ts";

/** 模拟 Cloudflare DurableObjectState.storage.sql 的最小同步执行引擎 */
function createMockDoState() {
  const rateLimits = new Map<string, { k: string; count: number; reset_at: number }>();
  const wsTickets = new Map<string, { ticket: string; username: string; exp: number }>();
  const sockets: { sent: string[]; closed: boolean; failSend?: boolean; send: (m: string) => void; close: () => void }[] = [];

  const exec = (sql: string, ...params: unknown[]) => {
    let rows: unknown[] = [];
    if (sql.startsWith("DELETE FROM rate_limits WHERE reset_at <=")) {
      const now = Number(params[0]);
      for (const [k, v] of rateLimits) if (v.reset_at <= now) rateLimits.delete(k);
    } else if (sql.startsWith("SELECT count, reset_at FROM rate_limits")) {
      const r = rateLimits.get(String(params[0]));
      if (r) rows = [{ count: r.count, reset_at: r.reset_at }];
    } else if (sql.startsWith("UPDATE rate_limits SET count = count + 1")) {
      const r = rateLimits.get(String(params[0]));
      if (r) r.count += 1;
    } else if (sql.startsWith("INSERT INTO rate_limits")) {
      const k = String(params[0]);
      const resetAt = Number(params[1]);
      rateLimits.set(k, { k, count: 1, reset_at: resetAt });
    } else if (sql.startsWith("DELETE FROM ws_tickets WHERE exp <=")) {
      const now = Number(params[0]);
      for (const [t, v] of wsTickets) if (v.exp <= now) wsTickets.delete(t);
    } else if (sql.startsWith("INSERT INTO ws_tickets")) {
      wsTickets.set(String(params[0]), {
        ticket: String(params[0]),
        username: String(params[1]),
        exp: Number(params[2]),
      });
    } else if (sql.startsWith("SELECT username, exp FROM ws_tickets")) {
      const r = wsTickets.get(String(params[0]));
      if (r) rows = [{ username: r.username, exp: r.exp }];
    } else if (sql.startsWith("DELETE FROM ws_tickets WHERE ticket =")) {
      wsTickets.delete(String(params[0]));
    }
    return {
      toArray: () => rows,
    };
  };

  const state = {
    blockConcurrencyWhile: (fn: () => Promise<void>) => fn(),
    storage: { sql: { exec } },
    getWebSockets: () => sockets.filter((s) => !s.closed),
    acceptWebSocket: () => {},
  };

  return { state: state as unknown as DurableObjectState, rateLimits, wsTickets, sockets };
}

test("NavHub SQLite rate limiter, one-time WS tickets, and WebSocket broadcast work accurately", async () => {
  const { state, rateLimits, sockets } = createMockDoState();
  const hub = new NavHub(state, {} as never);

  // 1. 限速计数与窗口重置
  assert.equal(await hub.checkRateLimit("rl:login:1.2.3.4", 2, 60_000), false);
  assert.equal(await hub.checkRateLimit("rl:login:1.2.3.4", 2, 60_000), false);
  assert.equal(await hub.checkRateLimit("rl:login:1.2.3.4", 2, 60_000), true);

  rateLimits.get("rl:login:1.2.3.4")!.reset_at = Date.now() - 1;
  assert.equal(await hub.checkRateLimit("rl:login:1.2.3.4", 2, 60_000), false);

  // 2. 一次性 WS 握手票据（消费一次后作废）
  const ticket = await hub.issueWsTicket("alice", 60_000);
  assert.ok(ticket.length >= 16);
  assert.equal(await hub.consumeWsTicket("unknown-ticket"), null);
  assert.equal(await hub.consumeWsTicket(ticket), "alice");
  assert.equal(await hub.consumeWsTicket(ticket), null);

  // 3. 广播到多个 WebSocket，损坏的连接会被安全清理
  const good1 = {
    sent: [] as string[],
    closed: false,
    send(m: string) {
      this.sent.push(m);
    },
    close() {
      this.closed = true;
    },
  };
  const bad = {
    sent: [] as string[],
    closed: false,
    failSend: true,
    send() {
      throw new Error("broken pipe");
    },
    close() {
      this.closed = true;
    },
  };
  sockets.push(good1, bad);
  const delivered = await hub.broadcast({ type: "todos:updated", payload: { count: 3 } });
  assert.equal(delivered, 1);
  assert.equal(bad.closed, true);
  assert.deepEqual(JSON.parse(good1.sent[0]), { type: "todos:updated", payload: { count: 3 } });
});

test("rateLimited delegates to NAV_HUB with zero KV writes and broadcasts on ingest/putTodos/putConfig", async () => {
  const { state } = createMockDoState();
  const hub = new NavHub(state, {} as never);
  const broadcasts: { type: string; payload?: unknown }[] = [];
  const origBroadcast = hub.broadcast.bind(hub);
  hub.broadcast = async (ev) => {
    broadcasts.push(ev);
    return origBroadcast(ev);
  };

  let kvPutCount = 0;
  const kvMap = new Map<string, string>();
  const latestMap = new Map<string, { source: string; updated_at: number; snapshot: string; lan_ip_hashes: string }>();

  const env = {
    JWT_SECRET: "test-jwt-secret",
    NAV_HUB: {
      getByName: () => hub,
      idFromName: () => "main",
      get: () => hub,
    },
    KV: {
      async get(k: string, type?: string) {
        const v = kvMap.get(k) ?? null;
        return v && type === "json" ? JSON.parse(v) : v;
      },
      async put(k: string, v: string) {
        kvPutCount += 1;
        kvMap.set(k, v);
      },
    },
    DB: {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...args: unknown[]) {
            bound = args;
            return stmt;
          },
          async run() {
            if (sql.startsWith("INSERT INTO latest")) {
              const [source, updatedAt, snapshot, lanHashes] = bound as [string, number, string, string];
              latestMap.set(source, { source, updated_at: updatedAt, snapshot, lan_ip_hashes: lanHashes });
            }
            return { success: true };
          },
          async first<T>() {
            return { id: 1, username: "admin", role: "admin", token_version: 1 } as T;
          },
          async all<T>() {
            if (sql.includes("FROM latest")) {
              return { results: [...latestMap.values()] as unknown as T[] };
            }
            return { results: [] as T[] };
          },
        };
        return stmt;
      },
      async exec() {
        return { count: 0, duration: 0 };
      },
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      },
    },
    ASSETS: {
      async fetch() {
        return new Response("ok");
      },
    },
  } as unknown as Parameters<typeof rateLimited>[0];

  // 1. DO 限速完全不调用 KV.put
  const reqIp = new Request("https://nav.403333.xyz/api/weather", { headers: { "cf-connecting-ip": "9.9.9.9" } });
  assert.equal(await rateLimited(env, reqIp, "rl:w", 1), false);
  assert.equal(await rateLimited(env, reqIp, "rl:w", 1), true);
  assert.equal(kvPutCount, 0);

  // 2. 未鉴权 /api/ws 拒绝 401
  const wsUnauth = await workerEntry.fetch(
    new Request("https://nav.403333.xyz/api/ws", { headers: { upgrade: "websocket" } }),
    env as Parameters<typeof workerEntry.fetch>[1],
  );
  assert.equal(wsUnauth.status, 401);

  // 3. ingest / putTodos / putConfig 触发对应实时广播事件
  const collectorTok = await signCollectorToken(env, { username: "admin", role: "admin", token_version: 1 });
  const adminJwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  await ingest(
    new Request("https://nav.403333.xyz/api/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${collectorTok}` },
      body: JSON.stringify({ ts: Date.now(), source: "router", devices: [{ id: "router", status: "online" }] }),
    }),
    env,
  );
  await putTodos(
    new Request("https://nav.403333.xyz/api/todos", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `nav_session=${adminJwt}` },
      body: JSON.stringify({ todos: [{ id: "t1", text: "测试", done: false, starred: true, ts: Date.now() }] }),
    }),
    env,
  );
  await putConfig(
    new Request("https://nav.403333.xyz/api/config", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `nav_session=${adminJwt}` },
      body: JSON.stringify({
        config: {
          version: 1,
          site: { title: "MyNav" },
          privacy: { publicNav: true },
          monitor: { thresholds: {} },
          search: { engines: [{ id: "g", name: "Google", url: "https://google.com?q=%s" }], default: "g" },
          groups: [],
        },
      }),
    }),
    env,
  );

  assert.deepEqual(
    broadcasts.map((b) => b.type),
    ["snapshot", "todos:updated", "config:updated"],
  );
});

test("worker entry exports NavHub and whitelists wss: in CSP", () => {
  const entrySrc = fs.readFileSync(path.resolve("worker/entry.ts"), "utf8");
  assert.match(entrySrc, /export\s*\{\s*NavHub\s*\}\s*from\s*["']\.\/hub["']/);
  assert.match(entrySrc, /connect-src[^"]*wss:/);
});
