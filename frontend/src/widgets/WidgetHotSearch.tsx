/* 全网热搜 WeTab 风格组件：纯白卡片 + 平台切换 + 自适应条数与热度值（支持 1×1 / 2×1 / 2×2 / 4×2 双列） */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../api/client";
import { IconRefresh } from "../components/icons";
import { Tip } from "../components/Tip";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { formatHotValue } from "../lib/widgetLayout";
import type { WidgetProps } from "./registry";

type HotSource = "baidu" | "weibo" | "zhihu" | "bilibili";

interface HotItem {
  rank: number;
  title: string;
  url: string;
  hot?: string | number;
}

interface HotResp {
  source: HotSource;
  updated_at: number;
  fallback: boolean;
  items: HotItem[];
}

const SOURCES: { id: HotSource; label: string }[] = [
  { id: "baidu", label: "百度" },
  { id: "weibo", label: "微博" },
  { id: "zhihu", label: "知乎" },
  { id: "bilibili", label: "B站" },
];

function isValidSource(v: unknown): v is HotSource {
  return v === "baidu" || v === "weibo" || v === "zhihu" || v === "bilibili";
}

function rankColor(rank: number): string {
  if (rank === 1) return "#ef4444";
  if (rank === 2) return "#f97316";
  if (rank === 3) return "#f59e0b";
  return "#94a3b8";
}

function loadSavedHotSource(key: string): HotSource | null {
  try {
    const v = localStorage.getItem(key);
    return isValidSource(v) ? v : null;
  } catch {
    return null;
  }
}

function saveHotSource(key: string, src: HotSource): void {
  try {
    localStorage.setItem(key, src);
  } catch {
    /* 忽略隐私模式或配额异常 */
  }
}

export function WidgetHotSearch({ inst, data }: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(inst?.icon);
  const storageKey = `nav:hotsearch:source:${inst?.id || "default"}`;
  const initSrc = data?.source ?? inst?.data?.source;
  const [source, setSourceState] = useState<HotSource>(() => {
    const saved = loadSavedHotSource(storageKey);
    if (saved) return saved;
    return isValidSource(initSrc) ? initSrc : "baidu";
  });
  const [resp, setResp] = useState<HotResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const setSource = useCallback((next: HotSource) => {
    setSourceState(next);
    saveHotSource(storageKey, next);
  }, [storageKey]);

  const load = useCallback(async (src: HotSource) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(false);
    try {
      const r = await fetch(apiUrl(`/api/hotsearch?source=${src}`), { signal: ac.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as HotResp;
      if (!Array.isArray(d?.items)) throw new Error("数据格式错误");
      if (reqId === reqIdRef.current) setResp(d);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (reqId === reqIdRef.current) setError(true);
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(source);
    return () => { abortRef.current?.abort(); };
  }, [source, load]);

  const curIdx = SOURCES.findIndex((s) => s.id === source);
  const curLabel = SOURCES[curIdx]?.label ?? "百度";
  const stepSource = (delta: number) => {
    const next = SOURCES[(curIdx + delta + SOURCES.length) % SOURCES.length];
    setSource(next.id);
  };

  // 放宽至最多 10 条，由容器尺寸决定展示密度与单/双列排布，消除 2×2 下方大面积空白
  const items = resp?.items.slice(0, 10) ?? [];

  return (
    <div className="widget-hotsearch">
      <div className="whs-head">
        <div className="whs-pager">
          <Tip title="上一个平台">
            <button
              type="button"
              className="whs-arrow"
              onClick={() => stepSource(-1)}
              aria-label="上一个热搜平台"
            >
              ‹
            </button>
          </Tip>
          {hasCustomIcon && (
            <span className="w-hdr-ico">
              <WidgetIcon icon={inst?.icon} name="热搜" size={14} />
            </span>
          )}
          <span className="whs-cur">{curLabel}热搜</span>
          <Tip title="下一个平台">
            <button
              type="button"
              className="whs-arrow"
              onClick={() => stepSource(1)}
              aria-label="下一个热搜平台"
            >
              ›
            </button>
          </Tip>
        </div>

        <div className="whs-tabs">
          {SOURCES.map((s) => {
            const active = source === s.id;
            return (
              <button
                key={s.id}
                type="button"
                className={`whs-tab${active ? " on" : ""}`}
                aria-pressed={active}
                onClick={() => setSource(s.id)}
              >
                {s.label}
              </button>
            );
          })}
          <Tip title="刷新榜单">
            <button
              type="button"
              className={`whs-refresh${loading ? " spinning" : ""}`}
              onClick={() => void load(source)}
              disabled={loading}
              aria-label="刷新热搜"
            >
              <IconRefresh size={12} />
            </button>
          </Tip>
        </div>
      </div>

      {loading ? (
        <div className="whs-loading">
          {[1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="whs-skel" />
          ))}
        </div>
      ) : error || items.length === 0 ? (
        <div className="whs-empty">
          <span>热搜加载失败</span>
          <button type="button" className="whs-retry" onClick={() => void load(source)}>
            重试
          </button>
        </div>
      ) : (
        <ol className="whs-list">
          {items.map((item, idx) => {
            const rank = item.rank ?? idx + 1;
            const hotText = formatHotValue(item.hot);
            return (
              <li key={`${source}-${rank}-${idx}`} className="whs-item">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="whs-link"
                >
                  <span
                    className={`whs-rank${rank <= 3 ? " top" : ""}`}
                    style={{ color: rankColor(rank) }}
                  >
                    {rank}
                  </span>
                  <span className="whs-title" title={item.title}>
                    {item.title}
                  </span>
                  {hotText && <span className="whs-hot">{hotText}</span>}
                </a>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
