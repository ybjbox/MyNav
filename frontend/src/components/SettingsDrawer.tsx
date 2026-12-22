/* 统一设置中心（WeTab / HyperOS 双栏模态框，9 分组架构，Ant Design 控件） */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AutoComplete, Badge, Button, Collapse, ColorPicker, Input, InputNumber, Modal, Popover, Progress, Segmented, Select, Slider, Switch, Upload } from "antd";
import { closestCenter, DndContext, DragOverlay, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  IconX,
  IconTrash,
  IconDownload,
  IconUpload,
  IconSun,
  IconSliders,
  IconSearch,
  IconPlus,
  IconUp,
  IconDown,
  IconGrip,
  IconRefresh,
  IconLayers,
  IconBox,
  IconActivity,
  IconShield,
  IconSparkles,
} from "./icons";
import { wallpaperImage, wallpapers } from "../lib/wallpapers";
import { cloneConfig, defaultConfig, newId } from "../lib/defaultConfig";
import {
  DEFAULT_ICON_APPEARANCE,
  ICON_AREA_WIDTH_BOUNDS,
  ICON_GAP_X_BOUNDS,
  ICON_GAP_Y_BOUNDS,
  ICON_LABEL_SIZE_BOUNDS,
  ICON_OPACITY_BOUNDS,
  ICON_RADIUS_PCT_BOUNDS,
  ICON_RADIUS_PRESETS,
  ICON_SIZE_BOUNDS,
  ICON_SIZE_PRESETS,
  computeIconCssVars,
  iconAppearanceToSitePatch,
  isDefaultIconAppearance,
  resolveIconAppearance,
  type IconAppearance,
} from "../lib/iconAppearance";
import {
  clampInt,
  computeDirtyTabs,
  isValidHttpUrl,
  parseImportConfigJson,
  validateCustomWallpaperUrl,
  validateNewPassword,
  validateSearchEngineUrl,
  validateUsername,
  type SettingsDirtyTab,
} from "../lib/settingsValidation";
import { useStore } from "../state/store";
import { api, apiUrl, isExtensionRuntime } from "../api/client";
import { AI_FALLBACK_MODELS, formatAiModelOption, resolveActiveModelId, type AiModelInfo, type AiUsageInfo } from "../lib/aiModels";
import { fbClass, useActionFeedback } from "../lib/useActionFeedback";
import { describeNetworkSource, resolveNetworkModeOption, type NetworkModeOption } from "../lib/networkMode";
import { getServiceWorkerRegistration, isIosDevice, isStandalonePwa, isWebPushSupported, urlBase64ToUint8Array } from "../lib/pwa";
import { WidgetStoreModal } from "../widgets/WidgetStoreModal";
import { IconLibraryModal } from "./IconLibraryModal";
import { IconBlock } from "./IconBlock";
import { defaultEngineBadge } from "./Hero";
import { Tip } from "./Tip";
import { TurnstileBox } from "./TurnstileBox";
import type { NavConfig, SearchEngine, WidgetInstance, WidgetSize, WidgetType } from "../types";

export type SettingsTab = "appearance" | "general" | "search" | "widgets" | "icons" | "monitor" | "ai" | "data" | "account";

function previewOpenAiEndpoint(rawBaseUrl: string, appendV1: boolean): string {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    const cleanPath = u.pathname.replace(/\/+$/, "");
    if (/\/chat\/completions$/i.test(cleanPath)) {
      u.pathname = cleanPath;
    } else if (/\/models$/i.test(cleanPath)) {
      u.pathname = cleanPath.replace(/\/models$/i, "/chat/completions");
    } else if (!appendV1) {
      u.pathname = cleanPath ? `${cleanPath}/chat/completions` : "/chat/completions";
    } else if (!cleanPath) {
      u.pathname = "/v1/chat/completions";
    } else if (/\/v\d+(?:alpha|beta)?(?:\/|$)/i.test(cleanPath)) {
      u.pathname = `${cleanPath}/chat/completions`;
    } else {
      u.pathname = `${cleanPath}/v1/chat/completions`;
    }
    return u.toString();
  } catch {
    return "";
  }
}

/** 轻提示气泡（桌面悬停 / 移动端点击）：收敛冗长辅助说明，保持设置页清爽 */
function HelpTip(props: { content: ReactNode; label?: string }) {
  return (
    <Popover
      content={<div className="settings-help-pop">{props.content}</div>}
      trigger={["hover", "click"]}
      placement="top"
      zIndex={1300}
    >
      <button
        type="button"
        className="settings-help-tip"
        aria-label={props.label || "查看说明"}
        onClick={(e) => e.stopPropagation()}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      </button>
    </Popover>
  );
}

const PRESET_ENGINES: SearchEngine[] = [
  { id: "google", name: "Google", url: "https://www.google.com/search?q=%s" },
  { id: "bing", name: "Bing", url: "https://www.bing.com/search?q=%s" },
  { id: "baidu", name: "百度", url: "https://www.baidu.com/s?wd=%s" },
  { id: "duckduckgo", name: "DuckDuckGo", url: "https://duckduckgo.com/?q=%s" },
  { id: "github", name: "GitHub", url: "https://github.com/search?q=%s" },
  { id: "bili", name: "B站", url: "https://search.bilibili.com/all?keyword=%s" },
  { id: "zhihu", name: "知乎", url: "https://www.zhihu.com/search?type=content&q=%s" },
  { id: "perplexity", name: "Perplexity", url: "https://www.perplexity.ai/search?q=%s" },
  { id: "metaso", name: "秘塔搜索", url: "https://metaso.cn/?q=%s" },
];

const ACCENTS = [
  { name: "默认蓝", v: null },
  { name: "极光绿", v: "#0b8f5f" },
  { name: "湖青", v: "#3ec9c9" },
  { name: "天蓝", v: "#4cc9f0" },
  { name: "珊瑚", v: "#ef7b6d" },
  { name: "紫薇", v: "#9d8cff" },
  { name: "鎏金", v: "#d9a441" },
];

const DEFAULT_STALE_ALERT: NonNullable<NavConfig["monitor"]["staleAlert"]> = {
  enabled: false,
  bark: { url: "https://api.day.app", key: "" },
  telegram: { token: "", chatId: "" },
  webhook: { url: "", template: '{"title":"{{title}}","message":"{{message}}","source":"{{source}}"}' },
};

const NAV_ITEMS: { id: SettingsTab; label: string; icon: typeof IconSun; authOnly?: boolean }[] = [
  { id: "appearance", label: "外观与图标", icon: IconSun },
  { id: "general", label: "常规与网络", icon: IconSliders },
  { id: "search", label: "搜索引擎", icon: IconSearch },
  { id: "widgets", label: "组件库", icon: IconLayers },
  { id: "icons", label: "图标库", icon: IconBox },
  { id: "monitor", label: "设备监控", icon: IconActivity, authOnly: true },
  { id: "ai", label: "AI 诊断", icon: IconSparkles, authOnly: true },
  { id: "data", label: "数据与同步", icon: IconDownload },
  { id: "account", label: "账户与隐私", icon: IconShield },
];

function EngineIconPickerThumb(props: {
  eng: { id?: string; name: string; url?: string; icon?: string };
  onPick?: () => void;
  onClear?: () => void;
  readonly?: boolean;
}) {
  const { eng, onPick, onClear, readonly } = props;
  const customIcon = eng.icon?.trim();
  const badge = defaultEngineBadge(eng);
  const content = customIcon ? (
    <IconBlock
      name={eng.name || "引擎"}
      url={eng.url}
      icon={customIcon}
      size={16}
      className="engine-dot engine-dot-ico"
    />
  ) : (
    <span className="engine-dot" style={{ background: badge.bg }}>{badge.letter}</span>
  );

  if (readonly) {
    return <span className="engine-ico-btn is-readonly">{content}</span>;
  }

  return (
    <div className="engine-ico-wrap">
      <Tip title={customIcon ? "更换搜索引擎图标（来自图标库）" : "从图标库选择图标"}>
        <button
          type="button"
          className="engine-ico-btn"
          aria-label={`选择 ${eng.name || "搜索引擎"} 的图标`}
          onClick={onPick}
        >
          {content}
        </button>
      </Tip>
      {customIcon && onClear && (
        <Tip title="恢复默认字母图标">
          <button
            type="button"
            className="engine-ico-clear"
            aria-label={`恢复 ${eng.name || "搜索引擎"} 默认图标`}
            onClick={onClear}
          >
            ×
          </button>
        </Tip>
      )}
    </div>
  );
}

function SortableEngineRow(props: {
  eng: SearchEngine;
  isDef: boolean;
  isFirst: boolean;
  isLast: boolean;
  canDelete: boolean;
  onUpdate: (patch: Partial<SearchEngine>) => void;
  onPickIcon: () => void;
  onClearIcon: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onSetDefault: () => void;
  onRemove: () => void;
}) {
  const { eng, isDef, isFirst, isLast, canDelete } = props;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: eng.id });
  const urlErr = validateSearchEngineUrl(eng.url);

  return (
    <div
      ref={setNodeRef}
      className="engine-row"
      style={{
        transform: CSS.Translate.toString(transform),
        transition: isDragging ? "none" : transition,
        position: "relative",
        zIndex: isDragging ? 1 : 0,
        opacity: isDragging ? 0.28 : 1,
      }}
    >
      <div className="engine-fields">
        <span
          {...attributes}
          {...listeners}
          className="engine-grip"
          title="拖拽排序"
          aria-label={`拖拽排序 ${eng.name || "搜索引擎"}`}
          style={{ color: isDragging ? "var(--accent)" : undefined, cursor: isDragging ? "grabbing" : undefined }}
        >
          <IconGrip size={15} />
        </span>
        <EngineIconPickerThumb eng={eng} onPick={props.onPickIcon} onClear={props.onClearIcon} />
        <Input
          value={eng.name}
          status={!eng.name.trim() ? "error" : undefined}
          onChange={(e) => props.onUpdate({ name: e.target.value })}
          placeholder="名称"
          aria-label="搜索引擎名称"
          style={{ width: 96, flexShrink: 0 }}
        />
        <div className="engine-url-wrap">
          <Input
            value={eng.url}
            status={urlErr ? "error" : undefined}
            onChange={(e) => props.onUpdate({ url: e.target.value })}
            placeholder="https://example.com/search?q=%s"
            aria-label={`${eng.name || "搜索引擎"} 搜索地址`}
          />
          {urlErr && <span className="settings-field-err">{urlErr}</span>}
        </div>
      </div>
      <div className="engine-actions">
        <Tip title="上移" disabled={isFirst}>
          <Button size="small" icon={<IconUp size={12} />} disabled={isFirst} aria-label={`上移 ${eng.name || "搜索引擎"}`} onClick={props.onMoveUp} />
        </Tip>
        <Tip title="下移" disabled={isLast}>
          <Button size="small" icon={<IconDown size={12} />} disabled={isLast} aria-label={`下移 ${eng.name || "搜索引擎"}`} onClick={props.onMoveDown} />
        </Tip>
        <Button size="small" className="engine-default-btn" type={isDef ? "primary" : "default"} onClick={props.onSetDefault}>
          {isDef ? "默认" : "设为默认"}
        </Button>
        <Tip title={!canDelete ? "至少保留一个引擎" : "删除"}>
          <span style={{ display: "inline-flex" }}>
            <Button
              size="small"
              danger
              icon={<IconTrash size={13} />}
              disabled={!canDelete}
              aria-label={`删除 ${eng.name || "搜索引擎"}`}
              onClick={props.onRemove}
            />
          </span>
        </Tip>
      </div>
    </div>
  );
}

