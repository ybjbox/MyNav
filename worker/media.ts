/* Cloudflare R2 媒体图床（壁纸 / 图标 / 便签插图）与配置云端备份 */
import { Env, err, json, rateLimited, requireAdmin } from "./_shared";
import { notifyNavHub } from "./hub";

export type MediaFolder = "wallpapers" | "icons" | "notes";

const PUBLIC_FOLDERS = new Set<MediaFolder>(["wallpapers", "icons", "notes"]);
const MAX_SIZE_BY_FOLDER: Record<MediaFolder, number> = {
  wallpapers: 8 * 1024 * 1024,
  icons: 2 * 1024 * 1024,
  notes: 2 * 1024 * 1024,
};
const MAX_AUTO_BACKUPS = 30;
const PUBLIC_MEDIA_KEY_RE = /^(wallpapers|icons|notes)\/[a-z0-9][a-z0-9._-]{0,80}\.(png|jpg|webp|gif|avif)$/i;
const BACKUP_KEY_RE = /^backups\/[a-z0-9._-]+\.json$/i;

/** 基于文件头魔数嗅探安全栅格图片格式（禁止 SVG/HTML 以防存储型 XSS） */
export function sniffImageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { mime: "image/gif", ext: "gif" };
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  // AVIF: ....ftypavif / ....ftypavis
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) {
    return { mime: "image/avif", ext: "avif" };
  }
  return null;
}

export function isValidPublicMediaKey(key: string): boolean {
  const s = key.trim();
  if (!s || s.includes("..")) return false;
  return PUBLIC_MEDIA_KEY_RE.test(s);
}

function mediaEdgeReq(key: string): Request {
  return new Request(`https://edge-cache.mynav.internal/media/${encodeURIComponent(key)}`, { method: "GET" });
}

function getEdgeCache(): Cache | undefined {
  return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
}

/* ---------- 公开只读读取（wallpapers / icons / notes，拒绝 backups） ---------- */
export async function serveMedia(req: Request, env: Env, rawKey: string): Promise<Response> {
  const key = rawKey.replace(/^\/+/, "");
  if (!isValidPublicMediaKey(key)) return err(404, "资源不存在");
  if (!env.MEDIA) return err(503, "文件存储未启用，请检查服务端媒体存储空间绑定配置");

  const ifNoneMatch = req.headers.get("if-none-match");
  const cache = getEdgeCache();
  if (cache) {
    try {
      const hit = await cache.match(mediaEdgeReq(key));
      if (hit) {
        const hitTag = hit.headers.get("etag");
        if (ifNoneMatch && hitTag && ifNoneMatch === hitTag) {
          return new Response(null, { status: 304, headers: { etag: hitTag } });
        }
        return new Response(hit.body, hit);
      }
    } catch { /* 忽略缓存异常，继续回源 R2 */ }
  }

  const obj = await env.MEDIA.get(key);
  if (!obj) return err(404, "文件不存在");

  const etag = obj.httpEtag || (obj.etag ? `"${obj.etag}"` : "");
  if (ifNoneMatch && etag && ifNoneMatch === etag) {
    return new Response(null, { status: 304, headers: { etag } });
  }

  const headers = new Headers();
  headers.set("content-type", obj.httpMetadata?.contentType || "application/octet-stream");
  headers.set("cache-control", obj.httpMetadata?.cacheControl || "public, max-age=31536000, immutable");
  headers.set("x-content-type-options", "nosniff");
  if (etag) headers.set("etag", etag);

  const bytes = await obj.arrayBuffer();
  const res = new Response(bytes, { status: 200, headers });
  if (cache && bytes.byteLength <= 8 * 1024 * 1024) {
    try {
      await cache.put(mediaEdgeReq(key), res.clone());
    } catch { /* 忽略写入失败 */ }
  }
  return res;
}

