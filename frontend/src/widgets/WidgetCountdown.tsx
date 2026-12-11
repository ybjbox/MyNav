/* 纪念日 / 倒数日 WeTab 风格组件：
 * - 支持不重复 / 每年循环 / 每月循环，含闰年 2 月 29 日与 31 日安全处理
 * - 支持 6 套纯 CSS 渐变主题与高可读对比度
 * - 支持单组件多条纪念日（2×2 / 4×2 展示次要清单，1×1 / 2×1 圆点切换）
 * - 管理编辑态回写 inst.data 随云端配置同步；访客模式仅本机保存并可一键恢复默认
 * - 按容器是否显示表盘自动降频定时器（1×1 隐藏时钟时降至分钟级刷新） */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "antd";
import { IconCheck, IconEdit, IconPlus, IconRefresh, IconTrash, IconX } from "../components/icons";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { useStore } from "../state/store";
import {
  buildQuickPresets,
  computeCountdown,
  COUNTDOWN_THEMES,
  formatDateZh,
  isValidIsoDate,
  nextCarouselIndex,
  normalizeCountdownConfig,
  type CountdownConfig,
  type CountdownEventItem,
  type CountdownRepeat,
  type CountdownThemeId,
} from "../lib/countdown";
import type { WidgetProps } from "./registry";

const CAROUSEL_INTERVAL_MS = 5000;
const CAROUSEL_TRANSITION_MS = 520;

const REPEAT_OPTIONS: readonly { value: CountdownRepeat; label: string }[] = [
  { value: "none", label: "不重复" },
  { value: "yearly", label: "每年循环" },
  { value: "monthly", label: "每月循环" },
];

