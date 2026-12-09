/* Durable Object WebSocket 实时订阅客户端（心跳保活 + 指数退避重连 + MV3 票据握手） */
import { api, isExtensionRuntime, wsApiUrl } from "../api/client";

export interface RealtimeEvent {
  type: string;
  payload?: unknown;
}

export function connectRealtime(opts: {
  onEvent: (ev: RealtimeEvent) => void;
  onStatusChange?: (connected: boolean) => void;
}): { dispose: () => void } {
  let disposed = false;
  let ws: WebSocket | null = null;
  let pingTimer: number | null = null;
  let retryTimer: number | null = null;
  let retryAttempt = 0;

  const clearTimers = () => {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (disposed || retryTimer !== null) return;
    const delay = Math.min(30_000, 2000 * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 4);
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      void openSocket();
    }, delay);
  };

  const openSocket = async () => {
    if (disposed || typeof WebSocket === "undefined") return;
    clearTimers();
    let url = wsApiUrl("/api/ws");
    if (isExtensionRuntime()) {
      try {
        const { ticket } = await api.wsTicket();
        if (disposed) return;
        url = wsApiUrl(`/api/ws?ticket=${encodeURIComponent(ticket)}`);
      } catch {
        scheduleReconnect();
        return;
      }
    }
    if (disposed) return;

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.onopen = () => {
      if (disposed || ws !== socket) return;
      retryAttempt = 0;
      opts.onStatusChange?.(true);
      pingTimer = window.setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          try {
            socket.send("ping");
          } catch { /* ignore */ }
        }
      }, 28_000);
    };

    socket.onmessage = (ev) => {
      if (disposed || typeof ev.data !== "string" || ev.data === "pong") return;
      try {
        const parsed = JSON.parse(ev.data) as RealtimeEvent;
        if (parsed && typeof parsed.type === "string") {
          opts.onEvent(parsed);
        }
      } catch { /* ignore */ }
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch { /* ignore */ }
    };

    socket.onclose = () => {
      if (ws === socket) ws = null;
      clearTimers();
      opts.onStatusChange?.(false);
      if (!disposed) scheduleReconnect();
    };
  };

  const onOnline = () => {
    if (disposed) return;
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      retryAttempt = 0;
      void openSocket();
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
  }
  void openSocket();

  return {
    dispose() {
      disposed = true;
      clearTimers();
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
      }
      if (ws) {
        const cur = ws;
        ws = null;
        try {
          cur.close(1000, "client dispose");
        } catch { /* ignore */ }
      }
      opts.onStatusChange?.(false);
    },
  };
}
