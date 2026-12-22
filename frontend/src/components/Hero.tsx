import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dropdown, type MenuProps } from "antd";
import { IconChevronDown, IconSearch, IconTrash, IconX } from "./icons";
import { IconBlock } from "./IconBlock";
import { Tip } from "./Tip";
import { useStore } from "../state/store";
import {
  addSearchHistory,
  clearSearchHistory,
  loadPreferredEngine,
  loadSearchHistory,
  removeSearchHistory,
  savePreferredEngine,
} from "../lib/storage";
import { nextFocusIndex, resolveSearchAction } from "../lib/navInteraction";
import type { Group, SearchEngine, ServiceItem } from "../types";

export const ENGINE_BADGE: Record<string, { letter: string; bg: string }> = {
  google: { letter: "G", bg: "#4285f4" },
  bing: { letter: "b", bg: "#00809d" },
  baidu: { letter: "百", bg: "#2932e1" },
  duckduckgo: { letter: "D", bg: "#de5833" },
  github: { letter: "GH", bg: "#24292f" },
  bili: { letter: "B", bg: "#fb7299" },
  zhihu: { letter: "知", bg: "#0066ff" },
  perplexity: { letter: "P", bg: "#20808d" },
  metaso: { letter: "秘", bg: "#6366f1" },
};

export function defaultEngineBadge(eng: { id?: string; name?: string } | null | undefined): { letter: string; bg: string } {
  if (!eng) return { letter: "S", bg: "var(--accent)" };
  return ENGINE_BADGE[eng.id || ""] || {
    letter: (eng.name || "S").trim().slice(0, 1).toUpperCase() || "S",
    bg: "var(--accent)",
  };
}

function EngineIcon({ engine }: { engine: SearchEngine | null }) {
  const customIcon = engine?.icon?.trim();
  if (customIcon) {
    return (
      <IconBlock
        name={engine?.name || ""}
        url={engine?.url}
        icon={customIcon}
        size={15}
        className="engine-dot engine-dot-ico"
      />
    );
  }
  const badge = defaultEngineBadge(engine);
  return <span className="engine-dot" style={{ background: badge.bg }}>{badge.letter}</span>;
}

