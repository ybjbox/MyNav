/* 常访小组件：按本机点击统计最常用站点（WeTab 纯白 Bento 卡片，自适应 1×1 / 2×1 / 2×2 / 4×2） */
import { useEffect, useMemo, useState } from "react";
import { IconBlock } from "../components/IconBlock";
import { IconFlame } from "../components/icons";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { loadVisits, recordVisit, VISITS_EVENT } from "../lib/storage";
import { resolveServiceUrl } from "../lib/networkMode";
import { useStore } from "../state/store";
import type { WidgetProps } from "./registry";

export function WidgetFrequent(props: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const { config, effectiveNet } = useStore();
  const isLan = effectiveNet === "lan";
  const [visitsTick, setVisitsTick] = useState(0);

  useEffect(() => {
    const bump = () => setVisitsTick((n) => n + 1);
    const onStorage = (e: StorageEvent) => { if (!e.key || e.key === "nav.visits") bump(); };
    window.addEventListener(VISITS_EVENT, bump);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(VISITS_EVENT, bump);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const visits = useMemo(() => loadVisits(), [config.version, visitsTick]);

  const items = useMemo(() => {
    const all: { id: string; name: string; url: string; lanUrl?: string; icon?: string; count: number; last: number }[] = [];
    const seen = new Set<string>();
    const collect = (s: { id: string; name: string; url: string; lanUrl?: string; icon?: string }) => {
      if (seen.has(s.id)) return;
      const v = visits[s.id];
      if (v && v.count > 0) {
        seen.add(s.id);
        all.push({ id: s.id, name: s.name, url: s.url, lanUrl: s.lanUrl, icon: s.icon, count: v.count, last: v.last });
      }
    };
    for (const g of config.groups) {
      for (const s of g.services) {
        if (Array.isArray(s.children)) {
          for (const c of s.children) collect(c);
        } else {
          collect(s);
        }
      }
    }
    const sorted = all.sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 16);
    if (sorted.length >= 2) return { list: sorted, fallback: false };

    // 暂无足够点击记录时，按分组顺序收集最多 12 个站点（2×2 / 4×2 饱满，1×1 / 2×1 由容器高度自然裁剪/滚动）
    const defaults: { id: string; name: string; url: string; lanUrl?: string; icon?: string; count: number; last: number }[] = [];
    const defSeen = new Set<string>();
    for (const g of config.groups) {
      for (const s of g.services) {
        if (Array.isArray(s.children)) continue;
        if (defSeen.has(s.id)) continue;
        defSeen.add(s.id);
        defaults.push({ id: s.id, name: s.name, url: s.url, lanUrl: s.lanUrl, icon: s.icon, count: 0, last: 0 });
        if (defaults.length >= 12) break;
      }
      if (defaults.length >= 12) break;
    }
    return { list: defaults, fallback: true };
  }, [config.groups, visits]);

  return (
    <div className="widget-frequent">
      <div className="wf-head">
        <span className="wf-title">
          <span className={`wf-title-ico${hasCustomIcon ? " is-custom" : ""}`}>
            <WidgetIcon icon={props.inst?.icon} name="常用图标" size={15} fallback={<IconFlame size={15} />} />
          </span>
          常用图标
        </span>
        <span className="wf-sub">
          {items.fallback ? "推荐 · 按点击自动更新" : "按本机点击统计"}
        </span>
      </div>

      {items.list.length === 0 ? (
        <div className="wf-empty">暂无常用图标</div>
      ) : (
        <div className="wf-grid">
          {items.list.map((t) => (
            <a
              key={t.id}
              href={resolveServiceUrl(t, isLan)}
              target="_blank"
              rel="noopener noreferrer"
              className="wf-item"
              onClick={() => recordVisit(t.id)}
              title={t.count > 0 ? `${t.name} · 已访问 ${t.count} 次` : t.name}
            >
              <IconBlock className="ico-block wf-ico" url={t.url || t.lanUrl || ""} name={t.name} icon={t.icon} size={22} />
              <span className="wf-name">{t.name}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