/* ---------- 管理员上传图片至 R2 ---------- */
export async function uploadMedia(req: Request, env: Env): Promise<Response> {
  const { authed, username } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  if (!env.MEDIA) return err(503, "文件存储未启用，请检查服务端媒体存储空间绑定配置");
  if (await rateLimited(env, req, "rl:media-up", 60)) return err(429, "上传过于频繁，请稍后再试");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return err(400, "上传格式不支持，请通过文件选择器重新上传");
  }

  const folderRaw = String(form.get("folder") || "wallpapers").trim().toLowerCase() as MediaFolder;
  if (!PUBLIC_FOLDERS.has(folderRaw)) {
    return err(400, "不支持的存储目录");
  }

  const fileVal = form.get("file");
  if (!fileVal || typeof fileVal === "string" || typeof (fileVal as Blob).arrayBuffer !== "function") {
    return err(400, "缺少上传文件");
  }
  const file = fileVal as File;
  const maxBytes = MAX_SIZE_BY_FOLDER[folderRaw];
  if (file.size <= 0) return err(400, "文件为空");
  if (file.size > maxBytes) {
    return err(413, `文件超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    return err(413, `文件超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`);
  }
  const detected = sniffImageType(bytes);
  if (!detected) {
    return err(400, "仅支持 PNG / JPG / WebP / GIF / AVIF 图片");
  }

  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const key = `${folderRaw}/${Date.now()}-${rand}.${detected.ext}`;
  const safeName = String(file.name || `upload.${detected.ext}`).replace(/[^\w.\-\u4e00-\u9fa5]/g, "_").slice(0, 64);

  await env.MEDIA.put(key, bytes, {
    httpMetadata: {
      contentType: detected.mime,
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: {
      uploadedBy: username || "admin",
      originalName: safeName,
    },
  });

  return json({
    ok: true,
    key,
    url: `/api/media/${key}`,
    mime: detected.mime,
    size: bytes.byteLength,
  });
}

/* ---------- 管理员列出指定目录媒体 ---------- */
export async function listMedia(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  if (!env.MEDIA) return json({ available: false, items: [] });

  const url = new URL(req.url);
  const folderRaw = String(url.searchParams.get("folder") || "wallpapers").trim().toLowerCase() as MediaFolder;
  if (!PUBLIC_FOLDERS.has(folderRaw)) return err(400, "不支持的目录");

  const listed = await env.MEDIA.list({ prefix: `${folderRaw}/`, limit: 100 });
  const items = (listed.objects || [])
    .filter((o) => isValidPublicMediaKey(o.key))
    .map((o) => ({
      key: o.key,
      url: `/api/media/${o.key}`,
      size: o.size,
      uploaded: o.uploaded instanceof Date ? o.uploaded.getTime() : Number(o.uploaded || 0),
      contentType: o.httpMetadata?.contentType || "",
    }))
    .sort((a, b) => b.uploaded - a.uploaded);

  return json({ available: true, folder: folderRaw, items });
}

/* ---------- 管理员删除指定公开媒体 ---------- */
export async function deleteMedia(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  if (!env.MEDIA) return err(503, "文件存储未启用，请检查服务端媒体存储空间绑定配置");

  const key = (new URL(req.url).searchParams.get("key") || "").trim().replace(/^\/+/, "");
  if (!isValidPublicMediaKey(key)) return err(400, "文件标识无效，请刷新列表后重试");

  await env.MEDIA.delete(key);
  const cache = getEdgeCache();
  if (cache) {
    try {
      await cache.delete(mediaEdgeReq(key));
    } catch { /* ignore */ }
  }
  return json({ ok: true, key });
}

/* ---------- 私有云端备份（backups/*.json，仅管理员可访问） ---------- */
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatBackupStamp(nowMs: number): { dateStr: string; timeStr: string } {
  // 按东八区可读日期生成备份命名，便于管理员识别
  const cst = new Date(nowMs + 8 * 3600_000);
  const dateStr = `${cst.getUTCFullYear()}-${pad2(cst.getUTCMonth() + 1)}-${pad2(cst.getUTCDate())}`;
  const timeStr = `${pad2(cst.getUTCHours())}${pad2(cst.getUTCMinutes())}${pad2(cst.getUTCSeconds())}`;
  return { dateStr, timeStr };
}

export async function createR2Backup(
  env: Env,
  trigger: "auto" | "manual",
): Promise<{ ok: boolean; key?: string; size?: number; createdAt?: number; reason?: string }> {
  if (!env.MEDIA) return { ok: false, reason: "文件存储未启用，请检查服务端媒体存储空间绑定配置" };

  const now = Date.now();
  const [configRaw, todosRaw, notesRaw] = await Promise.all([
    env.KV.get("config").catch(() => null),
    env.KV.get<{ todos?: unknown[] }>("todos:data", "json").catch(() => null),
    env.KV.get<{ content?: string; updatedAt?: number }>("notes:data", "json").catch(() => null),
  ]);

  let config: Record<string, unknown> | null = null;
  if (configRaw) {
    try {
      config = JSON.parse(configRaw) as Record<string, unknown>;
    } catch {
      config = null;
    }
  }

  let customIcons: Record<string, unknown>[] = [];
  try {
    const res = await env.DB.prepare(
      "SELECT id, slug, name, category, source, site_url, color, mime_type, icon_content FROM icon_library WHERE builtin = 0",
    ).all<Record<string, unknown>>();
    customIcons = res.results || [];
  } catch {
    customIcons = [];
  }

  const snapshot = {
    schema: 1,
    trigger,
    createdAt: now,
    config,
    todos: Array.isArray(todosRaw?.todos) ? todosRaw.todos : [],
    notes: typeof notesRaw?.content === "string" ? notesRaw.content : "",
    customIcons,
  };
  const body = JSON.stringify(snapshot);
  const { dateStr, timeStr } = formatBackupStamp(now);
  const key = trigger === "auto" ? `backups/auto-${dateStr}.json` : `backups/manual-${dateStr}-${timeStr}.json`;

  await env.MEDIA.put(key, body, {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
    customMetadata: { trigger, createdAt: String(now) },
  });

  if (trigger === "auto") {
    try {
      const autoList = await env.MEDIA.list({ prefix: "backups/auto-", limit: 100 });
      const sorted = (autoList.objects || [])
        .map((o) => o.key)
        .filter((k) => BACKUP_KEY_RE.test(k))
        .sort();
      if (sorted.length > MAX_AUTO_BACKUPS) {
        const toDelete = sorted.slice(0, sorted.length - MAX_AUTO_BACKUPS);
        await Promise.all(toDelete.map((k) => env.MEDIA!.delete(k)));
      }
    } catch {
      /* 清理旧自动备份失败不影响本次备份成功 */
    }
  }

  return { ok: true, key, size: new TextEncoder().encode(body).byteLength, createdAt: now };
}

export async function listBackups(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  if (!env.MEDIA) return json({ available: false, items: [] });

  const listed = await env.MEDIA.list({ prefix: "backups/", limit: 100 });
  const items = (listed.objects || [])
    .filter((o) => BACKUP_KEY_RE.test(o.key))
    .map((o) => {
      const name = o.key.slice("backups/".length);
      return {
        key: o.key,
        name,
        size: o.size,
        uploaded: o.uploaded instanceof Date ? o.uploaded.getTime() : Number(o.uploaded || 0),
        trigger: name.startsWith("auto-") ? "auto" : "manual",
      };
    })
    .sort((a, b) => b.uploaded - a.uploaded || b.name.localeCompare(a.name));

  return json({ available: true, items });
}

export async function createBackupHandler(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  const res = await createR2Backup(env, "manual");
  if (!res.ok) return err(503, res.reason || "备份失败");
  return json(res);
}

export async function restoreBackupHandler(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  if (!env.MEDIA) return err(503, "文件存储未启用，请检查服务端媒体存储空间绑定配置");

  let body: { key?: string };
  try {
    body = (await req.json()) as { key?: string };
  } catch {
    return err(400, "请求格式错误");
  }
  const key = String(body.key || "").trim();
  if (!BACKUP_KEY_RE.test(key)) return err(400, "备份标识无效，请刷新备份列表后重试");

  const obj = await env.MEDIA.get(key);
  if (!obj) return err(404, "备份文件不存在");

  let snap: { config?: Record<string, unknown> | null; todos?: unknown[]; notes?: unknown };
  try {
    snap = JSON.parse(await obj.text()) as { config?: Record<string, unknown> | null; todos?: unknown[]; notes?: unknown };
  } catch {
    return err(400, "备份文件已损坏");
  }

  const cfg = snap?.config;
  if (!cfg || typeof cfg !== "object" || !cfg.site || !Array.isArray(cfg.groups)) {
    return err(400, "备份中不包含有效的站点配置");
  }

  const prevRaw = await env.KV.get("config");
  let prevVer = 0;
  try {
    if (prevRaw) prevVer = Number((JSON.parse(prevRaw) as { version?: number }).version || 0);
  } catch { /* ignore */ }
  const nextVer = Math.max(prevVer + 1, Number(cfg.version || 0) + 1, Date.now());
  await env.KV.put("config", JSON.stringify({ ...cfg, version: nextVer }));

  let restoredTodosCount = 0;
  if (Array.isArray(snap.todos)) {
    const todosUpdatedAt = Date.now();
    await env.KV.put("todos:data", JSON.stringify({ todos: snap.todos, updatedAt: todosUpdatedAt }));
    await notifyNavHub(env, { type: "todos:updated", payload: { todos: snap.todos, updatedAt: todosUpdatedAt } });
    restoredTodosCount = snap.todos.length;
  }
  let restoredNotes = false;
  if (typeof snap.notes === "string") {
    const notesUpdatedAt = Date.now();
    await env.KV.put("notes:data", JSON.stringify({ content: snap.notes, updatedAt: notesUpdatedAt }));
    await notifyNavHub(env, {
      type: "notes:updated",
      payload: snap.notes.length <= 32 * 1024 ? { content: snap.notes, updatedAt: notesUpdatedAt } : { updatedAt: notesUpdatedAt },
    });
    restoredNotes = true;
  }

  return json({ ok: true, key, version: nextVer, restoredTodosCount, restoredNotes });
}

export async function deleteBackupHandler(req: Request, env: Env): Promise<Response> {
  const { authed } = await requireAdmin(req, env);
  if (!authed) return err(401, "未登录");
  if (!env.MEDIA) return err(503, "文件存储未启用，请检查服务端媒体存储空间绑定配置");

  const key = (new URL(req.url).searchParams.get("key") || "").trim();
  if (!BACKUP_KEY_RE.test(key)) return err(400, "备份标识无效，请刷新备份列表后重试");

  await env.MEDIA.delete(key);
  return json({ ok: true, key });
}