/** Hero：WeTab 1:1 顶部居中磨砂奶白药丸搜索（支持引擎记忆、键盘导航与统一回车语义） */
export function Hero(props: {
  query: string;
  onFilter: (q: string) => void;
  filtered?: { group: Group; item: ServiceItem }[] | null;
  onEngineChange?: (engine: SearchEngine | null) => void;
  onWebSearch?: (query: string, engine: SearchEngine) => void;
}) {
  const { config, effectiveNet } = useStore();
  const isLan = effectiveNet === "lan";
  const q = props.query;
  const engines = useMemo(() => config.search.engines, [config.search.engines]);

  const [engine, setEngine] = useState<string>(() => {
    const saved = loadPreferredEngine();
    if (saved && config.search.engines.some((e) => e.id === saved)) return saved;
    return config.search.default;
  });
  const [engineOpen, setEngineOpen] = useState(false);
  const [history, setHistory] = useState(() => loadSearchHistory());
  const [showHistory, setShowHistory] = useState(false);
  const [historyFocusIdx, setHistoryFocusIdx] = useState(-1);
  const [inputFocused, setInputFocused] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchStyle = config.search.style;

  // 若云端配置变动导致当前选中的引擎被移除，安全回退到默认引擎
  useEffect(() => {
    setEngine((prev) => {
      if (engines.some((e) => e.id === prev)) return prev;
      const saved = loadPreferredEngine();
      if (saved && engines.some((e) => e.id === saved)) return saved;
      return config.search.default;
    });
  }, [config.search.default, engines]);

  const activeEngine = useMemo(
    () => engines.find((e) => e.id === engine) || engines[0] || null,
    [engines, engine],
  );

  useEffect(() => {
    props.onEngineChange?.(activeEngine);
  }, [activeEngine, props.onEngineChange]);

  // 全局 / 快捷键聚焦搜索框
  useEffect(() => {
    if (searchStyle === "hidden") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        !!target?.isContentEditable ||
        !!target?.closest?.('[contenteditable="true"], [role="textbox"]');
      if (!typing) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [searchStyle]);

  // 点击外部关闭搜索历史（避免移动端 onBlur 定时器竞态）
  useEffect(() => {
    if (!showHistory) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wrapRef.current && !wrapRef.current.contains(target)) {
        setShowHistory(false);
        setHistoryFocusIdx(-1);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("pointerdown", onDown);
    };
  }, [showHistory]);

  const selectEngine = useCallback((id: string) => {
    setEngine(id);
    savePreferredEngine(id);
    setEngineOpen(false);
    inputRef.current?.focus();
  }, []);

  const engineMenuItems = useMemo<NonNullable<MenuProps["items"]>>(
    () =>
      engines.map((e) => ({
        key: e.id,
        label: e.name,
        icon: (
          <span className="nav-dd-ico">
            <EngineIcon engine={e} />
          </span>
        ),
      })),
    [engines],
  );

  const search = (query: string, engineId: string) => {
    const eng = engines.find((e) => e.id === engineId) || engines[0];
    if (!eng || !query.trim()) return;
    if (props.onWebSearch) {
      props.onWebSearch(query.trim(), eng);
    } else {
      window.open(eng.url.replace("%s", encodeURIComponent(query.trim())), "_blank", "noopener");
    }
    setHistory(addSearchHistory(query.trim(), eng.id));
  };

  const enterAction = useMemo(
    () => resolveSearchAction(q, props.filtered, activeEngine?.name || "", isLan),
    [q, props.filtered, activeEngine?.name, isLan],
  );

  const submitSearch = () => {
    if (enterAction.kind === "open-item") {
      window.open(enterAction.url, "_blank", "noopener");
      return;
    }
    if (enterAction.kind === "web-search") {
      search(enterAction.query, engine);
    }
  };

  if (searchStyle === "hidden") {
    return null;
  }

  const historyVisible = showHistory && !engineOpen && !q && history.length > 0 && config.search.history;

  return (
    <div className="hero">
      <div className={`hero-search${searchStyle === "compact" ? " compact" : ""}`}>
        <div
          className="search-wrap"
          ref={wrapRef}
          onBlur={(e) => {
            if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) {
              setShowHistory(false);
              setHistoryFocusIdx(-1);
              setInputFocused(false);
            }
          }}
        >
          <div className={`search pill${historyVisible ? " with-history" : ""}`}>
            <div className="engine-pick">
              <Dropdown
                menu={{
                  items: engineMenuItems,
                  selectedKeys: activeEngine ? [activeEngine.id] : [],
                  onClick: ({ key }) => selectEngine(key),
                }}
                trigger={["click"]}
                open={engineOpen}
                onOpenChange={(next) => {
                  setEngineOpen(next);
                  if (next) {
                    setShowHistory(false);
                    setHistoryFocusIdx(-1);
                  }
                }}
                placement="bottomLeft"
                styles={{ root: { minWidth: 168, zIndex: 1300 } }}
                classNames={{ root: "nav-engine-dropdown" }}
                destroyOnHidden
              >
                <span style={{ display: "inline-flex" }}>
                  <Tip title={`切换搜索引擎（当前：${activeEngine?.name || ""}）`} disabled={engineOpen}>
                    <button
                      type="button"
                      className={`engine-btn${engineOpen ? " open" : ""}`}
                      aria-label={`切换搜索引擎，当前为 ${activeEngine?.name || ""}`}
                      aria-haspopup="menu"
                      aria-expanded={engineOpen}
                    >
                      <EngineIcon engine={activeEngine} />
                      <IconChevronDown size={12} className="engine-chev" />
                    </button>
                  </Tip>
                </span>
              </Dropdown>
            </div>

            <input
              ref={inputRef}
              type="search"
              placeholder={`用 ${activeEngine?.name || "默认引擎"} 搜索或筛选书签`}
              aria-label="输入搜索内容"
              aria-autocomplete="list"
              aria-expanded={historyVisible}
              value={q}
              onChange={(e) => {
                props.onFilter(e.target.value);
                setHistoryFocusIdx(-1);
              }}
              onFocus={() => {
                setEngineOpen(false);
                setShowHistory(true);
                setInputFocused(true);
              }}
              onKeyDown={(e) => {
                if (historyVisible && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End")) {
                  e.preventDefault();
                  setHistoryFocusIdx((cur) => nextFocusIndex(cur, history.length, e.key as "ArrowDown" | "ArrowUp" | "Home" | "End"));
                  return;
                }
                if (e.key === "Enter") {
                  if (historyVisible && historyFocusIdx >= 0 && history[historyFocusIdx]) {
                    e.preventDefault();
                    const picked = history[historyFocusIdx];
                    props.onFilter(picked.q);
                    search(picked.q, picked.engine);
                    setShowHistory(false);
                    setHistoryFocusIdx(-1);
                    return;
                  }
                  submitSearch();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  if (q) {
                    props.onFilter("");
                  } else {
                    setShowHistory(false);
                    setHistoryFocusIdx(-1);
                    inputRef.current?.blur();
                  }
                }
              }}
            />

            {q ? (
              <>
                <Tip title="清空搜索 (Esc)">
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="清空"
                    onClick={() => { props.onFilter(""); inputRef.current?.focus(); }}
                  >
                    <IconX size={14} />
                  </button>
                </Tip>
                <Tip title={enterAction.hint || "搜索"}>
                  <button
                    type="button"
                    className="go"
                    aria-label={enterAction.hint || "搜索"}
                    onClick={submitSearch}
                  >
                    <IconSearch size={16} />
                  </button>
                </Tip>
              </>
            ) : !inputFocused ? (
              <Tip title="按 / 快速聚焦搜索">
                <button
                  type="button"
                  className="search-kbd hide-m"
                  aria-label="聚焦搜索框"
                  onClick={() => inputRef.current?.focus()}
                >
                  <kbd>/</kbd>
                </button>
              </Tip>
            ) : (
              <span className="search-focus-hint hide-m" aria-hidden="true">Esc</span>
            )}
          </div>

          {historyVisible && (
            <div className="history-pop" role="listbox" aria-label="搜索历史">
              <div className="history-head">
                <span>搜索历史</span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setHistory(clearSearchHistory());
                    setHistoryFocusIdx(-1);
                  }}
                  title="清空历史"
                >
                  <IconTrash size={12} /> 清空
                </button>
              </div>
              {history.map((h, idx) => {
                const isActive = historyFocusIdx === idx;
                return (
                  <div
                    key={h.engine + h.ts}
                    role="option"
                    aria-selected={isActive}
                    className={`history-row${isActive ? " active" : ""}`}
                    onMouseEnter={() => setHistoryFocusIdx(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      props.onFilter(h.q);
                      search(h.q, h.engine);
                      setShowHistory(false);
                      setHistoryFocusIdx(-1);
                    }}
                  >
                    <IconSearch size={12} />
                    <span className="hq">{h.q}</span>
                    <button
                      type="button"
                      className="hdel"
                      title="删除该条"
                      aria-label={`删除搜索历史 ${h.q}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setHistory(removeSearchHistory(h.q, h.engine));
                        setHistoryFocusIdx(-1);
                      }}
                    >
                      <IconX size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
