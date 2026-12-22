/* API 客户端：网页端请求同源；浏览器扩展端自动对接远端 API Base 与 Bearer 令牌 */

const EXT_TOKEN_KEY = "nav.extToken";
const API_BASE_KEY = "nav.apiBase";
const DEFAULT_EXT_API_BASE = "https://nav.403333.xyz";

function readBuildEnv(): Record<string, string | undefined> {
  try {
    return (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  } catch {
    return {};
  }
}

export function isExtensionRuntime(): boolean {
  if (typeof window !== "undefined" && /^(?:chrome-extension|moz-extension|safari-web-extension):$/i.test(window.location?.protocol || "")) {
    return true;
  }
  return readBuildEnv().VITE_EXT_BUILD === "1";
}

export function getApiBase(): string {
  if (!isExtensionRuntime()) return "";
  try {
    const custom = typeof localStorage !== "undefined" ? (localStorage.getItem(API_BASE_KEY) || "").trim() : "";
    if (/^https?:\/\//i.test(custom)) return custom.replace(/\/+$/, "");
  } catch { /* ignore */ }
  const configured = (readBuildEnv().VITE_API_BASE || DEFAULT_EXT_API_BASE).trim();
  return (/^https?:\/\//i.test(configured) ? configured : DEFAULT_EXT_API_BASE).replace(/\/+$/, "");
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBase()}${normalized}`;
}

export function wsApiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const base = getApiBase();
  if (base) {
    return `${base.replace(/^http(s?):/i, "ws$1:")}${normalized}`;
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin.replace(/^http(s?):/i, "ws$1:")}${normalized}`;
  }
  return normalized;
}

function getExtToken(): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(EXT_TOKEN_KEY) : null;
  } catch {
    return null;
  }
}

function setExtToken(token: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(EXT_TOKEN_KEY, token);
  } catch { /* ignore */ }
}

function clearExtToken(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(EXT_TOKEN_KEY);
  } catch { /* ignore */ }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const ext = isExtensionRuntime();
  const tok = ext ? getExtToken() : null;
  const baseHeaders: Record<string, string> = { "content-type": "application/json" };
  if (tok) baseHeaders.authorization = `Bearer ${tok}`;
  const res = await fetch(apiUrl(path), {
    credentials: ext ? "omit" : "same-origin",
    ...init,
    headers: { ...baseHeaders, ...(init?.headers || {}) },
  });
  if (res.status === 401 && ext) clearExtToken();
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((body as { error?: string }).error || `HTTP ${res.status}`) as Error & {
      status?: number;
      turnstileRequired?: boolean;
    };
    err.status = res.status;
    if ((body as { turnstileRequired?: unknown }).turnstileRequired === true) {
      err.turnstileRequired = true;
    }
    throw err;
  }
  return body as T;
}

