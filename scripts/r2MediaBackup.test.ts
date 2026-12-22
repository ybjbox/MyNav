import test from "node:test";
import assert from "node:assert/strict";
import {
  createBackupHandler,
  createR2Backup,
  deleteBackupHandler,
  deleteMedia,
  isValidPublicMediaKey,
  listBackups,
  listMedia,
  restoreBackupHandler,
  serveMedia,
  sniffImageType,
  uploadMedia,
} from "../worker/media.ts";
import { signSession } from "../worker/_shared.ts";
import { isCustomWallpaperUrl, wallpaperImage } from "../frontend/src/lib/wallpapers.ts";

interface StoredR2Obj {
  bytes: Uint8Array;
  httpMetadata?: { contentType?: string; cacheControl?: string };
  uploaded: Date;
  etag: string;
}

function createR2MockEnv() {
  const r2Map = new Map<string, StoredR2Obj>();
  const kvMap = new Map<string, string>();
  kvMap.set(
    "config",
    JSON.stringify({
      version: 5,
      site: { title: "MyNav" },
      privacy: { publicNav: true },
      groups: [{ id: "g1", name: "常用", services: [] }],
    }),
  );
  kvMap.set(
    "todos:data",
    JSON.stringify({ todos: [{ id: "t1", text: "测试待办", done: false, starred: true, ts: 1 }], updatedAt: 1 }),
  );
  kvMap.set(
    "notes:data",
    JSON.stringify({ content: "<p>云端便签测试</p>", updatedAt: 1 }),
  );

  const prepare = () => {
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
  };

  const env = {
    JWT_SECRET: "test-jwt-secret",
    DB: {
      prepare,
      async exec() {
        return { count: 0, duration: 0 };
      },
    },
    KV: {
      async get(key: string, type?: string) {
        const val = kvMap.get(key) ?? null;
        if (val && type === "json") return JSON.parse(val);
        return val;
      },
      async put(key: string, val: string) {
        kvMap.set(key, val);
      },
    },
    MEDIA: {
      async put(key: string, val: Uint8Array | string, opts?: { httpMetadata?: { contentType?: string; cacheControl?: string } }) {
        const bytes = typeof val === "string" ? new TextEncoder().encode(val) : new Uint8Array(val);
        const obj: StoredR2Obj = {
          bytes,
          httpMetadata: opts?.httpMetadata,
          uploaded: new Date(),
          etag: `etag-${key}-${bytes.byteLength}`,
        };
        r2Map.set(key, obj);
        return { key, size: bytes.byteLength, etag: obj.etag };
      },
      async get(key: string) {
        const o = r2Map.get(key);
        if (!o) return null;
        return {
          key,
          size: o.bytes.byteLength,
          etag: o.etag,
          httpEtag: `"${o.etag}"`,
          httpMetadata: o.httpMetadata,
          uploaded: o.uploaded,
          async arrayBuffer() {
            return o.bytes.buffer.slice(o.bytes.byteOffset, o.bytes.byteOffset + o.bytes.byteLength);
          },
          async text() {
            return new TextDecoder().decode(o.bytes);
          },
        };
      },
      async delete(key: string | string[]) {
        const keys = Array.isArray(key) ? key : [key];
        for (const k of keys) r2Map.delete(k);
      },
      async list(opts?: { prefix?: string; limit?: number }) {
        const prefix = opts?.prefix || "";
        const objects = [...r2Map.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .slice(0, opts?.limit || 100)
          .map(([k, o]) => ({
            key: k,
            size: o.bytes.byteLength,
            uploaded: o.uploaded,
            httpMetadata: o.httpMetadata,
          }));
        return { objects, truncated: false };
      },
    },
  };

  return { env: env as unknown as Parameters<typeof uploadMedia>[1], r2Map, kvMap };
}

test("sniffImageType detects PNG/JPEG/WebP/GIF/AVIF and rejects SVG/HTML; public key validator blocks backups", () => {
  assert.deepEqual(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), {
    mime: "image/png",
    ext: "png",
  });
  assert.deepEqual(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), {
    mime: "image/jpeg",
    ext: "jpg",
  });
  assert.deepEqual(
    sniffImageType(new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBP")),
    { mime: "image/webp", ext: "webp" },
  );
  assert.deepEqual(sniffImageType(new TextEncoder().encode("GIF89a......")), { mime: "image/gif", ext: "gif" });
  assert.deepEqual(sniffImageType(new TextEncoder().encode("\x00\x00\x00\x1cftypavif")), { mime: "image/avif", ext: "avif" });

  assert.equal(sniffImageType(new TextEncoder().encode("<svg onload=alert(1)></svg>")), null);
  assert.equal(sniffImageType(new TextEncoder().encode("<html>nope</html>")), null);

  assert.equal(isValidPublicMediaKey("wallpapers/123-abc.webp"), true);
  assert.equal(isValidPublicMediaKey("icons/a1.png"), true);
  assert.equal(isValidPublicMediaKey("notes/shot_1.jpg"), true);
  assert.equal(isValidPublicMediaKey("backups/auto-2026-12-10.json"), false);
  assert.equal(isValidPublicMediaKey("wallpapers/../backups/x.png"), false);
});

