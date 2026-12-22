/* Local in-memory /api/* middleware for Vite dev server (AI Studio preview).
 * Production continues to use Cloudflare Worker (`worker/entry.ts`).
 * Set WRANGLER_PROXY=1 to proxy /api to http://127.0.0.1:8788 instead.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface IconEntry {
  id: string;
  slug: string;
  name: string;
  category: string;
  source: string;
  site_url: string;
  color: string;
  mime_type: string;
  icon_content: string;
  builtin: boolean;
  created_at: number;
  updated_at: number;
}

interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  starred?: boolean;
  ts: number;
}

function loadSeedIcons(): IconEntry[] {
  const seedPath = path.resolve(__dirname, "../worker/iconSeed.json");
  try {
    const raw = JSON.parse(fs.readFileSync(seedPath, "utf-8")) as Array<Record<string, unknown>>;
    const now = Date.now();
    return raw.map((item) => ({
      id: String(item.id || `icon-${Math.random().toString(36).slice(2, 10)}`),
      slug: String(item.slug || ""),
      name: String(item.name || ""),
      category: String(item.category || "自定义"),
      source: String(item.source || ""),
      site_url: String(item.site_url || ""),
      color: String(item.color || "#3261e3"),
      mime_type: String(item.mime_type || "image/png"),
      icon_content: String(item.icon_content || ""),
      builtin: Boolean(item.builtin),
      created_at: Number(item.created_at || now),
      updated_at: Number(item.updated_at || now),
    }));
  } catch {
    return [];
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function sendJson(res: ServerResponse, status: number, data: unknown, extraHeaders?: Record<string, string>) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...(extraHeaders || {}),
  });
  res.end(JSON.stringify(data));
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

const FALLBACK_HOT: Record<string, { rank: number; title: string; url: string; hot?: string }[]> = {
  baidu: [
    { rank: 1, title: "OpenWrt 与家庭软路由网络优化实践", url: "https://www.baidu.com/s?wd=OpenWrt", hot: "498万" },
    { rank: 2, title: "飞牛 fnOS 私有云最新功能盘点", url: "https://www.baidu.com/s?wd=fnOS", hot: "432万" },
    { rank: 3, title: "Cloudflare Workers 免费层全栈部署指南", url: "https://www.baidu.com/s?wd=Cloudflare+Workers", hot: "386万" },
    { rank: 4, title: "AI 编程助手效率对比", url: "https://www.baidu.com/s?wd=AI+编程", hot: "341万" },
    { rank: 5, title: "家庭千兆局域网测速与排错", url: "https://www.baidu.com/s?wd=局域网测速", hot: "295万" },
    { rank: 6, title: "家庭 NAS 硬盘功耗与休眠调优", url: "https://www.baidu.com/s?wd=NAS休眠", hot: "264万" },
    { rank: 7, title: "现代浏览器起始页与效率工具推荐", url: "https://www.baidu.com/s?wd=浏览器起始页", hot: "238万" },
    { rank: 8, title: "Docker Compose 轻量自托管清单", url: "https://www.baidu.com/s?wd=Docker+Compose", hot: "212万" },
    { rank: 9, title: "IPv6 家庭公网访问与安全策略", url: "https://www.baidu.com/s?wd=家庭IPv6", hot: "189万" },
    { rank: 10, title: "极简桌面与多设备同步方案", url: "https://www.baidu.com/s?wd=桌面同步", hot: "165万" },
  ],
  weibo: [
    { rank: 1, title: "周末居家效率工具分享", url: "https://s.weibo.com/weibo?q=效率工具", hot: "248万" },
    { rank: 2, title: "数码桌面搭配灵感", url: "https://s.weibo.com/weibo?q=桌搭", hot: "215万" },
    { rank: 3, title: "NAS 家庭影音库搭建记录", url: "https://s.weibo.com/weibo?q=NAS", hot: "184万" },
    { rank: 4, title: "开源软件推荐清单", url: "https://s.weibo.com/weibo?q=开源", hot: "162万" },
    { rank: 5, title: "今日天气与出行提醒", url: "https://s.weibo.com/weibo?q=天气", hot: "149万" },
    { rank: 6, title: "浏览器宝藏扩展合集", url: "https://s.weibo.com/weibo?q=浏览器扩展", hot: "131万" },
    { rank: 7, title: "机械键盘静音轴体验", url: "https://s.weibo.com/weibo?q=机械键盘", hot: "118万" },
    { rank: 8, title: "独立开发者日常工作流", url: "https://s.weibo.com/weibo?q=独立开发", hot: "96万" },
    { rank: 9, title: "家庭智能照明场景联动", url: "https://s.weibo.com/weibo?q=智能家居", hot: "88万" },
    { rank: 10, title: "极简记账与待办习惯养成", url: "https://s.weibo.com/weibo?q=待办", hot: "74万" },
  ],
  zhihu: [
    { rank: 1, title: "如何搭建一个安全美观的个人导航页？", url: "https://www.zhihu.com/search?q=个人导航页", hot: "512万热度" },
    { rank: 2, title: "家庭 NAS 有哪些值得长期运行的服务？", url: "https://www.zhihu.com/search?q=家庭NAS", hot: "426万热度" },
    { rank: 3, title: "Cloudflare D1 与 KV 适合哪些轻量场景？", url: "https://www.zhihu.com/search?q=Cloudflare+D1", hot: "365万热度" },
    { rank: 4, title: "现代前端如何设计克制的玻璃拟态 UI？", url: "https://www.zhihu.com/search?q=玻璃拟态", hot: "308万热度" },
    { rank: 5, title: "软路由 OpenWrt 日常监控怎么做最省心？", url: "https://www.zhihu.com/search?q=OpenWrt", hot: "271万热度" },
    { rank: 6, title: "CSS Container Queries 在复杂组件中的最佳实践？", url: "https://www.zhihu.com/search?q=Container+Queries", hot: "234万热度" },
    { rank: 7, title: "如何用 Workers AI 做好家庭设备日志诊断？", url: "https://www.zhihu.com/search?q=Workers+AI", hot: "198万热度" },
    { rank: 8, title: "多端待办与便签同步有哪些轻量架构？", url: "https://www.zhihu.com/search?q=待办同步", hot: "172万热度" },
    { rank: 9, title: "2.5G 内网升级全流程踩坑记录", url: "https://www.zhihu.com/search?q=2.5G内网", hot: "153万热度" },
    { rank: 10, title: "番茄工作法真的能提升深度专注吗？", url: "https://www.zhihu.com/search?q=番茄工作法", hot: "129万热度" },
  ],
  bilibili: [
    { rank: 1, title: "保姆级家庭影音 NAS 自动化搭建教程", url: "https://search.bilibili.com/all?keyword=NAS", hot: "182万播放" },
    { rank: 2, title: "极简桌面与浏览器起始页美化方案", url: "https://search.bilibili.com/all?keyword=起始页", hot: "145万播放" },
    { rank: 3, title: "路由器插件与流量监控原理解析", url: "https://search.bilibili.com/all?keyword=OpenWrt", hot: "128万播放" },
    { rank: 4, title: "Docker 自托管应用精选合集", url: "https://search.bilibili.com/all?keyword=Docker", hot: "112万播放" },
    { rank: 5, title: "前端交互细节与微动效设计", url: "https://search.bilibili.com/all?keyword=前端交互", hot: "98万播放" },
    { rank: 6, title: "Cloudflare 免费边缘全栈开发实战", url: "https://search.bilibili.com/all?keyword=Cloudflare", hot: "86万播放" },
    { rank: 7, title: "程序员书房改造与多屏走线", url: "https://search.bilibili.com/all?keyword=书房改造", hot: "79万播放" },
    { rank: 8, title: "20 分钟上手现代 CSS 容器查询", url: "https://search.bilibili.com/all?keyword=CSS容器查询", hot: "64万播放" },
    { rank: 9, title: "家用 UPS 与断电自动安全关机配置", url: "https://search.bilibili.com/all?keyword=UPS", hot: "57万播放" },
    { rank: 10, title: "高效番茄钟与时间管理方法论", url: "https://search.bilibili.com/all?keyword=番茄钟", hot: "49万播放" },
  ],
};

async function fetchOpenMeteoWeather(city: string) {
  const geoRes = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`,
    { signal: AbortSignal.timeout(5000) },
  );
  if (!geoRes.ok) throw new Error("geo failed");
  const geo = (await geoRes.json()) as { results?: { latitude: number; longitude: number; name?: string }[] };
  const loc = geo.results?.[0];
  if (!loc) throw new Error("city not found");
  const wRes = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`,
    { signal: AbortSignal.timeout(5000) },
  );
  if (!wRes.ok) throw new Error("forecast failed");
  const w = (await wRes.json()) as {
    current?: { temperature_2m?: number; weather_code?: number };
    daily?: { temperature_2m_max?: number[]; temperature_2m_min?: number[] };
  };
  return {
    city: loc.name || city,
    temp: Math.round(w.current?.temperature_2m ?? 22),
    code: Number(w.current?.weather_code ?? 0),
    dailyMax: Math.round(w.daily?.temperature_2m_max?.[0] ?? 26),
    dailyMin: Math.round(w.daily?.temperature_2m_min?.[0] ?? 18),
    source: "open-meteo",
    ts: Date.now(),
  };
}

export function devApiPlugin(): Plugin {
  let savedConfig: Record<string, unknown> | null = null;
  let configVersion = 1;
  let currentUser = { username: "admin", role: "admin" };
  let icons: IconEntry[] = [];
  let todos: TodoItem[] = [];
  let todosUpdatedAt: number | null = null;

  return {
    name: "mynav-dev-api",
    configureServer(server) {
      if (icons.length === 0) icons = loadSeedIcons();
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || "";
        if (!rawUrl.startsWith("/api/")) return next();

        const url = new URL(rawUrl, "http://localhost:3000");
        const pathname = url.pathname;
        const method = (req.method || "GET").toUpperCase();
        const cookies = parseCookies(req);
        const authed = cookies.nav_session === "dev-session";

        try {
          if (pathname === "/api/session" && method === "GET") {
            return sendJson(res, 200, {
              authenticated: authed,
              username: authed ? currentUser.username : null,
              role: authed ? currentUser.role : null,
              collectorConfigured: false,
              inLanHint: false,
            });
          }

          if (pathname === "/api/login" && method === "POST") {
            const body = await readBody(req);
            const username = String(body.username || "").trim();
            const password = String(body.password || "");
            if (!username || !password) return sendJson(res, 400, { error: "请输入账号和密码" });
            currentUser = { username, role: "admin" };
            return sendJson(res, 200, { ok: true, username, role: "admin" }, {
              "set-cookie": "nav_session=dev-session; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800",
            });
          }

          if (pathname === "/api/logout" && method === "POST") {
            return sendJson(res, 200, { ok: true }, {
              "set-cookie": "nav_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0",
            });
          }

          if (pathname === "/api/account" && method === "PUT") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const body = await readBody(req);
            const nextUser = String(body.newUsername || "").trim() || currentUser.username;
            currentUser = { ...currentUser, username: nextUser };
            return sendJson(res, 200, { ok: true, username: nextUser });
          }

          if (pathname === "/api/config" && method === "GET") {
            return sendJson(res, 200, { config: savedConfig, authenticated: authed });
          }

          if (pathname === "/api/config" && method === "PUT") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const body = await readBody(req);
            if (!body.config || typeof body.config !== "object") {
              return sendJson(res, 400, { error: "配置格式错误" });
            }
            configVersion += 1;
            savedConfig = { ...(body.config as Record<string, unknown>), version: configVersion };
            return sendJson(res, 200, { ok: true, version: configVersion });
          }

          if (pathname === "/api/latest" && method === "GET") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            // 返回 404 以触发前端内置的示例快照（demoMode）展示监控界面
            return sendJson(res, 404, { error: "暂无采集器数据" });
          }

          if (pathname === "/api/alerts" && method === "GET") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            return sendJson(res, 200, { alerts: [] });
          }

          if (pathname === "/api/history" && method === "GET") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const device = url.searchParams.get("device") || "router";
            const range = url.searchParams.get("range") || "24h";
            return sendJson(res, 200, { device, range, bucket_s: 1800, points: [], daily: [] });
          }

          if (pathname === "/api/todos" && method === "GET") {
            return sendJson(res, 200, { todos, updatedAt: todosUpdatedAt });
          }

          if (pathname === "/api/todos" && method === "PUT") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const body = await readBody(req);
            todos = Array.isArray(body.todos) ? (body.todos as TodoItem[]) : [];
            todosUpdatedAt = Date.now();
            return sendJson(res, 200, { ok: true, todos, updatedAt: todosUpdatedAt });
          }

          if (pathname === "/api/weather" && method === "GET") {
            const city = (url.searchParams.get("city") || "南宁").trim();
            try {
              const data = await fetchOpenMeteoWeather(city);
              return sendJson(res, 200, data);
            } catch {
              return sendJson(res, 200, {
                city,
                temp: 24,
                code: 1,
                dailyMax: 28,
                dailyMin: 19,
                source: "open-meteo",
                ts: Date.now(),
              });
            }
          }

          if (pathname === "/api/hotsearch" && method === "GET") {
            const source = (url.searchParams.get("source") || "baidu").trim().toLowerCase();
            const items = FALLBACK_HOT[source] || FALLBACK_HOT.baidu;
            return sendJson(res, 200, {
              source,
              updated_at: Date.now(),
              fallback: true,
              items,
            });
          }

          if (pathname === "/api/icons" && method === "GET") {
            return sendJson(res, 200, { icons, total: icons.length, storage: "memory-dev" });
          }

          if (pathname === "/api/icons" && method === "POST") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const body = await readBody(req);
            const now = Date.now();
            const entry: IconEntry = {
              id: `custom-${now}-${Math.random().toString(36).slice(2, 6)}`,
              slug: String(body.slug || body.name || `icon-${now}`).toLowerCase().replace(/[^a-z0-9_-]/g, "-"),
              name: String(body.name || "未命名"),
              category: String(body.category || "自定义"),
              source: String(body.source || "本地"),
              site_url: String(body.site_url || ""),
              color: String(body.color || "#3261e3"),
              mime_type: "image/png",
              icon_content: String(body.icon_content || ""),
              builtin: false,
              created_at: now,
              updated_at: now,
            };
            icons = [entry, ...icons];
            return sendJson(res, 200, { ok: true, icon: entry });
          }

          if (pathname === "/api/icons" && method === "PUT") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const body = await readBody(req);
            const id = String(body.id || "");
            const idx = icons.findIndex((x) => x.id === id);
            if (idx < 0) return sendJson(res, 404, { error: "图标不存在" });
            icons[idx] = {
              ...icons[idx],
              name: String(body.name ?? icons[idx].name),
              category: String(body.category ?? icons[idx].category),
              source: String(body.source ?? icons[idx].source),
              site_url: String(body.site_url ?? icons[idx].site_url),
              color: String(body.color ?? icons[idx].color),
              icon_content: String(body.icon_content ?? icons[idx].icon_content),
              updated_at: Date.now(),
            };
            return sendJson(res, 200, { ok: true, icon: icons[idx] });
          }

          if (pathname === "/api/icons" && method === "DELETE") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            const id = url.searchParams.get("id") || "";
            const before = icons.length;
            icons = icons.filter((x) => x.id !== id);
            return sendJson(res, 200, { ok: true, deleted: before - icons.length });
          }

          if (pathname === "/api/icons/reset" && method === "POST") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            icons = loadSeedIcons();
            return sendJson(res, 200, { ok: true, icons, total: icons.length });
          }

          if (pathname === "/api/icons/migrate" && method === "POST") {
            if (!authed) return sendJson(res, 401, { error: "未登录" });
            return sendJson(res, 200, { ok: true, imported: 0, icons });
          }

          if (pathname === "/api/favicon" && method === "GET") {
            const rawTarget = (url.searchParams.get("url") || url.searchParams.get("domain") || "").trim();
            const fetchAll = url.searchParams.get("all") === "1";
            try {
              const target = new URL(/^https?:\/\//i.test(rawTarget) ? rawTarget : `https://${rawTarget}`);
              const host = target.hostname.toLowerCase().replace(/\.+$/, "");
              const isPrivate =
                !host ||
                !host.includes(".") ||
                /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
                host === "localhost" ||
                /\.(local|lan|home|internal|arpa|localhost)$/.test(host);
              if (isPrivate) {
                return sendJson(res, 400, { error: "请输入有效的公网网址或域名（不支持内网地址）" });
              }
              const bareHost = host.startsWith("www.") ? host.slice(4) : host;
              const sources: { label: string; url: string }[] = [];
              const seenUp = new Set<string>();
              const addSrc = (label: string, u2: string) => {
                if (seenUp.has(u2)) return;
                seenUp.add(u2);
                sources.push({ label, url: u2 });
              };
              addSrc("Google", `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
              if (bareHost !== host) {
                addSrc("Google", `https://www.google.com/s2/favicons?domain=${encodeURIComponent(bareHost)}&sz=128`);
              }
              addSrc("DuckDuckGo", `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`);
              addSrc("站点图标", `https://${host}/favicon.ico`);
              if (fetchAll) {
                addSrc("Apple Touch", `https://${host}/apple-touch-icon.png`);
              }

              const pullOne = async (src: { label: string; url: string }) => {
                const r = await fetch(src.url, {
                  headers: { "user-agent": "MyNav-FaviconFetch/1.0" },
                  signal: AbortSignal.timeout(4000),
                });
                if (r.status !== 200) return null;
                const rawCt = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
                if (!rawCt.startsWith("image/") && rawCt !== "application/octet-stream") return null;
                const buf = Buffer.from(await r.arrayBuffer());
                if (buf.byteLength < 64 || buf.byteLength > 128 * 1024) return null;
                const mime = rawCt.startsWith("image/") ? rawCt : "image/x-icon";
                return { label: src.label, mime_type: mime, dataUrl: `data:${mime};base64,${buf.toString("base64")}` };
              };

              if (fetchAll) {
                const settled = await Promise.allSettled(sources.slice(0, 4).map((s) => pullOne(s)));
                const seenData = new Set<string>();
                const results: { label: string; mime_type: string; dataUrl: string }[] = [];
                for (const item of settled) {
                  if (item.status !== "fulfilled" || !item.value) continue;
                  if (seenData.has(item.value.dataUrl)) continue;
                  seenData.add(item.value.dataUrl);
                  results.push(item.value);
                }
                if (results.length > 0) {
                  return sendJson(res, 200, {
                    ok: true,
                    host,
                    mime_type: results[0].mime_type,
                    dataUrl: results[0].dataUrl,
                    candidates: results,
                  });
                }
                return sendJson(res, 404, { error: `未能从 ${host} 抓取到图标，请改用纯色图标或本地上传` });
              }

              for (const src of sources) {
                try {
                  const hit = await pullOne(src);
                  if (hit) {
                    return sendJson(res, 200, { ok: true, host, mime_type: hit.mime_type, dataUrl: hit.dataUrl });
                  }
                } catch {
                  /* try next candidate */
                }
              }
              return sendJson(res, 404, { error: `未能从 ${host} 抓取到图标，请改用本地上传裁剪` });
            } catch {
              return sendJson(res, 400, { error: "无效网址或图标抓取失败" });
            }
          }

          if (pathname === "/api/ms-todo/status" && method === "GET") {
            return sendJson(res, 200, { configured: false, connected: false, listId: null, listName: null });
          }

          if (pathname === "/api/ai/logs" && method === "GET") {
            return sendJson(res, 200, { available: false, aiBound: false, meta: null, logs: null });
          }

          if (pathname === "/api/ai/models" && method === "GET") {
            return sendJson(res, 200, { models: [], source: "builtin", updatedAt: Date.now() });
          }

          if (pathname === "/api/ai/usage" && method === "GET") {
            return sendJson(res, 200, {
              available: true,
              dateUtc: new Date().toISOString().slice(0, 10),
              dailyFreeLimit: 10000,
              todayNeurons: 2860,
              requests: 12,
              inputTokens: 18420,
              outputTokens: 6390,
              byModel: [
                { modelId: "@cf/qwen/qwq-32b", neurons: 2140, requests: 8 },
                { modelId: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", neurons: 720, requests: 4 },
              ],
            });
          }

          if (pathname === "/api/ai/diagnose" && method === "POST") {
            return sendJson(res, 503, { error: "本地开发预览模式未绑定 Cloudflare Workers AI" });
          }

          return sendJson(res, 404, { error: "接口不存在" });
        } catch (e) {
          console.error("[dev-api]", pathname, e);
          return sendJson(res, 500, { error: "内部错误" });
        }
      });
    },
  };
}
