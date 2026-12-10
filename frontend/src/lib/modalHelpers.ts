/* 弹窗与次级组件纯逻辑辅助函数：TCP 探活校验、组件库预览缩放、番茄钟状态恢复、便签纯文本提取 */
import type { ServiceItem } from "../types";

export type ServiceCheck = NonNullable<ServiceItem["check"]>;

/** 根据卡片 URL 初始化 TCP 探活参数；URL 为空或暂未完整时仍返回可编辑默认值 */
export function initTcpCheckFromUrl(rawUrl: string, existing?: ServiceCheck): ServiceCheck {
  if (existing && (existing.host.trim() || existing.port > 0)) {
    return {
      type: "tcp",
      host: existing.host,
      port: existing.port,
    };
  }
  const trimmed = rawUrl.trim();
  if (trimmed) {
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const u = new URL(normalized);
      if (u.hostname) {
        const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
        return {
          type: "tcp",
          host: u.hostname,
          port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 80,
        };
      }
    } catch {
      /* URL 尚未输入完整时回退空主机与 80 端口 */
    }
  }
  return { type: "tcp", host: "", port: 80 };
}

/** 校验 TCP 探活参数，合法返回 null，不合法返回中文提示 */
export function validateTcpCheck(check: ServiceCheck | undefined): string | null {
  if (!check || !check.host.trim()) {
    return "开启在线检测时请填写主机或 IP";
  }
  if (!Number.isInteger(check.port) || check.port < 1 || check.port > 65535) {
    return "在线检测端口需为 1–65535 之间的整数";
  }
  return null;
}

/** 初始化服务探活配置（支持 HTTP/HTTPS 与 TCP 两种模式切换，并从 URL 自动推导出 host/port/url） */
export function initServiceCheckFromUrl(
  rawUrl: string,
  existing?: ServiceCheck,
  mode?: "tcp" | "http",
): ServiceCheck {
  const normalizedUrl = normalizeServiceUrl(rawUrl) || "";
  const targetMode: "tcp" | "http" = mode ?? (existing?.type === "http" ? "http" : normalizedUrl ? "http" : "tcp");
  const tcpSeed = initTcpCheckFromUrl(rawUrl, existing);
  if (targetMode === "http") {
    const pickedUrl = (existing?.url && existing.url.trim()) || normalizedUrl;
    let host = tcpSeed.host;
    let port = tcpSeed.port;
    if (pickedUrl) {
      try {
        const u = new URL(pickedUrl);
        host = u.hostname || host;
        port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
      } catch {
        /* 保持 tcpSeed 推导值 */
      }
    }
    return {
      type: "http",
      host,
      port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 443,
      url: pickedUrl,
      ...(existing?.expectStatus ? { expectStatus: existing.expectStatus } : {}),
    };
  }
  return {
    type: "tcp",
    host: tcpSeed.host,
    port: tcpSeed.port,
    ...(existing?.url ? { url: existing.url } : {}),
  };
}

/** 校验服务探活配置（同时支持 HTTP/HTTPS 与 TCP） */
export function validateServiceCheck(check: ServiceCheck | undefined): string | null {
  if (!check) return "请填写在线检测参数";
  if (check.type === "http") {
    const url = normalizeServiceUrl(check.url || "");
    if (!url) {
      return "HTTP 探活需填写有效的 http:// 或 https:// 地址";
    }
    if (
      check.expectStatus !== undefined &&
      (!Number.isInteger(check.expectStatus) || check.expectStatus < 100 || check.expectStatus > 599)
    ) {
      return "期望 HTTP 状态码需为 100–599 之间的整数";
    }
    return null;
  }
  return validateTcpCheck(check);
}

/** 根据预览容器可用宽高自适应钳制缩放比例，防止窄屏组件预览溢出 */
export function fitPreviewScale(
  canvasWidth: number,
  canvasHeight: number,
  boxWidth: number,
  boxHeight: number,
  baseScale: number,
): number {
  if (canvasWidth <= 0 || canvasHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) {
    return baseScale;
  }
  const maxByW = boxWidth / canvasWidth;
  const maxByH = boxHeight / canvasHeight;
  const fitted = Math.min(baseScale, maxByW, maxByH);
  return Math.max(0.2, Math.round(fitted * 1000) / 1000);
}

