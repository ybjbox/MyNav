/* Cloudflare Durable Object（SQLite 免费层）：WebSocket Hibernation 实时广播 + 一次性票据 + 零 KV 限速器 */
import { DurableObject } from "cloudflare:workers";
import { Env, getNavHub } from "./_shared";

export interface HubEvent {
  type: string;
  payload?: unknown;
}

export class NavHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS rate_limits (k TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)",
      );
      this.ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS ws_tickets (ticket TEXT PRIMARY KEY, username TEXT NOT NULL, exp INTEGER NOT NULL)",
      );
    });
    if (typeof WebSocketRequestResponsePair !== "undefined" && typeof this.ctx.setWebSocketAutoResponse === "function") {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    }
  }

  /** 基于 DO 内置 SQLite 的滑动窗口限速（替代频繁写 KV） */
  async checkRateLimit(key: string, max: number, windowMs = 900_000): Promise<boolean> {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM rate_limits WHERE reset_at <= ?", now);
    const existing = this.ctx.storage.sql
      .exec<{ count: number; reset_at: number }>("SELECT count, reset_at FROM rate_limits WHERE k = ?", key)
      .toArray()[0];

    if (existing) {
      if (existing.count >= max) return true;
      this.ctx.storage.sql.exec("UPDATE rate_limits SET count = count + 1 WHERE k = ?", key);
      return false;
    }

    this.ctx.storage.sql.exec(
      "INSERT INTO rate_limits (k, count, reset_at) VALUES (?, 1, ?)",
      key,
      now + Math.max(1000, windowMs),
    );
    return false;
  }

  /** 读取未过期的窗口计数（用于登录失败阈值判断，零 KV 写入） */
  async getCounter(key: string): Promise<number> {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM rate_limits WHERE reset_at <= ?", now);
    const existing = this.ctx.storage.sql
      .exec<{ count: number; reset_at: number }>("SELECT count, reset_at FROM rate_limits WHERE k = ?", key)
      .toArray()[0];
    return existing ? Number(existing.count) || 0 : 0;
  }

  /** 递增窗口计数并返回新值 */
  async incrementCounter(key: string, windowMs = 900_000): Promise<number> {
    const now = Date.now();
    const nextReset = now + Math.max(1000, windowMs);
    this.ctx.storage.sql.exec("DELETE FROM rate_limits WHERE reset_at <= ?", now);
    const existing = this.ctx.storage.sql
      .exec<{ count: number; reset_at: number }>("SELECT count, reset_at FROM rate_limits WHERE k = ?", key)
      .toArray()[0];
    if (existing) {
      const nextCount = (Number(existing.count) || 0) + 1;
      this.ctx.storage.sql.exec("UPDATE rate_limits SET count = count + 1, reset_at = ? WHERE k = ?", nextReset, key);
      return nextCount;
    }
    this.ctx.storage.sql.exec(
      "INSERT INTO rate_limits (k, count, reset_at) VALUES (?, 1, ?)",
      key,
      nextReset,
    );
    return 1;
  }

  /** 登录成功后清空对应 IP 的失败计数 */
  async clearCounter(key: string): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM rate_limits WHERE k = ?", key);
  }

  /** 为 MV3 扩展端签发 60 秒一次性 WS 握手票据，避免把长效 JWT 暴露在 URL 参数中 */
  async issueWsTicket(username: string, ttlMs = 60_000): Promise<string> {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM ws_tickets WHERE exp <= ?", now);
    const ticket = crypto.randomUUID().replace(/-/g, "");
    this.ctx.storage.sql.exec(
      "INSERT INTO ws_tickets (ticket, username, exp) VALUES (?, ?, ?)",
      ticket,
      username || "admin",
      now + Math.max(5000, ttlMs),
    );
    return ticket;
  }

  /** 校验并立即作废一次性 WS 票据 */
  async consumeWsTicket(ticket: string): Promise<string | null> {
    const clean = ticket.trim();
    if (!clean) return null;
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM ws_tickets WHERE exp <= ?", now);
    const row = this.ctx.storage.sql
      .exec<{ username: string; exp: number }>("SELECT username, exp FROM ws_tickets WHERE ticket = ?", clean)
      .toArray()[0];
    this.ctx.storage.sql.exec("DELETE FROM ws_tickets WHERE ticket = ?", clean);
    if (!row || row.exp <= now) return null;
    return row.username;
  }

  /** 向所有已连接的客户端 WebSocket 广播实时事件 */
  async broadcast(event: HubEvent): Promise<number> {
    const raw = JSON.stringify(event);
    const sockets = this.ctx.getWebSockets();
    let delivered = 0;
    for (const ws of sockets) {
      try {
        ws.send(raw);
        delivered += 1;
      } catch {
        try {
          ws.close(1011, "send failed");
        } catch { /* ignore */ }
      }
    }
    return delivered;
  }

  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Upgrade Required", { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    try {
      server.send(JSON.stringify({ type: "hello", payload: { ts: Date.now() } }));
    } catch { /* ignore */ }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch { /* ignore */ }
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch { /* ignore */ }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, "socket error");
    } catch { /* ignore */ }
  }
}

/** 非阻塞广播通知：DO 未绑定或出错时静默降级，不影响主业务入库 */
export async function notifyNavHub(env: Env, event: HubEvent): Promise<void> {
  const hub = getNavHub(env);
  if (!hub) return;
  try {
    await hub.broadcast(event);
  } catch { /* ignore */ }
}
