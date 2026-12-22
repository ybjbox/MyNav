/* 全局状态：配置、会话、监控快照、主题应用、Toast */
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, isExtensionRuntime, isUnauthorized } from "../api/client";
import {
  clearBootCache,
  loadBootConfig,
  loadBootMonitorSnapshot,
  mergeNavConfig,
  saveBootConfig,
  saveBootMonitorSnapshot,
  updateBootInLanHint,
} from "../lib/bootCache";
import { defaultConfig, cloneConfig } from "../lib/defaultConfig";
import { mockSnapshot } from "../lib/mock";
import { isLightTopChrome, wallpaperImage, wallpaperTopColor } from "../lib/wallpapers";
import { computeIconCssVars, resolveIconAppearance } from "../lib/iconAppearance";
import { refreshIconLibraryFromDb } from "../lib/iconLibrary";
import { clearSwApiCache, countActiveAlerts, shouldTriggerForegroundRecheck, syncAppBadge } from "../lib/pwa";
import { connectRealtime } from "../lib/realtime";
import {
  fetchDirectDomesticIp,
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
export interface AiDiagnoseReport {
  text: string;
  model: string;
  analyzedAt: number;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; estimatedNeurons?: number };
}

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
  turnstileSiteKey: string | null;
  turnstileRequired: boolean;
  login: (username: string, password: string, turnstileToken?: string) => Promise<void>;
  logout: () => Promise<void>;
  updateAccount: (payload: { currentPassword: string; newUsername?: string; newPassword?: string }) => Promise<string>;
  saveConfig: (next: NavConfig, opts?: { silent?: boolean }) => Promise<void>;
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
  lastAiReport: AiDiagnoseReport | null;
  setLastAiReport: React.Dispatch<React.SetStateAction<AiDiagnoseReport | null>>;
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

