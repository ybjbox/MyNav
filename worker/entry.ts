/* NAV Worker 入口：API 路由 + 静态资产（安全头统一注入）+ Cron 定时任务 */
import { Env, err, getNavHub, isExtensionOrigin, json, rateLimited, requireAdmin } from "./_shared";
import * as h from "./handlers";
import * as msTodo from "./mstodo";
import * as ai from "./ai";
import * as icons from "./icons";
import * as webpush from "./webpush";
import * as media from "./media";
import { runScheduled, stalenessAlert, CRON_STALE, CRON_DAILY } from "./scheduled";
export { NavHub } from "./hub";

function withSecurityHeaders(res: Response): Response {
  const r = new Response(res.body, res);
  r.headers.set("x-frame-options", "DENY");
  r.headers.set("x-content-type-options", "nosniff");
  r.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  r.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  r.headers.set(
    "content-security-policy",
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' https://challenges.cloudflare.com; frame-src 'self' https://challenges.cloudflare.com; connect-src 'self' wss: https://challenges.cloudflare.com https://ipv4.gdt.qq.com https://myip.ipip.net; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  if (r.headers.get("content-type")?.includes("text/html")) {
    r.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  }
  return r;
}

function withExtensionCors(req: Request, res: Response): Response {
  const origin = req.headers.get("origin");
  if (!isExtensionOrigin(origin)) return res;
  const r = new Response(res.body, res);
  r.headers.set("access-control-allow-origin", origin!.trim());
  const curVary = r.headers.get("vary");
  if (!curVary) r.headers.set("vary", "Origin");
  else if (!curVary.toLowerCase().includes("origin")) r.headers.set("vary", `${curVary}, Origin`);
  return r;
}