export type PomodoroMode = "focus" | "break";

export interface PersistedPomodoro {
  mode: PomodoroMode;
  running: boolean;
  endAt: number | null;
  left: number;
}

export interface RestoredPomodoro {
  mode: PomodoroMode;
  running: boolean;
  endAt: number | null;
  left: number;
  expiredWhileAway: boolean;
}

/** 从持久化记录恢复番茄钟状态（切页或刷新后无缝续跑） */
export function restorePomodoroState(
  raw: Partial<PersistedPomodoro> | null | undefined,
  durations: Record<PomodoroMode, number>,
  now = Date.now(),
): RestoredPomodoro {
  const mode: PomodoroMode = raw?.mode === "break" ? "break" : "focus";
  const maxDur = durations[mode];
  if (raw?.running && typeof raw.endAt === "number" && Number.isFinite(raw.endAt)) {
    const remain = Math.ceil((raw.endAt - now) / 1000);
    if (remain <= 0) {
      return {
        mode,
        running: false,
        endAt: null,
        left: 0,
        expiredWhileAway: true,
      };
    }
    return {
      mode,
      running: true,
      endAt: raw.endAt,
      left: Math.min(maxDur, remain),
      expiredWhileAway: false,
    };
  }
  const fallbackLeft = typeof raw?.left === "number" && Number.isFinite(raw.left)
    ? Math.max(0, Math.min(maxDur, Math.round(raw.left)))
    : maxDur;
  return {
    mode,
    running: false,
    endAt: null,
    left: fallbackLeft,
    expiredWhileAway: false,
  };
}

/** 将富文本便签 HTML 提取为纯文本（用于字数统计与一键复制） */
export function stripHtmlToPlainText(html: string): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 归一化服务卡片 URL：无协议头时自动补全 https://，拒绝非 http(s) 协议 */
export function normalizeServiceUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t) && !/^https?:\/\//i.test(t)) return null;
  const candidate = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return candidate;
  } catch {
    return null;
  }
}

/** 提取可公开抓取 Favicon 的域名（与 Worker 端 SSRF 规则保持一致，拦截内网 IP / 本地域名 / 无效域名） */
export function extractPublicFaviconHost(rawUrl: string): string | null {
  const normalized = normalizeServiceUrl(rawUrl);
  if (!normalized || normalized.length > 512) return null;
  let host = "";
  try {
    host = new URL(normalized).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
  if (!host || host.length > 253 || !host.includes(".")) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    return null;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".lan") ||
    host.endsWith(".home") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa") ||
    host.endsWith(".localhost")
  ) {
    return null;
  }
  const tld = host.slice(host.lastIndexOf(".") + 1);
  if (tld.length < 2 || /^\d+$/.test(tld)) return null;
  return host;
}

/** 判断图标字段是否仍处于未指定状态（空值或默认占位 globe） */
export function isUnsetServiceIcon(icon?: string): boolean {
  const s = (icon || "").trim();
  return !s || s === "globe" || s === "glyph:globe";
}

export interface AutoFaviconDecision {
  shouldFetch: boolean;
  normalizedUrl: string | null;
  host: string | null;
}

/** 判断新建服务卡片时是否应自动抓取网站 Favicon */
export function shouldAutoFetchFavicon(opts: {
  isNew: boolean;
  isFolder: boolean;
  userPickedIcon: boolean;
  url: string;
  hasLibraryMatch: boolean;
}): AutoFaviconDecision {
  const normalizedUrl = normalizeServiceUrl(opts.url);
  const host = normalizedUrl ? extractPublicFaviconHost(normalizedUrl) : null;
  if (!opts.isNew || opts.isFolder || opts.userPickedIcon || opts.hasLibraryMatch || !normalizedUrl || !host) {
    return { shouldFetch: false, normalizedUrl, host };
  }
  return { shouldFetch: true, normalizedUrl, host };
}