function loadOverride(id: string, fallback: CountdownConfig): CountdownConfig | null {
  try {
    const raw = localStorage.getItem(`nav.countdown.${id}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return normalizeCountdownConfig(parsed, fallback);
  } catch {
    return null;
  }
}

function saveOverride(id: string, val: CountdownConfig | null): void {
  try {
    if (!val) localStorage.removeItem(`nav.countdown.${id}`);
    else localStorage.setItem(`nav.countdown.${id}`, JSON.stringify(val));
  } catch {
    /* 忽略存储受限异常 */
  }
}

function formatClockText(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatShortDays(days: number, mode: "future" | "past" | "today"): string {
  if (mode === "today") return "就是今天";
  return mode === "future" ? `${days} 天后` : `已 ${days} 天`;
}

function VerticalSlideSlot(props: {
  className?: string;
  slideKey: string;
  outgoingKey?: string;
  dir: 1 | -1;
  current: ReactNode;
  outgoing?: ReactNode;
}) {
  const dirCls = props.dir > 0 ? "dir-up" : "dir-down";
  return (
    <div className={`wcd-vslot${props.outgoing ? " is-animating" : ""}${props.className ? ` ${props.className}` : ""}`}>
      {props.outgoing && (
        <div key={`out-${props.outgoingKey || "prev"}`} className={`wcd-vlayer wcd-vlayer-out ${dirCls}`} aria-hidden="true">
          {props.outgoing}
        </div>
      )}
      <div key={props.outgoing ? `in-${props.slideKey}` : "steady"} className={`wcd-vlayer${props.outgoing ? ` wcd-vlayer-in ${dirCls}` : ""}`}>
        {props.current}
      </div>
    </div>
  );
}

function AnalogClock({ now }: { now: Date }) {
  const sec = now.getSeconds();
  const min = now.getMinutes() + sec / 60;
  const hr = (now.getHours() % 12) + min / 60;

  const hrDeg = hr * 30;
  const minDeg = min * 6;
  const secDeg = sec * 6;

  return (
    <svg className="wcd-clock" viewBox="0 0 80 80" aria-hidden="true">
      <circle
        cx="40"
        cy="40"
        r="36"
        fill="var(--wcd-clock-bg, rgba(255, 255, 255, 0.12))"
        stroke="var(--wcd-clock-stroke, rgba(255, 255, 255, 0.92))"
        strokeWidth="1.8"
      />
      {Array.from({ length: 12 }, (_, i) => {
        const angle = (i * 30 * Math.PI) / 180;
        const r1 = i % 3 === 0 ? 30 : 32;
        const r2 = 34.5;
        return (
          <line
            key={i}
            x1={40 + r1 * Math.sin(angle)}
            y1={40 - r1 * Math.cos(angle)}
            x2={40 + r2 * Math.sin(angle)}
            y2={40 - r2 * Math.cos(angle)}
            stroke="var(--wcd-clock-hand, #ffffff)"
            strokeWidth={i % 3 === 0 ? 1.8 : 1}
            strokeLinecap="round"
            opacity={i % 3 === 0 ? 0.95 : 0.6}
          />
        );
      })}
      <line
        x1="40"
        y1="40"
        x2="40"
        y2="22"
        stroke="var(--wcd-clock-hand, #ffffff)"
        strokeWidth="3.2"
        strokeLinecap="round"
        transform={`rotate(${hrDeg} 40 40)`}
      />
      <line
        x1="40"
        y1="40"
        x2="40"
        y2="14"
        stroke="var(--wcd-clock-hand, #ffffff)"
        strokeWidth="2.2"
        strokeLinecap="round"
        transform={`rotate(${minDeg} 40 40)`}
      />
      <line
        x1="40"
        y1="45"
        x2="40"
        y2="11"
        stroke="var(--wcd-clock-sec, rgba(255, 255, 255, 0.85))"
        strokeWidth="1.1"
        strokeLinecap="round"
        transform={`rotate(${secDeg} 40 40)`}
      />
      <circle cx="40" cy="40" r="3" fill="var(--wcd-clock-hand, #ffffff)" />
    </svg>
  );
}

export function WidgetCountdown({ admin, inst, data, onUpdateData }: WidgetProps) {
  const { authed, toast } = useStore();
  const hasCustomIcon = useWidgetIconResolved(inst?.icon);
  const instId = inst?.id || "default";
  const cfgData = data ?? inst?.data;
  const baseConfig = useMemo(() => normalizeCountdownConfig(cfgData), [cfgData]);

  const [override, setOverride] = useState<CountdownConfig | null>(() => loadOverride(instId, baseConfig));
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [transition, setTransition] = useState<{ fromIdx: number; dir: 1 | -1; seq: number } | null>(null);
  const transitionSeqRef = useRef(0);
  const transitionTimerRef = useRef<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTheme, setDraftTheme] = useState<CountdownThemeId>(baseConfig.theme);
  const [draftItems, setDraftItems] = useState<CountdownEventItem[]>(baseConfig.items);
  const [formError, setFormError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [clockVisible, setClockVisible] = useState(true);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // 已登录或处于管理编辑态时直连云端配置同步；未登录访客仅保存在本机
  const canPersistCloud = Boolean((admin || authed) && onUpdateData);
  const isDraftMode = Boolean(admin);
  const effectiveConfig = !canPersistCloud && override ? override : baseConfig;
  const itemCount = effectiveConfig.items.length;
  const safeActiveIdx = activeIdx < itemCount ? activeIdx : 0;
  const activeItem = effectiveConfig.items[safeActiveIdx] || effectiveConfig.items[0];

  const clearTransition = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    setTransition(null);
  }, []);

  useEffect(() => () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }, []);

  const switchToIndex = useCallback(
    (nextIdx: number, dirOverride?: 1 | -1) => {
      if (itemCount <= 1) return;
      const target = ((nextIdx % itemCount) + itemCount) % itemCount;
      if (target === safeActiveIdx) return;
      const dir: 1 | -1 = dirOverride ?? (target > safeActiveIdx ? 1 : -1);
      const seq = ++transitionSeqRef.current;
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      setTransition({ fromIdx: safeActiveIdx, dir, seq });
      setActiveIdx(target);
      transitionTimerRef.current = window.setTimeout(() => {
        transitionTimerRef.current = null;
        setTransition((prev) => (prev?.seq === seq ? null : prev));
      }, CAROUSEL_TRANSITION_MS);
    },
    [itemCount, safeActiveIdx],
  );

  // 多事件数量变化时钳制索引并清理过时切换动画
  useEffect(() => {
    if (itemCount <= 1) {
      clearTransition();
      setActiveIdx(0);
    } else if (activeIdx >= itemCount) {
      clearTransition();
      setActiveIdx(0);
    }
  }, [itemCount, activeIdx, clearTransition]);

  // 多事件自动平滑垂直轮播（悬停、聚焦、编辑或后台标签页自动暂停）
  useEffect(() => {
    if (itemCount <= 1 || editing || paused) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      switchToIndex(nextCarouselIndex(safeActiveIdx, itemCount, 1), 1);
    }, CAROUSEL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [itemCount, editing, paused, safeActiveIdx, switchToIndex]);

  // 检测容器尺寸决定是否需要 1Hz 秒表刷新（1×1 隐藏表盘时降至 60s 一次省电减重绘）
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateVisibility = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const visible = h >= 119 && (w > 320 || h >= 301);
      setClockVisible((prev) => (prev === visible ? prev : visible));
    };
    updateVisibility();
    const ro = new ResizeObserver(updateVisibility);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (editing) return;
    setNow(new Date());
    const intervalMs = clockVisible ? 1000 : 60_000;
    const timer = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(timer);
  }, [editing, clockVisible]);

  // Escape 关闭编辑弹窗
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  const metrics = useMemo(() => computeCountdown(activeItem, now), [activeItem, now]);
  const allMetrics = useMemo(
    () => effectiveConfig.items.map((item) => ({ item, m: computeCountdown(item, now) })),
    [effectiveConfig.items, now],
  );
  const quickPresets = useMemo(() => buildQuickPresets(now), [now.getFullYear(), now.getMonth(), now.getDate()]);

  const openEditor = () => {
    setDraftTheme(effectiveConfig.theme);
    setDraftItems(effectiveConfig.items.map((it) => ({ ...it, repeat: it.repeat || "none" })));
    setFormError(null);
    setEditing(true);
  };

  const updateDraftItem = (idx: number, patch: Partial<CountdownEventItem>) => {
    setDraftItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
    setFormError(null);
  };

  const addDraftItem = () => {
    if (draftItems.length >= 6) return;
    const nextDate = quickPresets[0]?.date || baseConfig.date;
    setDraftItems((prev) => [
      ...prev,
      {
        id: `cd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: "新的纪念日",
        date: nextDate,
        repeat: "none",
      },
    ]);
    setFormError(null);
  };

  const removeDraftItem = (idx: number) => {
    if (draftItems.length <= 1) return;
    setDraftItems((prev) => prev.filter((_, i) => i !== idx));
    setFormError(null);
  };

  const applyPresetToPrimary = (preset: { title: string; date: string; repeat: CountdownRepeat }) => {
    setDraftItems((prev) => {
      if (prev.length === 0) {
        return [{ id: "cd-1", title: preset.title, date: preset.date, repeat: preset.repeat }];
      }
      return prev.map((it, i) => (i === 0 ? { ...it, title: preset.title, date: preset.date, repeat: preset.repeat } : it));
    });
    setFormError(null);
  };

  const commitEdit = () => {
    const cleaned: CountdownEventItem[] = [];
    for (let i = 0; i < draftItems.length; i++) {
      const it = draftItems[i];
      const title = it.title.trim();
      const date = it.date.trim();
      if (!title) {
        setFormError(`第 ${i + 1} 条事件名称不能为空`);
        return;
      }
      if (!isValidIsoDate(date)) {
        setFormError(`第 ${i + 1} 条「${title}」的日期格式无效，请重新选择`);
        return;
      }
      cleaned.push({
        id: it.id || `cd-${i + 1}`,
        title: title.slice(0, 24),
        date,
        repeat: it.repeat || "none",
      });
    }
    if (cleaned.length === 0) {
      setFormError("请至少保留一条纪念日事件");
      return;
    }

    const primary = cleaned[0];
    const nextConfig: CountdownConfig = {
      title: primary.title,
      date: primary.date,
      repeat: primary.repeat || "none",
      theme: draftTheme,
      items: cleaned,
    };

    if (canPersistCloud && onUpdateData) {
      onUpdateData({
        title: nextConfig.title,
        date: nextConfig.date,
        targetDate: nextConfig.date,
        repeat: nextConfig.repeat,
        theme: nextConfig.theme,
        items: nextConfig.items,
      });
      saveOverride(instId, null);
      setOverride(null);
      toast(isDraftMode ? "纪念日已写入草稿（记得保存配置）" : "纪念日已同步至云端");
    } else {
      saveOverride(instId, nextConfig);
      setOverride(nextConfig);
    }

    clearTransition();
    setActiveIdx(0);
    setEditing(false);
  };

  const resetLocalOverride = () => {
    saveOverride(instId, null);
    setOverride(null);
    clearTransition();
    setActiveIdx(0);
    setEditing(false);
  };

  const outgoingEntry =
    transition && transition.fromIdx !== safeActiveIdx && transition.fromIdx < allMetrics.length
      ? allMetrics[transition.fromIdx]
      : null;
  const transitionDir: 1 | -1 = transition?.dir ?? 1;
  const activeSlideKey = `${activeItem.id}-${safeActiveIdx}`;
  const outgoingSlideKey = outgoingEntry ? `${outgoingEntry.item.id}-${transition?.fromIdx ?? "prev"}` : undefined;

  const renderHeadInner = (item: CountdownEventItem) => (
    <span className="wcd-head-inner">
      <span className="wcd-title" title={item.title}>
        {item.title}
      </span>
      {item.repeat && item.repeat !== "none" && (
        <span className="wcd-repeat-chip">
          {item.repeat === "yearly" ? "每年" : "每月"}
        </span>
      )}
    </span>
  );

  const renderStageInner = (m: ReturnType<typeof computeCountdown>) => {
    const sub = m.spanLabel || m.cycleLabel;
    return (
      <>
        <div className="wcd-days">
          <span className={`wcd-num${m.mode === "today" ? " is-today" : ""}`}>
            {m.mode === "today" ? "今天" : m.days.toLocaleString("en-US")}
          </span>
          {m.mode !== "today" && (
            <span className="wcd-unit">
              {m.mode === "future" ? "天后" : "天"}
            </span>
          )}
          {m.mode === "today" && (
            <span className="wcd-today-badge" aria-hidden="true">
              ★
            </span>
          )}
        </div>

        {sub && (
          <div className="wcd-span" title={sub}>
            {sub}
          </div>
        )}
      </>
    );
  };

  const renderFootInner = (m: ReturnType<typeof computeCountdown>) => (
    <span className="wcd-foot-inner">
      <span className="wcd-date">{formatDateZh(m.displayDate)}</span>
      <span className="wcd-mode-tag">{m.badgeText}</span>
    </span>
  );

  return (
    <>
      <div
        ref={rootRef}
        className={`widget-countdown${admin ? " is-admin" : ""}${metrics.mode === "today" ? " is-today" : ""}`}
        data-theme={effectiveConfig.theme}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setPaused(false);
          }
        }}
      >
        <div className="wcd-horizon" aria-hidden="true" />

        <div className="wcd-main-row">
          <div className="wcd-body">
            <div className="wcd-head">
              {hasCustomIcon && (
                <span className="w-hdr-ico">
                  <WidgetIcon icon={inst?.icon} name={activeItem.title} size={14} />
                </span>
              )}
              <VerticalSlideSlot
                className="wcd-head-slot"
                slideKey={activeSlideKey}
                outgoingKey={outgoingSlideKey}
                dir={transitionDir}
                current={renderHeadInner(activeItem)}
                outgoing={outgoingEntry ? renderHeadInner(outgoingEntry.item) : undefined}
              />
              <button
                type="button"
                className={`iconbtn wcd-edit${admin ? " is-admin" : ""}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={openEditor}
                title={
                  canPersistCloud
                    ? isDraftMode
                      ? "编辑纪念日（写入草稿并同步云端）"
                      : "编辑纪念日（自动同步云端）"
                    : "自定义纪念日（仅保存在本机）"
                }
                aria-label="编辑纪念日"
              >
                <IconEdit size={12} />
              </button>
            </div>

            <VerticalSlideSlot
              className="wcd-stage-slot"
              slideKey={activeSlideKey}
              outgoingKey={outgoingSlideKey}
              dir={transitionDir}
              current={renderStageInner(metrics)}
              outgoing={outgoingEntry ? renderStageInner(outgoingEntry.m) : undefined}
            />

            <div className="wcd-foot">
              <VerticalSlideSlot
                className="wcd-foot-slot"
                slideKey={activeSlideKey}
                outgoingKey={outgoingSlideKey}
                dir={transitionDir}
                current={renderFootInner(metrics)}
                outgoing={outgoingEntry ? renderFootInner(outgoingEntry.m) : undefined}
              />
              {effectiveConfig.items.length > 1 && (
                <div className="wcd-dots" role="tablist" aria-label="切换纪念日">
                  {effectiveConfig.items.map((it, idx) => (
                    <button
                      key={it.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === safeActiveIdx}
                      aria-label={`切换到 ${it.title}`}
                      className={`wcd-dot${idx === safeActiveIdx ? " on" : ""}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => switchToIndex(idx)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="wcd-clock-wrap">
            <AnalogClock now={now} />
            <span className="wcd-digital">{formatClockText(now)}</span>
          </div>
        </div>

        {allMetrics.length > 1 && (
          <div className="wcd-sublist" aria-label="全部纪念日清单">
            {allMetrics.slice(0, 4).map(({ item, m }, idx) => (
              <button
                key={item.id}
                type="button"
                className={`wcd-subitem${idx === safeActiveIdx ? " on" : ""}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => switchToIndex(idx)}
              >
                <span className="wcd-sub-title">{item.title}</span>
                <span className="wcd-sub-val">{formatShortDays(m.days, m.mode)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {editing &&
        createPortal(
          <div
            className="overlay show"
            role="dialog"
            aria-modal="true"
            aria-label="编辑纪念日小组件"
            onClick={(e) => {
              if (e.target === e.currentTarget) setEditing(false);
            }}
          >
            <div className="modal wcd-modal">
              <div className="modal-head">
                <span className="t" style={{ fontSize: 15.5, fontWeight: 650 }}>
                  纪念日设置
                </span>
                <button
                  type="button"
                  className="iconbtn close"
                  aria-label="关闭"
                  onClick={() => setEditing(false)}
                >
                  <IconX size={15} />
                </button>
              </div>

              <div className="wcd-modal-body">
                <div className={`wcd-scope-tip${canPersistCloud ? " is-cloud" : ""}`}>
                  {canPersistCloud && isDraftMode
                    ? "当前处于管理编辑态：保存后将写入桌面配置草稿，点击顶部「保存配置」即可同步云端。"
                    : canPersistCloud
                      ? "已登录：保存后将自动同步至云端（Cloudflare KV），多端实时生效。"
                      : "访客模式：修改仅保存在当前浏览器本机，登录后可自动云端同步。"}
                </div>

                <div className="wcd-section">
                  <div className="wcd-sec-label">卡片主题色</div>
                  <div className="wcd-theme-grid" role="radiogroup" aria-label="卡片主题色">
                    {COUNTDOWN_THEMES.map((t) => {
                      const on = draftTheme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={`wcd-theme-swatch${on ? " on" : ""}${t.light ? " is-light" : ""}`}
                          onClick={() => setDraftTheme(t.id)}
                        >
                          <span className="wcd-swatch-dot" style={{ background: t.preview }}>
                            {on && <IconCheck size={12} />}
                          </span>
                          <span className="wcd-swatch-name">{t.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="wcd-section">
                  <div className="wcd-sec-head">
                    <span className="wcd-sec-label">快捷预设（填入主事件）</span>
                  </div>
                  <div className="wcd-preset-row">
                    {quickPresets.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        className="wcd-preset-chip"
                        onClick={() => applyPresetToPrimary(p)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="wcd-section">
                  <div className="wcd-sec-head">
                    <span className="wcd-sec-label">纪念日列表（{draftItems.length}/6）</span>
                    <button
                      type="button"
                      className="wcd-add-item"
                      disabled={draftItems.length >= 6}
                      onClick={addDraftItem}
                    >
                      <IconPlus size={12} />
                      添加事件
                    </button>
                  </div>

                  <div className="wcd-item-list">
                    {draftItems.map((it, idx) => (
                      <div key={it.id} className="wcd-item-card">
                        <div className="wcd-item-top">
                          <span className="wcd-item-idx">{idx === 0 ? "主事件" : `事件 ${idx + 1}`}</span>
                          {draftItems.length > 1 && (
                            <button
                              type="button"
                              className="wcd-item-del"
                              aria-label={`删除 ${it.title || `事件 ${idx + 1}`}`}
                              onClick={() => removeDraftItem(idx)}
                            >
                              <IconTrash size={12} />
                            </button>
                          )}
                        </div>
                        <div className="wcd-item-fields">
                          <input
                            className="wcd-field-input"
                            value={it.title}
                            onChange={(e) => updateDraftItem(idx, { title: e.target.value })}
                            placeholder="事件名称（如：元旦倒计时）"
                            maxLength={24}
                            aria-label={`第 ${idx + 1} 条事件名称`}
                          />
                          <input
                            className="wcd-field-input wcd-field-date"
                            type="date"
                            value={it.date}
                            onChange={(e) => updateDraftItem(idx, { date: e.target.value })}
                            aria-label={`第 ${idx + 1} 条目标日期`}
                          />
                          <select
                            className="wcd-field-input wcd-field-repeat"
                            value={it.repeat || "none"}
                            onChange={(e) =>
                              updateDraftItem(idx, { repeat: e.target.value as CountdownRepeat })
                            }
                            aria-label={`第 ${idx + 1} 条循环周期`}
                          >
                            {REPEAT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {formError && (
                  <div className="wcd-form-error" role="alert">
                    {formError}
                  </div>
                )}
              </div>

              <div className="wcd-modal-foot">
                <div className="wcd-modal-foot-left">
                  {!canPersistCloud && override && (
                    <Button
                      size="middle"
                      icon={<IconRefresh size={13} />}
                      onClick={resetLocalOverride}
                    >
                      恢复默认
                    </Button>
                  )}
                  {canPersistCloud && override && (
                    <Button
                      size="middle"
                      icon={<IconRefresh size={13} />}
                      onClick={() => {
                        setDraftTheme(override.theme);
                        setDraftItems(override.items.map((it) => ({ ...it, repeat: it.repeat || "none" })));
                        setFormError(null);
                        toast("已载入本机旧记录，点击「保存并同步」即可写入云端");
                      }}
                    >
                      导入本机旧记录
                    </Button>
                  )}
                </div>
                <div className="wcd-modal-foot-right">
                  <Button onClick={() => setEditing(false)}>取消</Button>
                  <Button type="primary" onClick={commitEdit}>
                    {canPersistCloud ? (isDraftMode ? "应用到草稿" : "保存并同步") : "保存本机"}
                  </Button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