test("R2 uploadMedia, serveMedia, listMedia, and deleteMedia enforce auth, mime sniffing, and public isolation", async () => {
  const { env } = createR2MockEnv();
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

  // 1. 未登录禁止上传
  const fdUnauth = new FormData();
  fdUnauth.append("folder", "wallpapers");
  fdUnauth.append("file", new File([pngBytes], "wp.png", { type: "image/png" }));
  const unauthRes = await uploadMedia(
    new Request("https://nav.403333.xyz/api/media/upload", { method: "POST", body: fdUnauth }),
    env,
  );
  assert.equal(unauthRes.status, 401);

  // 2. SVG 拒绝上传
  const fdSvg = new FormData();
  fdSvg.append("folder", "icons");
  fdSvg.append("file", new File([new TextEncoder().encode("<svg></svg>")], "x.svg", { type: "image/svg+xml" }));
  const svgRes = await uploadMedia(
    new Request("https://nav.403333.xyz/api/media/upload", {
      method: "POST",
      headers: { cookie: `nav_session=${jwt}` },
      body: fdSvg,
    }),
    env,
  );
  assert.equal(svgRes.status, 400);

  // 3. 合法 PNG 上传成功并可公开读取、列表查看与删除
  const fdOk = new FormData();
  fdOk.append("folder", "wallpapers");
  fdOk.append("file", new File([pngBytes], "my-bg.png", { type: "image/png" }));
  const upRes = await uploadMedia(
    new Request("https://nav.403333.xyz/api/media/upload", {
      method: "POST",
      headers: { cookie: `nav_session=${jwt}` },
      body: fdOk,
    }),
    env,
  );
  assert.equal(upRes.status, 200);
  const upBody = (await upRes.json()) as { ok: boolean; key: string; url: string };
  assert.equal(upBody.ok, true);
  assert.ok(upBody.key.startsWith("wallpapers/"));
  assert.equal(upBody.url, `/api/media/${upBody.key}`);

  const getRes = await serveMedia(new Request(`https://nav.403333.xyz${upBody.url}`), env, upBody.key);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await getRes.arrayBuffer()), pngBytes);

  // ETag 304
  const etag = getRes.headers.get("etag") || "";
  const notMod = await serveMedia(
    new Request(`https://nav.403333.xyz${upBody.url}`, { headers: { "if-none-match": etag } }),
    env,
    upBody.key,
  );
  assert.equal(notMod.status, 304);

  // 公开端点绝对禁止访问 backups/
  const secretAttempt = await serveMedia(
    new Request("https://nav.403333.xyz/api/media/backups/auto-2026-12-10.json"),
    env,
    "backups/auto-2026-12-10.json",
  );
  assert.equal(secretAttempt.status, 404);

  const listRes = await listMedia(
    new Request("https://nav.403333.xyz/api/media/list?folder=wallpapers", { headers: { cookie: `nav_session=${jwt}` } }),
    env,
  );
  const listBody = (await listRes.json()) as { items: { key: string }[] };
  assert.equal(listBody.items.length, 1);

  const delRes = await deleteMedia(
    new Request(`https://nav.403333.xyz/api/media?key=${encodeURIComponent(upBody.key)}`, {
      method: "DELETE",
      headers: { cookie: `nav_session=${jwt}` },
    }),
    env,
  );
  assert.equal(delRes.status, 200);

  const afterDel = await serveMedia(new Request(`https://nav.403333.xyz${upBody.url}`), env, upBody.key);
  assert.equal(afterDel.status, 404);
});

