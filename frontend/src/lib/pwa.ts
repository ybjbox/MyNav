/* PWA 工具函数：Service Worker 注册与缓存清理、Badging API 数字角标、Web Push 能力检测、回前台节流判定 */
import type { Snapshot } from "../types";

type BadgingNavigator = Navigator & {
  standalone?: boolean;
  setAppBadge?: (contents?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

const API_CACHE_NAME = "mynav-api-v1";
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as BadgingNavigator;
  return Boolean(window.matchMedia?.("(display-mode: standalone)").matches || nav.standalone);
}

export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ Safari 默认上报 Macintosh UA，结合多点触控判定
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

export function isExtensionProtocol(): boolean {
  return typeof window !== "undefined" && /^(?:chrome-extension|moz-extension|safari-web-extension):$/i.test(window.location?.protocol || "");
}

export function isWebPushSupported(): boolean {
  if (isExtensionProtocol() || typeof window === "undefined" || typeof navigator === "undefined") return false;
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const clean = base64String.trim();
  const padding = "=".repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (isExtensionProtocol() || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .catch(() => null);
  }
  return swRegistrationPromise;
}

export async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const reg = await registerServiceWorker();
  if (reg) {
    try {
      return await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<ServiceWorkerRegistration>((resolve) => window.setTimeout(() => resolve(reg), 2000)),
      ]);
    } catch {
      return reg;
    }
  }
  return null;
}

export async function clearSwApiCache(): Promise<void> {
  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.controller?.postMessage({ type: "CLEAR_API_CACHE" });
    }
  } catch { /* ignore */ }
  try {
    if (typeof caches !== "undefined") {
      await caches.delete(API_CACHE_NAME);
    }
  } catch { /* ignore */ }
}

/** 计算需要同步到桌面图标红点角标的活动异常数（未恢复告警 + 失联采集源） */
export function countActiveAlerts(snapshot: Snapshot | null, demoMode: boolean): number {
  if (!snapshot || demoMode) return 0;
  const alertsCount = Array.isArray(snapshot.alerts) ? snapshot.alerts.filter((a) => !a.resolved_at).length : 0;
  const staleSources = Array.isArray(snapshot.sources) ? snapshot.sources.filter((s) => s.stale).length : 0;
  return alertsCount + staleSources;
}

export async function syncAppBadge(count: number): Promise<void> {
  if (typeof navigator === "undefined") return;
  const nav = navigator as BadgingNavigator;
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  try {
    if (n > 0) {
      if (typeof nav.setAppBadge === "function") {
        await nav.setAppBadge(Math.min(99, n));
      }
    } else if (typeof nav.clearAppBadge === "function") {
      await nav.clearAppBadge();
    }
  } catch {
    // 非 standalone 或不受支持的浏览器静默忽略
  }
}

/** 判断回前台是否需要触发一次网络与监控重检（节流间隔默认 15s） */
export function shouldTriggerForegroundRecheck(lastAt: number, now: number, minIntervalMs = 15000): boolean {
  if (lastAt <= 0) return true;
  return now - lastAt >= minIntervalMs;
}
