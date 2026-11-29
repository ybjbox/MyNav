/* 组件区：react-grid-layout v2 声明式 8 列自由拖拽 + 自由缩放 Bento 网格 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Responsive,
  verticalCompactor,
  type Layout,
  type LayoutItem,
} from "react-grid-layout";
import "react-grid-layout/css/styles.css";

import { manifestOf } from "./registry";
import { IconGrip, IconPlus } from "../components/icons";
import { widgetSizeToWH } from "../lib/widgetLayout";
import { formatWidgetSizeBadge } from "../lib/navInteraction";
import type { WidgetInstance, WidgetSize, WidgetType } from "../types";

/** 将旧版预设 size/span 映射为 8 列网格初始宽高 */
function defaultWH(w: WidgetInstance): { w: number; h: number } {
  if (typeof w.w === "number" && typeof w.h === "number" && w.w >= 1 && w.h >= 1) {
    return { w: w.w, h: w.h };
  }
  const sz = w.size || (w.span === 2 ? "4x2" : manifestOf(w.type)?.defaultSize) || "2x1";
  return widgetSizeToWH(sz);
}

export function WidgetDragPreview({ inst }: { inst: WidgetInstance }) {
  const m = manifestOf(inst.type);
  if (!m) return null;
  const Comp = m.Component;
  return (
    <div style={{ width: "100%", height: "100%", borderRadius: 22, overflow: "hidden" }}>
      <Comp admin={false} inst={inst} data={inst.data} />
    </div>
  );
}

