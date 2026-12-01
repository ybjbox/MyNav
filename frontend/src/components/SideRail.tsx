/* 左侧分类导航（HyperOS 悬浮暗色磨砂胶囊竖排；移动端 <=768px 改为顶部横向可滚动胶囊条）。
 * 点击分类直接切换当前视图（主页 / 分组），底部为告警与设置。 */
import { useEffect, useRef, useState } from "react";
import {
  IconBell, IconBox, IconFolder, IconGlobe, IconGrid, IconLayers,
  IconPlus, IconServer, IconSliders, IconStar,
} from "./icons";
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
  netSourceLabel?: string;
  onToggleNetwork?: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollEdge, setScrollEdge] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });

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

  // 窄屏顶部横向胶囊切换标签时，自动将当前激活项平滑滚入居中位置
  useEffect(() => {
    if (typeof window === "undefined" || window.innerWidth > 768) return;
    const activeEl = scrollRef.current?.querySelector<HTMLElement>('.railitem[aria-current="page"]');
    activeEl?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [props.activeTab]);

  const isLan = props.effectiveNet === "lan";
  const isManual = props.networkPref && props.networkPref !== "auto";
  const netTitle = `当前${isLan ? "内网" : "外网"}模式${props.netSourceLabel ? `（${props.netSourceLabel}）` : ""} · 点击切换`;

  return (
    <nav className="siderail" aria-label="分类导航">
      <div
        ref={scrollRef}
        className={`siderail-inner${scrollEdge.left ? " fade-left" : ""}${scrollEdge.right ? " fade-right" : ""}`}
      >
        <button
          type="button"
          className={`railitem${props.activeTab === "home" ? " on" : ""}`}
          title="主页"
          aria-label="主页"
          aria-current={props.activeTab === "home" ? "page" : undefined}
          onClick={() => props.onSelectTab("home")}
        >
          <IconGrid size={18} />
          <span className="rail-label">主页</span>
        </button>

        {props.groups.map((g) => {
          const Icon = groupIcon(g.name);
          const active = props.activeTab === g.id;
          return (
            <button
              key={g.id}
              type="button"
              className={`railitem${active ? " on" : ""}`}
              title={g.name}
              aria-label={`分类 ${g.name}`}
              aria-current={active ? "page" : undefined}
              onClick={() => props.onSelectTab(g.id)}
            >
              <Icon size={18} />
              <span className="rail-label">{g.name}</span>
            </button>
          );
        })}

        <div className="rail-sep" role="separator" aria-hidden="true" />

        {props.admin && (
          <button type="button" className="railitem" title="添加分组" aria-label="添加分组" onClick={props.onAdd}>
            <IconPlus size={18} />
            <span className="rail-label">添加</span>
          </button>
        )}

        {props.showNetworkToggle && props.onToggleNetwork && (
          <button
            type="button"
            className={`railitem rail-net${isLan ? " is-lan" : " is-wan"}${isManual ? " is-manual" : ""}`}
            title={netTitle}
            aria-label={netTitle}
            onClick={props.onToggleNetwork}
          >
            {isLan ? <IconServer size={18} /> : <IconGlobe size={18} />}
            <span className="rail-label">{isLan ? "内网" : "外网"}</span>
            <span className={`rail-net-dot${isLan ? " is-lan" : " is-wan"}`} aria-hidden="true" />
          </button>
        )}

        {props.authed && props.onAlerts && (
          <button
            type="button"
            className="railitem rail-bell"
            title="告警通知"
            aria-label={`告警，${props.activeAlerts || 0} 条活动`}
            onClick={props.onAlerts}
          >
            <IconBell size={18} />
            <span className="rail-label">告警</span>
            {(props.activeAlerts || 0) > 0 && <span className="rail-badge">{props.activeAlerts}</span>}
          </button>
        )}

        <button type="button" className="railitem" title="设置" aria-label="设置" onClick={props.onSettings}>
          <IconSliders size={18} />
          <span className="rail-label">设置</span>
        </button>
      </div>
    </nav>
  );
}
