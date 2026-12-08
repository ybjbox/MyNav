/* 全局状态：配置、会话、监控快照、主题应用、Toast */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, isUnauthorized } from "../api/client";
import { defaultConfig, cloneConfig } from "../lib/defaultConfig";
import { mockSnapshot } from "../lib/mock";
import { isLightTopChrome, wallpaperImage, wallpaperTopColor } from "../lib/wallpapers";
import { computeIconCssVars, iconAppearanceToSitePatch, resolveIconAppearance } from "../lib/iconAppearance";
import { refreshIconLibraryFromDb } from "../lib/iconLibrary";
import { clearSwApiCache, countActiveAlerts, shouldTriggerForegroundRecheck, syncAppBadge } from "../lib/pwa";
import {
  isPrivateHostname,
  loadNetworkPreference,
  probeLanEndpoint,
  resolveNetworkState,
  saveNetworkPreference,
  type EffectiveNetwork,
  type NetworkDetectSource,
  type NetworkPreference,
} from "../lib/networkMode";
import type { NavConfig, Snapshot, HistoryResp } from "../types";

export interface Toast { id: number; text: string; err?: boolean; leaving?: boolean }

interface Store {
  ready: boolean;
  authed: boolean;
  username: string | null;
  collectorConfigured: boolean;
  config: NavConfig; // 始终有值（默认或远端）
  configIsDefault: boolean;
  previewSite: Partial<NavConfig["site"]> | null;
  setPreviewSite: (p: Partial<NavConfig["site"]> | null) => void;
  admin: boolean; // 管理模式开关
  setAdmin: (v: boolean) => void;
  snapshot: Snapshot | null;
  demoMode: boolean; // 无采集器数据时用示例快照渲染
  history: Record<string, HistoryResp>; // key: device|range
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  updateAccount: (payload: { currentPassword: string; newUsername?: string; newPassword?: string }) => Promise<string>;
  saveConfig: (next: NavConfig) => Promise<void>;
  resetConfig: () => Promise<void>;
  refreshLatest: () => Promise<void>;
  fetchHistory: (device: string, range: string) => Promise<HistoryResp>;
  toast: (text: string, err?: boolean) => void;
  dismissToast: (id: number) => void;
  toasts: Toast[];
  networkPref: NetworkPreference;
  setNetworkPref: (pref: NetworkPreference) => void;
  effectiveNet: EffectiveNetwork;
  netSource: NetworkDetectSource;
  netDetecting: boolean;
  recheckNetwork: () => Promise<void>;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("store missing");
  return s;
}

