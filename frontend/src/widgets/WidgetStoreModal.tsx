/* 组件库弹窗（Widget Store）：分类筛选 + 实时组件预览 + 尺寸选择 + 一键添加/移除 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Input, Segmented } from "antd";
import { IconX, IconPlus, IconTrash, IconRouter, IconNas, IconLink, IconSearch, IconImage } from "../components/icons";
import { IconLibraryModal } from "../components/IconLibraryModal";
import { widgetRegistry, type WidgetCategory, type WidgetManifest } from "./registry";
import { previewCanvasForSize } from "../lib/widgetLayout";
import { fitPreviewScale } from "../lib/modalHelpers";
import { fbClass, useActionFeedback } from "../lib/useActionFeedback";
import { useStore } from "../state/store";
import type { WidgetInstance, WidgetSize, WidgetType } from "../types";

const CATEGORIES: ("全部" | WidgetCategory)[] = ["全部", "效率", "资讯", "系统"];
const SIZES: WidgetSize[] = ["1x1", "2x1", "2x2", "4x2"];

function MonitorDemoPreview({ kind }: { kind?: "router" | "nas" | "service" }) {
  const showRouter = !kind || kind === "router";
  const showNas = !kind || kind === "nas";
  const showService = kind === "service";
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        padding: "12px 14px",
        boxSizing: "border-box",
        background: "rgba(255, 255, 255, 0.94)",
        color: "#0f172a",
        display: "grid",
        gridTemplateColumns: showRouter && showNas ? "1fr 1fr" : "1fr",
        gap: 8,
        alignItems: "center",
      }}
    >
      {showRouter && (
        <div style={{ background: "#f8fafc", borderRadius: 12, padding: "10px 12px", border: "1px solid rgba(15,23,42,0.08)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            <IconRouter size={13} /> 主路由
            <span style={{ marginLeft: "auto", color: "#10b981", fontSize: 10 }}>在线</span>
          </div>
          <div style={{ fontSize: 11, color: "#64748b" }}>CPU 18% · 内存 42%</div>
          <div style={{ height: 4, borderRadius: 999, background: "rgba(15,23,42,0.08)", marginTop: 6, overflow: "hidden" }}>
            <div style={{ width: "42%", height: "100%", background: "#10b981" }} />
          </div>
        </div>
      )}
      {showNas && (
        <div style={{ background: "#f8fafc", borderRadius: 12, padding: "10px 12px", border: "1px solid rgba(15,23,42,0.08)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            <IconNas size={13} /> 飞牛 NAS
            <span style={{ marginLeft: "auto", color: "#10b981", fontSize: 10 }}>在线</span>
          </div>
          <div style={{ fontSize: 11, color: "#64748b" }}>磁盘 64% · 38°C</div>
          <div style={{ height: 4, borderRadius: 999, background: "rgba(15,23,42,0.08)", marginTop: 6, overflow: "hidden" }}>
            <div style={{ width: "64%", height: "100%", background: "#2563eb" }} />
          </div>
        </div>
      )}
      {showService && (
        <div style={{ background: "#f8fafc", borderRadius: 12, padding: "10px 12px", border: "1px solid rgba(15,23,42,0.08)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            <IconLink size={13} /> OpenClash
            <span style={{ marginLeft: "auto", color: "#10b981", fontSize: 10 }}>在线</span>
          </div>
          <div style={{ fontSize: 11, color: "#64748b" }}>规则模式 · 延迟 42ms</div>
          <div style={{ height: 4, borderRadius: 999, background: "rgba(15,23,42,0.08)", marginTop: 6, overflow: "hidden" }}>
            <div style={{ width: "36%", height: "100%", background: "#10b981" }} />
          </div>
        </div>
      )}
    </div>
  );
}

function WidgetPreviewBox({ m, size, authed, icon }: { m: WidgetManifest; size: WidgetSize; authed: boolean; icon?: string }) {
  const Comp = m.Component;
  const canvas = previewCanvasForSize(size);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(0, el.clientWidth - 16);
      const h = Math.max(0, el.clientHeight - 16);
      setBoxSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const scale = fitPreviewScale(canvas.width, canvas.height, boxSize.w, boxSize.h, canvas.scale);
  const fakeInst: WidgetInstance = {
    id: `preview-${m.type}`,
    type: m.type,
    span: size === "4x2" ? 2 : m.defaultSpan,
    size,
    ...(icon ? { icon } : {}),
  };

  return (
    <div ref={boxRef} className="wstore-preview" aria-hidden="true">
      <div
        className="wstore-preview-stage"
        style={{
          width: canvas.width,
          height: canvas.height,
          transform: `scale(${scale})`,
          transformOrigin: "center center",
          borderRadius: 22,
          overflow: "hidden",
          boxShadow: "0 10px 26px rgba(15, 23, 42, 0.16)",
          containerType: "size",
          containerName: "wcard",
        }}
      >
        {(m.type === "monitor" || m.type === "monitor-router" || m.type === "monitor-nas" || m.type === "monitor-openclash") && !authed ? (
          <MonitorDemoPreview kind={m.type === "monitor-router" ? "router" : m.type === "monitor-nas" ? "nas" : m.type === "monitor-openclash" ? "service" : undefined} />
        ) : (
          <Comp admin={false} inst={fakeInst} />
        )}
      </div>
    </div>
  );
}

export function WidgetStoreModal(props: {
  widgets: WidgetInstance[];
  onAdd?: (type: WidgetType, size?: WidgetSize) => void;
  onRemove?: (id: string) => void;
  onUpdateWidgetIcon?: (id: string, icon: string | undefined) => void;
  onClose: () => void;
  onRequireLogin?: () => void;
  embedded?: boolean;
}) {
  const { authed } = useStore();
  const fb = useActionFeedback();
  const [cat, setCat] = useState<"全部" | WidgetCategory>("全部");
  const [query, setQuery] = useState("");
  const [selectedSizes, setSelectedSizes] = useState<Partial<Record<WidgetType, WidgetSize>>>({});
  const [iconPickerTarget, setIconPickerTarget] = useState<{ inst: WidgetInstance; name: string } | null>(null);

  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    if (props.embedded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [props.embedded]);

  const kw = query.trim().toLowerCase();
  const list = widgetRegistry.filter((m) => {
    if (cat !== "全部" && m.category !== cat) return false;
    if (!kw) return true;
    return (
      m.name.toLowerCase().includes(kw)
      || m.desc.toLowerCase().includes(kw)
      || m.category.toLowerCase().includes(kw)
      || m.type.toLowerCase().includes(kw)
    );
  });
  const canMutate = authed && Boolean(props.onAdd && props.onRemove);

  const body = (
    <>
      {!canMutate && (
        <div className="settings-banner" style={{ marginBottom: 12 }}>
          <span>当前为访客浏览模式：可预览全部组件与不同尺寸效果，登录后可添加或移除桌面组件。</span>
          {props.onRequireLogin && (
            <Button size="small" type="primary" onClick={props.onRequireLogin}>
              去登录
            </Button>
          )}
        </div>
      )}

      <div className="wstore-toolbar" style={{ marginTop: props.embedded ? 0 : 14 }}>
        <div className="wstore-cats">
          <Segmented
            value={cat}
            onChange={(v) => setCat(v as "全部" | WidgetCategory)}
            options={CATEGORIES}
          />
        </div>
        <Input
          allowClear
          size="small"
          className="wstore-search"
          prefix={<IconSearch size={13} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索组件名称或用途…"
          aria-label="搜索组件"
        />
      </div>

      <div className="wstore-grid">
        {list.length === 0 && (
          <div className="wstore-empty">
            <span>未找到匹配「{query.trim()}」的组件</span>
            <Button size="small" onClick={() => { setQuery(""); setCat("全部"); }}>
              重置筛选
            </Button>
          </div>
        )}
        {list.map((m) => {
          const matched = props.widgets.filter((w) => w.type === m.type);
          const existing = matched[0];
          const curSize = selectedSizes[m.type] || m.defaultSize;
          return (
            <div key={m.type} className="wstore-card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
                <span style={{ fontWeight: 600, fontSize: 14.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {m.name}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  {matched.length > 0 && (
                    <span className="wstore-count-badge">已添加 {matched.length}</span>
                  )}
                  <span
                    style={{
                      fontSize: 11,
                      padding: "2px 8px",
                      borderRadius: 999,
                      background: "var(--accent-dim)",
                      color: "var(--accent)",
                      fontWeight: 500,
                    }}
                  >
                    {m.category}
                  </span>
                </div>
              </div>

              <WidgetPreviewBox m={m} size={curSize} authed={authed} icon={existing?.icon} />

              <div style={{ fontSize: 12.5, color: "#64748b", lineHeight: 1.45 }}>{m.desc}</div>

              <Segmented
                block
                size="small"
                value={curSize}
                onChange={(sz) => setSelectedSizes((prev) => ({ ...prev, [m.type]: sz as WidgetSize }))}
                options={SIZES.map((sz) => ({ label: sz.replace("x", "×"), value: sz }))}
              />

              <div className="wstore-actions" style={{ display: "flex", gap: 8, marginTop: "auto", paddingTop: 4 }}>
                {existing ? (
                  <>
                    <Button
                      danger={!fb.get(`rem:${m.type}`)}
                      size="small"
                      className={fbClass(fb.get(`rem:${m.type}`))}
                      disabled={!canMutate}
                      icon={fb.get(`rem:${m.type}`) ? undefined : <IconTrash size={13} />}
                      style={{ flex: 1 }}
                      onClick={() => {
                        props.onRemove?.(existing.id);
                        fb.ok(`rem:${m.type}`, "✓ 已移除", 1500);
                      }}
                    >
                      {fb.get(`rem:${m.type}`)?.text || (matched.length > 1 ? `移除一个（剩 ${matched.length - 1}）` : "移除")}
                    </Button>
                    <Button
                      size="small"
                      disabled={!canMutate || !props.onUpdateWidgetIcon}
                      title={existing.icon ? "更换组件图标（图标库）" : "设置组件图标（图标库）"}
                      aria-label={`设置 ${m.name} 图标`}
                      icon={<IconImage size={13} />}
                      onClick={() => setIconPickerTarget({ inst: existing, name: m.name })}
                    >
                      图标
                    </Button>
                    <Button
                      size="small"
                      className={fbClass(fb.get(`add:${m.type}`))}
                      disabled={!canMutate}
                      title="再添加一个"
                      aria-label={`再添加一个 ${m.name}`}
                      icon={fb.get(`add:${m.type}`) ? undefined : <IconPlus size={13} />}
                      onClick={() => {
                        props.onAdd?.(m.type, curSize);
                        fb.ok(`add:${m.type}`, "✓", 1500);
                      }}
                    >
                      {fb.get(`add:${m.type}`)?.text}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="primary"
                    size="small"
                    className={fbClass(fb.get(`rem:${m.type}`))}
                    disabled={!canMutate}
                    icon={fb.get(`rem:${m.type}`) ? undefined : <IconPlus size={13} />}
                    style={{ flex: 1 }}
                    onClick={() => {
                      props.onAdd?.(m.type, curSize);
                      fb.ok(`add:${m.type}`, "✓", 1500);
                    }}
                  >
                    {fb.get(`rem:${m.type}`)?.text || (canMutate ? "添加" : "登录后可添加")}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {iconPickerTarget &&
        createPortal(
          <IconLibraryModal
            title={`设置「${iconPickerTarget.name}」图标`}
            selectedIcon={iconPickerTarget.inst.icon}
            onClose={() => setIconPickerTarget(null)}
            onPick={(entry) => {
              props.onUpdateWidgetIcon?.(iconPickerTarget.inst.id, `brand:${entry.slug}`);
              setIconPickerTarget(null);
            }}
            onReset={
              iconPickerTarget.inst.icon
                ? () => {
                    props.onUpdateWidgetIcon?.(iconPickerTarget.inst.id, undefined);
                    setIconPickerTarget(null);
                  }
                : undefined
            }
          />,
          document.body,
        )}
    </>
  );

  if (props.embedded) return body;

  return (
    <div
      className="overlay show"
      role="dialog"
      aria-modal="true"
      aria-label="组件库"
      onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}
    >
      <div className="modal" style={{ maxWidth: 740, width: "94vw" }}>
        <div className="modal-head">
          <span className="t">组件库</span>
          <button type="button" className="iconbtn close" aria-label="关闭" onClick={props.onClose}>
            <IconX size={15} />
          </button>
        </div>
        {body}
      </div>
    </div>
  );
}