function getPageHostname(): string {
  if (typeof window === "undefined" || isExtensionRuntime()) return "";
  return window.location.hostname;
}

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const initialBoot = useMemo(() => loadBootConfig(), []);
  const [ready, setReady] = useState<boolean>(() => Boolean(initialBoot));
  const [authed, setAuthed] = useState<boolean>(() => Boolean(initialBoot?.authenticated));
  const [username, setUsername] = useState<string | null>(null);
  const [collectorConfigured, setCollectorConfigured] = useState(false);
  const [config, setConfig] = useState<NavConfig>(() => (initialBoot ? initialBoot.config : defaultConfig));
  const [configIsDefault, setConfigIsDefault] = useState<boolean>(() => !initialBoot);
  const [previewSite, setPreviewSite] = useState<Partial<NavConfig["site"]> | null>(null);
  const [admin, setAdmin] = useState(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => (initialBoot?.authenticated ? loadBootMonitorSnapshot() : null));
  const [demoMode, setDemoMode] = useState(false);
  const [history, setHistory] = useState<Record<string, HistoryResp>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lastAiReport, setLastAiReport] = useState<AiDiagnoseReport | null>(null);
  const toastSeq = useRef(1);
  const [networkPref, setNetworkPrefState] = useState<NetworkPreference>(() => loadNetworkPreference());
  const [inLanHint, setInLanHint] = useState<boolean>(() => Boolean(initialBoot?.inLanHint));
  const [directIpHit, setDirectIpHit] = useState(false);
  const [probeHit, setProbeHit] = useState(false);
  const [netDetecting, setNetDetecting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(null);
  const [turnstileRequired, setTurnstileRequired] = useState(false);
  const netCheckSeqRef = useRef(0);
  const lastForegroundAtRef = useRef(0);
  const latestConfigVerRef = useRef<number>(config.version || 0);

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

  /* 主题与强调色、壁纸（首帧绘制前同步注入，避免闪出默认背景与无壁纸状态） */
  useLayoutEffect(() => {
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

  /* 初始化：有本地快照时第 0 毫秒直接展示页面，后台静默并行校验配置、图标库与会话 */
  const loadConfig = useCallback(async () => {
    try {
      const r = await api.getConfig();
      setAuthed(r.authenticated);
      if (r.config) {
        const merged = mergeNavConfig(r.config);
        latestConfigVerRef.current = merged.version || 0;
        setConfig(merged);
        saveBootConfig({ config: merged, authenticated: r.authenticated });
      } else {
        setConfig(defaultConfig);
      }
      setConfigIsDefault(false);
    } catch (e) {
      if (isUnauthorized(e)) {
        clearBootCache();
        setAuthed(false);
        setSnapshot(null);
      }
      throw e;
    }
  }, []);

  useEffect(() => {
    void refreshIconLibraryFromDb().catch(() => []);
    (async () => {
      try {
        const [cfgRes, sessRes] = await Promise.allSettled([loadConfig(), api.session()]);
        if (sessRes.status === "fulfilled") {
          const s = sessRes.value;
          setCollectorConfigured(s.collectorConfigured);
          setUsername(s.username || null);
          setInLanHint(Boolean(s.inLanHint));
          setTurnstileSiteKey(s.turnstileSiteKey || null);
          setTurnstileRequired(Boolean(s.turnstileRequired));
          if (s.inLanHint) {
            updateBootInLanHint(true);
          } else if (!s.collectorConfigured) {
            updateBootInLanHint(false);
          }
          if (!s.authenticated) {
            setAuthed(false);
            setSnapshot(null);
          }
        }
        if (cfgRes.status === "rejected") {
          const e = cfgRes.reason;
          if (!isUnauthorized(e)) console.warn(e);
          if (!initialBoot) {
            setConfigIsDefault(true);
          }
        }
      } finally {
        setReady(true);
      }
    })();
  }, [loadConfig, initialBoot]);

  const activeSite = previewSite ? { ...config.site, ...previewSite } : config.site;
  const autoDetectEnabled = activeSite.network?.autoDetect ?? true;
  const probeUrl = (activeSite.network?.probeUrl || "").trim();

  const runClientFallbackProbe = useCallback(async (opts: {
    canUseDirectIp: boolean;
    probeUrl: string;
  }): Promise<{ directHit: boolean; probeHit: boolean }> => {
    if (opts.canUseDirectIp) {
      const ip = await fetchDirectDomesticIp(2500);
      if (ip) {
        try {
          const res = await api.verifyNetwork(ip);
          if (res.inLan) {
            return { directHit: true, probeHit: false };
          }
        } catch { /* ignore and fallback to optional probeUrl */ }
      }
    }
    if (opts.probeUrl) {
      const hit = await probeLanEndpoint(opts.probeUrl, 1600);
      return { directHit: false, probeHit: hit };
    }
    return { directHit: false, probeHit: false };
  }, []);

  const recheckNetwork = useCallback(async () => {
    const seq = ++netCheckSeqRef.current;
    setNetDetecting(true);
    try {
      let nextHint = inLanHint;
      let nextCollectorConfigured = collectorConfigured;
      try {
        const s = await api.session();
        if (seq !== netCheckSeqRef.current) return;
        nextHint = Boolean(s.inLanHint);
        nextCollectorConfigured = Boolean(s.collectorConfigured);
        setCollectorConfigured(nextCollectorConfigured);
        setInLanHint(nextHint);
      } catch { /* ignore */ }

      const hostname = getPageHostname();
      if (autoDetectEnabled && !isPrivateHostname(hostname) && !nextHint && (nextCollectorConfigured || probeUrl)) {
        const res = await runClientFallbackProbe({ canUseDirectIp: nextCollectorConfigured, probeUrl });
        if (seq !== netCheckSeqRef.current) return;
        setDirectIpHit(res.directHit);
        setProbeHit(res.probeHit);
        updateBootInLanHint(res.directHit || res.probeHit);
      } else {
        setDirectIpHit(false);
        setProbeHit(false);
        updateBootInLanHint(Boolean(nextHint));
      }
    } finally {
      if (seq === netCheckSeqRef.current) setNetDetecting(false);
    }
  }, [autoDetectEnabled, collectorConfigured, inLanHint, probeUrl, runClientFallbackProbe]);

  // 自动识别开启且第 1 层未命中时：优先走国内直连出口校验（兼容代理分流），再回退可选内网探针
  useEffect(() => {
    const hostname = getPageHostname();
    if (!ready || networkPref !== "auto" || !autoDetectEnabled || isPrivateHostname(hostname) || inLanHint) {
      setDirectIpHit(false);
      setProbeHit(false);
      return;
    }
    if (!collectorConfigured && !probeUrl) {
      setDirectIpHit(false);
      setProbeHit(false);
      updateBootInLanHint(false);
      return;
    }
    let alive = true;
    const seq = ++netCheckSeqRef.current;
    setNetDetecting(true);
    runClientFallbackProbe({ canUseDirectIp: collectorConfigured, probeUrl })
      .then((res) => {
        if (!alive || seq !== netCheckSeqRef.current) return;
        setDirectIpHit(res.directHit);
        setProbeHit(res.probeHit);
        updateBootInLanHint(res.directHit || res.probeHit);
      })
      .finally(() => {
        if (alive && seq === netCheckSeqRef.current) setNetDetecting(false);
      });
    return () => { alive = false; };
  }, [ready, networkPref, autoDetectEnabled, collectorConfigured, inLanHint, probeUrl, runClientFallbackProbe]);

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
        hostname: getPageHostname(),
        inLanHint,
        directIpHit,
        probeHit,
      }),
    [networkPref, autoDetectEnabled, inLanHint, directIpHit, probeHit],
  );

  /* 快照轮询（登录后） */
  const refreshLatest = useCallback(async () => {
    try {
      const snap = await api.latest();
      setSnapshot(snap);
      setDemoMode(false);
      setCollectorConfigured(true);
      saveBootMonitorSnapshot(snap);
    } catch (e) {
      if (isUnauthorized(e)) {
        clearBootCache();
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
    const intervalMs = wsConnected ? 60_000 : 30_000;
    const t = window.setInterval(refreshLatest, intervalMs);
    return () => window.clearInterval(t);
  }, [authed, wsConnected, refreshLatest]);

  // Durable Object WebSocket 实时通道：秒级推送监控快照、云端待办与配置热更新
  useEffect(() => {
    if (!authed) {
      setWsConnected(false);
      return;
    }
    const conn = connectRealtime({
      onStatusChange: setWsConnected,
      onEvent: (ev) => {
        if (ev.type === "snapshot" && ev.payload && typeof ev.payload === "object") {
          const snap = ev.payload as Snapshot & { stale?: boolean };
          setSnapshot(snap);
          setDemoMode(false);
          setCollectorConfigured(true);
          saveBootMonitorSnapshot(snap);
        } else if (ev.type === "todos:updated" && ev.payload) {
          window.dispatchEvent(new CustomEvent("nav:todos-updated", { detail: ev.payload }));
        } else if (ev.type === "notes:updated" && ev.payload) {
          window.dispatchEvent(new CustomEvent("nav:notes-updated", { detail: ev.payload }));
        } else if (ev.type === "config:updated" && ev.payload && typeof ev.payload === "object") {
          const nextVer = Number((ev.payload as { version?: number }).version || 0);
          if (nextVer > latestConfigVerRef.current) {
            void loadConfig();
          }
        }
      },
    });
    return () => conn.dispose();
  }, [authed, loadConfig]);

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

  const login = useCallback(async (user: string, password: string, turnstileToken?: string) => {
    try {
      const r = await api.login(user, password, turnstileToken);
      setAuthed(true);
      setTurnstileRequired(false);
      setUsername(r.username || user);
      await loadConfig();
      try {
        const s = await api.session();
        setInLanHint(Boolean(s.inLanHint));
        setTurnstileSiteKey(s.turnstileSiteKey || null);
        setTurnstileRequired(Boolean(s.turnstileRequired));
      } catch { /* ignore */ }
      await refreshLatest();
    } catch (e) {
      if ((e as { turnstileRequired?: boolean })?.turnstileRequired) {
        setTurnstileRequired(true);
      }
      throw e;
    }
  }, [loadConfig, refreshLatest]);

  const updateAccount = useCallback(async (payload: { currentPassword: string; newUsername?: string; newPassword?: string }) => {
    const r = await api.updateAccount(payload);
    if (r.username) setUsername(r.username);
    return r.username;
  }, []);

  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* ignore */ }
    clearBootCache();
    setAuthed(false);
    setUsername(null);
    setAdmin(false);
    setSnapshot(null);
    setDemoMode(false);
    void syncAppBadge(0);
    void clearSwApiCache();
    await loadConfig();
  }, [loadConfig]);

  const saveConfig = useCallback(async (next: NavConfig, opts?: { silent?: boolean }) => {
    const r = await api.putConfig(next);
    const saved = { ...next, version: r.version };
    latestConfigVerRef.current = r.version;
    setConfig(saved);
    setConfigIsDefault(false);
    saveBootConfig({ config: saved, authenticated: true, inLanHint });
    if (!opts?.silent) toast("配置已保存");
  }, [toast, inLanHint]);

  const resetConfig = useCallback(async () => {
    const base = cloneConfig(defaultConfig);
    await saveConfig(base);
  }, [saveConfig]);

  const value = useMemo<Store>(
    () => ({
      ready, authed, username, collectorConfigured, config, configIsDefault, previewSite, setPreviewSite, admin, setAdmin,
      snapshot, demoMode, history, turnstileSiteKey, turnstileRequired, login, logout, updateAccount, saveConfig, resetConfig,
      refreshLatest, fetchHistory, toast, dismissToast, toasts,
      networkPref, setNetworkPref, effectiveNet, netSource, netDetecting, recheckNetwork,
      lastAiReport, setLastAiReport,
    }),
    [ready, authed, username, collectorConfigured, config, configIsDefault, previewSite, admin, snapshot, demoMode, history, turnstileSiteKey, turnstileRequired,
      login, logout, updateAccount, saveConfig, resetConfig, refreshLatest, fetchHistory, toast, dismissToast, toasts,
      networkPref, setNetworkPref, effectiveNet, netSource, netDetecting, recheckNetwork, lastAiReport],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
