import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { getNotes, putNotes, sanitizeNoteHtml } from "../worker/handlers.ts";
import { signSession } from "../worker/_shared.ts";

function createNotesMockEnv() {
  const kvMap = new Map<string, string>();
  const broadcasts: Array<{ type: string; payload?: Record<string, unknown> }> = [];

  const hubStub = {
    async broadcast(ev: { type: string; payload?: Record<string, unknown> }) {
      broadcasts.push(ev);
      return 1;
    },
  };

  const env = {
    JWT_SECRET: "test-notes-secret",
    NAV_HUB: {
      getByName: () => hubStub,
      idFromName: () => "hub-id",
      get: () => hubStub,
    },
    KV: {
      async get(key: string, type?: string) {
        const raw = kvMap.get(key);
        if (raw === undefined) return null;
        return type === "json" ? JSON.parse(raw) : raw;
      },
      async put(key: string, val: string) {
        kvMap.set(key, val);
      },
    },
    DB: {
      prepare() {
        const stmt = {
          bind() {
            return stmt;
          },
          async first<T>() {
            return { id: 1, username: "admin", role: "admin", token_version: 1 } as T;
          },
          async all<T>() {
            return { results: [] as T[] };
          },
          async run() {
            return { success: true };
          },
        };
        return stmt;
      },
      async exec() {
        return { count: 0, duration: 0 };
      },
    },
  } as unknown as Parameters<typeof getNotes>[1];

  return { env, kvMap, broadcasts };
}

test("getNotes and putNotes enforce auth, sanitize scripts, persist to KV, and broadcast via NavHub", async () => {
  const { env, kvMap, broadcasts } = createNotesMockEnv();
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  // 1. 未登录返回 401
  const unauthGet = await getNotes(new Request("https://nav.403333.xyz/api/notes"), env);
  assert.equal(unauthGet.status, 401);
  const unauthPut = await putNotes(
    new Request("https://nav.403333.xyz/api/notes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "<p>hello</p>" }),
    }),
    env,
  );
  assert.equal(unauthPut.status, 401);

  // 2. 初始空态返回空字符串与 updatedAt: null（供前端触发首次本地迁入）
  const initRes = await getNotes(
    new Request("https://nav.403333.xyz/api/notes", { headers: { cookie: `nav_session=${jwt}` } }),
    env,
  );
  assert.equal(initRes.status, 200);
  assert.deepEqual(await initRes.json(), { content: "", updatedAt: null });

  // 3. 参数校验：非字符串 / 超 128KB 拒绝
  const badType = await putNotes(
    new Request("https://nav.403333.xyz/api/notes", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
      body: JSON.stringify({ content: 12345 }),
    }),
    env,
  );
  assert.equal(badType.status, 400);

  const tooLong = await putNotes(
    new Request("https://nav.403333.xyz/api/notes", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
      body: JSON.stringify({ content: "a".repeat(128 * 1024 + 1) }),
    }),
    env,
  );
  assert.equal(tooLong.status, 400);

  // 4. 正常写入过滤 <script>、持久化到 KV 并通过 NavHub 内联广播
  const saveRes = await putNotes(
    new Request("https://nav.403333.xyz/api/notes", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
      body: JSON.stringify({ content: "<p>会议纪要</p><script>alert(1)</script>" }),
    }),
    env,
  );
  assert.equal(saveRes.status, 200);
  const saved = (await saveRes.json()) as { ok: boolean; content: string; updatedAt: number };
  assert.equal(saved.ok, true);
  assert.equal(saved.content, "<p>会议纪要</p>");
  assert.ok(saved.updatedAt > 0);
  assert.ok(kvMap.has("notes:data"));
  assert.equal(broadcasts.length, 1);
  assert.equal(broadcasts[0].type, "notes:updated");
  assert.equal(broadcasts[0].payload?.content, "<p>会议纪要</p>");

  // 5. 读取返回已持久化内容
  const getRes = await getNotes(
    new Request("https://nav.403333.xyz/api/notes", { headers: { cookie: `nav_session=${jwt}` } }),
    env,
  );
  const fetched = (await getRes.json()) as { content: string; updatedAt: number | null };
  assert.equal(fetched.content, "<p>会议纪要</p>");
  assert.equal(fetched.updatedAt, saved.updatedAt);

  // 6. 大于 32KB 的长便签：KV 正常写入，WS 仅广播 updatedAt 通知对端拉取
  const largeHtml = `<p>${"x".repeat(35 * 1024)}</p>`;
  const largeRes = await putNotes(
    new Request("https://nav.403333.xyz/api/notes", {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
      body: JSON.stringify({ content: largeHtml }),
    }),
    env,
  );
  assert.equal(largeRes.status, 200);
  assert.equal(broadcasts.length, 2);
  assert.equal(broadcasts[1].type, "notes:updated");
  assert.equal(broadcasts[1].payload?.content, undefined);
  assert.ok(Number(broadcasts[1].payload?.updatedAt) > 0);

  assert.equal(sanitizeNoteHtml("<p>ok</p><SCRIPT src=x>bad()</SCRIPT>"), "<p>ok</p>");
});

test("WidgetNotes, store, client, entry, and registry wire cloud notes sync end-to-end", () => {
  const entry = fs.readFileSync(path.resolve("worker/entry.ts"), "utf8");
  const client = fs.readFileSync(path.resolve("frontend/src/api/client.ts"), "utf8");
  const store = fs.readFileSync(path.resolve("frontend/src/state/store.tsx"), "utf8");
  const widget = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetNotes.tsx"), "utf8");
  const registry = fs.readFileSync(path.resolve("frontend/src/widgets/registry.tsx"), "utf8");

  assert.ok(entry.includes('"/api/notes": { GET: h.getNotes, PUT: h.putNotes }'));
  assert.ok(client.includes("getNotes:") && client.includes("putNotes:"));
  assert.ok(store.includes('"notes:updated"') && store.includes('"nav:notes-updated"'));
  assert.ok(widget.includes("NOTES_SYNC_DEBOUNCE_MS") && widget.includes("nav:notes-updated") && widget.includes("visibilitychange"));
  assert.ok(registry.includes("云端同步 / 本机存储"));
});
