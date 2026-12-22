/* 左侧分类导航（HyperOS 悬浮暗色磨砂胶囊竖排；移动端 <=768px 改为顶部横向可滚动胶囊条）。
 * 点击分类直接切换当前视图（主页 / 分组），底部为告警与设置。 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Badge } from "antd";
import {
  IconBell, IconBox, IconEdit, IconFolder, IconGlobe, IconGrid, IconLayers,
  IconPlus, IconServer, IconSliders, IconStar, IconX,
} from "./icons";
import { Tip } from "./Tip";
import type { Group } from "../types";

function groupIcon(name: string) {
  const n = name.toLowerCase();
  if (/工具|软件|开发|tools?|dev/i.test(n)) return IconBox;
  if (/ai|办公|效率|office/i.test(n)) return IconLayers;
  if (/监控|设备|路由|nas|server|monitor|自托管/i.test(n)) return IconServer;
  if (/常用|收藏|推荐|fav|star/i.test(n)) return IconStar;
  if (/影音|视频|音乐|video|media/i.test(n)) return IconGlobe;
  if (/文件|folder|文档/i.test(n)) return IconFolder;
  return IconLayers;
}

export function SideRail(props: {
  groups: Group[];
  activeTab: string;
  onSelectTab: (tab: string) => void;
  authed: boolean;
  admin: boolean;
  activeAlerts?: number;
  onAlerts?: () => void;
  onSettings: () => void;
  onAdd: () => void;
  showNetworkToggle?: boolean;
  effectiveNet?: "lan" | "wan";
  networkPref?: "auto" | "lan" | "wan";
  netDetecting?: boolean;
  netSourceLabel?: string;
  onToggleNetwork?: () => void;
  onToggleEdit?: () => void;
}) {
  const railRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const netBtnRef = useRef<HTMLButtonElement | null>(null);
  const [scrollEdge, setScrollEdge] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [netPillState, setNetPillState] = useState<"hidden" | "visible" | "leaving">("hidden");
  const [netPillTop, setNetPillTop] = useState<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const shownScrollYRef = useRef(0);
  const hasShownInitialRef = useRef(false);
  const prevNetKeyRef = useRef<string | null>(null);

  const clearPillTimers = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const dismissNetPill = useCallback(() => {
    clearPillTimers();
    setNetPillState((cur) => {
      if (cur !== "visible") return cur;
      leaveTimerRef.current = window.setTimeout(() => {
        leaveTimerRef.current = null;
        setNetPillState("hidden");
      }, 220);
      return "leaving";
    });
  }, [clearPillTimers]);

  const triggerNetPill = useCallback(() => {
    clearPillTimers();
    shownScrollYRef.current = typeof window !== "undefined" ? window.scrollY : 0;
    setNetPillState("visible");
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      dismissNetPill();
    }, 3800);
  }, [clearPillTimers, dismissNetPill]);

  useEffect(() => clearPillTimers, [clearPillTimers]);

  // 每次刷新/首次加载就绪后，在导航按钮旁弹出内外网状态胶囊（稍延时更顺滑）
  useEffect(() => {
    if (!props.showNetworkToggle || props.netDetecting || hasShownInitialRef.current) return;
    hasShownInitialRef.current = true;
    prevNetKeyRef.current = `${props.effectiveNet || "wan"}:${props.networkPref || "auto"}`;
    const t = window.setTimeout(() => {
      triggerNetPill();
    }, 180);
    return () => window.clearTimeout(t);
  }, [props.showNetworkToggle, props.netDetecting, props.effectiveNet, props.networkPref, triggerNetPill]);

  // 网络状态发生变化（如自动重检或手动切换）且未打开菜单时，再次弹出提示
  useEffect(() => {
    if (!props.showNetworkToggle || !hasShownInitialRef.current) return;
    const key = `${props.effectiveNet || "wan"}:${props.networkPref || "auto"}`;
    if (prevNetKeyRef.current === key) return;
    prevNetKeyRef.current = key;
    if (!mobileOpen && !props.netDetecting) {
      triggerNetPill();
    }
  }, [props.showNetworkToggle, props.effectiveNet, props.networkPref, props.netDetecting, mobileOpen, triggerNetPill]);

  // 展开导航浮层时立即隐藏提示胶囊，避免视觉干扰
  useEffect(() => {
    if (mobileOpen) {
      clearPillTimers();
      setNetPillState("hidden");
    }
  }, [mobileOpen, clearPillTimers]);

  // 页面开始向下/向上滚动超过 8px 后自动收起胶囊提示
  useEffect(() => {
    if (netPillState !== "visible") return;
    const onScroll = () => {
      if (Math.abs(window.scrollY - shownScrollYRef.current) > 8) {
        dismissNetPill();
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [netPillState, dismissNetPill]);

  // 桌面端精确对齐侧边栏里的「内网/外网」按钮垂直中线
  useLayoutEffect(() => {
    const syncPos = () => {
      if (typeof window === "undefined" || window.innerWidth <= 768 || !railRef.current || !netBtnRef.current) {
        setNetPillTop(null);
        return;
      }
      const railRect = railRef.current.getBoundingClientRect();
      const btnRect = netBtnRef.current.getBoundingClientRect();
      setNetPillTop(Math.round(btnRect.top + btnRect.height / 2 - railRect.top));
    };
    if (netPillState === "hidden") return;
    syncPos();
    const scroller = scrollRef.current;
    window.addEventListener("resize", syncPos);
    scroller?.addEventListener("scroll", syncPos, { passive: true });
    return () => {
      window.removeEventListener("resize", syncPos);
      scroller?.removeEventListener("scroll", syncPos);
    };
  }, [netPillState, props.showNetworkToggle, props.groups.length, props.authed, props.admin, mobileOpen]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const syncEdges = () => {
      const hasOverflow = el.scrollWidth - el.clientWidth > 4;
      setScrollEdge({
        left: hasOverflow && el.scrollLeft > 4,
        right: hasOverflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      });
    };
    syncEdges();
    el.addEventListener("scroll", syncEdges, { passive: true });
    window.addEventListener("resize", syncEdges);
    const ro = new ResizeObserver(syncEdges);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", syncEdges);
      window.removeEventListener("resize", syncEdges);
      ro.disconnect();
    };
  }, [props.groups.length, props.authed, props.admin, props.showNetworkToggle]);

  // 移动端浮层展开时监听 Escape 与视口切回桌面自动收起
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth > 768) setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [mobileOpen]);

  // 窄屏展开浮层时，滚动定位当前激活项
  useEffect(() => {
    if (typeof window === "undefined" || (window.innerWidth <= 768 && !mobileOpen)) return;
    const activeEl = scrollRef.current?.querySelector<HTMLElement>('.railitem[aria-current="page"]');
    activeEl?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [props.activeTab, mobileOpen]);

  const runAndClose = (fn: () => void) => {
    fn();
    setMobileOpen(false);
  };

  const isLan = props.effectiveNet === "lan";
  const isManual = props.networkPref && props.networkPref !== "auto";
  const netTitle = `当前${isLan ? "内网" : "外网"}模式${props.netSourceLabel ? `（${props.netSourceLabel}）` : ""} · 点击切换`;

  return (
    <>
      {mobileOpen && (
        <div
          className="siderail-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <nav ref={railRef} className={`siderail${mobileOpen ? " is-open" : ""}`} aria-label="分类导航">
        <div
          id="siderail-nav-panel"
          ref={scrollRef}
          className={`siderail-inner${scrollEdge.left ? " fade-left" : ""}${scrollEdge.right ? " fade-right" : ""}`}
        >
          <Tip title="主页" placement="right">
            <button
              type="button"
              className={`railitem${props.activeTab === "home" ? " on" : ""}`}
              aria-label="主页"
              aria-current={props.activeTab === "home" ? "page" : undefined}
              onClick={() => runAndClose(() => props.onSelectTab("home"))}
            >
              <IconGrid size={18} />
              <span className="rail-label">主页</span>
            </button>
          </Tip>

          {props.groups.map((g) => {
            const Icon = groupIcon(g.name);
            const active = props.activeTab === g.id;
            return (
              <Tip key={g.id} title={g.name} placement="right">
                <button
                  type="button"
                  className={`railitem${active ? " on" : ""}`}
                  aria-label={`分类 ${g.name}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => runAndClose(() => props.onSelectTab(g.id))}
                >
                  <Icon size={18} />
                  <span className="rail-label">{g.name}</span>
                </button>
              </Tip>
            );
          })}

          <div className="rail-sep" role="separator" aria-hidden="true" />

          {props.admin && (
            <Tip title="添加分组" placement="right">
              <button type="button" className="railitem" aria-label="添加分组" onClick={() => runAndClose(props.onAdd)}>
                <IconPlus size={18} />
                <span className="rail-label">添加</span>
              </button>
            </Tip>
          )}

          {props.showNetworkToggle && props.onToggleNetwork && (
            <Tip title={netTitle} placement="right" disabled={netPillState === "visible"}>
              <button
                ref={netBtnRef}
                type="button"
                className={`railitem rail-net${isLan ? " is-lan" : " is-wan"}${isManual ? " is-manual" : ""}${props.netDetecting ? " is-detecting" : ""}`}
                aria-label={netTitle}
                onClick={props.onToggleNetwork}
              >
                {isLan ? <IconServer size={18} /> : <IconGlobe size={18} />}
                <span className="rail-label">{props.netDetecting ? "检测中" : isLan ? "内网" : "外网"}</span>
                <span
                  className={`rail-net-dot${props.netDetecting ? " is-detecting" : isLan ? " is-lan" : " is-wan"}`}
                  aria-hidden="true"
                />
              </button>
            </Tip>
          )}

          {props.authed && props.onAlerts && (
            <Tip title="告警通知" placement="right">
              <button
                type="button"
                className="railitem rail-bell"
                aria-label={`告警，${props.activeAlerts || 0} 条活动`}
                onClick={() => runAndClose(props.onAlerts!)}
              >
                <Badge
                  count={props.activeAlerts || 0}
                  size="small"
                  overflowCount={99}
                  offset={[5, -2]}
                  style={{ color: "inherit", boxShadow: "none" }}
                >
                  <span style={{ display: "inline-flex", color: "inherit" }}>
                    <IconBell size={18} />
                  </span>
                </Badge>
                <span className="rail-label">告警</span>
              </button>
            </Tip>
          )}

          {props.onToggleEdit && (
            <Tip title={props.admin ? "退出编辑模式" : "进入编辑模式"} placement="right">
              <button
                type="button"
                className={`railitem${props.admin ? " on" : ""}`}
                aria-label={props.admin ? "退出编辑模式" : "进入编辑模式"}
                aria-pressed={props.admin}
                onClick={() => runAndClose(props.onToggleEdit!)}
              >
                <IconEdit size={18} />
                <span className="rail-label">{props.admin ? "保存" : "编辑"}</span>
              </button>
            </Tip>
          )}

          <Tip title="设置" placement="right">
            <button type="button" className="railitem" aria-label="设置" onClick={() => runAndClose(props.onSettings)}>
              <IconSliders size={18} />
              <span className="rail-label">设置</span>
            </button>
          </Tip>
        </div>

        <div
          className="siderail-fab-row"
          style={netPillTop !== null ? ({ "--net-pill-y": `${netPillTop}px` } as CSSProperties) : undefined}
        >
          <button
            type="button"
            className={`siderail-fab${mobileOpen ? " is-open" : ""}`}
            aria-expanded={mobileOpen}
            aria-controls="siderail-nav-panel"
            aria-label={mobileOpen ? "收起导航菜单" : "展开导航菜单"}
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? (
              <IconX size={19} />
            ) : (
              <Badge
                count={props.activeAlerts || 0}
                size="small"
                overflowCount={99}
                offset={[4, -4]}
                style={{ color: "inherit", boxShadow: "none" }}
              >
                <span style={{ display: "inline-flex", color: "inherit" }}>
                  <IconGrid size={19} />
                </span>
              </Badge>
            )}
            {!mobileOpen && props.showNetworkToggle && (
              <span
                className={`siderail-fab-net${props.netDetecting ? " is-detecting" : isLan ? " is-lan" : " is-wan"}`}
                aria-hidden="true"
              />
            )}
          </button>

          {props.showNetworkToggle && !mobileOpen && netPillState !== "hidden" && (
            <button
              type="button"
              role="status"
              aria-live="polite"
              className={`siderail-net-pill${isLan ? " is-lan" : " is-wan"}${isManual ? " is-manual" : ""}${props.netDetecting ? " is-detecting" : ""}${netPillState === "leaving" ? " is-leaving" : ""}`}
              title={netTitle}
              onClick={() => {
                props.onToggleNetwork?.();
                triggerNetPill();
              }}
            >
              <span className="siderail-net-pill-dot" aria-hidden="true" />
              <span className="siderail-net-pill-label">
                {props.netDetecting ? "检测网络…" : isLan ? "内网模式" : "外网模式"}
              </span>
              <span className="siderail-net-pill-mode">{isManual ? "手动" : "自动"}</span>
            </button>
          )}
        </div>
      </nav>
    </>
  );
}
