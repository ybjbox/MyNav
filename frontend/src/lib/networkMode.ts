/* 内外网自动识别与双地址解析纯逻辑（无 Node 依赖，浏览器与单测共用） */
import type { Group, ServiceItem } from "../types";

export type NetworkPreference = "auto" | "lan" | "wan";
export type EffectiveNetwork = "lan" | "wan";
export type NetworkDetectSource =
  | "manual-lan"
  | "manual-wan"
  | "hostname"
  | "collector-ip"
  | "direct-ip"
  | "probe"
  | "default-wan";

const NET_PREF_KEY = "nav.netPref";

/** 判断主机名是否属于本地或局域网（RFC1918 / Tailscale CGNAT / .local / IPv6 ULA） */
export function isPrivateHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".lan") ||
    host.endsWith(".home") ||
    host.endsWith(".home.arpa") ||
    host.endsWith(".internal") ||
    host.endsWith(".intranet")
  ) {
    return true;
  }

  // IPv4 检测
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b, c, d] = ipv4.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 Tailscale / CGNAT
    return false;
  }

  // IPv6 检测（::1 / fc00::/7 / fe80::/10）
  if (host.includes(":")) {
    if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
    const first = host.split(":")[0] || "";
    if (/^f[cd][0-9a-f]{2}$/i.test(first)) return true;
    if (/^fe[89ab][0-9a-f]$/i.test(first)) return true;
    return false;
  }

  // 无点号的单段主机名（如 nas / router）默认视为局域网主机
  if (!host.includes(".")) return true;
  return false;
}

/** 根据当前是否处于内网，解析服务卡片应打开的目标 URL */
export function resolveServiceUrl(
  item: Pick<ServiceItem, "url" | "lanUrl"> | { url?: string; lanUrl?: string },
  isLan: boolean,
): string {
  const wan = (item.url || "").trim();
  const lan = (item.lanUrl || "").trim();
  if (isLan) return lan || wan;
  return wan || lan;
}

/** 若卡片同时配置了不同的内外网地址，返回另一网络环境的备用地址与标签 */
export function resolveAltServiceUrl(
  item: Pick<ServiceItem, "url" | "lanUrl"> | { url?: string; lanUrl?: string },
  isLan: boolean,
): { url: string; targetLabel: "内网" | "外网" } | null {
  const wan = (item.url || "").trim();
  const lan = (item.lanUrl || "").trim();
  if (!wan || !lan || wan === lan) return null;
  return isLan ? { url: wan, targetLabel: "外网" } : { url: lan, targetLabel: "内网" };
}

/** 判断服务卡片或文件夹内是否存在任何配置了内网地址的条目 */
export function hasAnyLanUrl(groups: ReadonlyArray<Group>): boolean {
  for (const g of groups) {
    for (const s of g.services) {
      if (Array.isArray(s.children)) {
        if (s.children.some((c) => Boolean(c.lanUrl?.trim()))) return true;
      } else if (s.lanUrl?.trim()) {
        return true;
      }
    }
  }
  return false;
}

/** 综合本机偏好、自动识别开关、页面域名、Worker 同出口提示、直连公网 IP 校验与客户端探针结果，得出最终网络模式 */
export function resolveNetworkState(input: {
  preference: NetworkPreference;
  autoDetect: boolean;
  hostname: string;
  inLanHint?: boolean;
  directIpHit?: boolean;
  probeHit?: boolean;
}): { effective: EffectiveNetwork; source: NetworkDetectSource } {
  if (input.preference === "lan") return { effective: "lan", source: "manual-lan" };
  if (input.preference === "wan") return { effective: "wan", source: "manual-wan" };
  if (!input.autoDetect) return { effective: "wan", source: "default-wan" };
  if (isPrivateHostname(input.hostname)) return { effective: "lan", source: "hostname" };
  if (input.inLanHint) return { effective: "lan", source: "collector-ip" };
  if (input.directIpHit) return { effective: "lan", source: "direct-ip" };
  if (input.probeHit) return { effective: "lan", source: "probe" };
  return { effective: "wan", source: "default-wan" };
}

/** 返回中文可读的识别来源说明 */
export function describeNetworkSource(source: NetworkDetectSource): string {
  switch (source) {
    case "manual-lan": return "手动锁定内网";
    case "manual-wan": return "手动锁定外网";
    case "hostname": return "局域网域名直连";
    case "collector-ip": return "同宽带出口自动匹配";
    case "direct-ip": return "国内直连出口匹配";
    case "probe": return "内网探针连通";
    default: return "公网环境";
  }
}

export function loadNetworkPreference(): NetworkPreference {
  try {
    const v = localStorage.getItem(NET_PREF_KEY);
    if (v === "lan" || v === "wan" || v === "auto") return v;
  } catch { /* ignore */ }
  return "auto";
}

export function saveNetworkPreference(pref: NetworkPreference): void {
  try {
    if (pref === "auto") localStorage.removeItem(NET_PREF_KEY);
    else localStorage.setItem(NET_PREF_KEY, pref);
  } catch { /* ignore */ }
}

/** 客户端可选内网探针检测（采用图片探测以遵循 CSP img-src 规则，避免 Mixed Content 告警） */
export function probeLanEndpoint(rawUrl: string, timeoutMs = 1500): Promise<boolean> {
  if (typeof window === "undefined" || typeof Image === "undefined") return Promise.resolve(false);
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return Promise.resolve(false);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return Promise.resolve(false);
  }
  // HTTPS 页面跳过明文 HTTP 探针，避免浏览器混合内容拦截
  if (window.location.protocol === "https:" && parsed.protocol === "http:") {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const img = new Image();
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    const sep = parsed.search ? "&" : "?";
    img.src = `${parsed.toString()}${sep}_nav_probe=${Date.now()}`;
  });
}

/** 经实测在代理规则分流下稳定直连、支持 CORS 且无掩码的国内公网 IPv4 查询接口 */
export const DIRECT_IP_ENDPOINTS = [
  "https://ipv4.gdt.qq.com/get_client_ip",
  "https://myip.ipip.net/json",
] as const;

function validatePublicIpv4(raw: string): string | null {
  const s = raw.trim();
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return null;
  if (a === 0 || (a === 198 && (b === 18 || b === 19))) return null; // 0.0.0.0/8 与 OpenClash Fake-IP 198.18.0.0/15
  if (isPrivateHostname(s)) return null;
  return `${a}.${b}.${c}.${d}`;
}

/** 解析国内直连出口接口返回文本（支持纯文本 IPv4 或 JSON `{ data: { ip } }` / `{ ip }`） */
export function parseDirectIpResponse(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const plain = validatePublicIpv4(trimmed);
  if (plain) return plain;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { ip?: unknown; data?: { ip?: unknown } };
      const cand = typeof parsed?.data?.ip === "string"
        ? parsed.data.ip
        : typeof parsed?.ip === "string"
          ? parsed.ip
          : "";
      if (cand) return validatePublicIpv4(cand);
    } catch {
      return null;
    }
  }
  return null;
}

/** 绕过代理规则探测当前设备直连宽带 IPv4（简单 CORS GET，不附带自定义头以跳过预检） */
export async function fetchDirectDomesticIp(timeoutMs = 2500): Promise<string | null> {
  if (typeof fetch !== "function") return null;
  for (const url of DIRECT_IP_ENDPOINTS) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        mode: "cors",
        cache: "no-store",
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      if (!res.ok) continue;
      const text = await res.text();
      const ip = parseDirectIpResponse(text);
      if (ip) return ip;
    } catch {
      /* 尝试下一备用接口 */
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return null;
}