export const api = {
  session: () =>
    req<{
      authenticated: boolean;
      username?: string | null;
      role?: string | null;
      collectorConfigured: boolean;
      inLanHint?: boolean;
      turnstileSiteKey?: string | null;
      turnstileRequired?: boolean;
    }>("/api/session"),
  verifyNetwork: (ip: string) =>
    req<{ inLan: boolean }>("/api/network/verify", { method: "POST", body: JSON.stringify({ ip }) }),
  getConfig: () => req<{ config: import("../types").NavConfig; authenticated: boolean }>("/api/config"),
  putConfig: (config: import("../types").NavConfig) =>
    req<{ ok: true; version: number }>("/api/config", { method: "PUT", body: JSON.stringify({ config }) }),
  login: async (username: string, password: string, turnstileToken?: string) => {
    const r = await req<{ ok: true; username: string; role: string; token?: string }>("/api/login", {
      method: "POST",
      body: JSON.stringify({
        username,
        password,
        ...(turnstileToken ? { "cf-turnstile-response": turnstileToken } : {}),
      }),
    });
    if (r.token && isExtensionRuntime()) setExtToken(r.token);
    return { ok: r.ok, username: r.username, role: r.role };
  },
  logout: async () => {
    try {
      return await req<{ ok: true }>("/api/logout", { method: "POST" });
    } finally {
      clearExtToken();
    }
  },
  updateAccount: (payload: { currentPassword: string; newUsername?: string; newPassword?: string }) =>
    req<{ ok: true; username: string }>("/api/account", { method: "PUT", body: JSON.stringify(payload) }),
  latest: () => req<import("../types").Snapshot & { stale?: boolean }>("/api/latest"),
  history: (device: string, range: string) =>
    req<import("../types").HistoryResp>(`/api/history?device=${encodeURIComponent(device)}&range=${encodeURIComponent(range)}`),
  alerts: () => req<{ alerts: import("../types").AlertItem[] }>("/api/alerts"),
  getTodos: () =>
    req<{ todos: { id: string; text: string; done: boolean; starred?: boolean; ts: number }[]; updatedAt: number | null }>("/api/todos"),
  putTodos: (todos: { id: string; text: string; done: boolean; starred?: boolean; ts: number }[]) =>
    req<{ ok: true; todos: { id: string; text: string; done: boolean; starred?: boolean; ts: number }[]; updatedAt: number }>("/api/todos", {
      method: "PUT",
      body: JSON.stringify({ todos }),
    }),
  getNotes: () => req<{ content: string; updatedAt: number | null }>("/api/notes"),
  putNotes: (content: string, opts?: { keepalive?: boolean }) => {
    const body = JSON.stringify({ content });
    return req<{ ok: true; content: string; updatedAt: number }>("/api/notes", {
      method: "PUT",
      body,
      ...(opts?.keepalive && body.length < 60_000 ? { keepalive: true } : {}),
    });
  },
  msTodoStatus: () =>
    req<{ configured: boolean; connected: boolean; listId: string | null; listName: string | null }>("/api/ms-todo/status"),
  msTodoAuthUrl: () => req<{ url: string; redirectUri: string }>("/api/ms-todo/auth-url"),
  msTodoDisconnect: () => req<{ ok: true }>("/api/ms-todo/disconnect", { method: "POST" }),
  msTodoLists: () =>
    req<{ lists: { id: string; displayName: string; wellknownListName?: string }[]; selectedListId: string | null }>("/api/ms-todo/lists"),
  msTodoSelectList: (listId: string, listName: string) =>
    req<{ ok: true; listId: string; listName: string }>("/api/ms-todo/list", {
      method: "POST",
      body: JSON.stringify({ listId, listName }),
    }),
  msTodoTasks: (listId?: string) =>
    req<{
      listId: string;
      listName: string;
      tasks: {
        id: string;
        title: string;
        status: "notStarted" | "inProgress" | "completed" | "waitingOnOthers" | "deferred";
        importance: "low" | "normal" | "high";
      }[];
    }>(`/api/ms-todo/tasks${listId ? `?listId=${encodeURIComponent(listId)}` : ""}`),
  msTodoCreateTask: (title: string, listId?: string) =>
    req<{ task: { id: string; title: string; status: "notStarted" | "completed"; importance: "normal" | "high" } }>("/api/ms-todo/tasks", {
      method: "POST",
      body: JSON.stringify({ title, listId }),
    }),
  msTodoUpdateTask: (patch: { id: string; listId?: string; status?: "completed" | "notStarted"; importance?: "high" | "normal"; title?: string }) =>
    req<{ task: { id: string; title: string; status: "notStarted" | "completed"; importance: "normal" | "high" } }>("/api/ms-todo/tasks", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  msTodoDeleteTask: (id: string, listId?: string) =>
    req<{ ok: true }>("/api/ms-todo/tasks", {
      method: "DELETE",
      body: JSON.stringify({ id, listId }),
    }),
  aiLogs: (opts?: boolean | { detail?: boolean; kind?: "openwrt" | "openclash" | "nas"; days?: 1 | 3 | 7; limit?: number; onlyWarn?: boolean }) => {
    const o = typeof opts === "boolean" ? { detail: opts } : opts || {};
    const qs = new URLSearchParams();
    if (o.detail) qs.set("detail", "1");
    if (o.kind) qs.set("kind", o.kind);
    if (o.days) qs.set("days", String(o.days));
    if (o.limit) qs.set("limit", String(o.limit));
    if (o.onlyWarn) qs.set("onlyWarn", "1");
    const q = qs.toString();
    return req<{
      available: boolean;
      aiBound: boolean;
      aiProvider?: "cloudflare" | "openai-compatible";
      aiConfigured?: boolean;
      meta: {
        updated_at: number;
        oldest_at?: number;
        retentionHours?: number;
        retentionDays?: number;
        source: string;
        counts: { openwrt: number; openclash: number; nas: number };
        counts7d?: { openwrt: number; openclash: number; nas: number };
      } | null;
      logs?: { updated_at: number; oldest_at?: number; retentionHours?: number; retentionDays?: number; days?: number; source: string; openwrt: string[]; openclash: string[]; nas?: string[] } | null;
    }>(`/api/ai/logs${q ? `?${q}` : ""}`);
  },
  aiModels: (refresh = false) =>
    req<{
      models: {
        id: string;
        name: string;
        description?: string;
        contextWindow?: number;
        inputUsdPerM?: number;
        outputUsdPerM?: number;
        cachedUsdPerM?: number;
        inputNeuronsPer1K?: number;
        outputNeuronsPer1K?: number;
        costMultiplier?: number;
        paidOnly?: boolean;
        reasoning?: boolean;
      }[];
      source: "online" | "builtin";
      updatedAt: number;
    }>(`/api/ai/models${refresh ? "?refresh=1" : ""}`),
  aiCustomModels: (payload?: { baseUrl?: string; apiKey?: string; model?: string; appendV1?: boolean }) =>
    req<{
      ok: true;
      models: { id: string; name: string }[];
      endpoint: string;
      testedByPing?: boolean;
    }>("/api/ai/custom-models", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  aiUsage: (refresh = false) =>
    req<{
      available: boolean;
      reason?: string;
      dateUtc?: string;
      dailyFreeLimit?: number;
      todayNeurons?: number;
      remainingNeurons?: number;
      requests?: number;
      inputTokens?: number;
      outputTokens?: number;
      byModel?: { modelId: string; requests: number; neurons: number; inputTokens: number; outputTokens: number; inferenceMs: number }[];
      updatedAt?: number;
    }>(`/api/ai/usage${refresh ? "?refresh=1" : ""}`),
  aiDiagnose: (payload: { model?: string; reasoningEffort?: "low" | "medium" | "high"; question?: string }) =>
    req<{
      ok: true;
      model: string;
      mode: string;
      analyzedAt: number;
      report: string;
      usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; estimatedNeurons?: number };
    }>("/api/ai/diagnose", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  aiDiagnoseStream: async (
    payload: { model?: string; reasoningEffort?: "low" | "medium" | "high"; question?: string; customPrompt?: string },
    handlers: {
      onStage?: (stage: string, message: string, model?: string) => void;
      onReasoning?: (delta: string) => void;
      onDelta?: (text: string) => void;
      onDone?: (info: {
        model: string;
        analyzedAt: number;
        usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; estimatedNeurons?: number };
      }) => void;
    },
    signal?: AbortSignal,
  ): Promise<void> => {
    const ext = isExtensionRuntime();
    const tok = ext ? getExtToken() : null;
    const res = await fetch(apiUrl("/api/ai/diagnose"), {
      method: "POST",
      credentials: ext ? "omit" : "same-origin",
      headers: {
        "content-type": "application/json",
        ...(tok ? { authorization: `Bearer ${tok}` } : {}),
      },
      body: JSON.stringify({ ...payload, stream: true }),
      signal,
    });
    if (res.status === 401 && ext) clearExtToken();
    const ct = res.headers.get("content-type") || "";
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error((body as { error?: string }).error || `HTTP ${res.status}`);
    }
    if (!ct.includes("text/event-stream") || !res.body) {
      const body = (await res.json()) as {
        model: string;
        analyzedAt: number;
        report: string;
        usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; estimatedNeurons?: number };
      };
      handlers.onDelta?.(body.report);
      handlers.onDone?.({ model: body.model, analyzedAt: body.analyzedAt, usage: body.usage });
      return;
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const frames = buf.split(/\r?\n\r?\n/);
      buf = frames.pop() || "";
      for (const frame of frames) {
        for (const line of frame.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          const raw = line.slice(5).trim();
          if (!raw) continue;
          const ev = JSON.parse(raw) as {
            type?: string;
            stage?: string;
            message?: string;
            model?: string;
            delta?: string;
            text?: string;
            analyzedAt?: number;
            usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; estimatedNeurons?: number };
            error?: string;
          };
          if (ev.type === "stage") handlers.onStage?.(ev.stage || "", ev.message || "", ev.model);
          else if (ev.type === "reasoning" && ev.delta) handlers.onReasoning?.(ev.delta);
          else if (ev.type === "delta" && ev.text) handlers.onDelta?.(ev.text);
          else if (ev.type === "done") handlers.onDone?.({ model: ev.model || "", analyzedAt: ev.analyzedAt || Date.now(), usage: ev.usage });
          else if (ev.type === "error") throw new Error(ev.error || "Workers AI 调用失败");
        }
      }
    }
  },
  getIcons: () =>
    req<{
      icons: {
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
      }[];
      total: number;
      storage: string;
    }>("/api/icons"),
  createIcon: (payload: {
    name: string;
    category: string;
    source: string;
    site_url: string;
    color: string;
    icon_content: string;
    slug?: string;
  }) => req<{ ok: true; icon: Record<string, unknown> }>("/api/icons", { method: "POST", body: JSON.stringify(payload) }),
  updateIcon: (payload: {
    id: string;
    name: string;
    category: string;
    source: string;
    site_url: string;
    color: string;
    icon_content: string;
  }) => req<{ ok: true; icon: Record<string, unknown> }>("/api/icons", { method: "PUT", body: JSON.stringify(payload) }),
  deleteIcon: (id: string) =>
    req<{ ok: true; deleted: number }>(`/api/icons?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  resetIcons: () =>
    req<{ ok: true; icons: unknown[]; total: number }>("/api/icons/reset", { method: "POST" }),
  migrateIcons: (icons: unknown[]) =>
    req<{ ok: true; imported: number; icons: unknown[] }>("/api/icons/migrate", {
      method: "POST",
      body: JSON.stringify({ icons }),
    }),
  fetchFavicon: (url: string, signalOrOpts?: AbortSignal | { signal?: AbortSignal; all?: boolean }) => {
    const opts =
      signalOrOpts && typeof signalOrOpts === "object" && "aborted" in signalOrOpts
        ? { signal: signalOrOpts as AbortSignal, all: false }
        : (signalOrOpts as { signal?: AbortSignal; all?: boolean } | undefined) || {};
    const qs = `url=${encodeURIComponent(url)}${opts.all ? "&all=1" : ""}`;
    return req<{
      ok: true;
      host: string;
      mime_type: string;
      dataUrl: string;
      candidates?: { label: string; mime_type: string; dataUrl: string }[];
    }>(`/api/favicon?${qs}`, opts.signal ? { signal: opts.signal } : undefined);
  },
  pushStatus: () => req<{ supported: boolean; publicKey: string; subscribedCount: number }>("/api/push/status"),
  pushSubscribe: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    req<{ ok: true; subscribedCount: number }>("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify(sub),
    }),
  pushUnsubscribe: (endpoint: string) =>
    req<{ ok: true; subscribedCount: number }>("/api/push/unsubscribe", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    }),
  pushTest: () =>
    req<{ ok: boolean; total: number; sent: number; failed: number; pruned: number; errors: string[] }>("/api/push/test", {
      method: "POST",
    }),
  uploadMedia: async (file: File | Blob, folder: "wallpapers" | "icons" | "notes", filename?: string) => {
    const ext = isExtensionRuntime();
    const tok = ext ? getExtToken() : null;
    const fd = new FormData();
    fd.append("folder", folder);
    fd.append("file", file, filename || (file instanceof File ? file.name : "upload.png"));
    const res = await fetch(apiUrl("/api/media/upload"), {
      method: "POST",
      credentials: ext ? "omit" : "same-origin",
      headers: tok ? { authorization: `Bearer ${tok}` } : undefined,
      body: fd,
    });
    if (res.status === 401 && ext) clearExtToken();
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((body as { error?: string }).error || `HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return body as { ok: true; key: string; url: string; mime: string; size: number };
  },
  listMedia: (folder: "wallpapers" | "icons" | "notes") =>
    req<{
      available: boolean;
      folder?: string;
      items: { key: string; url: string; size: number; uploaded: number; contentType: string }[];
    }>(`/api/media/list?folder=${encodeURIComponent(folder)}`),
  deleteMedia: (key: string) =>
    req<{ ok: true; key: string }>(`/api/media?key=${encodeURIComponent(key)}`, { method: "DELETE" }),
  listBackups: () =>
    req<{
      available: boolean;
      items: { key: string; name: string; size: number; uploaded: number; trigger: "auto" | "manual" }[];
    }>("/api/backups"),
  createBackup: () =>
    req<{ ok: true; key: string; size: number; createdAt: number }>("/api/backups", { method: "POST" }),
  restoreBackup: (key: string) =>
    req<{ ok: true; key: string; version: number; restoredTodosCount: number }>("/api/backups/restore", {
      method: "POST",
      body: JSON.stringify({ key }),
    }),
  deleteBackup: (key: string) =>
    req<{ ok: true; key: string }>(`/api/backups?key=${encodeURIComponent(key)}`, { method: "DELETE" }),
  wsTicket: () => req<{ ticket: string }>("/api/ws-ticket", { method: "POST" }),
};

export async function uploadDataUrlAsIcon(dataUrl: string): Promise<string> {
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(dataUrl)) return dataUrl;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const uploaded = await api.uploadMedia(blob, "icons", "icon.png");
    return uploaded.url;
  } catch {
    return dataUrl;
  }
}

export function isUnauthorized(e: unknown): boolean {
  return (e as { status?: number }).status === 401;
}