function detectTheme(pref: NavConfig["site"]["theme"]): "dark" | "light" {
  if (pref === "dark" || pref === "light") return pref;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = hex.trim().replace(/^#/, "");
  const v = m.length === 3 ? m.split("").map((c) => c + c).join("") : m.slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(v)) return null;
  const n = parseInt(v, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return `rgba(67,224,160,${alpha})`;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
}

function contrastInk(hex: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return "#ffffff";
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return lum > 0.62 ? "#0b0f14" : "#ffffff";
}

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [collectorConfigured, setCollectorConfigured] = useState(false);
  const [config, setConfig] = useState<NavConfig>(defaultConfig);
  const [configIsDefault, setConfigIsDefault] = useState(true);
  const [previewSite, setPreviewSite] = useState<Partial<NavConfig["site"]> | null>(null);
  const [admin, setAdmin] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [history, setHistory] = useState<Record<string, HistoryResp>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(1);
  const [networkPref, setNetworkPrefState] = useState<NetworkPreference>(() => loadNetworkPreference());
  const [inLanHint, setInLanHint] = useState(false);
  const [probeHit, setProbeHit] = useState(false);
  const [netDetecting, setNetDetecting] = useState(false);
  const lastForegroundAtRef = useRef(0);

  const setNetworkPref = useCallback((pref: NetworkPreference) => {
    setNetworkPrefState(pref);
    saveNetworkPreference(pref);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 220);
  }, []);

  const toast = useCallback((text: string, err?: boolean) => {
    const id = toastSeq.current++;
    setToasts((t) => [...t, { id, text, err }]);
    window.setTimeout(() => dismissToast(id), 3000);
  }, [dismissToast]);

  /* 同步管理模式类名至 body，确保卡片悬浮操作按钮与拖拽手势生效 */
  useEffect(() => {
    document.body.classList.toggle("admin", admin);
    return () => { document.body.classList.remove("admin"); };
  }, [admin]);

  /* 主题与强调色、壁纸（支持设置抽屉实时预览 & 跟随系统实时切换） */
  useEffect(() => {
    const site = previewSite ? { ...config.site, ...previewSite } : config.site;
    const mql = window.matchMedia("(prefers-color-scheme: light)");

    const applyThemeAndWallpaper = () => {
      const theme = detectTheme(site.theme);
      const root = document.documentElement;
      root.setAttribute("data-theme", theme);
      // 壁纸通过固定伪元素层渲染（规避 iOS Safari 下 html background-attachment:fixed 导致的顶部白雾与采样错位）
      const wpImg = wallpaperImage(site.wallpaper);
      const hasWallpaper = !!wpImg;
      const isGridWp = site.wallpaper === "grid";
      const isLightSurfaceWp = isGridWp && theme === "light";
      const lightChrome = isLightTopChrome(site.wallpaper, theme);
      const topColor = wallpaperTopColor(site.wallpaper, theme);

      root.classList.toggle("has-wallpaper", hasWallpaper);
      root.classList.toggle("wallpaper-light", isLightSurfaceWp);
      document.body.classList.toggle("has-wallpaper-scrim", hasWallpaper && !isLightSurfaceWp);

      root.style.setProperty("--wp-bg", topColor);
      root.style.backgroundColor = topColor;
      root.style.colorScheme = lightChrome ? "light" : "dark";
      root.style.removeProperty("background-image");
      root.style.removeProperty("background-size");
      root.style.removeProperty("background-repeat");
      root.style.removeProperty("background-position");
      root.style.removeProperty("background-attachment");

      if (hasWallpaper) {
        root.style.setProperty("--wp-image", wpImg);
        root.style.setProperty("--wp-size", isGridWp ? "28px 28px" : "cover");
        root.style.setProperty("--wp-repeat", isGridWp ? "repeat" : "no-repeat");
      } else {
        root.style.removeProperty("--wp-image");
        root.style.removeProperty("--wp-size");
        root.style.removeProperty("--wp-repeat");
      }

      // 动态同步移动端浏览器顶部状态栏主色：standalone PWA 或启用壁纸时移除 theme-color，让 iOS 状态栏与 Safari 悬浮底栏直接延伸底层壁纸
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
      root.classList.toggle("pwa-standalone", isStandalone);
      if (isStandalone || hasWallpaper) {
        document.querySelectorAll('meta[name="theme-color"]').forEach((el) => el.remove());
      } else {
        let themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
        if (!themeMeta) {
          themeMeta = document.createElement("meta");
          themeMeta.name = "theme-color";
          document.head.appendChild(themeMeta);
        }
        themeMeta.media = "(display-mode: browser)";
        themeMeta.content = topColor;
      }

      const iosStatusMeta = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-status-bar-style"]');
      if (iosStatusMeta) {
        iosStatusMeta.content = lightChrome ? "default" : "black-translucent";
      }

      const iconApp = resolveIconAppearance(site);
      const icoVars = computeIconCssVars(iconApp);
      for (const [k, v] of Object.entries(icoVars)) {
        root.style.setProperty(k, v);
      }
      if (iconApp.hideLabel) {
        root.setAttribute("data-hide-ico-label", "1");
      } else {
        root.removeAttribute("data-hide-ico-label");
      }
      if (site.accent) {
        root.style.setProperty("--accent", site.accent);
        root.style.setProperty("--accent-ink", contrastInk(site.accent));
        root.style.setProperty("--accent-dim", hexToRgba(site.accent, 0.13));
        root.style.setProperty("--accent-glow", hexToRgba(site.accent, 0.35));
      } else {
        ["--accent", "--accent-ink", "--accent-dim", "--accent-glow"].forEach((k) => root.style.removeProperty(k));
      }
      document.title = `${site.title} · 个人导航`;
    };

    applyThemeAndWallpaper();
    if (site.theme !== "auto") return;
    const onSchemeChange = () => applyThemeAndWallpaper();
    mql.addEventListener?.("change", onSchemeChange);
    return () => mql.removeEventListener?.("change", onSchemeChange);
  }, [config.site, previewSite]);

  /* 初始化 */
  const loadConfig = useCallback(async () => {
    const r = await api.getConfig();
    setAuthed(r.authenticated);
    // 云端旧配置可能缺少新增字段：用默认值补齐，避免 undefined
    if (r.config) {
      const merged: NavConfig = {
        ...defaultConfig,
        ...r.config,
        monitor: {
          ...defaultConfig.monitor,
          ...(r.config.monitor || {}),
          thresholds: { ...defaultConfig.monitor.thresholds, ...(r.config.monitor?.thresholds || {}) },
          aiCustom: { ...defaultConfig.monitor.aiCustom!, ...(r.config.monitor?.aiCustom || {}) },
        },
        site: {
          ...defaultConfig.site,
          ...(r.config.site || {}),
          ...iconAppearanceToSitePatch(resolveIconAppearance(r.config.site)),
          weather: { ...defaultConfig.site.weather, ...(r.config.site?.weather || {}) },
          network: { ...defaultConfig.site.network!, ...(r.config.site?.network || {}) },
        },
        privacy: { ...defaultConfig.privacy, ...(r.config.privacy || {}) },
        search: { ...defaultConfig.search, ...(r.config.search || {}) },
        widgets: Array.isArray(r.config.widgets) ? r.config.widgets : defaultConfig.widgets,
      };
      setConfig(merged);
    } else {
      setConfig(defaultConfig);
    }
    setConfigIsDefault(false);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await Promise.all([
          loadConfig(),
          refreshIconLibraryFromDb().catch(() => []),
        ]);
        const s = await api.session();
        setCollectorConfigured(s.collectorConfigured);
        setUsername(s.username || null);
        setInLanHint(Boolean(s.inLanHint));
      } catch (e) {
        if (!isUnauthorized(e)) console.warn(e);
        // 401 时 config 接口已返回公开配置或抛错（全站私有场景）
        try {
          await loadConfig();
        } catch {
          setConfigIsDefault(true);
        }
      } finally {
        setReady(true);
      }
    })();
  }, [loadConfig]);

  const activeSite = previewSite ? { ...config.site, ...previewSite } : config.site;
  const autoDetectEnabled = activeSite.network?.autoDetect ?? true;
  const probeUrl = (activeSite.network?.probeUrl || "").trim();

  const recheckNetwork = useCallback(async () => {
    setNetDetecting(true);
    try {
      let nextHint = inLanHint;
      try {
        const s = await api.session();
        nextHint = Boolean(s.inLanHint);
        setInLanHint(nextHint);
      } catch { /* ignore */ }

      const hostname = typeof window !== "undefined" ? window.location.hostname : "";
      if (autoDetectEnabled && !isPrivateHostname(hostname) && !nextHint && probeUrl) {
        const hit = await probeLanEndpoint(probeUrl, 1600);
        setProbeHit(hit);
      } else {
        setProbeHit(false);
      }
    } finally {
      setNetDetecting(false);
    }
  }, [autoDetectEnabled, inLanHint, probeUrl]);

  // 自动识别开启且需要探针时（非内网域名、未命中采集器出口 IP 且填了 probeUrl），执行一次客户端探针
  useEffect(() => {
    const hostname = typeof window !== "undefined" ? window.location.hostname : "";
    if (!ready || networkPref !== "auto" || !autoDetectEnabled || isPrivateHostname(hostname) || inLanHint || !probeUrl) {
      setProbeHit(false);
      return;
    }
    let alive = true;
    setNetDetecting(true);
    probeLanEndpoint(probeUrl, 1600)
      .then((hit) => { if (alive) setProbeHit(hit); })
      .finally(() => { if (alive) setNetDetecting(false); });
    return () => { alive = false; };
  }, [ready, networkPref, autoDetectEnabled, inLanHint, probeUrl]);

  // 网络恢复（如从 5G 切回家里 Wi-Fi）时自动重检一次内外网状态
  useEffect(() => {
    if (networkPref !== "auto" || !autoDetectEnabled) return;
    const onOnline = () => { void recheckNetwork(); };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [networkPref, autoDetectEnabled, recheckNetwork]);

  const { effective: effectiveNet, source: netSource } = useMemo(
    () =>
      resolveNetworkState({
        preference: networkPref,
        autoDetect: autoDetectEnabled,
        hostname: typeof window !== "undefined" ? window.location.hostname : "",
        inLanHint,
        probeHit,
      }),
    [networkPref, autoDetectEnabled, inLanHint, probeHit],
  );

  /* 快照轮询（登录后） */
  const refreshLatest = useCallback(async () => {
    try {
      const snap = await api.latest();
      setSnapshot(snap);
      setDemoMode(false);
      setCollectorConfigured(true);
    } catch (e) {
      if (isUnauthorized(e)) {
        setAuthed(false);
        setAdmin(false);
        setSnapshot(null);
        return;
      }
      // 无数据（采集器未推送）→ 演示模式
      if ((e as Error & { status?: number }).status === 404) {
        if (collectorConfigured !== false) setCollectorConfigured(false);
        setSnapshot(mockSnapshot);
        setDemoMode(true);
      } else {
        console.warn(e);
        setDemoMode(false);
      }
    }
  }, [collectorConfigured]);

  useEffect(() => {
    if (!authed) return;
    refreshLatest();
    const t = window.setInterval(refreshLatest, 30000);
    return () => window.clearInterval(t);
  }, [authed, refreshLatest]);

  // 同步 PWA 桌面图标数字角标（未恢复告警数 + 失联采集源数）
  useEffect(() => {
    void syncAppBadge(authed ? countActiveAlerts(snapshot, demoMode) : 0);
  }, [authed, snapshot, demoMode]);

  // 从后台或锁屏切回前台（或 bfcache 恢复）时，自动重检内外网模式并刷新监控快照
  useEffect(() => {
    if (!ready) return;
    const triggerRefresh = (force: boolean) => {
      const now = Date.now();
      if (!force && !shouldTriggerForegroundRecheck(lastForegroundAtRef.current, now, 15000)) {
        return;
      }
      lastForegroundAtRef.current = now;
      if (networkPref === "auto" && autoDetectEnabled) {
        void recheckNetwork();
      }
      if (authed) {
        void refreshLatest();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") triggerRefresh(false);
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) triggerRefresh(true);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [ready, authed, networkPref, autoDetectEnabled, recheckNetwork, refreshLatest]);

  const fetchHistory = useCallback(async (device: string, range: string) => {
    const key = `${device}|${range}`;
    const cached = history[key];
    if (cached) return cached;
    const r = await api.history(device, range);
    setHistory((h) => ({ ...h, [key]: r }));
    return r;
  }, [history]);

  const login = useCallback(async (user: string, password: string) => {
    const r = await api.login(user, password);
    setAuthed(true);
    setUsername(r.username || user);
    await loadConfig();
    try {
      const s = await api.session();
      setInLanHint(Boolean(s.inLanHint));
    } catch { /* ignore */ }
    await refreshLatest();
  }, [loadConfig, refreshLatest]);

  const updateAccount = useCallback(async (payload: { currentPassword: string; newUsername?: string; newPassword?: string }) => {
    const r = await api.updateAccount(payload);
    if (r.username) setUsername(r.username);
    return r.username;
  }, []);

  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* ignore */ }
    setAuthed(false);
    setUsername(null);
    setAdmin(false);
    setInLanHint(false);
    setSnapshot(null);
    setDemoMode(false);
    void syncAppBadge(0);
    void clearSwApiCache();
    await loadConfig();
  }, [loadConfig]);

  const saveConfig = useCallback(async (next: NavConfig) => {
    const r = await api.putConfig(next);
    setConfig({ ...next, version: r.version });
    setConfigIsDefault(false);
    toast("配置已保存");
  }, [toast]);

  const resetConfig = useCallback(async () => {
    const base = cloneConfig(defaultConfig);
    await saveConfig(base);
  }, [saveConfig]);

  const value = useMemo<Store>(
    () => ({
      ready, authed, username, collectorConfigured, config, configIsDefault, previewSite, setPreviewSite, admin, setAdmin,
      snapshot, demoMode, history, login, logout, updateAccount, saveConfig, resetConfig,
      refreshLatest, fetchHistory, toast, dismissToast, toasts,
      networkPref, setNetworkPref, effectiveNet, netSource, netDetecting, recheckNetwork,
    }),
    [ready, authed, username, collectorConfigured, config, configIsDefault, previewSite, admin, snapshot, demoMode, history,
      login, logout, updateAccount, saveConfig, resetConfig, refreshLatest, fetchHistory, toast, dismissToast, toasts,
      networkPref, setNetworkPref, effectiveNet, netSource, netDetecting, recheckNetwork],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