export function SettingsDrawer(props: {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
  widgets?: WidgetInstance[];
  activeConfig?: NavConfig;
  onAddWidget?: (type: WidgetType, size?: WidgetSize) => void;
  onRemoveWidget?: (id: string) => void;
  onUpdateWidgetIcon?: (id: string, icon: string | undefined) => void;
  onSaved?: (saved: NavConfig) => void;
}) {
  const {
    config,
    saveConfig,
    resetConfig,
    toast,
    authed,
    username,
    turnstileSiteKey,
    turnstileRequired,
    login,
    logout,
    updateAccount,
    setPreviewSite,
    networkPref,
    setNetworkPref,
    effectiveNet,
    netSource,
    netDetecting,
    recheckNetwork,
  } = useStore();
  const fb = useActionFeedback();
  const [tab, setTab] = useState<SettingsTab>(props.initialTab || "appearance");
  const [appearanceView, setAppearanceView] = useState<"theme" | "iconStyle">("theme");
  const [showAiCompare, setShowAiCompare] = useState(false);
  const [draft, setDraft] = useState<NavConfig>(config);
  const [importText, setImportText] = useState("");
  const [loginUser, setLoginUser] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginTurnstileToken, setLoginTurnstileToken] = useState("");
  const [loginTurnstileResetSeq, setLoginTurnstileResetSeq] = useState(0);
  const [pwOld, setPwOld] = useState("");
  const [newAccUser, setNewAccUser] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwNew2, setPwNew2] = useState("");
  const [msStatus, setMsStatus] = useState<{ configured: boolean; connected: boolean; listId: string | null; listName: string | null } | null>(null);
  const [msLoading, setMsLoading] = useState(false);
  const [msErr, setMsErr] = useState<string | null>(null);
  const [msLists, setMsLists] = useState<{ id: string; displayName: string }[]>([]);
  const [msBusy, setMsBusy] = useState(false);
  const [aiModels, setAiModels] = useState<AiModelInfo[]>([]);
  const [aiModelsSrc, setAiModelsSrc] = useState<"online" | "builtin" | null>(null);
  const [aiModelsBusy, setAiModelsBusy] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageInfo | null>(null);
  const [aiUsageLoading, setAiUsageLoading] = useState(false);
  const [aiUsageErr, setAiUsageErr] = useState<string | null>(null);
  const [aiUsageBusy, setAiUsageBusy] = useState(false);
  const [customAiModels, setCustomAiModels] = useState<{ id: string; name: string }[]>([]);
  const [customAiModelsBusy, setCustomAiModelsBusy] = useState(false);
  const [pushPublicKey, setPushPublicKey] = useState<string>("");
  const [pushSubscribedCount, setPushSubscribedCount] = useState<number>(0);
  const [pushDeviceSubscribed, setPushDeviceSubscribed] = useState(false);
  const [pushEndpoint, setPushEndpoint] = useState<string | null>(null);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);
  const [pushErr, setPushErr] = useState<string | null>(null);

  const [newEngineName, setNewEngineName] = useState("");
  const [newEngineUrl, setNewEngineUrl] = useState("");
  const [newEngineIcon, setNewEngineIcon] = useState("");
  const [engineIconPickerTarget, setEngineIconPickerTarget] = useState<string | "new" | null>(null);
  const [activeEngineId, setActiveEngineId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [accBusy, setAccBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    okText: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [r2Wallpapers, setR2Wallpapers] = useState<{ key: string; url: string; size: number; uploaded: number }[]>([]);
  const [wpUploading, setWpUploading] = useState(false);
  const [r2Backups, setR2Backups] = useState<{ key: string; name: string; size: number; uploaded: number; trigger: "auto" | "manual" }[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [importDragOver, setImportDragOver] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const navBtnRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const pendingAfterCloseRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const engineSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 3 } }));

  const wasOpenRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (props.open && props.initialTab) setTab(props.initialTab);
  }, [props.open, props.initialTab]);

  useEffect(() => {
    if (!authed && (tab === "monitor" || tab === "ai")) {
      setTab("appearance");
    }
  }, [authed, tab]);

  useEffect(() => {
    if (props.open && !wasOpenRef.current) {
      setDraft(cloneConfig(config));
      setConfirmDiscard(false);
      pendingAfterCloseRef.current = null;
    }
    wasOpenRef.current = props.open;
  }, [props.open, config]);

  // 切换标签页时自动重置正文滚动位置，并将激活标签滚入移动端横向导航可视区
  useEffect(() => {
    if (!props.open) return;
    if (scrollBodyRef.current) scrollBodyRef.current.scrollTop = 0;
    navBtnRefs.current[tab]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [props.open, tab]);

  // 移动端软键盘收起后若浏览器曾偏移背景视口位置，平滑恢复原滚动位置
  useEffect(() => {
    if (!props.open) return;
    const modalEl = modalRef.current;
    if (!modalEl) return;
    const isEditable = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
    };
    let savedScrollY = window.scrollY;
    let timer: number | null = null;
    const onFocusIn = (e: FocusEvent) => {
      if (isEditable(e.target)) {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        savedScrollY = window.scrollY;
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!isEditable(e.target)) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (isEditable(document.activeElement)) return;
        if (Math.abs(window.scrollY - savedScrollY) > 1) {
          window.scrollTo({ top: savedScrollY, left: 0, behavior: "instant" as ScrollBehavior });
        }
      }, 120);
    };
    modalEl.addEventListener("focusin", onFocusIn);
    modalEl.addEventListener("focusout", onFocusOut);
    return () => {
      modalEl.removeEventListener("focusin", onFocusIn);
      modalEl.removeEventListener("focusout", onFocusOut);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [props.open]);

  // 实时预览外观设置（强调色、主题、壁纸、图标尺寸/圆角），关闭抽屉时清除未保存预览
  useEffect(() => {
    if (!props.open) {
      setPreviewSite(null);
      return;
    }
    setPreviewSite(draft.site);
    return () => setPreviewSite(null);
  }, [props.open, draft.site, setPreviewSite]);

  const loadMsStatus = async (isCancelled?: () => boolean) => {
    setMsLoading(true);
    setMsErr(null);
    try {
      const s = await api.msTodoStatus();
      if (isCancelled?.()) return;
      setMsStatus(s);
      if (s.connected) {
        const r = await api.msTodoLists().catch(() => null);
        if (!isCancelled?.() && r?.lists) setMsLists(r.lists);
      }
    } catch (e) {
      if (!isCancelled?.()) {
        setMsStatus(null);
        setMsErr((e as Error).message || "检查连接状态失败");
      }
    } finally {
      if (!isCancelled?.()) setMsLoading(false);
    }
  };

  useEffect(() => {
    if (!props.open || !authed || tab !== "data") return;
    let cancelled = false;
    void loadMsStatus(() => cancelled);
    return () => { cancelled = true; };
  }, [props.open, authed, tab]);

  useEffect(() => {
    if (!props.open || !authed || tab !== "appearance") return;
    let cancelled = false;
    api.listMedia("wallpapers")
      .then((r) => { if (!cancelled && r.available) setR2Wallpapers(r.items); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [props.open, authed, tab]);

  const loadR2Backups = async (isCancelled?: () => boolean, manual = false) => {
    setBackupsLoading(true);
    try {
      const r = await api.listBackups();
      if (!isCancelled?.() && r.available) setR2Backups(r.items);
      if (manual && !isCancelled?.()) fb.ok("backup-refresh", "✓ 已刷新");
    } catch (e) {
      if (manual && !isCancelled?.()) fb.err("backup-refresh", "✕ 刷新失败", (e as Error).message);
    } finally {
      if (!isCancelled?.()) setBackupsLoading(false);
    }
  };

  useEffect(() => {
    if (!props.open || !authed || tab !== "data") return;
    let cancelled = false;
    void loadR2Backups(() => cancelled);
    return () => { cancelled = true; };
  }, [props.open, authed, tab]);

  useEffect(() => {
    if (!props.open || !authed || tab !== "monitor") return;
    let cancelled = false;
    setPushLoading(true);
    setPushErr(null);
    (async () => {
      try {
        const [status, reg] = await Promise.all([
          api.pushStatus(),
          getServiceWorkerRegistration(),
        ]);
        const sub = await reg?.pushManager?.getSubscription().catch(() => null);
        if (cancelled) return;
        setPushPublicKey(status.publicKey || "");
        setPushSubscribedCount(status.subscribedCount || 0);
        setPushDeviceSubscribed(Boolean(sub?.endpoint));
        setPushEndpoint(sub?.endpoint || null);
      } catch (e) {
        if (!cancelled) setPushErr((e as Error).message || "读取推送状态失败");
      } finally {
        if (!cancelled) setPushLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [props.open, authed, tab]);

  const loadAiUsage = async (forceRefresh = false, isCancelled?: () => boolean) => {
    if (forceRefresh) setAiUsageBusy(true);
    else setAiUsageLoading(true);
    setAiUsageErr(null);
    try {
      const u = await api.aiUsage(forceRefresh);
      if (!isCancelled?.()) {
        setAiUsage(u);
        if (forceRefresh) fb.ok("ai-usage", "✓ 已刷新");
      }
    } catch (e) {
      const msg = (e as Error).message || "获取用量失败";
      if (!isCancelled?.()) {
        setAiUsageErr(msg);
        if (forceRefresh) fb.err("ai-usage", "✕ 刷新失败");
      }
    } finally {
      if (!isCancelled?.()) {
        setAiUsageLoading(false);
        setAiUsageBusy(false);
      }
    }
  };

  useEffect(() => {
    if (!props.open || !authed || tab !== "ai") return;
    if ((draft.monitor.aiProvider || "openai-compatible") === "openai-compatible") return;
    let cancelled = false;
    if (aiModels.length === 0) {
      api.aiModels()
        .then((r) => {
          if (!cancelled) {
            setAiModels(r.models || []);
            setAiModelsSrc(r.source);
          }
        })
        .catch(() => {});
    }
    void loadAiUsage(false, () => cancelled);
    return () => { cancelled = true; };
  }, [props.open, authed, tab, aiModels.length, draft.monitor.aiProvider]);

  const dirtyTabs = useMemo(() => computeDirtyTabs(draft, config), [draft, config]);
  const isDirty = dirtyTabs.size > 0;

  useEffect(() => {
    if (!isDirty && confirmDiscard) setConfirmDiscard(false);
  }, [isDirty, confirmDiscard]);

  const requestCloseRef = useRef<() => void>(() => {});
  requestCloseRef.current = () => {
    if (confirmDiscard) {
      if (!savingConfig) {
        setConfirmDiscard(false);
        pendingAfterCloseRef.current = null;
      }
      return;
    }
    if (authed && isDirty) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    props.onClose();
  };

  if (!props.open) return null;

  const patchSite = (p: Partial<NavConfig["site"]>) => setDraft((d) => ({ ...d, site: { ...d.site, ...p } }));
  const patchMon = (p: Partial<NavConfig["monitor"]["thresholds"]>) =>
    setDraft((d) => ({ ...d, monitor: { ...d.monitor, thresholds: { ...d.monitor.thresholds, ...p } } }));
  const patchStale = (p: Partial<NonNullable<NavConfig["monitor"]["staleAlert"]>>) =>
    setDraft((d) => {
      const cur = d.monitor.staleAlert || DEFAULT_STALE_ALERT;
      return {
        ...d,
        monitor: {
          ...d.monitor,
          staleAlert: {
            ...DEFAULT_STALE_ALERT,
            ...cur,
            ...p,
            bark: { ...DEFAULT_STALE_ALERT.bark, ...cur.bark, ...(p.bark || {}) },
            telegram: { ...DEFAULT_STALE_ALERT.telegram, ...cur.telegram, ...(p.telegram || {}) },
            webhook: { ...DEFAULT_STALE_ALERT.webhook, ...cur.webhook, ...(p.webhook || {}) },
          },
        },
      };
    });

  const enableLocalPush = async () => {
    if (!isWebPushSupported()) {
      toast("当前浏览器环境不支持 Web Push", true);
      return;
    }
    setPushBusy(true);
    setPushErr(null);
    try {
      // iOS Safari 要求 Notification.requestPermission() 直接由用户点击手势触发
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        const msg = perm === "denied" ? "通知权限已被拒绝，请在系统设置中允许通知" : "未授予通知权限";
        setPushErr(msg);
        toast(msg, true);
        return;
      }
      const reg = await getServiceWorkerRegistration();
      if (!reg || !("pushManager" in reg)) {
        throw new Error("Service Worker 尚未就绪，请稍后重试");
      }
      let key = pushPublicKey;
      if (!key) {
        const status = await api.pushStatus();
        key = status.publicKey;
        setPushPublicKey(key);
        setPushSubscribedCount(status.subscribedCount);
      }
      const existing = await reg.pushManager.getSubscription();
      const sub = existing || (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key),
      }));
      const jsonSub = sub.toJSON();
      const p256dh = jsonSub.keys?.p256dh;
      const auth = jsonSub.keys?.auth;
      if (!sub.endpoint || !p256dh || !auth) {
        throw new Error("浏览器返回的 Push 订阅密钥不完整");
      }
      const saved = await api.pushSubscribe({
        endpoint: sub.endpoint,
        keys: { p256dh, auth },
      });
      setPushDeviceSubscribed(true);
      setPushEndpoint(sub.endpoint);
      setPushSubscribedCount(saved.subscribedCount);
      toast("本机已开启系统推送通知");
    } catch (e) {
      const msg = (e as Error).message || "开启系统推送失败";
      setPushErr(msg);
      toast(`开启失败：${msg}`, true);
    } finally {
      setPushBusy(false);
    }
  };

  const disableLocalPush = async () => {
    setPushBusy(true);
    setPushErr(null);
    try {
      let targetEndpoint = pushEndpoint;
      const reg = await getServiceWorkerRegistration();
      const sub = await reg?.pushManager?.getSubscription().catch(() => null);
      if (sub) {
        targetEndpoint = sub.endpoint || targetEndpoint;
        await sub.unsubscribe().catch(() => false);
      }
      if (targetEndpoint) {
        const r = await api.pushUnsubscribe(targetEndpoint);
        setPushSubscribedCount(r.subscribedCount);
      } else {
        const s = await api.pushStatus();
        setPushSubscribedCount(s.subscribedCount);
      }
      setPushDeviceSubscribed(false);
      setPushEndpoint(null);
      toast("已关闭本机系统推送");
    } catch (e) {
      const msg = (e as Error).message || "关闭推送失败";
      setPushErr(msg);
      toast(`关闭失败：${msg}`, true);
    } finally {
      setPushBusy(false);
    }
  };

  const sendTestPush = async () => {
    setPushTestBusy(true);
    setPushErr(null);
    try {
      const r = await api.pushTest();
      const status = await api.pushStatus().catch(() => null);
      if (status) setPushSubscribedCount(status.subscribedCount);
      if (r.sent > 0) {
        fb.ok("push-test", `✓ 已送达 ${r.sent} 台`);
      } else {
        const msg = r.errors[0] || "测试发送失败";
        setPushErr(msg);
        fb.err("push-test", "✕ 发送失败");
      }
    } catch (e) {
      const msg = (e as Error).message || "发送测试通知失败";
      setPushErr(msg);
      fb.err("push-test", "✕ 发送失败");
    } finally {
      setPushTestBusy(false);
    }
  };

  const doSave = async (): Promise<boolean> => {
    const engines = draft.search.engines
      .map((e) => {
        const icon = e.icon?.trim();
        return {
          id: e.id.trim(),
          name: e.name.trim(),
          url: e.url.trim(),
          ...(icon ? { icon } : {}),
        };
      })
      .filter((e) => e.name && e.url);
    if (engines.length === 0) {
      toast("至少保留一个搜索引擎", true);
      return false;
    }
    const invalid = engines.find((e) => Boolean(validateSearchEngineUrl(e.url)));
    if (invalid) {
      toast(`搜索引擎「${invalid.name}」的 URL 需以 http(s):// 开头并包含 %s 占位符`, true);
      return false;
    }
    const customWpErr = validateCustomWallpaperUrl(draft.site.wallpaper, presetWallpaperIds);
    if (customWpErr) {
      toast(customWpErr, true);
      return false;
    }
    const stale = draft.monitor.staleAlert;
    if (stale?.enabled) {
      if (stale.bark?.key?.trim() && stale.bark?.url?.trim() && !isValidHttpUrl(stale.bark.url)) {
        toast("离线告警的 Bark 服务器地址需以 http(s):// 开头", true);
        return false;
      }
      if (stale.webhook?.url?.trim() && !isValidHttpUrl(stale.webhook.url)) {
        toast("离线告警的通用 Webhook 地址需以 http(s):// 开头", true);
        return false;
      }
    }
    const defaultId = engines.some((e) => e.id === draft.search.default) ? draft.search.default : engines[0].id;
    const base = props.activeConfig || config;
    const nextSite: NavConfig["site"] = {
      ...draft.site,
      weather: { ...draft.site.weather, enabled: true },
      network: {
        autoDetect: draft.site.network?.autoDetect ?? true,
      },
    };
    const nextDraft: NavConfig = {
      ...base,
      site: nextSite,
      privacy: draft.privacy,
      search: { ...draft.search, engines, default: defaultId },
      monitor: draft.monitor,
    };
    setSavingConfig(true);
    try {
      await saveConfig(nextDraft, { silent: true });
      setDraft(cloneConfig(nextDraft));
      setConfirmDiscard(false);
      props.onSaved?.(nextDraft);
      fb.ok("save-cfg", "✓ 已保存");
      return true;
    } catch (e) {
      fb.err("save-cfg", "✕ 保存失败");
      toast(`保存失败：${(e as Error).message}`, true);
      return false;
    } finally {
      setSavingConfig(false);
    }
  };

  const updateEngine = (id: string, patch: Partial<SearchEngine>) => {
    setDraft((d) => ({
      ...d,
      search: {
        ...d.search,
        engines: d.search.engines.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      },
    }));
  };

  const removeEngine = (id: string) => {
    setDraft((d) => {
      if (d.search.engines.length <= 1) return d;
      const next = d.search.engines.filter((e) => e.id !== id);
      const nextDefault = next.some((e) => e.id === d.search.default) ? d.search.default : next[0].id;
      return { ...d, search: { ...d.search, engines: next, default: nextDefault } };
    });
  };

  const addEngine = (name: string, url: string, id?: string, icon?: string) => {
    const n = name.trim();
    const u = url.trim();
    const ic = icon?.trim() || "";
    if (!n || !u) {
      toast("请填写搜索引擎名称和搜索地址", true);
      return;
    }
    if (!/^https?:\/\//i.test(u) || !u.includes("%s")) {
      toast("搜索地址需以 http(s):// 开头并包含 %s 占位符", true);
      return;
    }
    setDraft((d) => {
      const eid = id || newId("eng");
      if (d.search.engines.some((e) => e.id === eid)) return d;
      return {
        ...d,
        search: {
          ...d.search,
          engines: [...d.search.engines, { id: eid, name: n, url: u, ...(ic ? { icon: ic } : {}) }],
        },
      };
    });
    setNewEngineName("");
    setNewEngineUrl("");
    setNewEngineIcon("");
  };

  const reorderEngine = (fromIdx: number, toIdx: number) => {
    setDraft((d) => {
      const list = d.search.engines;
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= list.length || toIdx >= list.length || fromIdx === toIdx) return d;
      return { ...d, search: { ...d.search, engines: arrayMove(list, fromIdx, toIdx) } };
    });
  };

  const onEngineDragStart = (e: DragStartEvent) => {
    setActiveEngineId(String(e.active.id));
  };

  const onEngineDragEnd = (e: DragEndEvent) => {
    setActiveEngineId(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = draft.search.engines.findIndex((x) => x.id === active.id);
    const newIdx = draft.search.engines.findIndex((x) => x.id === over.id);
    if (oldIdx >= 0 && newIdx >= 0) reorderEngine(oldIdx, newIdx);
  };

  const importPreview = importText.trim() ? parseImportConfigJson(importText) : null;

  const doImport = async () => {
    const res = parseImportConfigJson(importText);
    if (!res.ok) {
      toast(`导入失败：${res.error}`, true);
      return;
    }
    try {
      await saveConfig(res.config);
      setDraft(cloneConfig(res.config));
      setConfirmDiscard(false);
      setImportText("");
      toast(`已导入配置（${res.groupCount} 个分组 · ${res.serviceCount} 个服务）`);
    } catch (e) {
      toast(`导入失败：${(e as Error).message}`, true);
    }
  };

  const doExport = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "nav-config.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  useEffect(() => {
    if (props.open && username) setNewAccUser(username);
  }, [props.open, username]);

  const userNameErr = newAccUser.trim() && newAccUser.trim() !== (username || "") ? validateUsername(newAccUser) : null;
  const { pwError: pwNewErr, confirmError: pwConfirmErr } = validateNewPassword(pwNew, pwNew2);

  const doChangeAccount = async () => {
    const trimmedUser = newAccUser.trim();
    const userChanged = !!trimmedUser && trimmedUser !== (username || "");
    if (!pwOld) { toast("请输入当前密码", true); return; }
    if (!userChanged && !pwNew) { toast("请填写新账号或新密码", true); return; }
    if (userChanged) {
      const uErr = validateUsername(trimmedUser);
      if (uErr) { toast(uErr, true); return; }
    }
    if (pwNewErr) { toast(pwNewErr, true); return; }
    if (pwNew && pwNew !== pwNew2) { toast("两次输入的新密码不一致", true); return; }
    setAccBusy(true);
    fb.clear("acc-save");
    try {
      const nextName = await updateAccount({
        currentPassword: pwOld,
        ...(userChanged ? { newUsername: trimmedUser } : {}),
        ...(pwNew ? { newPassword: pwNew } : {}),
      });
      setNewAccUser(nextName);
      fb.ok("acc-save", "✓ 凭据已更新");
      setPwOld(""); setPwNew(""); setPwNew2("");
    } catch (e) {
      fb.err("acc-save", "✕ 修改失败", (e as Error).message || "更新失败");
    } finally {
      setAccBusy(false);
    }
  };

  const isConfigTab = tab === "appearance" || tab === "general" || tab === "search" || tab === "monitor" || tab === "ai";
  const visibleNavItems = NAV_ITEMS.filter((n) => !n.authOnly || authed);
  const iconApp = useMemo(() => resolveIconAppearance(draft.site), [draft.site]);
  const iconPreviewVars = useMemo(() => computeIconCssVars(iconApp), [iconApp]);
  const isDefaultIconApp = useMemo(() => isDefaultIconAppearance(iconApp), [iconApp]);
  const patchIconApp = (patch: Partial<IconAppearance>) => {
    patchSite(iconAppearanceToSitePatch({ ...iconApp, ...patch }));
  };

  const th = draft.monitor.thresholds;
  const sa: NonNullable<NavConfig["monitor"]["staleAlert"]> = {
    ...DEFAULT_STALE_ALERT,
    ...(draft.monitor.staleAlert || {}),
    bark: { ...DEFAULT_STALE_ALERT.bark, ...(draft.monitor.staleAlert?.bark || {}) },
    telegram: { ...DEFAULT_STALE_ALERT.telegram, ...(draft.monitor.staleAlert?.telegram || {}) },
    webhook: { ...DEFAULT_STALE_ALERT.webhook, ...(draft.monitor.staleAlert?.webhook || {}) },
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === tab);
  const presetWallpaperIds = useMemo(() => wallpapers.map((w) => w.id), []);
  const isPresetWp = !draft.site.wallpaper || presetWallpaperIds.includes(draft.site.wallpaper);
  const isR2Wallpaper = /^\/api\/media\/[a-z0-9/_.-]+$/i.test(draft.site.wallpaper || "");
  const customWallpaperVal = !isPresetWp && !isR2Wallpaper ? (draft.site.wallpaper || "") : "";
  const customWallpaperErr = validateCustomWallpaperUrl(draft.site.wallpaper, presetWallpaperIds);
  const needLoginTurnstile = Boolean(turnstileSiteKey && turnstileRequired) && !isExtensionRuntime();
  const autoDetectChecked = draft.site.network?.autoDetect ?? true;
  const netModeValue = resolveNetworkModeOption(networkPref, autoDetectChecked);
  const newEngineUrlErr = newEngineUrl.trim() ? validateSearchEngineUrl(newEngineUrl) : null;
  const barkUrlErr = sa.enabled && sa.bark.key.trim() && sa.bark.url.trim() && !isValidHttpUrl(sa.bark.url) ? "Bark 地址需以 http(s):// 开头" : null;
  const webhookUrlErr = sa.enabled && sa.webhook.url.trim() && !isValidHttpUrl(sa.webhook.url) ? "Webhook 地址需以 http(s):// 开头" : null;

  const hasSubModal = Boolean(confirmDiscard || pendingConfirm || engineIconPickerTarget !== null);

  return (
    <>
      <Modal
        open={props.open}
        centered
        width="min(920px, 94vw)"
        footer={null}
        closable={false}
        zIndex={1020}
        keyboard={!hasSubModal}
        maskClosable={!hasSubModal}
        destroyOnHidden
        wrapClassName="settings-modal-wrap"
        styles={{
          container: { padding: 0, overflow: "hidden", borderRadius: 24 },
          body: { padding: 0 },
        }}
        onCancel={() => requestCloseRef.current()}
      >
        <div className="settings-modal" ref={modalRef}>
          <div className="settings-shell">
          <aside className="settings-nav" aria-label="设置分类">
            <div className="settings-nav-title">设置</div>
            <div
              className="settings-nav-list"
              role="tablist"
              aria-label="设置分类标签"
              onKeyDown={(e) => {
                const idx = visibleNavItems.findIndex((x) => x.id === tab);
                if (idx < 0) return;
                if (e.key === "ArrowDown" || e.key === "ArrowRight") {
                  e.preventDefault();
                  const next = visibleNavItems[(idx + 1) % visibleNavItems.length];
                  setTab(next.id);
                  navBtnRefs.current[next.id]?.focus();
                } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  const prev = visibleNavItems[(idx - 1 + visibleNavItems.length) % visibleNavItems.length];
                  setTab(prev.id);
                  navBtnRefs.current[prev.id]?.focus();
                }
              }}
            >
              {visibleNavItems.map((n) => {
                const Icon = n.icon;
                const hasUnsaved = dirtyTabs.has(n.id as SettingsDirtyTab);
                return (
                  <button
                    key={n.id}
                    ref={(el) => { navBtnRefs.current[n.id] = el; }}
                    type="button"
                    role="tab"
                    aria-selected={tab === n.id}
                    tabIndex={tab === n.id ? 0 : -1}
                    className={`settings-nav-item${tab === n.id ? " on" : ""}`}
                    onClick={() => setTab(n.id)}
                  >
                    <Icon size={15} />
                    <span>{n.label}</span>
                    {hasUnsaved && (
                      <Tip title="此分类有未保存修改" placement="right">
                        <span className="settings-nav-dot-wrap" aria-label="有未保存修改">
                          <Badge status="processing" color="var(--accent, #3261e3)" />
                        </span>
                      </Tip>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="settings-body">
            <div className="settings-head">
              <span className="t">{activeNav?.label || "设置"}</span>
              <button type="button" className="iconbtn close" aria-label="关闭" onClick={() => requestCloseRef.current()}>
                <IconX size={16} />
              </button>
            </div>

            <div ref={scrollBodyRef} className="settings-body-scroll" role="tabpanel" aria-label={activeNav?.label || "设置"}>
              {isConfigTab && !authed && (
                <div className="settings-banner">
                  <span>
                    {tab === "appearance"
                      ? "当前为访客预览模式：调整外观与图标样式可实时预览，登录后才能保存同步到云端。"
                      : "当前为访客只读模式：可查看当前配置，登录后才能保存修改到云端。"}
                  </span>
                  <Button size="small" type="primary" onClick={() => setTab("account")}>去登录</Button>
                </div>
              )}

              {tab === "appearance" && (
                <>
                  <div className="settings-subtabs">
                    <Segmented
                      value={appearanceView}
                      onChange={(v) => setAppearanceView(v as "theme" | "iconStyle")}
                      options={[
                        { label: "主题与壁纸", value: "theme" },
                        { label: "图标样式", value: "iconStyle" },
                      ]}
                    />
                    {appearanceView === "iconStyle" && (
                      <Button
                        size="small"
                        icon={<IconRefresh size={12} />}
                        disabled={isDefaultIconApp}
                        onClick={() => patchSite(iconAppearanceToSitePatch(DEFAULT_ICON_APPEARANCE))}
                      >
                        恢复默认样式
                      </Button>
                    )}
                  </div>

                  {appearanceView === "theme" ? (
                    <>
                      <div className="settings-card">
                        <div className="settings-row">
                          <label>主题</label>
                          <Segmented
                            value={draft.site.theme}
                            onChange={(v) => patchSite({ theme: v as NavConfig["site"]["theme"] })}
                            options={[
                              { label: "深色", value: "dark" },
                              { label: "浅色", value: "light" },
                              { label: "跟随系统", value: "auto" },
                            ]}
                          />
                        </div>
                        <div className="settings-row">
                          <label>强调色</label>
                          <div className="swatches">
                            {ACCENTS.map((a) => (
                              <button
                                key={a.name}
                                type="button"
                                className={`swatch${(draft.site.accent ?? null) === a.v ? " on" : ""}`}
                                style={{ background: a.v ?? "#3261e3" }}
                                title={a.name}
                                aria-label={`强调色 ${a.name}`}
                                onClick={() => patchSite({ accent: a.v })}
                              />
                            ))}
                            <ColorPicker
                              value={draft.site.accent || "#3261e3"}
                              disabledAlpha
                              showText={(c) => c.toHexString().toUpperCase()}
                              presets={[
                                {
                                  label: "推荐强调色",
                                  colors: ["#3261e3", "#0b8f5f", "#43e0a0", "#3ec9c9", "#4cc9f0", "#ef7b6d", "#9d8cff", "#d9a441", "#ff6b9d"],
                                },
                              ]}
                              onChange={(c) => patchSite({ accent: c.toHexString() })}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="settings-card">
                        <div className="settings-block" style={{ padding: "14px 18px" }}>
                          <label style={{ display: "block", fontSize: 14, fontWeight: 500, color: "var(--panel-fg)", marginBottom: 10 }}>壁纸</label>
                          <div className="wp-grid">
                            {wallpapers.map((w) => (
                              <button
                                key={w.id}
                                type="button"
                                className={`wp${(draft.site.wallpaper ?? "none") === w.id ? " on" : ""}`}
                                style={{ background: w.css || "#eef2f6", backgroundSize: w.id === "grid" ? "12px 12px" : undefined }}
                                title={w.name}
                                aria-label={`壁纸 ${w.name}`}
                                onClick={() => patchSite({ wallpaper: w.id === "none" ? null : w.id })}
                              >
                                <span className="wp-label">{w.name}</span>
                              </button>
                            ))}
                          </div>
                          <Input
                            allowClear
                            value={customWallpaperVal}
                            status={customWallpaperErr ? "error" : undefined}
                            onChange={(e) => patchSite({ wallpaper: e.target.value.trim() || null })}
                            placeholder={isR2Wallpaper ? "当前已选用云端上传壁纸（也可粘贴外链 URL 覆盖）" : "或粘贴自定义壁纸图片 URL（https://…）"}
                            aria-label="自定义壁纸图片 URL"
                            style={{ marginTop: 10 }}
                          />
                          {customWallpaperErr && <div className="settings-field-err" style={{ marginTop: 4 }}>{customWallpaperErr}</div>}
                          {authed && (
                            <div style={{ marginTop: 10 }}>
                              <Upload.Dragger
                                className="nav-compact-dragger"
                                accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                                showUploadList={false}
                                disabled={wpUploading}
                                beforeUpload={(file) => {
                                  if (file.size > 8 * 1024 * 1024) {
                                    toast("壁纸文件不能超过 8MB", true);
                                    return Upload.LIST_IGNORE;
                                  }
                                  setWpUploading(true);
                                  void api
                                    .uploadMedia(file, "wallpapers")
                                    .then((res) => {
                                      setR2Wallpapers((prev) => [{ key: res.key, url: res.url, size: res.size, uploaded: Date.now() }, ...prev]);
                                      patchSite({ wallpaper: res.url });
                                      toast("壁纸已上传并设为当前预览，请点击底部「保存设置」应用");
                                    })
                                    .catch((ex) => {
                                      toast(`壁纸上传失败：${(ex as Error).message}`, true);
                                    })
                                    .finally(() => {
                                      setWpUploading(false);
                                    });
                                  return false;
                                }}
                              >
                                <div className="nav-dragger-inner">
                                  <IconUpload size={15} />
                                  <span className="nav-dragger-title">
                                    {wpUploading ? "正在上传壁纸至云端…" : "点击或拖拽图片到此上传壁纸"}
                                  </span>
                                  <span className="nav-dragger-sub">PNG / JPG / WebP / AVIF，≤ 8MB · 即时上传</span>
                                </div>
                              </Upload.Dragger>
                              {r2Wallpapers.length > 0 && (
                                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                                  {r2Wallpapers.map((item) => {
                                    const active = draft.site.wallpaper === item.url;
                                    return (
                                      <div key={item.key} style={{ position: "relative" }}>
                                        <button
                                          type="button"
                                          className={`wp${active ? " on" : ""}`}
                                          style={{
                                            width: 78,
                                            height: 48,
                                            backgroundImage: `url('${apiUrl(item.url)}')`,
                                            backgroundSize: "cover",
                                            backgroundPosition: "center",
                                          }}
                                          title={item.key}
                                          aria-label={`使用已上传壁纸 ${item.key}`}
                                          onClick={() => patchSite({ wallpaper: item.url })}
                                        />
                                        <button
                                          type="button"
                                          title="删除该壁纸"
                                          aria-label={`删除壁纸 ${item.key}`}
                                          onClick={(ev) => {
                                            ev.stopPropagation();
                                            setPendingConfirm({
                                              title: "确定删除该壁纸？",
                                              description: active || config.site.wallpaper === item.url ? "该壁纸当前可能正在使用，删除后请记得保存替代壁纸。" : "删除后不可恢复。",
                                              okText: "删除",
                                              danger: true,
                                              onConfirm: async () => {
                                                try {
                                                  await api.deleteMedia(item.key);
                                                  setR2Wallpapers((prev) => prev.filter((x) => x.key !== item.key));
                                                  if (draft.site.wallpaper === item.url) patchSite({ wallpaper: null });
                                                  toast("已删除壁纸");
                                                } catch (ex) {
                                                  toast(`删除失败：${(ex as Error).message}`, true);
                                                }
                                              },
                                            });
                                          }}
                                          style={{
                                            position: "absolute",
                                            top: -5,
                                            right: -5,
                                            width: 18,
                                            height: 18,
                                            borderRadius: "50%",
                                            border: "1px solid rgba(255,255,255,0.28)",
                                            background: "rgba(15,23,42,0.85)",
                                            color: "#fff",
                                            fontSize: 11,
                                            lineHeight: 1,
                                            display: "grid",
                                            placeItems: "center",
                                            cursor: "pointer",
                                          }}
                                        >
                                          ×
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* 顶部 WeTab 风格实时仿真预览台 */}
                      <div className="settings-card icon-style-preview-card">
                        <div className="icon-style-preview-head">
                          <div>
                            <div className="icon-style-preview-title">桌面图标实时预览</div>
                            <div className="icon-style-preview-sub">拖动下方滑块将同步刷新预览台与背后桌面</div>
                          </div>
                        </div>
                        <div
                          className="icon-style-stage"
                          data-hide-ico-label={iconApp.hideLabel ? "1" : undefined}
                          style={{
                            ...(iconPreviewVars as React.CSSProperties),
                            backgroundImage: wallpaperImage(draft.site.wallpaper),
                            backgroundSize: draft.site.wallpaper === "grid" ? "20px 20px" : "cover",
                            backgroundRepeat: draft.site.wallpaper === "grid" ? "repeat" : "no-repeat",
                          }}
                        >
                          <div className="icon-style-stage-scrim" aria-hidden="true" />
                          <div className="icon-style-stage-row">
                            <div className="card wetab-icon icon-preview-tile">
                              <span className="ico-wrap">
                                <IconBlock className="ico-block" url="https://github.com" name="GitHub" icon="brand:github" size={26} />
                              </span>
                              <span className="name">GitHub</span>
                            </div>
                            <div className="card wetab-icon icon-preview-tile">
                              <span className="ico-wrap">
                                <IconBlock className="ico-block" url="https://ai.example" name="AI 助手" icon="solid:#3864ff:AI" size={26} />
                              </span>
                              <span className="name">AI 助手</span>
                            </div>
                            <div className="card wetab-icon icon-preview-tile">
                              <span className="ico-wrap">
                                <IconBlock className="ico-block" url="https://nas.local" name="NAS 存储" icon="nas" size={26} />
                              </span>
                              <span className="name">NAS 存储</span>
                            </div>
                            <div className="card wetab-icon folder-card icon-preview-tile">
                              <span className="ico-wrap">
                                <span className="folder-thumb">
                                  <IconBlock className="mini-ico" url="https://notion.so" name="Notion" icon="book" size={14} />
                                  <IconBlock className="mini-ico" url="https://excalidraw.com" name="画板" icon="layers" size={14} />
                                  <IconBlock className="mini-ico" url="https://regex101.com" name="正则" icon="terminal" size={14} />
                                  <IconBlock className="mini-ico" url="https://mail.google.com" name="邮箱" icon="solid:#f4ab12:邮" size={14} />
                                </span>
                              </span>
                              <span className="name">效率工具</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* 尺寸与圆角 */}
                      <div className="settings-card">
                        <div className="settings-card-title">尺寸与圆角</div>

                        <div className="icon-slider-row">
                          <div className="icon-slider-head">
                            <span className="sr-label">
                              图标尺寸
                              <HelpTip content={`支持快捷档位或 ${ICON_SIZE_BOUNDS.min}–${ICON_SIZE_BOUNDS.max} px 连续精调`} />
                            </span>
                            <div className="icon-slider-meta">
                              <div className="icon-preset-group" role="group" aria-label="图标尺寸快捷档位">
                                {ICON_SIZE_PRESETS.map((p) => (
                                  <button
                                    key={p.value}
                                    type="button"
                                    className={`icon-preset-btn${iconApp.sizePx === p.value ? " active" : ""}`}
                                    aria-pressed={iconApp.sizePx === p.value}
                                    onClick={() => patchIconApp({ sizePx: p.value })}
                                  >
                                    {p.label}
                                  </button>
                                ))}
                              </div>
                              <span className="icon-val-readout">{iconApp.sizePx} px</span>
                            </div>
                          </div>
                          <Slider
                            min={ICON_SIZE_BOUNDS.min}
                            max={ICON_SIZE_BOUNDS.max}
                            step={2}
                            value={iconApp.sizePx}
                            tooltip={{ formatter: (v) => `${v} px` }}
                            aria-label="图标尺寸滑块"
                            onChange={(v) => patchIconApp({ sizePx: v })}
                          />
                        </div>

                        <div className="icon-slider-row">
                          <div className="icon-slider-head">
                            <span className="sr-label">
                              图标圆角
                              <HelpTip content={`当前等效圆角半径 ${Math.round((iconApp.sizePx * iconApp.radiusPct) / 100)} px（50% 为正圆形）`} />
                            </span>
                            <div className="icon-slider-meta">
                              <div className="icon-preset-group" role="group" aria-label="图标圆角快捷形态">
                                {ICON_RADIUS_PRESETS.map((p) => (
                                  <button
                                    key={p.value}
                                    type="button"
                                    className={`icon-preset-btn${iconApp.radiusPct === p.value ? " active" : ""}`}
                                    aria-pressed={iconApp.radiusPct === p.value}
                                    onClick={() => patchIconApp({ radiusPct: p.value })}
                                  >
                                    {p.label}
                                  </button>
                                ))}
                              </div>
                              <span className="icon-val-readout">{iconApp.radiusPct}%</span>
                            </div>
                          </div>
                          <Slider
                            min={ICON_RADIUS_PCT_BOUNDS.min}
                            max={ICON_RADIUS_PCT_BOUNDS.max}
                            step={1}
                            value={iconApp.radiusPct}
                            tooltip={{ formatter: (v) => `${v}%` }}
                            aria-label="图标圆角滑块"
                            onChange={(v) => patchIconApp({ radiusPct: v })}
                          />
                        </div>
                      </div>

                      {/* 布局与间距 */}
                      <div className="settings-card">
                        <div className="settings-card-title">布局与间距</div>

                        <div className="icon-slider-row">
                          <div className="icon-slider-head">
                            <span className="sr-label">列间距（水平）</span>
                            <span className="icon-val-readout">{iconApp.gapX} px</span>
                          </div>
                          <Slider
                            min={ICON_GAP_X_BOUNDS.min}
                            max={ICON_GAP_X_BOUNDS.max}
                            step={2}
                            value={iconApp.gapX}
                            tooltip={{ formatter: (v) => `${v} px` }}
                            aria-label="图标列间距滑块"
                            onChange={(v) => patchIconApp({ gapX: v })}
                          />
                        </div>

                        <div className="icon-slider-row">
                          <div className="icon-slider-head">
                            <span className="sr-label">行间距（垂直）</span>
                            <span className="icon-val-readout">{iconApp.gapY} px</span>
                          </div>
                          <Slider
                            min={ICON_GAP_Y_BOUNDS.min}
                            max={ICON_GAP_Y_BOUNDS.max}
                            step={2}
                            value={iconApp.gapY}
                            tooltip={{ formatter: (v) => `${v} px` }}
                            aria-label="图标行间距滑块"
                            onChange={(v) => patchIconApp({ gapY: v })}
                          />
                        </div>

                        <div className="icon-slider-row">
                          <div className="icon-slider-head">
                            <span className="sr-label">
                              图标区域宽度
                              <HelpTip content="在大屏下将桌面图标区聚拢居中（移动端自动满宽）" />
                            </span>
                            <span className="icon-val-readout">{iconApp.areaWidthPct}%</span>
                          </div>
                          <Slider
                            min={ICON_AREA_WIDTH_BOUNDS.min}
                            max={ICON_AREA_WIDTH_BOUNDS.max}
                            step={5}
                            value={iconApp.areaWidthPct}
                            tooltip={{ formatter: (v) => `${v}%` }}
                            aria-label="图标区域宽度滑块"
                            onChange={(v) => patchIconApp({ areaWidthPct: v })}
                          />
                        </div>
                      </div>

                      {/* 名称与交互 */}
                      <div className="settings-card">
                        <div className="settings-card-title">名称与交互</div>

                        <div className="settings-row">
                          <span className="sr-label">
                            隐藏图标名称
                            <HelpTip content="隐藏桌面图标下方文字，仅保留悬停提示与极简图标矩阵" />
                          </span>
                          <Switch
                            aria-label="隐藏图标名称"
                            checked={iconApp.hideLabel}
                            onChange={(checked) => patchIconApp({ hideLabel: checked })}
                          />
                        </div>

                        <div className={`icon-slider-row${iconApp.hideLabel ? " is-disabled" : ""}`}>
                          <div className="icon-slider-head">
                            <span className="sr-label">
                              图标名称字号
                              {iconApp.hideLabel && <HelpTip content="已开启隐藏图标名称，关闭后可调整字号" />}
                            </span>
                            <span className="icon-val-readout">{iconApp.labelSize} px</span>
                          </div>
                          <Slider
                            min={ICON_LABEL_SIZE_BOUNDS.min}
                            max={ICON_LABEL_SIZE_BOUNDS.max}
                            step={1}
                            disabled={iconApp.hideLabel}
                            value={iconApp.labelSize}
                            tooltip={{ formatter: (v) => `${v} px` }}
                            aria-label="图标名称字号滑块"
                            onChange={(v) => patchIconApp({ labelSize: v })}
                          />
                        </div>

                        <div className="icon-slider-row">
                          <div className="icon-slider-head">
                            <span className="sr-label">
                              图标不透明度
                              <HelpTip content="微调桌面图标块与文件夹的视觉通透度" />
                            </span>
                            <span className="icon-val-readout">{iconApp.opacity}%</span>
                          </div>
                          <Slider
                            min={ICON_OPACITY_BOUNDS.min}
                            max={ICON_OPACITY_BOUNDS.max}
                            step={5}
                            value={iconApp.opacity}
                            tooltip={{ formatter: (v) => `${v}%` }}
                            aria-label="图标不透明度滑块"
                            onChange={(v) => patchIconApp({ opacity: v })}
                          />
                        </div>

                        <div className="settings-row">
                          <span className="sr-label">图标打开方式</span>
                          <Segmented
                            value={iconApp.openMode}
                            onChange={(v) => patchIconApp({ openMode: v as IconAppearance["openMode"] })}
                            options={[
                              { label: "新标签页", value: "new_tab" },
                              { label: "当前标签页", value: "same_tab" },
                            ]}
                          />
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}

              {tab === "general" && (
                <>
                  <div className="settings-card">
                    <div className="settings-card-title">站点基础</div>
                    <div className="settings-row">
                      <label htmlFor="settings-site-title">站点标题</label>
                      <Input
                        id="settings-site-title"
                        value={draft.site.title}
                        onChange={(e) => patchSite({ title: e.target.value })}
                        style={{ maxWidth: 240 }}
                      />
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="settings-card-title">
                      天气定位与数据源
                      <HelpTip content="天气小组件的显示与隐藏可在「组件库」中添加或移除" />
                    </div>
                    <div className="settings-row">
                      <label>
                        自动定位当前城市
                        <HelpTip content="按当前网络 IP 自动识别城市（无需定位权限）；使用代理时建议关闭" />
                      </label>
                      <Switch
                        aria-label="自动定位当前城市"
                        checked={Boolean(draft.site.weather.autoLocate)}
                        onChange={(checked) => patchSite({ weather: { ...draft.site.weather, enabled: true, autoLocate: checked } })}
                      />
                    </div>
                    <div className="settings-block" style={{ padding: "12px 18px 14px", gap: 8 }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <Input
                          value={draft.site.weather.city}
                          onChange={(e) => patchSite({ weather: { ...draft.site.weather, enabled: true, city: e.target.value } })}
                          placeholder={draft.site.weather.autoLocate ? "兜底城市名（如：南宁）" : "城市名（如：南宁）"}
                          style={{ flex: 1, minWidth: 140 }}
                        />
                        <Select
                          value={draft.site.weather.provider}
                          onChange={(v) => patchSite({ weather: { ...draft.site.weather, enabled: true, provider: v } })}
                          options={[
                            { label: "Open-Meteo（免密钥）", value: "open-meteo" },
                            { label: "和风天气（国内更准）", value: "qweather" },
                          ]}
                          style={{ width: 200 }}
                        />
                      </div>
                      {draft.site.weather.provider === "qweather" && (
                        <>
                          <Input
                            value={draft.site.weather.qweatherHost}
                            onChange={(e) => patchSite({ weather: { ...draft.site.weather, enabled: true, qweatherHost: e.target.value.trim() } })}
                            placeholder="和风专属 API Host（Console→设置，如 abc123.re.qweather.com）"
                          />
                          <Input.Password
                            value={draft.site.weather.qweatherKey}
                            onChange={(e) => patchSite({ weather: { ...draft.site.weather, enabled: true, qweatherKey: e.target.value.trim() } })}
                            placeholder="和风 API Key"
                          />
                        </>
                      )}
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="settings-card-title is-net-head">
                      <div className="net-head-left">
                        <span>内外网识别</span>
                        <span
                          className={`net-status-pill${
                            netModeValue === "off" ? " is-off" : effectiveNet === "lan" ? " is-lan" : " is-wan"
                          }`}
                        >
                          <Badge
                            status={
                              netDetecting
                                ? "processing"
                                : netModeValue === "off"
                                  ? "default"
                                  : effectiveNet === "lan"
                                    ? "success"
                                    : "processing"
                            }
                          />
                          {netModeValue === "off" ? "已关闭" : effectiveNet === "lan" ? "内网模式" : "外网模式"}
                        </span>
                        <span className="net-status-src">
                          {netModeValue === "off" ? "默认外网地址" : describeNetworkSource(netSource)}
                        </span>
                      </div>
                      {netModeValue === "auto" && (
                        <Button
                          size="small"
                          icon={<IconRefresh size={12} />}
                          loading={netDetecting}
                          onClick={() => void recheckNetwork()}
                        >
                          重新检测
                        </Button>
                      )}
                    </div>
                    <div className="settings-row">
                      <label>
                        网络模式
                        <HelpTip
                          content={
                            netModeValue === "auto"
                              ? "自动结合局域网域名与宽带出口 IP 识别，处于内网时优先打开服务内网地址"
                              : netModeValue === "lan"
                                ? "仅当前浏览器生效，强制优先打开服务内网地址"
                                : netModeValue === "wan"
                                  ? "仅当前浏览器生效，强制打开服务外网地址"
                                  : "全端停用自动识别，默认始终打开外网地址（需保存设置生效）"
                          }
                        />
                        {(netModeValue === "lan" || netModeValue === "wan") && (
                          <span className="settings-effect-badge">仅本机 · 即时生效</span>
                        )}
                        {netModeValue === "off" && (
                          <span className="settings-effect-badge">全端关闭</span>
                        )}
                      </label>
                      <Segmented
                        value={netModeValue}
                        onChange={(v) => {
                          const next = v as NetworkModeOption;
                          if (next === "off") {
                            setNetworkPref("auto");
                            patchSite({ network: { autoDetect: false } });
                          } else if (next === "auto") {
                            setNetworkPref("auto");
                            patchSite({ network: { autoDetect: true } });
                          } else {
                            setNetworkPref(next);
                          }
                        }}
                        options={[
                          { label: "自动", value: "auto" },
                          { label: "内网", value: "lan" },
                          { label: "外网", value: "wan" },
                          { label: "关闭", value: "off" },
                        ]}
                      />
                    </div>
                  </div>
                </>
              )}

              {tab === "search" && (
                <>
                  <div className="settings-card">
                    <div className="settings-row">
                      <label>搜索框样式</label>
                      <Segmented
                        value={draft.search.style}
                        onChange={(v) => setDraft((d) => ({ ...d, search: { ...d.search, style: v as NavConfig["search"]["style"] } }))}
                        options={[
                          { label: "标准", value: "default" },
                          { label: "紧凑", value: "compact" },
                          { label: "隐藏", value: "hidden" },
                        ]}
                      />
                    </div>
                    <div className="settings-row">
                      <label>搜索历史（本机存储，最多 15 条）</label>
                      <Switch
                        checked={draft.search.history}
                        onChange={(checked) => setDraft((d) => ({ ...d, search: { ...d.search, history: checked } }))}
                      />
                    </div>
                  </div>

                  {draft.search.style === "hidden" && (
                    <div className="settings-inline-note">
                      当前搜索框已设为隐藏，下方引擎列表与搜索历史将在恢复显示后生效。
                    </div>
                  )}

                  <div className="settings-card">
                    <div className="settings-card-title">
                      搜索引擎列表
                      <HelpTip content="搜索词用 %s 代替，可在右侧直接设为默认或拖拽调整排序" />
                    </div>
                    <DndContext
                      sensors={engineSensors}
                      collisionDetection={closestCenter}
                      onDragStart={onEngineDragStart}
                      onDragEnd={onEngineDragEnd}
                      onDragCancel={() => setActiveEngineId(null)}
                    >
                      <SortableContext items={draft.search.engines.map((e) => e.id)} strategy={verticalListSortingStrategy}>
                        {draft.search.engines.map((eng, idx) => (
                          <SortableEngineRow
                            key={eng.id}
                            eng={eng}
                            isDef={draft.search.default === eng.id}
                            isFirst={idx === 0}
                            isLast={idx === draft.search.engines.length - 1}
                            canDelete={draft.search.engines.length > 1}
                            onUpdate={(patch) => updateEngine(eng.id, patch)}
                            onPickIcon={() => setEngineIconPickerTarget(eng.id)}
                            onClearIcon={() => updateEngine(eng.id, { icon: undefined })}
                            onMoveUp={() => reorderEngine(idx, idx - 1)}
                            onMoveDown={() => reorderEngine(idx, idx + 1)}
                            onSetDefault={() => setDraft((d) => ({ ...d, search: { ...d.search, default: eng.id } }))}
                            onRemove={() => removeEngine(eng.id)}
                          />
                        ))}
                      </SortableContext>
                      <DragOverlay dropAnimation={null}>
                        {activeEngineId ? (() => {
                          const eng = draft.search.engines.find((x) => x.id === activeEngineId);
                          if (!eng) return null;
                          const isDef = draft.search.default === eng.id;
                          return (
                            <div
                              className="engine-row"
                              style={{
                                pointerEvents: "none",
                                borderRadius: 12,
                                border: "1.5px solid var(--accent)",
                                boxShadow: "0 14px 32px rgba(15, 23, 42, 0.18)",
                                transform: "scale(1.015)",
                                cursor: "grabbing",
                              }}
                            >
                              <div className="engine-fields">
                                <span style={{ display: "inline-flex", color: "var(--accent)", flexShrink: 0 }}>
                                  <IconGrip size={15} />
                                </span>
                                <EngineIconPickerThumb eng={eng} readonly />
                                <Input value={eng.name} readOnly style={{ width: 96, flexShrink: 0 }} />
                                <Input value={eng.url} readOnly style={{ flex: 1, minWidth: 160 }} />
                              </div>
                              <div className="engine-actions">
                                <Button size="small" icon={<IconUp size={12} />} />
                                <Button size="small" icon={<IconDown size={12} />} />
                                <Button size="small" type={isDef ? "primary" : "default"}>
                                  {isDef ? "默认" : "设为默认"}
                                </Button>
                                <Button size="small" danger icon={<IconTrash size={13} />} />
                              </div>
                            </div>
                          );
                        })() : null}
                      </DragOverlay>
                    </DndContext>

                    <div className="settings-block" style={{ borderTop: "1px solid var(--panel-border)" }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--panel-muted)" }}>添加自定义引擎（点击左侧图标可从图标库选取）</div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <EngineIconPickerThumb
                          eng={{ name: newEngineName || "新", url: newEngineUrl, icon: newEngineIcon }}
                          onPick={() => setEngineIconPickerTarget("new")}
                          onClear={() => setNewEngineIcon("")}
                        />
                        <Input
                          value={newEngineName}
                          onChange={(e) => setNewEngineName(e.target.value)}
                          placeholder="名称（如小红书）"
                          aria-label="自定义引擎名称"
                          style={{ width: 148 }}
                        />
                        <div className="engine-url-wrap" style={{ minWidth: 220 }}>
                          <Input
                            value={newEngineUrl}
                            status={newEngineUrlErr ? "error" : undefined}
                            onChange={(e) => setNewEngineUrl(e.target.value)}
                            placeholder="搜索地址（含 %s，如 https://…/?q=%s）"
                            aria-label="自定义引擎搜索地址"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addEngine(newEngineName, newEngineUrl, undefined, newEngineIcon);
                              }
                            }}
                          />
                          {newEngineUrlErr && <span className="settings-field-err">{newEngineUrlErr}</span>}
                        </div>
                        <Button
                          type="primary"
                          icon={<IconPlus size={14} />}
                          onClick={() => addEngine(newEngineName, newEngineUrl, undefined, newEngineIcon)}
                        >
                          添加
                        </Button>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
                        <span style={{ fontSize: 12, color: "var(--panel-muted)" }}>快捷预设：</span>
                        {PRESET_ENGINES.filter((p) => !draft.search.engines.some((e) => e.id === p.id)).map((p) => (
                          <Button
                            key={p.id}
                            size="small"
                            onClick={() => addEngine(p.name, p.url, p.id)}
                          >
                            + {p.name}
                          </Button>
                        ))}
                        {PRESET_ENGINES.every((p) => draft.search.engines.some((e) => e.id === p.id)) && (
                          <span style={{ fontSize: 12, color: "var(--panel-muted)" }}>已全部添加</span>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {tab === "widgets" && (
                <WidgetStoreModal
                  embedded
                  widgets={props.widgets ?? config.widgets ?? []}
                  onAdd={props.onAddWidget}
                  onRemove={props.onRemoveWidget}
                  onUpdateWidgetIcon={props.onUpdateWidgetIcon}
                  onClose={props.onClose}
                  onRequireLogin={() => setTab("account")}
                />
              )}

              {tab === "icons" && (
                <IconLibraryModal embedded onClose={props.onClose} />
              )}

              {tab === "monitor" && (
                <>
                  <div className="settings-card">
                    <div className="settings-card-title">
                      告警阈值
                      <HelpTip content="保存后自动同步下发至路由器采集器" />
                    </div>
                    <div className="settings-row settings-row-compact">
                      <label htmlFor="mon-cpu">
                        CPU 告警阈值
                        <HelpTip content="持续高负载达到采样次数时触发警告" />
                      </label>
                      <InputNumber id="mon-cpu" className="settings-num-input" min={1} max={100} suffix="%" value={th.cpu} onChange={(v) => { if (v !== null) patchMon({ cpu: clampInt(v, 1, 100, th.cpu) }); }} />
                    </div>
                    <div className="settings-row settings-row-compact">
                      <label htmlFor="mon-mem">
                        内存告警阈值
                        <HelpTip content="路由器与 NAS 内存占用告警线" />
                      </label>
                      <InputNumber id="mon-mem" className="settings-num-input" min={1} max={100} suffix="%" value={th.mem} onChange={(v) => { if (v !== null) patchMon({ mem: clampInt(v, 1, 100, th.mem) }); }} />
                    </div>
                    <div className="settings-row settings-row-compact">
                      <label htmlFor="mon-disk">
                        磁盘告警阈值
                        <HelpTip content="按挂载盘中最高占用率判定" />
                      </label>
                      <InputNumber id="mon-disk" className="settings-num-input" min={1} max={100} suffix="%" value={th.disk} onChange={(v) => { if (v !== null) patchMon({ disk: clampInt(v, 1, 100, th.disk) }); }} />
                    </div>
                    <div className="settings-row settings-row-compact">
                      <label htmlFor="mon-temp">
                        温度告警阈值
                        <HelpTip content="CPU / 主板传感器过热告警上限" />
                      </label>
                      <InputNumber id="mon-temp" className="settings-num-input" min={20} max={120} suffix="°C" value={th.temp} onChange={(v) => { if (v !== null) patchMon({ temp: clampInt(v, 20, 120, th.temp) }); }} />
                    </div>
                    <div className="settings-row settings-row-compact">
                      <label htmlFor="mon-conn">
                        连接数告警阈值
                        <HelpTip content="conntrack 活动连接或 Clash 连接数上限" />
                      </label>
                      <InputNumber id="mon-conn" className="settings-num-input" min={100} max={500000} step={1000} suffix="条" value={th.conn} onChange={(v) => { if (v !== null) patchMon({ conn: clampInt(v, 100, 500000, th.conn) }); }} />
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="settings-block-head with-border">
                      <div style={{ fontWeight: 600, fontSize: 14, color: "var(--panel-fg)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span>
                          系统推送通知（手机 / 桌面）
                          <HelpTip content="开启后，新触发的设备/服务告警与 10 分钟离线告警会通过系统通知送达，并自动同步桌面应用数字角标" />
                          <span className="settings-effect-badge">即时生效</span>
                        </span>
                        {authed && (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              fontSize: 11,
                              fontWeight: 500,
                              padding: "1px 8px",
                              borderRadius: 999,
                              background: pushDeviceSubscribed ? "rgba(16, 185, 129, 0.14)" : "rgba(100, 116, 139, 0.16)",
                              color: pushDeviceSubscribed ? "#10b981" : "var(--panel-muted)",
                            }}
                          >
                            <Badge status={pushLoading ? "processing" : pushDeviceSubscribed ? "success" : "default"} />
                            {pushLoading ? "检测中…" : pushDeviceSubscribed ? "本机已订阅" : "本机未开启"} · 已绑定 {pushSubscribedCount} 台设备
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="settings-block" style={{ gap: 10 }}>
                      {isIosDevice() && !isStandalonePwa() ? (
                        <div className="settings-ios-hint">
                          在 iPhone / iPad 上需先点击 Safari 底部 <strong>「分享 → 添加到主屏幕」</strong>，再从桌面图标打开 MyNav，即可在此开启原生锁屏推送通知（iOS 16.4+）。
                        </div>
                      ) : !isWebPushSupported() ? (
                        <div className="formhint" style={{ margin: 0 }}>
                          当前浏览器不支持 Service Worker 或 Push API，无法在本机接收系统推送。
                        </div>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          {pushDeviceSubscribed ? (
                            <Button danger loading={pushBusy} onClick={() => void disableLocalPush()}>
                              关闭本机推送
                            </Button>
                          ) : (
                            <Button type="primary" loading={pushBusy} disabled={pushLoading} onClick={() => void enableLocalPush()}>
                              开启本机推送
                            </Button>
                          )}
                          <Button
                            className={fbClass(fb.get("push-test"))}
                            loading={pushTestBusy}
                            disabled={pushBusy || pushSubscribedCount === 0}
                            onClick={() => void sendTestPush()}
                          >
                            {fb.get("push-test")?.text || "发送测试通知"}
                          </Button>
                        </div>
                      )}
                      {pushErr && <div className="settings-field-err" style={{ marginTop: 0 }}>{pushErr}</div>}
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className={`settings-block-head${sa.enabled ? " with-border" : ""}`}>
                      <div style={{ fontWeight: 600, fontSize: 14, color: "var(--panel-fg)" }}>
                        采集器离线告警
                        <HelpTip content="采集器停止上报超过 10 分钟时由云端定时推送通知；恢复上报时自动发送恢复通知" />
                      </div>
                      <Switch aria-label="开启采集器离线告警" checked={sa.enabled} onChange={(checked) => patchStale({ enabled: checked })} />
                    </div>
                    {sa.enabled && (() => {
                      const barkOn = Boolean(sa.bark.key.trim());
                      const tgOn = Boolean(sa.telegram.token.trim() && sa.telegram.chatId.trim());
                      const whOn = Boolean(sa.webhook.url.trim());
                      const defaultKeys = [
                        ...(barkOn || barkUrlErr ? ["bark"] : []),
                        ...(tgOn ? ["telegram"] : []),
                        ...(whOn || webhookUrlErr ? ["webhook"] : []),
                      ];
                      return (
                        <Collapse
                          ghost
                          size="small"
                          className="settings-collapse"
                          defaultActiveKey={defaultKeys.length > 0 ? defaultKeys : ["bark"]}
                          items={[
                            {
                              key: "bark",
                              label: <span style={{ fontWeight: 600, fontSize: 13 }}>Bark（iOS 推送）</span>,
                              extra: (
                                <Badge
                                  status={barkUrlErr ? "error" : barkOn ? "success" : "default"}
                                  text={<span style={{ fontSize: 11.5, color: "var(--panel-muted)" }}>{barkUrlErr ? "格式错误" : barkOn ? "已配置" : "未配置"}</span>}
                                />
                              ),
                              children: (
                                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                    <Input status={barkUrlErr ? "error" : undefined} value={sa.bark.url} onChange={(e) => patchStale({ bark: { ...sa.bark, url: e.target.value } })} placeholder="服务器地址（如 https://api.day.app）" style={{ flex: 1, minWidth: 180 }} />
                                    <Input value={sa.bark.key} onChange={(e) => patchStale({ bark: { ...sa.bark, key: e.target.value } })} placeholder="设备 Key" style={{ flex: 1, minWidth: 160 }} />
                                  </div>
                                  {barkUrlErr && <div className="settings-field-err">{barkUrlErr}</div>}
                                </div>
                              ),
                            },
                            {
                              key: "telegram",
                              label: <span style={{ fontWeight: 600, fontSize: 13 }}>Telegram Bot</span>,
                              extra: (
                                <Badge
                                  status={tgOn ? "success" : "default"}
                                  text={<span style={{ fontSize: 11.5, color: "var(--panel-muted)" }}>{tgOn ? "已配置" : "未配置"}</span>}
                                />
                              ),
                              children: (
                                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                  <Input.Password value={sa.telegram.token} onChange={(e) => patchStale({ telegram: { ...sa.telegram, token: e.target.value } })} placeholder="Bot Token" style={{ flex: 1, minWidth: 180 }} />
                                  <Input value={sa.telegram.chatId} onChange={(e) => patchStale({ telegram: { ...sa.telegram, chatId: e.target.value } })} placeholder="Chat ID" style={{ flex: 1, minWidth: 140 }} />
                                </div>
                              ),
                            },
                            {
                              key: "webhook",
                              label: (
                                <span style={{ fontWeight: 600, fontSize: 13 }}>
                                  通用 Webhook
                                  <HelpTip content="请求体 JSON 模板支持占位符：{{title}}、{{message}}、{{source}}" />
                                </span>
                              ),
                              extra: (
                                <Badge
                                  status={webhookUrlErr ? "error" : whOn ? "success" : "default"}
                                  text={<span style={{ fontSize: 11.5, color: "var(--panel-muted)" }}>{webhookUrlErr ? "格式错误" : whOn ? "已配置" : "未配置"}</span>}
                                />
                              ),
                              children: (
                                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                  <Input status={webhookUrlErr ? "error" : undefined} value={sa.webhook.url} onChange={(e) => patchStale({ webhook: { ...sa.webhook, url: e.target.value } })} placeholder="https://example.com/webhook（支持飞书 / 企业微信 / 钉钉）" />
                                  {webhookUrlErr && <div className="settings-field-err">{webhookUrlErr}</div>}
                                  <Input.TextArea
                                    rows={2}
                                    value={sa.webhook.template}
                                    onChange={(e) => patchStale({ webhook: { ...sa.webhook, template: e.target.value } })}
                                    placeholder={DEFAULT_STALE_ALERT.webhook.template}
                                    aria-label="Webhook JSON 模板"
                                  />
                                </div>
                              ),
                            },
                          ]}
                        />
                      );
                    })()}
                  </div>
                </>
              )}

              {tab === "ai" && (
                (() => {
                  const aiProvider = draft.monitor.aiProvider === "cloudflare" ? "cloudflare" : "openai-compatible";
                  const customAi = draft.monitor.aiCustom || { baseUrl: "", apiKey: "", model: "", appendV1: true };
                  const appendV1 = customAi.appendV1 !== false;
                  const endpointPreview = previewOpenAiEndpoint(customAi.baseUrl || "", appendV1);
                  const customTestFb = fb.get("custom-ai-test");
                  const patchCustomAi = (patch: Partial<{ baseUrl: string; apiKey: string; model: string; appendV1: boolean }>) => {
                    if ("baseUrl" in patch || "apiKey" in patch || "appendV1" in patch) fb.clear("custom-ai-test");
                    setDraft((d) => ({
                      ...d,
                      monitor: {
                        ...d.monitor,
                        aiCustom: { ...(d.monitor.aiCustom || { baseUrl: "", apiKey: "", model: "", appendV1: true }), ...patch },
                      },
                    }));
                  };
                  const catalog = aiModels.length > 0 ? aiModels : AI_FALLBACK_MODELS;
                  const activeId = resolveActiveModelId(draft.monitor.aiModel);
                  const selectedModel = catalog.find((m) => m.id === activeId);
                  const limit = aiUsage?.dailyFreeLimit || 10000;
                  const used = aiUsage?.todayNeurons ?? 0;
                  const pct = Math.min(100, Math.round((used / limit) * 1000) / 10);
                  const barColor = pct >= 85 ? "#ef4444" : pct >= 60 ? "#f59e0b" : "#10b981";
                  const compareList = catalog.filter((m) => !m.paidOnly && typeof m.outputUsdPerM === "number").slice(0, 8);
                  const fmtCtx = (cw?: number) =>
                    !cw ? "—" : cw >= 1_000_000 ? `${Math.round(cw / 1024 / 1024)}M` : `${Math.round(cw / 1024)}K`;

                  return (
                    <>
                      <div className="settings-card">
                        <div className="settings-block-head with-border">
                          <div style={{ fontWeight: 600, fontSize: 14, color: "var(--panel-fg)" }}>
                            AI 服务提供方
                            <HelpTip content="默认优先使用自定义 OpenAI 兼容接口，也可切换为内置 Cloudflare Workers AI" />
                          </div>
                          <Button
                            size="small"
                            type="primary"
                            onClick={() => {
                              const openAi = () => window.dispatchEvent(new CustomEvent("nav:open-ai"));
                              if (authed && isDirty) {
                                pendingAfterCloseRef.current = openAi;
                                setConfirmDiscard(true);
                                return;
                              }
                              props.onClose();
                              openAi();
                            }}
                          >
                            打开 AI 诊断
                          </Button>
                        </div>

                        <div className="settings-row">
                          <label>
                            当前诊断引擎
                            <HelpTip
                              content={
                                aiProvider === "openai-compatible"
                                  ? "请求将经由 Worker 代理转发到你的自定义 API 端点"
                                  : "使用内置 Workers AI 绑定运行（每日 10,000 Neurons 免费额度）"
                              }
                            />
                          </label>
                          <Segmented
                            value={aiProvider}
                            onChange={(v) =>
                              setDraft((d) => ({
                                ...d,
                                monitor: { ...d.monitor, aiProvider: v as "cloudflare" | "openai-compatible" },
                              }))
                            }
                            options={[
                              { label: "自定义 OpenAI 兼容 API", value: "openai-compatible" },
                              { label: "Cloudflare Workers AI", value: "cloudflare" },
                            ]}
                          />
                        </div>
                      </div>

                      {aiProvider === "openai-compatible" ? (
                        <div className="settings-card">
                          <div className="settings-block-head with-border">
                            <div style={{ fontWeight: 600, fontSize: 14, color: "var(--panel-fg)" }}>
                              自定义 OpenAI 兼容接口
                              <HelpTip
                                content={
                                  <>
                                    <div>
                                      支持标准 <code>/v1/chat/completions</code> 协议（兼容 9router / OpenAI / DeepSeek / OpenRouter / New-API 等），支持流式输出与推理模型。
                                    </div>
                                    <div style={{ marginTop: 6 }}>
                                      留空时若服务端配置了 <code>AI_BASE_URL</code> / <code>AI_API_KEY</code> 环境变量会自动回退使用。
                                    </div>
                                  </>
                                }
                              />
                            </div>
                            <Button
                              size="small"
                              className={fbClass(customTestFb)}
                              loading={customAiModelsBusy}
                              onClick={async () => {
                                setCustomAiModelsBusy(true);
                                fb.clear("custom-ai-test");
                                try {
                                  const r = await api.aiCustomModels({
                                    baseUrl: customAi.baseUrl,
                                    apiKey: customAi.apiKey,
                                    model: customAi.model,
                                    appendV1,
                                  });
                                  setCustomAiModels(r.models || []);
                                  if (r.models.length > 0 && !customAi.model.trim()) {
                                    patchCustomAi({ model: r.models[0].id });
                                  }
                                  fb.ok(
                                    "custom-ai-test",
                                    r.testedByPing
                                      ? "✓ 连通正常"
                                      : r.models.length > 0
                                        ? `✓ 已拉取 ${r.models.length} 个模型`
                                        : "✓ 连通（无模型列表）",
                                  );
                                } catch (e) {
                                  fb.err("custom-ai-test", "✕ 连接失败", (e as Error).message || "请求失败");
                                } finally {
                                  setCustomAiModelsBusy(false);
                                }
                              }}
                            >
                              {customTestFb?.text || "测试 / 拉取模型"}
                            </Button>
                          </div>
                          {customTestFb?.detail && (
                            <div className="fb-inline-err" style={{ marginTop: 10 }}>
                              {customTestFb.detail}
                            </div>
                          )}

                          <div className="settings-row">
                            <label htmlFor="settings-ai-base-url">
                              API Base URL
                              <HelpTip content={<>填写接口根地址或前缀，由右侧开关控制是否自动追加 <code>/v1</code></>} />
                            </label>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%", maxWidth: 380 }}>
                              <Input
                                id="settings-ai-base-url"
                                value={customAi.baseUrl}
                                placeholder="https://your-9router-domain"
                                onChange={(e) => patchCustomAi({ baseUrl: e.target.value })}
                              />
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12, color: "var(--panel-muted)" }}>
                                <span>自动追加 <code>/v1</code></span>
                                <Switch
                                  size="small"
                                  aria-label="是否自动追加 /v1"
                                  checked={appendV1}
                                  onChange={(checked) => patchCustomAi({ appendV1: checked })}
                                />
                              </div>
                              {endpointPreview && (
                                <div style={{ fontSize: 11.5, color: "var(--panel-muted)", wordBreak: "break-all" }}>
                                  实际请求：<code>{endpointPreview}</code>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="settings-row">
                            <label htmlFor="settings-ai-api-key">
                              API Key
                              <HelpTip content="仅管理员与 Worker 可见，不会暴露给匿名访客" />
                            </label>
                            <Input.Password
                              id="settings-ai-api-key"
                              value={customAi.apiKey}
                              style={{ width: "100%", maxWidth: 380 }}
                              placeholder="sk-...（无鉴权自建网关可留空）"
                              autoComplete="new-password"
                              onChange={(e) => patchCustomAi({ apiKey: e.target.value })}
                            />
                          </div>

                          <div className="settings-row">
                            <label htmlFor="settings-ai-custom-model">
                              模型 ID
                              <HelpTip
                                content={
                                  customAiModels.length > 0
                                    ? `可直接输入或从已拉取的 ${customAiModels.length} 个模型中搜索选择`
                                    : "可直接输入模型名称，或点击右上角「测试 / 拉取模型」后在下拉列表中选择"
                                }
                              />
                              {customAiModels.length > 0 && (
                                <span className="settings-effect-badge">{customAiModels.length} 个可选</span>
                              )}
                            </label>
                            <AutoComplete
                              id="settings-ai-custom-model"
                              allowClear
                              value={customAi.model}
                              style={{ width: "100%", maxWidth: 380 }}
                              options={customAiModels.map((m) => ({ value: m.id, label: m.id }))}
                              placeholder="输入或选择模型（如 gpt-4.1 / deepseek-reasoner）"
                              filterOption={(input, option) =>
                                String(option?.value ?? "").toLowerCase().includes(input.trim().toLowerCase())
                              }
                              onChange={(v) => patchCustomAi({ model: v || "" })}
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                      <div className="settings-card">
                        <div className={`settings-block-head${aiUsage?.available ? " with-border" : ""}`}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 14, color: "var(--panel-fg)" }}>今日 Workers AI 额度（UTC）</div>
                            <div className="formhint" style={{ marginTop: 2, marginBottom: 0 }}>
                              {aiUsageLoading && !aiUsage
                                ? "正在读取 Cloudflare Workers AI 今日用量…"
                                : aiUsageErr
                                  ? `读取失败：${aiUsageErr}`
                                  : aiUsage?.available
                                    ? `统计日期 UTC ${aiUsage.dateUtc} · 免费额度每日 ${limit.toLocaleString()} Neurons`
                                    : aiUsage?.reason
                                      ? `暂无法读取账号用量：${aiUsage.reason}`
                                      : "暂无今日用量数据"}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                            <Button
                              size="small"
                              className={fbClass(fb.get("ai-usage"))}
                              loading={aiUsageBusy || aiUsageLoading}
                              onClick={() => void loadAiUsage(true)}
                            >
                              {fb.get("ai-usage")?.text || (aiUsageErr ? "重试" : "刷新额度")}
                            </Button>
                          </div>
                        </div>

                        {aiUsage?.available && (
                          <div className="settings-block" style={{ padding: "14px 18px", gap: 10 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6, fontSize: 13 }}>
                              <span>
                                已用 <strong style={{ color: "var(--panel-fg)", fontSize: 15 }}>{used}</strong> / {limit.toLocaleString()} Neurons
                                <span style={{ color: "var(--panel-muted)", marginLeft: 8 }}>({pct}%)</span>
                              </span>
                              <span style={{ color: "var(--panel-muted)", fontSize: 12 }}>
                                今日 {aiUsage.requests || 0} 次 · 入 {(aiUsage.inputTokens || 0).toLocaleString()} / 出 {(aiUsage.outputTokens || 0).toLocaleString()} tokens
                              </span>
                            </div>
                            <Progress
                              percent={pct}
                              showInfo={false}
                              size={{ height: 8 }}
                              strokeColor={barColor}
                              railColor="var(--panel-border)"
                              status={pct >= 85 ? "exception" : "normal"}
                            />
                            {aiUsage.byModel && aiUsage.byModel.length > 0 && (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                                {aiUsage.byModel.map((row) => (
                                  <span
                                    key={row.modelId}
                                    style={{
                                      fontSize: 11.5,
                                      padding: "3px 8px",
                                      borderRadius: 999,
                                      background: "var(--panel-soft)",
                                      border: "1px solid var(--panel-border)",
                                      color: "var(--panel-muted)",
                                    }}
                                  >
                                    {row.modelId.replace(/^@(?:cf|hf)\/[^/]+\//, "")}: {row.neurons} N ({row.requests}次)
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="settings-card">
                        <div className="settings-block-head with-border">
                          <div style={{ fontWeight: 600, fontSize: 14, color: "var(--panel-fg)", display: "flex", alignItems: "center", gap: 8 }}>
                            <span>
                              诊断模型配置
                              <HelpTip content="主界面组件与「一键 AI 诊断」默认使用此处选定的模型（基准 1.0x = 输出 $0.40/M）" />
                            </span>
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 500,
                                padding: "1px 7px",
                                borderRadius: 999,
                                background: aiModelsSrc === "online" ? "rgba(16, 185, 129, 0.14)" : "rgba(100, 116, 139, 0.16)",
                                color: aiModelsSrc === "online" ? "#10b981" : "var(--panel-muted)",
                              }}
                            >
                              {aiModelsSrc === "online" ? `在线目录 (${catalog.length})` : "内置精选"}
                            </span>
                          </div>
                          <Button
                            size="small"
                            className={fbClass(fb.get("ai-models"))}
                            loading={aiModelsBusy}
                            onClick={async () => {
                              setAiModelsBusy(true);
                              fb.clear("ai-models");
                              try {
                                const r = await api.aiModels(true);
                                setAiModels(r.models || []);
                                setAiModelsSrc(r.source);
                                fb.ok("ai-models", r.source === "online" ? `✓ 已获取 ${r.models.length} 个` : "✓ 已刷新");
                              } catch (e) {
                                fb.err("ai-models", "✕ 获取失败", (e as Error).message);
                              } finally {
                                setAiModelsBusy(false);
                              }
                            }}
                          >
                            {fb.get("ai-models")?.text || "在线刷新模型"}
                          </Button>
                        </div>

                        {fb.get("ai-models")?.detail && (
                          <div className="fb-inline-err" style={{ marginTop: 10 }}>{fb.get("ai-models")?.detail}</div>
                        )}
                        <div className="settings-row">
                          <div>
                            <label htmlFor="settings-ai-model">默认诊断模型</label>
                            <div className="sr-desc">{activeId}</div>
                          </div>
                          <Select
                            id="settings-ai-model"
                            showSearch
                            optionFilterProp="label"
                            value={activeId}
                            style={{ width: "100%", maxWidth: 380 }}
                            options={catalog.map(formatAiModelOption)}
                            onChange={(v) => setDraft((d) => ({ ...d, monitor: { ...d.monitor, aiModel: v } }))}
                          />
                        </div>

                        <div className="settings-row">
                          <label>
                            思考推理档位
                            <HelpTip
                              content={
                                selectedModel?.reasoning === false
                                  ? "当前所选模型为直出模式（无推理档位差异）；仅推理模型按此档位运行"
                                  : "默认高档位推理更透彻但耗时更长；中/低档位更快且更省 Neurons"
                              }
                            />
                          </label>
                          <Segmented
                            value={draft.monitor.aiReasoningEffort || "high"}
                            onChange={(v) =>
                              setDraft((d) => ({
                                ...d,
                                monitor: { ...d.monitor, aiReasoningEffort: v as "low" | "medium" | "high" },
                              }))
                            }
                            options={[
                              { label: "高（默认）", value: "high" },
                              { label: "中（均衡）", value: "medium" },
                              { label: "低（快速）", value: "low" },
                            ]}
                          />
                        </div>

                        {selectedModel && (
                          <div className="settings-block" style={{ padding: "12px 18px", borderBottom: compareList.length > 0 ? "1px solid var(--panel-border)" : "none", background: "var(--panel-soft)" }}>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", fontSize: 12, color: "var(--panel-muted)" }}>
                              <span>上下文：<strong>{fmtCtx(selectedModel.contextWindow)}</strong></span>
                              {typeof selectedModel.inputUsdPerM === "number" && (
                                <span>输入：<strong>${selectedModel.inputUsdPerM}/M</strong> ({selectedModel.inputNeuronsPer1K ?? "—"} N/1K)</span>
                              )}
                              {typeof selectedModel.outputUsdPerM === "number" && (
                                <span>输出：<strong>${selectedModel.outputUsdPerM}/M</strong> ({selectedModel.outputNeuronsPer1K ?? "—"} N/1K)</span>
                              )}
                              {typeof selectedModel.costMultiplier === "number" && (
                                <span>消耗倍数：<strong>{selectedModel.costMultiplier}x</strong></span>
                              )}
                              <span>{selectedModel.reasoning ? "深度推理（耗时较长）" : "直出响应（快速）"}</span>
                              <span style={{ color: selectedModel.paidOnly ? "#dc2626" : "#059669", fontWeight: 600 }}>
                                {selectedModel.paidOnly ? "需 Workers Paid" : "免费额度可用"}
                              </span>
                            </div>
                          </div>
                        )}

                        {compareList.length > 0 && (
                          <Collapse
                            ghost
                            size="small"
                            className="settings-collapse"
                            activeKey={showAiCompare ? ["compare"] : []}
                            onChange={(keys) => setShowAiCompare(Array.isArray(keys) ? keys.includes("compare") : keys === "compare")}
                            items={[
                              {
                                key: "compare",
                                label: (
                                  <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--panel-muted)" }}>
                                    免费模型消耗对比与快捷切换（{compareList.length} 个）
                                  </span>
                                ),
                                children: (
                                  <div className="ai-model-grid">
                                    {compareList.map((m) => {
                                      const on = m.id === activeId;
                                      return (
                                        <button
                                          key={m.id}
                                          type="button"
                                          aria-pressed={on}
                                          className={`ai-model-card${on ? " on" : ""}`}
                                          onClick={() => setDraft((d) => ({ ...d, monitor: { ...d.monitor, aiModel: m.id } }))}
                                        >
                                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                              {on ? "✓ " : ""}{m.name}
                                            </span>
                                            <span style={{ fontSize: 11, color: (m.costMultiplier || 1) <= 1.5 ? "#059669" : "#d97706", flexShrink: 0 }}>
                                              {m.costMultiplier}x
                                            </span>
                                          </div>
                                          <div style={{ fontSize: 11, color: "var(--panel-muted)", marginTop: 2 }}>
                                            {fmtCtx(m.contextWindow)} · 出 ${m.outputUsdPerM}/M · {m.reasoning ? "推理" : "快速"}
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ),
                              },
                            ]}
                          />
                        )}
                      </div>
                        </>
                      )}
                    </>
                  );
                })()
              )}

              {tab === "data" && (
                <>
                  {!authed && (
                    <div className="settings-banner">
                      <span>当前为访客模式：仅支持导出公开配置；云端备份、多端待办同步与导入恢复需管理员登录。</span>
                      <Button size="small" type="primary" onClick={() => setTab("account")}>去登录</Button>
                    </div>
                  )}
                  {authed && (
                    <>
                      <div className="settings-card">
                        <div className="settings-row">
                          <label>
                            云端自动备份
                            <HelpTip content="每日 12:40（UTC 04:40）自动备份配置、待办、便签与自定义图标库（保留 30 天）" />
                            <span className="settings-effect-badge">即时生效</span>
                          </label>
                          <div style={{ display: "flex", gap: 8 }}>
                            <Button
                              size="small"
                              className={fbClass(fb.get("backup-refresh"))}
                              icon={fb.get("backup-refresh") ? undefined : <IconRefresh size={12} />}
                              loading={backupsLoading}
                              onClick={() => void loadR2Backups(undefined, true)}
                            >
                              {fb.get("backup-refresh")?.text || "刷新"}
                            </Button>
                            <Button
                              type="primary"
                              size="small"
                              className={fbClass(fb.get("backup-create"))}
                              icon={fb.get("backup-create") ? undefined : <IconUpload size={12} />}
                              loading={backupBusy}
                              onClick={async () => {
                                setBackupBusy(true);
                                fb.clear("backup-create");
                                try {
                                  await api.createBackup();
                                  fb.ok("backup-create", "✓ 已备份");
                                  await loadR2Backups();
                                } catch (ex) {
                                  fb.err("backup-create", "✕ 备份失败", (ex as Error).message);
                                } finally {
                                  setBackupBusy(false);
                                }
                              }}
                            >
                              {fb.get("backup-create")?.text || "立即备份"}
                            </Button>
                          </div>
                        </div>
                        {(fb.get("backup-create")?.detail || fb.get("backup-refresh")?.detail) && (
                          <div className="fb-inline-err">
                            {fb.get("backup-create")?.detail || fb.get("backup-refresh")?.detail}
                          </div>
                        )}
                        {r2Backups.length > 0 ? (
                          <div style={{ padding: "8px 18px 14px", display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
                            {r2Backups.map((b) => (
                              <div
                                key={b.key}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 10,
                                  padding: "7px 10px",
                                  borderRadius: 10,
                                  background: "var(--panel-soft, rgba(127,127,127,0.08))",
                                  fontSize: 12.5,
                                }}
                              >
                                <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                  <span
                                    style={{
                                      padding: "1px 6px",
                                      borderRadius: 999,
                                      fontSize: 11,
                                      background: b.trigger === "auto" ? "rgba(59,130,246,0.16)" : "rgba(34,197,94,0.16)",
                                      color: b.trigger === "auto" ? "#60a5fa" : "#22c55e",
                                    }}
                                  >
                                    {b.trigger === "auto" ? "自动" : "手动"}
                                  </span>
                                  <span style={{ fontFamily: "var(--font-mono, monospace)", color: "var(--panel-fg)" }}>{b.name}</span>
                                  <span style={{ color: "var(--panel-muted)", fontSize: 11.5 }}>{Math.max(1, Math.round(b.size / 1024))} KB</span>
                                </div>
                                <div style={{ display: "flex", gap: 6, flex: "none" }}>
                                  <Button
                                    size="small"
                                    loading={restoringKey === b.key}
                                    onClick={() =>
                                      setPendingConfirm({
                                        title: "恢复该备份？",
                                        description: "将覆盖当前站点配置、待办清单与随手便签。",
                                        okText: "确定恢复",
                                        danger: true,
                                        onConfirm: async () => {
                                          setRestoringKey(b.key);
                                          try {
                                            await api.restoreBackup(b.key);
                                            toast("已从备份恢复配置，正在刷新…");
                                            window.setTimeout(() => window.location.reload(), 600);
                                          } catch (ex) {
                                            toast(`恢复失败：${(ex as Error).message}`, true);
                                          } finally {
                                            setRestoringKey(null);
                                          }
                                        },
                                      })
                                    }
                                  >
                                    恢复
                                  </Button>
                                  <Button
                                    size="small"
                                    danger
                                    icon={<IconTrash size={12} />}
                                    aria-label={`删除备份 ${b.name}`}
                                    onClick={() =>
                                      setPendingConfirm({
                                        title: "确定删除该备份？",
                                        description: "删除后不可恢复。",
                                        okText: "确定删除",
                                        danger: true,
                                        onConfirm: async () => {
                                          try {
                                            await api.deleteBackup(b.key);
                                            setR2Backups((prev) => prev.filter((x) => x.key !== b.key));
                                            toast("已删除备份");
                                          } catch (ex) {
                                            toast(`删除失败：${(ex as Error).message}`, true);
                                          }
                                        },
                                      })
                                    }
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div style={{ padding: "4px 18px 14px", fontSize: 12, color: "var(--panel-muted)" }}>
                            {backupsLoading ? "正在读取云端备份列表…" : "暂无云端备份，可点击上方「立即备份」生成首份快照"}
                          </div>
                        )}
                      </div>

                      <div className="settings-card">
                        <div className={`settings-block-head${msStatus?.connected && msLists.length > 0 ? " with-border" : ""}`}>
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--panel-fg)" }}>
                              Microsoft To Do 多端同步
                              <span className="settings-effect-badge">即时生效</span>
                            </div>
                            <div className="formhint" style={{ margin: "2px 0 0" }}>
                              {msLoading && !msStatus
                                ? "正在检查连接状态…"
                                : msErr
                                  ? `检查失败：${msErr}`
                                  : !msStatus
                                    ? "暂无法获取同步状态"
                                    : !msStatus.configured
                                      ? "需在 Cloudflare Secrets 配置 MS_CLIENT_ID 与 MS_CLIENT_SECRET"
                                      : msStatus.connected
                                        ? `已连接微软账户${msStatus.listName ? `（默认清单：${msStatus.listName}）` : ""}`
                                        : "未连接，连接后桌面待办组件将与微软 To Do 实时双向同步"}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                            {msErr && (
                              <Button size="small" loading={msLoading} onClick={() => void loadMsStatus()}>
                                重试
                              </Button>
                            )}
                            {msStatus?.connected ? (
                              <Button
                                size="small"
                                danger
                                loading={msBusy}
                                onClick={() =>
                                  setPendingConfirm({
                                    title: "确定断开 Microsoft To Do？",
                                    description: "断开后桌面待办组件将切回 MyNav 默认同步。",
                                    okText: "断开",
                                    danger: true,
                                    onConfirm: async () => {
                                      setMsBusy(true);
                                      try {
                                        await api.msTodoDisconnect();
                                        setMsStatus((prev) => (prev ? { ...prev, connected: false, listId: null, listName: null } : prev));
                                        setMsLists([]);
                                        toast("已断开 Microsoft To Do");
                                      } catch (e) {
                                        toast(`断开失败：${(e as Error).message}`, true);
                                      } finally {
                                        setMsBusy(false);
                                      }
                                    },
                                  })
                                }
                              >
                                断开连接
                              </Button>
                            ) : (
                              <Button
                                size="small"
                                type="primary"
                                loading={msBusy}
                                disabled={!msStatus?.configured}
                                onClick={async () => {
                                  setMsBusy(true);
                                  try {
                                    const { url } = await api.msTodoAuthUrl();
                                    window.location.href = url;
                                  } catch (e) {
                                    toast(`无法获取授权链接：${(e as Error).message}`, true);
                                    setMsBusy(false);
                                  }
                                }}
                              >
                                连接微软账号
                              </Button>
                            )}
                          </div>
                        </div>
                        {msStatus?.connected && msLists.length > 0 && (
                          <div className="settings-row">
                            <label htmlFor="settings-ms-list">默认同步清单</label>
                            <Select
                              id="settings-ms-list"
                              value={msStatus.listId || msLists[0]?.id}
                              style={{ minWidth: 200 }}
                              options={msLists.map((l) => ({ label: l.displayName, value: l.id }))}
                              onChange={async (id) => {
                                const found = msLists.find((l) => l.id === id);
                                const name = found?.displayName || "任务";
                                try {
                                  await api.msTodoSelectList(id, name);
                                  setMsStatus((prev) => (prev ? { ...prev, listId: id, listName: name } : prev));
                                  toast(`默认清单已切换为「${name}」`);
                                } catch (e) {
                                  toast(`切换失败：${(e as Error).message}`, true);
                                }
                              }}
                            />
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  <div className="settings-card">
                    <div className="settings-row">
                      <label>
                        导出配置
                        <HelpTip content="下载当前完整配置备份（JSON 文件，含分组、图标与组件布局）" />
                      </label>
                      <Button icon={<IconDownload size={14} />} onClick={doExport}>下载 nav-config.json</Button>
                    </div>
                    <div className="settings-block" style={{ padding: "14px 18px" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <label htmlFor="settings-import-json" style={{ fontSize: 14, fontWeight: 500, color: "var(--panel-fg)" }}>
                          导入配置
                          <HelpTip content="可粘贴 JSON 文本、将 .json 文件直接拖放到下方输入框，或点击右侧选择文件" />
                        </label>
                        <Upload
                          accept=".json,application/json"
                          showUploadList={false}
                          disabled={!authed}
                          beforeUpload={(file) => {
                            if (file.size > 5 * 1024 * 1024) {
                              toast("文件超过 5MB 上限，请确认是否为正确的配置文件", true);
                              return Upload.LIST_IGNORE;
                            }
                            const reader = new FileReader();
                            reader.onload = () => setImportText(String(reader.result || ""));
                            reader.onerror = () => toast("读取文件失败，请重试", true);
                            reader.readAsText(file);
                            return false;
                          }}
                        >
                          <Button size="small" disabled={!authed} icon={<IconUpload size={13} />}>
                            选择文件
                          </Button>
                        </Upload>
                      </div>
                      <div
                        className={`json-drop-wrap${importDragOver ? " is-over" : ""}`}
                        onDragOver={(e) => {
                          if (!authed) return;
                          if (e.dataTransfer?.types?.includes("Files")) {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "copy";
                            if (!importDragOver) setImportDragOver(true);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            setImportDragOver(false);
                          }
                        }}
                        onDrop={(e) => {
                          setImportDragOver(false);
                          if (!authed) return;
                          const file = e.dataTransfer?.files?.[0];
                          if (!file) return;
                          e.preventDefault();
                          if (file.size > 5 * 1024 * 1024) {
                            toast("文件超过 5MB 上限，请确认是否为正确的配置文件", true);
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => setImportText(String(reader.result || ""));
                          reader.onerror = () => toast("读取文件失败，请重试", true);
                          reader.readAsText(file);
                        }}
                      >
                        <Input.TextArea
                          id="settings-import-json"
                          rows={4}
                          disabled={!authed}
                          status={importPreview && !importPreview.ok ? "error" : undefined}
                          value={importText}
                          onChange={(e) => setImportText(e.target.value)}
                          placeholder='粘贴 JSON 文本，或直接将 nav-config.json 拖放到此处…'
                        />
                        {importDragOver && (
                          <div className="json-drop-overlay" aria-hidden="true">
                            <IconUpload size={16} />
                            <span>松开以读取 JSON 配置文件</span>
                          </div>
                        )}
                      </div>
                      {importPreview && (
                        importPreview.ok ? (
                          <div className="settings-import-ok">
                            ✓ JSON 格式有效：包含 {importPreview.groupCount} 个分组、{importPreview.serviceCount} 个图标、{importPreview.widgetCount} 个桌面组件
                          </div>
                        ) : (
                          <div className="settings-import-err">{importPreview.error}</div>
                        )
                      )}
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <Button
                          type="primary"
                          icon={<IconUpload size={14} />}
                          disabled={!authed || !importPreview?.ok}
                          onClick={() =>
                            setPendingConfirm({
                              title: "确定导入并覆盖当前配置？",
                              description: importPreview?.ok
                                ? `将写入 ${importPreview.groupCount} 个分组、${importPreview.serviceCount} 张卡片与 ${importPreview.widgetCount} 个组件，并替换当前配置。`
                                : "当前站点配置将被覆盖。",
                              okText: "确定导入",
                              danger: true,
                              onConfirm: () => doImport(),
                            })
                          }
                        >
                          导入并保存
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="settings-card">
                    <div className="settings-row">
                      <label>
                        恢复默认配置
                        <HelpTip content="将分组、图标、组件、外观、搜索引擎及监控配置重置为初始默认状态" />
                      </label>
                      <Button
                        danger
                        disabled={!authed}
                        icon={<IconTrash size={14} />}
                        onClick={() =>
                          setPendingConfirm({
                            title: "确定恢复默认配置？",
                            description: "当前分组、卡片、组件、外观、搜索引擎及监控配置均将被重置为默认状态。",
                            okText: "确定恢复",
                            danger: true,
                            onConfirm: async () => {
                              await resetConfig();
                              setDraft(cloneConfig(defaultConfig));
                              setConfirmDiscard(false);
                              toast("已恢复默认配置");
                            },
                          })
                        }
                      >
                        恢复默认配置
                      </Button>
                    </div>
                  </div>
                </>
              )}

              {tab === "account" && !authed && (
                <form
                  className="settings-card"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!loginUser.trim() || !loginPw || (needLoginTurnstile && !loginTurnstileToken)) return;
                    setLoginBusy(true);
                    setLoginErr("");
                    try {
                      await login(loginUser.trim(), loginPw, needLoginTurnstile ? loginTurnstileToken : undefined);
                      if (mountedRef.current) {
                        setLoginUser("");
                        setLoginPw("");
                      }
                      toast("已登录");
                    } catch (ex) {
                      if (mountedRef.current) {
                        setLoginErr((ex as Error).message || "登录失败");
                      }
                    } finally {
                      if (mountedRef.current) {
                        setLoginBusy(false);
                        if (needLoginTurnstile) {
                          setLoginTurnstileToken("");
                          setLoginTurnstileResetSeq((n) => n + 1);
                        }
                      }
                    }
                  }}
                >
                  <div className="settings-block" style={{ padding: "12px 18px", borderBottom: "1px solid rgba(16,26,36,0.06)" }}>
                    <div className="formhint" style={{ margin: 0 }}>使用账号与密码登录后，可编辑图标、调整桌面组件与查看设备监控及 AI 诊断</div>
                  </div>
                  {loginErr && (
                    <div className="settings-block" style={{ padding: "10px 18px 0" }}>
                      <div className="formerr" style={{ margin: 0 }}>{loginErr}</div>
                    </div>
                  )}
                  <div className="settings-row">
                    <label htmlFor="settings-lg-user">账号</label>
                    <Input
                      id="settings-lg-user"
                      autoComplete="username"
                      placeholder="请输入登录账号"
                      value={loginUser}
                      onChange={(e) => { if (loginErr) setLoginErr(""); setLoginUser(e.target.value); }}
                      style={{ maxWidth: 240 }}
                    />
                  </div>
                  <div className="settings-row">
                    <label htmlFor="settings-lg-pw">密码</label>
                    <Input.Password
                      id="settings-lg-pw"
                      autoComplete="current-password"
                      placeholder="请输入登录密码"
                      value={loginPw}
                      onChange={(e) => { if (loginErr) setLoginErr(""); setLoginPw(e.target.value); }}
                      style={{ maxWidth: 240 }}
                    />
                  </div>
                  {needLoginTurnstile && turnstileSiteKey && (
                    <div className="settings-block" style={{ padding: "10px 18px 0" }}>
                      <TurnstileBox
                        siteKey={turnstileSiteKey}
                        action="login"
                        resetSeq={loginTurnstileResetSeq}
                        onToken={setLoginTurnstileToken}
                      />
                    </div>
                  )}
                  <div className="settings-block" style={{ padding: "14px 18px" }}>
                    <div className="formfoot" style={{ margin: 0 }}>
                      <Button type="primary" htmlType="submit" loading={loginBusy} disabled={!loginUser.trim() || !loginPw || (needLoginTurnstile && !loginTurnstileToken)}>登录</Button>
                    </div>
                  </div>
                </form>
              )}

              {tab === "account" && authed && (
                <>
                  <div className="settings-card">
                    <div className="settings-card-title">访问权限</div>
                    <div className="settings-row">
                      <label>
                        未登录访客可看导航图标
                        <HelpTip content="关闭后访问首页直接要求账号登录（设备监控与 AI 诊断始终需登录），修改后点击底部「保存设置」生效" />
                      </label>
                      <Switch
                        checked={draft.privacy.publicNav}
                        onChange={(checked) => setDraft((d) => ({ ...d, privacy: { publicNav: checked } }))}
                      />
                    </div>
                  </div>

                  <form
                    className="settings-card"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void doChangeAccount();
                    }}
                  >
                    <div className="settings-block-head with-border">
                      <div className="formhint" style={{ margin: 0 }}>
                        当前账号：<strong style={{ color: "var(--panel-fg)" }}>{username || "admin"}</strong>
                        <HelpTip content="修改账号或密码后，旧网页会话与采集器旧令牌会自动失效；若路由器采集器使用同一账号密码，请在 LuCI 同步更新后重启采集器。" />
                      </div>
                      <Button
                        size="small"
                        danger
                        onClick={() =>
                          setPendingConfirm({
                            title: "确定退出当前管理员账号？",
                            description: "退出后将返回访客只读模式。",
                            okText: "退出登录",
                            danger: true,
                            onConfirm: async () => {
                              await logout();
                              setConfirmDiscard(false);
                              toast("已退出登录");
                            },
                          })
                        }
                      >
                        退出登录
                      </Button>
                    </div>
                    <div className="settings-row">
                      <label htmlFor="settings-pw-old">当前密码</label>
                      <Input.Password id="settings-pw-old" autoComplete="current-password" value={pwOld} onChange={(e) => setPwOld(e.target.value)} placeholder="验证当前密码" style={{ maxWidth: 240 }} />
                    </div>
                    <div className="settings-row">
                      <label htmlFor="settings-acc-user">账号名称</label>
                      <div className="settings-pw-confirm">
                        <Input id="settings-acc-user" autoComplete="username" status={userNameErr ? "error" : undefined} value={newAccUser} onChange={(e) => setNewAccUser(e.target.value)} placeholder="2-32 位字母数字或 ._-" />
                        {userNameErr && <span className="settings-field-err">{userNameErr}</span>}
                      </div>
                    </div>
                    <div className="settings-row">
                      <label htmlFor="settings-pw-new">新密码（可选，≥6 位）</label>
                      <div className="settings-pw-confirm">
                        <Input.Password id="settings-pw-new" autoComplete="new-password" status={pwNewErr ? "error" : undefined} value={pwNew} onChange={(e) => setPwNew(e.target.value)} placeholder="不改密码请留空" />
                        {pwNewErr && <span className="settings-field-err">{pwNewErr}</span>}
                      </div>
                    </div>
                    <div className="settings-row">
                      <label htmlFor="settings-pw-new2">确认新密码</label>
                      <div className="settings-pw-confirm">
                        <Input.Password id="settings-pw-new2" autoComplete="new-password" status={pwConfirmErr ? "error" : undefined} value={pwNew2} onChange={(e) => setPwNew2(e.target.value)} placeholder="再次输入新密码" />
                        {pwConfirmErr && <span className="settings-field-err">{pwConfirmErr}</span>}
                      </div>
                    </div>
                    <div className="settings-block" style={{ padding: "14px 18px" }}>
                      <div className="formfoot" style={{ margin: 0 }}>
                        <Button
                          type={isDirty ? "default" : "primary"}
                          htmlType="submit"
                          className={fbClass(fb.get("acc-save"))}
                          loading={accBusy}
                          disabled={
                            !fb.get("acc-save") && (
                              !pwOld
                              || Boolean(userNameErr)
                              || Boolean(pwNewErr)
                              || Boolean(pwConfirmErr)
                              || (!!pwNew && pwNew !== pwNew2)
                              || (!pwNew && (!newAccUser.trim() || newAccUser.trim() === (username || "")))
                            )
                          }
                        >
                          {fb.get("acc-save")?.text || "更新账号密码"}
                        </Button>
                      </div>
                      {fb.get("acc-save")?.detail && (
                        <div className="fb-inline-err" style={{ margin: "10px 0 0" }}>
                          {fb.get("acc-save")?.detail}
                        </div>
                      )}
                    </div>
                  </form>
                </>
              )}
            </div>

            <Modal
              open={Boolean(pendingConfirm)}
              title={pendingConfirm?.title}
              centered
              width={380}
              zIndex={1200}
              maskClosable={!confirmBusy}
              closable={!confirmBusy}
              onCancel={() => { if (!confirmBusy) setPendingConfirm(null); }}
              footer={[
                <Button key="cancel" disabled={confirmBusy} onClick={() => setPendingConfirm(null)}>
                  取消
                </Button>,
                <Button
                  key="ok"
                  type="primary"
                  danger={pendingConfirm?.danger}
                  loading={confirmBusy}
                  onClick={async () => {
                    if (!pendingConfirm) return;
                    setConfirmBusy(true);
                    try {
                      await pendingConfirm.onConfirm();
                      setPendingConfirm(null);
                    } finally {
                      setConfirmBusy(false);
                    }
                  }}
                >
                  {pendingConfirm?.okText || "确定"}
                </Button>,
              ]}
            >
              <p style={{ margin: "8px 0 4px", fontSize: 13.5, lineHeight: 1.6 }}>
                {pendingConfirm?.description}
              </p>
            </Modal>

            <Modal
              open={confirmDiscard}
              centered
              width={400}
              zIndex={1100}
              maskClosable={!savingConfig}
              closable={!savingConfig}
              title="未保存的配置修改"
              onCancel={() => {
                if (savingConfig) return;
                setConfirmDiscard(false);
                pendingAfterCloseRef.current = null;
              }}
              footer={[
                <Button
                  key="cancel"
                  disabled={savingConfig}
                  onClick={() => {
                    setConfirmDiscard(false);
                    pendingAfterCloseRef.current = null;
                  }}
                >
                  继续编辑
                </Button>,
                <Button
                  key="discard"
                  danger
                  disabled={savingConfig}
                  onClick={() => {
                    setConfirmDiscard(false);
                    const nextAction = pendingAfterCloseRef.current;
                    pendingAfterCloseRef.current = null;
                    props.onClose();
                    nextAction?.();
                  }}
                >
                  放弃并关闭
                </Button>,
                <Button
                  key="save"
                  type="primary"
                  loading={savingConfig}
                  onClick={async () => {
                    const ok = await doSave();
                    if (ok) {
                      const nextAction = pendingAfterCloseRef.current;
                      pendingAfterCloseRef.current = null;
                      props.onClose();
                      nextAction?.();
                    }
                  }}
                >
                  保存并关闭
                </Button>,
              ]}
            >
              <p style={{ margin: "6px 0 4px", lineHeight: 1.6 }}>
                当前有 {dirtyTabs.size} 项分类的配置尚未保存，确定放弃修改并关闭设置吗？
              </p>
            </Modal>

            {(isConfigTab || (authed && isDirty)) && (
              <div className="settings-foot">
                <div>
                  {isDirty ? (
                    <span className="dirty-pill">有未保存修改（{dirtyTabs.size} 项分类）{!authed ? " · 仅预览" : ""}</span>
                  ) : (
                    <span className="clean-hint">所有修改已同步至当前配置</span>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Button disabled={!isDirty || savingConfig} onClick={() => { setDraft(cloneConfig(config)); setConfirmDiscard(false); pendingAfterCloseRef.current = null; }}>
                    还原
                  </Button>
                  <Button
                    type="primary"
                    className={fbClass(fb.get("save-cfg"))}
                    loading={savingConfig}
                    disabled={!authed || (!isDirty && !fb.get("save-cfg"))}
                    onClick={() => void doSave()}
                  >
                    {fb.get("save-cfg")?.text || (dirtyTabs.size > 0 ? `保存设置 (${dirtyTabs.size})` : "保存设置")}
                  </Button>
                </div>
              </div>
            )}
            </div>
          </div>
        </div>
      </Modal>
      {engineIconPickerTarget !== null && (
        <IconLibraryModal
          onClose={() => setEngineIconPickerTarget(null)}
          onPick={(entry) => {
            const val = `brand:${entry.slug}`;
            if (engineIconPickerTarget === "new") {
              setNewEngineIcon(val);
            } else {
              updateEngine(engineIconPickerTarget, { icon: val });
            }
            setEngineIconPickerTarget(null);
          }}
        />
      )}
    </>
  );
}