const ROUTES: Record<string, Partial<Record<string, (req: Request, env: Env) => Promise<Response>>>> = {
  "/api/login": { POST: h.login },
  "/api/collector/login": { POST: h.collectorLogin },
  "/api/logout": { POST: (req) => h.logout(req) },
  "/api/session": { GET: h.session },
  "/api/network/verify": { POST: h.verifyNetwork },
  "/api/account": { PUT: h.updateAccount },
  "/api/config": { GET: h.getConfig, PUT: h.putConfig },
  "/api/collector-config": { GET: h.collectorConfig },
  "/api/ingest": { POST: h.ingest },
  "/api/latest": { GET: h.latest },
  "/api/history": { GET: h.history },
  "/api/alerts": { GET: h.alerts },
  "/api/todos": { GET: h.getTodos, PUT: h.putTodos },
  "/api/notes": { GET: h.getNotes, PUT: h.putNotes },
  // 管理员手动触发失联检测（与 Cron 相同逻辑；便于验证与即时告警）
  "/api/weather": { GET: async (req, env) => {
    const url = new URL(req.url);
    const auto = url.searchParams.get("auto") === "1";
    const rawCity = (url.searchParams.get("city") || "").trim();
    // 城市名白名单：中英文/数字/空格及 , . - ' （覆盖"南宁"/"New York"/"Springfield, IL"）。
    // 开启 auto=1 时优先用 Cloudflare request.cf 坐标直查，city 作为兜底可省略或按同样规则校验。
    if (!auto) {
      if (!rawCity || rawCity.length > 64 || !/^[\p{L}\p{N} ,.'\-]+$/u.test(rawCity)) return err(400, "城市参数不合法");
    } else if (rawCity && (rawCity.length > 64 || !/^[\p{L}\p{N} ,.'\-]+$/u.test(rawCity))) {
      return err(400, "城市参数不合法");
    }
    // 免费接口按 IP 限速 20 次/15 分钟；前端有 localStorage 缓存，正常用户几乎不会触顶。
    if (await rateLimited(env, req, "rl:weather", 20)) return err(429, "请求过于频繁，请稍后再试");
    return h.weather(env, rawCity || "南宁", { auto, req });
  } },
  "/api/hotsearch": { GET: async (req, env) => {
    const url = new URL(req.url);
    const source = (url.searchParams.get("source") || "baidu").trim().toLowerCase();
    if (!h.isHotsearchSource(source)) return err(400, "不支持的热搜源");
    if (await rateLimited(env, req, "rl:hotsearch", 30)) return err(429, "请求过于频繁，请稍后再试");
    return h.hotsearch(env, source);
  } },
  "/api/stale-check": { POST: async (req, env) => {
    const { authed } = await requireAdmin(req, env);
    if (!authed) return err(401, "未登录");
    await stalenessAlert(env);
    return json({ ok: true });
  } },
  "/api/ms-todo/status": { GET: msTodo.msTodoStatus },
  "/api/ms-todo/auth-url": { GET: msTodo.msTodoAuthUrl },
  "/api/ms-todo/callback": { GET: msTodo.msTodoCallback },
  "/api/ms-todo/disconnect": { POST: msTodo.msTodoDisconnect },
  "/api/ms-todo/lists": { GET: msTodo.msTodoLists },
  "/api/ms-todo/list": { POST: msTodo.msTodoSelectList },
  "/api/ms-todo/tasks": {
    GET: msTodo.msTodoTasks,
    POST: msTodo.msTodoCreateTask,
    PATCH: msTodo.msTodoUpdateTask,
    DELETE: msTodo.msTodoDeleteTask,
  },
  "/api/ai/logs": { GET: ai.getAiLogs },
  "/api/ai/models": { GET: ai.getAiModels },
  "/api/ai/custom-models": { POST: ai.fetchCustomAiModels },
  "/api/ai/usage": { GET: ai.getAiUsage },
  "/api/ai/diagnose": { POST: ai.aiDiagnose },
  "/api/icons": {
    GET: icons.listIcons,
    POST: icons.createIcon,
    PUT: icons.updateIcon,
    DELETE: icons.deleteIcon,
  },
  "/api/icons/reset": { POST: icons.resetIcons },
  "/api/icons/migrate": { POST: icons.migrateIcons },
  "/api/favicon": { GET: h.fetchFavicon },
  "/api/push/status": { GET: webpush.pushStatus },
  "/api/push/subscribe": { POST: webpush.pushSubscribe },
  "/api/push/unsubscribe": { POST: webpush.pushUnsubscribe },
  "/api/push/test": { POST: webpush.pushTest },
  "/api/media/upload": { POST: media.uploadMedia },
  "/api/media/list": { GET: media.listMedia },
  "/api/media": { DELETE: media.deleteMedia },
  "/api/backups": { GET: media.listBackups, POST: media.createBackupHandler, DELETE: media.deleteBackupHandler },
  "/api/backups/restore": { POST: media.restoreBackupHandler },
  "/api/ws-ticket": { POST: h.issueWsTicketHandler },
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      if (req.method === "GET" && url.pathname === "/api/ws") {
        const hub = getNavHub(env);
        if (!hub) return withExtensionCors(req, withSecurityHeaders(err(503, "实时通道未启用")));
        const ticket = (url.searchParams.get("ticket") || "").trim();
        const adminAuth = await requireAdmin(req, env);
        let allowed = adminAuth.authed;
        if (!allowed && ticket) {
          allowed = Boolean(await hub.consumeWsTicket(ticket));
        }
        if (!allowed) return withExtensionCors(req, withSecurityHeaders(err(401, "未登录")));
        if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
          return withExtensionCors(req, withSecurityHeaders(err(426, "需要 WebSocket 升级请求")));
        }
        return hub.fetch(req);
      }
      if (req.method === "OPTIONS" && isExtensionOrigin(req.headers.get("origin"))) {
        const preflight = new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
            "access-control-allow-headers": "content-type, authorization",
            "access-control-max-age": "86400",
          },
        });
        return withExtensionCors(req, withSecurityHeaders(preflight));
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/media/") && url.pathname !== "/api/media/list" && url.pathname !== "/api/media/upload") {
        let key = "";
        try {
          key = decodeURIComponent(url.pathname.slice("/api/media/".length));
        } catch {
          return withExtensionCors(req, withSecurityHeaders(err(400, "无效路径")));
        }
        return withExtensionCors(req, withSecurityHeaders(await media.serveMedia(req, env, key)));
      }
      const handler = ROUTES[url.pathname]?.[req.method];
      if (!handler) return withExtensionCors(req, withSecurityHeaders(err(404, "接口不存在")));
      try {
        const res = withExtensionCors(req, withSecurityHeaders(await handler(req, env)));
        if (!res.headers.has("cache-control")) {
          res.headers.set("cache-control", "no-store");
        }
        return res;
      } catch (e) {
        console.error("api error", url.pathname, e);
        return withExtensionCors(req, withSecurityHeaders(err(500, "内部错误")));
      }
    }
    // 静态资产（SPA 回退由 assets 配置处理）
    const asset = await env.ASSETS.fetch(req);
    const res = withSecurityHeaders(asset);
    if (url.pathname === "/sw.js") {
      res.headers.set("cache-control", "no-cache, no-store, must-revalidate");
      res.headers.set("service-worker-allowed", "/");
    } else if (url.pathname.startsWith("/assets/") && res.ok) {
      res.headers.set("cache-control", "public, max-age=31536000, immutable");
    } else if (url.pathname === "/" || url.pathname === "/index.html" || res.headers.get("content-type")?.includes("text/html")) {
      res.headers.set("cache-control", "no-store");
    }
    return res;
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (event.cron === CRON_STALE || event.cron === CRON_DAILY) {
      ctx.waitUntil(runScheduled(event, env));
    }
  },
} satisfies ExportedHandler<Env>;
