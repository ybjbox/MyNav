/* 首帧本地配置快照：实现 0 骨架屏秒开（Stale-While-Revalidate），持久化前自动剥离一切密钥与通知令牌 */
import { cloneConfig, defaultConfig } from "./defaultConfig";
import { iconAppearanceToSitePatch, resolveIconAppearance } from "./iconAppearance";
import type { NavConfig, Snapshot } from "../types";

export const BOOT_CONFIG_KEY = "nav:boot-config:v1";
export const BOOT_MONITOR_KEY = "nav:boot-monitor:v1";

export interface BootConfigRecord {
  config: NavConfig;
  authenticated: boolean;
  inLanHint: boolean;
  savedAt: number;
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // 无痕模式或禁用存储时静默回退
  }
  return null;
}

export function mergeNavConfig(raw: Partial<NavConfig> | null | undefined): NavConfig {
  if (!raw || typeof raw !== "object") return cloneConfig(defaultConfig);
  return {
    ...defaultConfig,
    ...raw,
    monitor: {
      ...defaultConfig.monitor,
      ...(raw.monitor || {}),
      thresholds: { ...defaultConfig.monitor.thresholds, ...(raw.monitor?.thresholds || {}) },
      aiCustom: { ...defaultConfig.monitor.aiCustom!, ...(raw.monitor?.aiCustom || {}) },
    },
    site: {
      ...defaultConfig.site,
      ...(raw.site || {}),
      ...iconAppearanceToSitePatch(resolveIconAppearance(raw.site)),
      weather: { ...defaultConfig.site.weather, ...(raw.site?.weather || {}) },
      network: { ...defaultConfig.site.network!, ...(raw.site?.network || {}) },
    },
    privacy: { ...defaultConfig.privacy, ...(raw.privacy || {}) },
    search: { ...defaultConfig.search, ...(raw.search || {}) },
    widgets: Array.isArray(raw.widgets) ? raw.widgets : defaultConfig.widgets,
  };
}

/** 写入 localStorage 前剥离所有敏感密钥与外部推送令牌 */
export function sanitizeConfigForBootCache(cfg: NavConfig): NavConfig {
  const out = cloneConfig(cfg);
  if (out.site?.weather) {
    out.site.weather.qweatherKey = "";
  }
  if (out.monitor?.aiCustom) {
    out.monitor.aiCustom.apiKey = "";
  }
  if (out.monitor?.staleAlert) {
    if (out.monitor.staleAlert.bark) out.monitor.staleAlert.bark.key = "";
    if (out.monitor.staleAlert.telegram) out.monitor.staleAlert.telegram.token = "";
    if (out.monitor.staleAlert.webhook) out.monitor.staleAlert.webhook.url = "";
  }
  return out;
}

export function loadBootConfig(): BootConfigRecord | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(BOOT_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BootConfigRecord> | null;
    if (!parsed || typeof parsed !== "object" || !parsed.config || typeof parsed.config !== "object") {
      return null;
    }
    const authenticated = Boolean(parsed.authenticated);
    if (parsed.config.privacy?.publicNav === false && !authenticated) {
      return null;
    }
    return {
      config: mergeNavConfig(parsed.config),
      authenticated,
      inLanHint: Boolean(parsed.inLanHint),
      savedAt: Number(parsed.savedAt) || 0,
    };
  } catch {
    return null;
  }
}

export function saveBootConfig(patch: { config: NavConfig; authenticated: boolean; inLanHint?: boolean }): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    let prevInLan = false;
    if (patch.inLanHint === undefined) {
      const existing = loadBootConfig();
      if (existing) prevInLan = existing.inLanHint;
    }
    const record: BootConfigRecord = {
      config: sanitizeConfigForBootCache(patch.config),
      authenticated: Boolean(patch.authenticated),
      inLanHint: patch.inLanHint !== undefined ? Boolean(patch.inLanHint) : prevInLan,
      savedAt: Date.now(),
    };
    storage.setItem(BOOT_CONFIG_KEY, JSON.stringify(record));
  } catch {
    // 忽略配额满等存储异常
  }
}

export function updateBootInLanHint(inLanHint: boolean): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const existing = loadBootConfig();
    if (!existing) return;
    storage.setItem(
      BOOT_CONFIG_KEY,
      JSON.stringify({
        ...existing,
        inLanHint: Boolean(inLanHint),
      }),
    );
  } catch { /* ignore */ }
}

export function loadBootMonitorSnapshot(): Snapshot | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(BOOT_MONITOR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Snapshot | null;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.devices) || !Array.isArray(parsed.services)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveBootMonitorSnapshot(snap: Snapshot): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(BOOT_MONITOR_KEY, JSON.stringify(snap));
  } catch { /* ignore */ }
}

export function clearBootCache(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(BOOT_CONFIG_KEY);
    storage.removeItem(BOOT_MONITOR_KEY);
  } catch { /* ignore */ }
}