test("R2 backup create, list, auto pruning, restore, and delete work end-to-end", async () => {
  const { env, r2Map, kvMap } = createR2MockEnv();
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  // 预置 32 份旧自动备份，触发自动清理超出 30 份的部分
  for (let i = 1; i <= 32; i += 1) {
    const day = String(i).padStart(2, "0");
    await env.MEDIA!.put(`backups/auto-2026-01-${day}.json`, "{}");
  }
  const autoRes = await createR2Backup(env, "auto");
  assert.equal(autoRes.ok, true);
  const autoCount = [...r2Map.keys()].filter((k) => k.startsWith("backups/auto-")).length;
  assert.equal(autoCount, 30);

  // 手动备份并修改 KV 后验证一键恢复
  const manualRes = await createBackupHandler(
    new Request("https://nav.403333.xyz/api/backups", { method: "POST", headers: { cookie: `nav_session=${jwt}` } }),
    env,
  );
  assert.equal(manualRes.status, 200);
  const manualBody = (await manualRes.json()) as { key: string };

  kvMap.set("config", JSON.stringify({ version: 6, site: { title: "Modified" }, groups: [] }));
  kvMap.set("todos:data", JSON.stringify({ todos: [] }));
  kvMap.set("notes:data", JSON.stringify({ content: "<p>已篡改</p>" }));

  const listRes = await listBackups(
    new Request("https://nav.403333.xyz/api/backups", { headers: { cookie: `nav_session=${jwt}` } }),
    env,
  );
  const listBody = (await listRes.json()) as { items: { key: string; trigger: string }[] };
  assert.ok(listBody.items.some((x) => x.key === manualBody.key && x.trigger === "manual"));

  const restoreRes = await restoreBackupHandler(
    new Request("https://nav.403333.xyz/api/backups/restore", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
      body: JSON.stringify({ key: manualBody.key }),
    }),
    env,
  );
  assert.equal(restoreRes.status, 200);
  const restoredCfg = JSON.parse(kvMap.get("config")!) as { site: { title: string } };
  assert.equal(restoredCfg.site.title, "MyNav");
  const restoredTodos = JSON.parse(kvMap.get("todos:data")!) as { todos: unknown[] };
  assert.equal(restoredTodos.todos.length, 1);
  const restoredNotes = JSON.parse(kvMap.get("notes:data")!) as { content: string };
  assert.equal(restoredNotes.content, "<p>云端便签测试</p>");

  const delRes = await deleteBackupHandler(
    new Request(`https://nav.403333.xyz/api/backups?key=${encodeURIComponent(manualBody.key)}`, {
      method: "DELETE",
      headers: { cookie: `nav_session=${jwt}` },
    }),
    env,
  );
  assert.equal(delRes.status, 200);
  assert.equal(r2Map.has(manualBody.key), false);
});

test("wallpaper helpers recognize /api/media/ R2 URLs", () => {
  assert.equal(isCustomWallpaperUrl("/api/media/wallpapers/123-abc.webp"), true);
  assert.equal(isCustomWallpaperUrl("meadow"), false);
  assert.equal(wallpaperImage("/api/media/wallpapers/123-abc.webp"), "url('/api/media/wallpapers/123-abc.webp')");
});