export function WidgetsSection(props: {
  widgets: WidgetInstance[];
  admin: boolean;
  onTrend: (id: string) => void;
  onReorder?: (oldIdx: number, newIdx: number) => void;
  onLayoutChange?: (items: { id: string; x: number; y: number; w: number; h: number }[]) => void;
  onAdd: (type: WidgetType) => void;
  onRemove: (id: string) => void;
  onToggleSpan?: (id: string) => void;
  onCycleSize?: (id: string, nextSize: WidgetSize) => void;
  onUpdateWidgetData?: (id: string, nextData: Record<string, unknown>) => void;
  onOpenStore?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const sync = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) setWidth((prev) => (prev === next ? prev : next));
    };
    sync();
    const raf = window.requestAnimationFrame(sync);
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);

  const mounted = width > 0;
  const activeCols = width >= 820 ? 8 : width >= 520 ? 4 : 2;
  const inferredBp = activeCols === 8 ? "lg" : activeCols === 4 ? "md" : "sm";
  const [breakpoint, setBreakpoint] = useState<string>(inferredBp);

  useEffect(() => {
    if (width > 0) setBreakpoint(inferredBp);
  }, [width, inferredBp]);

  const lgLayout: LayoutItem[] = useMemo(() => {
    let autoX = 0;
    let autoY = 0;
    return props.widgets.map((w) => {
      const dim = defaultWH(w);
      const hasPos = typeof w.x === "number" && typeof w.y === "number";
      let x = hasPos ? w.x! : autoX;
      let y = hasPos ? w.y! : autoY;
      if (!hasPos) {
        if (autoX + dim.w > 8) {
          autoX = 0;
          autoY += 2;
          x = 0;
          y = autoY;
        }
        autoX += dim.w;
      }
      return {
        i: w.id,
        x,
        y,
        w: dim.w,
        h: dim.h,
        minW: 1,
        minH: 1,
        maxW: 8,
      };
    });
  }, [props.widgets]);

  // 基于桌面 8 列布局安全派生平板（4 列）与移动端（2 列）布局，避免压缩坐标反向覆写桌面配置
  const layouts = useMemo(() => {
    const derive = (cols: number): LayoutItem[] => {
      let curX = 0;
      let curY = 0;
      let rowH = 0;
      const ordered = [...lgLayout].sort((a, b) => a.y - b.y || a.x - b.x);
      return ordered.map((it) => {
        const w = cols === 4
          ? Math.max(1, Math.min(4, Math.round(it.w / 2)))
          : it.w >= 4 ? 2 : 1;
        const h = cols === 2 ? Math.min(it.h, 3) : it.h;
        if (curX + w > cols) {
          curX = 0;
          curY += rowH || 2;
          rowH = 0;
        }
        const item: LayoutItem = {
          i: it.i,
          x: curX,
          y: curY,
          w,
          h,
          minW: 1,
          minH: 1,
          maxW: cols,
        };
        curX += w;
        rowH = Math.max(rowH, h);
        return item;
      });
    };
    return { lg: lgLayout, md: derive(4), sm: derive(2) };
  }, [lgLayout]);

  const handleLayoutChange = (current: Layout) => {
    // 仅在桌面 8 列断点（lg）持久化坐标与尺寸，防止平板/手机窄屏布局覆写桌面配置
    if (!props.admin || !props.onLayoutChange || breakpoint !== "lg" || activeCols !== 8) return;
    // 仅在有实际坐标或尺寸变化时同步，避免初次挂载无谓触发 dirty
    let changed = false;
    const updates = current.map((it) => {
      const orig = props.widgets.find((w) => w.id === it.i);
      const dim = orig ? defaultWH(orig) : { w: it.w, h: it.h };
      if (!orig || orig.x !== it.x || orig.y !== it.y || dim.w !== it.w || dim.h !== it.h) {
        changed = true;
      }
      return { id: it.i, x: it.x, y: it.y, w: it.w, h: it.h };
    });
    if (changed && updates.length > 0) {
      props.onLayoutChange(updates);
    }
  };

  const colWidth = width > 0 ? (width - 14 * (activeCols - 1)) / activeCols : 116;
  const rowHeight = activeCols === 8
    ? Math.max(76, Math.min(96, Math.round(colWidth * 0.78)))
    : activeCols === 4
      ? Math.max(80, Math.min(104, Math.round(colWidth * 0.66)))
      : Math.max(78, Math.min(96, Math.round(colWidth * 0.54)));

  const canArrange = props.admin && activeCols === 8;

  return (
    <section className="block" aria-label="组件">
      <div ref={containerRef} className={`wetab-rgl${props.admin ? " is-admin" : ""}`} style={{ marginBottom: 18 }}>
        {mounted && (
          <Responsive
            key={inferredBp}
            width={width}
            layouts={layouts}
            breakpoints={{ lg: 820, md: 520, sm: 0 }}
            cols={{ lg: 8, md: 4, sm: 2 }}
            rowHeight={rowHeight}
            margin={[14, 14]}
            containerPadding={[0, 0]}
            dragConfig={{
              enabled: canArrange,
              handle: ".wetab-wcard",
              cancel: "input, textarea, button, select, a, .no-drag",
            }}
            resizeConfig={{
              enabled: canArrange,
              handles: ["e", "se", "s", "sw", "w"],
            }}
            compactor={verticalCompactor}
            onBreakpointChange={(bp) => setBreakpoint(bp)}
            onLayoutChange={handleLayoutChange}
          >
            {props.widgets.map((inst) => {
              const m = manifestOf(inst.type);
              if (!m) return null;
              const Comp = m.Component;
              const dim = defaultWH(inst);
              const sizeBadge = formatWidgetSizeBadge(dim.w, dim.h);

              return (
                <div key={inst.id} className="wetab-rgl-item">
                  <div
                    className="widget wetab-widget"
                    style={{
                      height: "100%",
                      display: "flex",
                      flexDirection: "column",
                      background: "transparent",
                      border: "none",
                      boxShadow: "none",
                      padding: 0,
                    }}
                    aria-label={`组件 ${m.name}`}
                  >
                    {props.admin && (
                      <div className="wetab-wtools no-drag">
                        {canArrange && (
                          <span
                            className="drag-handle"
                            title="拖拽卡片调整位置，拖动右下角/边缘自由调整大小"
                            style={{ display: "inline-flex", padding: 2 }}
                          >
                            <IconGrip size={12} />
                          </span>
                        )}
                        {canArrange && props.onCycleSize ? (
                          <button
                            type="button"
                            className="wetab-size-btn"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => props.onCycleSize?.(inst.id, sizeBadge.nextPreset)}
                            title={`当前 ${sizeBadge.label}${sizeBadge.isStandard ? "" : "（自由缩放）"}，点击切换预设尺寸（1×1 / 2×1 / 2×2 / 4×2）`}
                            aria-label={`切换 ${m.name} 尺寸，当前 ${sizeBadge.label}`}
                          >
                            {sizeBadge.label}
                          </button>
                        ) : (
                          <span
                            className="wetab-size-readonly"
                            title={canArrange ? "当前网格尺寸（可拖动边缘自由缩放）" : "桌面宽屏下可拖动调整尺寸与排版"}
                          >
                            {sizeBadge.label}
                          </span>
                        )}
                        <button
                          type="button"
                          className="wetab-wtools-del"
                          title="移除组件"
                          aria-label={`移除组件 ${m.name}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => props.onRemove(inst.id)}
                        >
                          ×
                        </button>
                      </div>
                    )}

                    <div
                      className={`wetab-wcard${canArrange ? " is-admin" : ""}`}
                      style={{
                        flex: 1,
                        minHeight: 0,
                        borderRadius: 22,
                        overflow: "hidden",
                        position: "relative",
                        containerType: "size",
                        containerName: "wcard",
                        cursor: canArrange ? "grab" : undefined,
                        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.65)",
                      }}
                    >
                      <div className="wbody" style={{ height: "100%", padding: 0 }}>
                        <Comp
                          admin={props.admin}
                          inst={inst}
                          data={inst.data}
                          onTrend={props.onTrend}
                          onUpdateData={
                            props.admin && props.onUpdateWidgetData
                              ? (nextData) => props.onUpdateWidgetData?.(inst.id, nextData)
                              : undefined
                          }
                        />
                      </div>
                    </div>

                    <div className="wetab-wlabel">
                      {m.name}
                    </div>
                  </div>
                </div>
              );
            })}
          </Responsive>
        )}
      </div>

      {props.admin && (
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="addwidget"
            style={{ width: "100%" }}
            onClick={() => props.onOpenStore?.()}
          >
            <IconPlus size={18} />
            {canArrange ? "添加组件（管理模式下可拖动小组件边缘或角标自由缩放）" : "添加组件（窄屏自动适配排版，桌面宽屏可自由拖拽缩放）"}
          </button>
        </div>
      )}
    </section>
  );
}
