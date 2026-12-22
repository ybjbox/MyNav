/* 快捷便签 WeTab 风格组件（Tiptap v3 双态混合模式）：已登录走 Cloudflare KV + NavHub 实时多端同步；未登录使用本机 localStorage */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, apiUrl } from "../api/client";
import { RichNoteEditor } from "../components/RichNoteEditor";
import { IconCopy, IconX } from "../components/icons";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { stripHtmlToPlainText } from "../lib/modalHelpers";
import { fbClass, useActionFeedback } from "../lib/useActionFeedback";
import { useStore } from "../state/store";
import type { WidgetProps } from "./registry";

const NOTES_KEY = "nav:notes";
const NOTES_SYNC_DEBOUNCE_MS = 1200;

type NoteSyncStatus = "local" | "loading" | "pending" | "saving" | "synced" | "error";

function loadNotesLocal(): string {
  try {
    return localStorage.getItem(NOTES_KEY) || "";
  } catch {
    return "";
  }
}

function saveNotesLocal(val: string): void {
  try {
    localStorage.setItem(NOTES_KEY, val);
  } catch {
    /* 忽略隐私模式或配额异常 */
  }
}

export function WidgetNotes(props: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const { authed, toast } = useStore();
  const fb = useActionFeedback();
  const [content, setContent] = useState(() => loadNotesLocal());
  const [localSaved, setLocalSaved] = useState(false);
  const [syncStatus, setSyncStatus] = useState<NoteSyncStatus>(() => (authed ? "loading" : "local"));
  const [expanded, setExpanded] = useState(false);

  const contentRef = useRef(content);
  contentRef.current = content;
  const authedRef = useRef(authed);
  authedRef.current = authed;
  const lastSyncedContentRef = useRef<string | null>(null);
  const lastSyncedAtRef = useRef(0);
  const dirtyRef = useRef(false);
  const savingCountRef = useRef(0);
  const saveSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);

  const plainText = useMemo(() => stripHtmlToPlainText(content), [content]);

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const pushToCloud = useCallback(
    async (nextContent: string, opts?: { keepalive?: boolean; silent?: boolean }) => {
      if (!authedRef.current) return;
      const seq = ++saveSeqRef.current;
      savingCountRef.current += 1;
      setSyncStatus("saving");
      try {
        const res = await api.putNotes(nextContent, { keepalive: opts?.keepalive });
        if (seq >= saveSeqRef.current) {
          lastSyncedContentRef.current = res.content;
          lastSyncedAtRef.current = Math.max(lastSyncedAtRef.current, res.updatedAt || Date.now());
          if (contentRef.current === nextContent) {
            dirtyRef.current = false;
            setSyncStatus("synced");
          }
        }
      } catch (e) {
        if (seq === saveSeqRef.current) {
          dirtyRef.current = true;
          setSyncStatus("error");
          if (!opts?.silent) {
            toast(`便签云端同步失败（已暂存本机）：${(e as Error).message}`, true);
          }
        }
      } finally {
        savingCountRef.current = Math.max(0, savingCountRef.current - 1);
      }
    },
    [toast],
  );

  const flushPendingSave = useCallback(
    (useKeepalive = false) => {
      clearDebounce();
      if (!authedRef.current || !dirtyRef.current) return;
      if (contentRef.current === lastSyncedContentRef.current) {
        dirtyRef.current = false;
        setSyncStatus("synced");
        return;
      }
      void pushToCloud(contentRef.current, { keepalive: useKeepalive, silent: useKeepalive });
    },
    [clearDebounce, pushToCloud],
  );

  const loadCloudNotes = useCallback(
    async (silent = false) => {
      if (!authedRef.current) return;
      if (!silent) setSyncStatus("loading");
      try {
        const res = await api.getNotes();
        if (!authedRef.current) return;
        if (res.updatedAt === null && !res.content.trim()) {
          const local = loadNotesLocal();
          if (local && stripHtmlToPlainText(local)) {
            contentRef.current = local;
            setContent(local);
            dirtyRef.current = true;
            await pushToCloud(local, { silent: true });
            return;
          }
          lastSyncedContentRef.current = "";
          lastSyncedAtRef.current = 0;
          dirtyRef.current = false;
          setSyncStatus("synced");
          return;
        }
        if (!dirtyRef.current) {
          contentRef.current = res.content;
          lastSyncedContentRef.current = res.content;
          lastSyncedAtRef.current = res.updatedAt || 0;
          saveNotesLocal(res.content);
          setContent(res.content);
          setSyncStatus("synced");
        }
      } catch (e) {
        if (!silent) {
          setSyncStatus("error");
          toast(`云端便签拉取失败：${(e as Error).message}`, true);
        }
      }
    },
    [pushToCloud, toast],
  );

  // 登录态切换：登录后拉取云端（首次自动迁入本机非空便签），退出后回落本机存储
  useEffect(() => {
    if (!authed) {
      clearDebounce();
      dirtyRef.current = false;
      lastSyncedContentRef.current = null;
      lastSyncedAtRef.current = 0;
      setSyncStatus("local");
      return;
    }
    void loadCloudNotes(false);
  }, [authed, clearDebounce, loadCloudNotes]);

  // 订阅 NavHub Durable Object 实时广播，多端毫秒级同步
  useEffect(() => {
    if (!authed) return;
    const onNotesUpdated = (ev: Event) => {
      if (savingCountRef.current > 0 || dirtyRef.current) return;
      const detail = (ev as CustomEvent<{ content?: string; updatedAt?: number }>).detail;
      if (detail?.updatedAt && detail.updatedAt <= lastSyncedAtRef.current) return;
      if (typeof detail?.content === "string") {
        contentRef.current = detail.content;
        lastSyncedContentRef.current = detail.content;
        lastSyncedAtRef.current = detail.updatedAt || Date.now();
        saveNotesLocal(detail.content);
        setContent(detail.content);
        setSyncStatus("synced");
      } else {
        void loadCloudNotes(true);
      }
    };
    window.addEventListener("nav:notes-updated", onNotesUpdated);
    return () => window.removeEventListener("nav:notes-updated", onNotesUpdated);
  }, [authed, loadCloudNotes]);

  // 同一浏览器其他标签页 localStorage 同步
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== NOTES_KEY || dirtyRef.current) return;
      const next = e.newValue || "";
      contentRef.current = next;
      setContent(next);
      if (!authedRef.current) setLocalSaved(true);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // 切后台、关闭页面或组件卸载时立即冲刷防抖中的云端保存，避免丢失末尾输入
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushPendingSave(true);
    };
    const onPageHide = () => flushPendingSave(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      flushPendingSave(true);
    };
  }, [flushPendingSave]);

  const closeExpanded = useCallback(() => {
    flushPendingSave(false);
    setExpanded(false);
  }, [flushPendingSave]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        closeExpanded();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded, closeExpanded]);

  const handleChange = useCallback(
    (nextHtml: string) => {
      if (nextHtml === contentRef.current) return;
      contentRef.current = nextHtml;
      setContent(nextHtml);
      saveNotesLocal(nextHtml);

      if (!authedRef.current) {
        setLocalSaved(true);
        setSyncStatus("local");
        return;
      }

      if (nextHtml === lastSyncedContentRef.current) {
        clearDebounce();
        dirtyRef.current = false;
        setSyncStatus("synced");
        return;
      }

      dirtyRef.current = true;
      setSyncStatus("pending");
      clearDebounce();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void pushToCloud(contentRef.current);
      }, NOTES_SYNC_DEBOUNCE_MS);
    },
    [clearDebounce, pushToCloud],
  );

  const handleManualSync = () => {
    if (!authed) return;
    if (dirtyRef.current || syncStatus === "error") {
      flushPendingSave(false);
    } else {
      void loadCloudNotes(false);
    }
  };

  const handleUploadNoteImage = authed
    ? async (file: File): Promise<string | null> => {
        try {
          const uploaded = await api.uploadMedia(file, "notes");
          toast("图片已上传");
          return apiUrl(uploaded.url);
        } catch (e) {
          toast(`图片上传失败：${(e as Error).message}`, true);
          return null;
        }
      }
    : undefined;

  const copyPlainText = async () => {
    if (!plainText) return;
    try {
      await navigator.clipboard.writeText(plainText);
      fb.ok("copy-notes", "✓ 已复制");
    } catch {
      fb.err("copy-notes", "✕ 复制失败");
    }
  };

  const statusText = !authed
    ? localSaved
      ? "已保存"
      : "本机存储"
    : syncStatus === "loading" || syncStatus === "saving"
      ? "同步中…"
      : syncStatus === "pending"
        ? "待同步…"
        : syncStatus === "error"
          ? "同步失败 · 重试"
          : "云端已同步";

  const statusTitle = !authed
    ? "登录后自动云端多端同步"
    : syncStatus === "error" || syncStatus === "pending"
      ? "点击立即同步至云端"
      : "已开启云端同步，点击立即拉取最新内容";

  return (
    <>
      <div className="widget-notes">
        <div className="notes-head">
          <span className="notes-title-wrap">
            {hasCustomIcon && (
              <span className="w-hdr-ico">
                <WidgetIcon icon={props.inst?.icon} name="随手便签" size={14} />
              </span>
            )}
            <span className="notes-title">随手便签</span>
          </span>
          <div className="notes-head-right">
            {authed ? (
              <button
                type="button"
                className={`notes-saved is-btn${syncStatus === "error" ? " is-error" : ""}`}
                onClick={handleManualSync}
                disabled={syncStatus === "loading" || syncStatus === "saving"}
                title={statusTitle}
              >
                {statusText}
              </button>
            ) : (
              <span className="notes-saved" title={statusTitle}>
                {statusText}
              </span>
            )}
            <button
              type="button"
              className="notes-expand-btn"
              title="放大编辑（完整工具栏）"
              aria-label="放大编辑"
              onClick={() => setExpanded(true)}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 3 21 3 21 9" />
                <polyline points="9 21 3 21 3 15" />
                <line x1="21" y1="3" x2="14" y2="10" />
                <line x1="3" y1="21" x2="10" y2="14" />
              </svg>
            </button>
          </div>
        </div>
        <div className="notes-editor-slot">
          <RichNoteEditor value={content} onChange={handleChange} mode="compact" onUploadImage={handleUploadNoteImage} />
        </div>
      </div>

      {expanded &&
        createPortal(
          <div
            className="overlay show"
            role="dialog"
            aria-modal="true"
            aria-label="便签专注编辑"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeExpanded();
            }}
          >
            <div className="modal notes-modal">
              <div className="modal-head">
                <span className="t" style={{ fontSize: 15, fontWeight: 600 }}>
                  随手便签
                  <span style={{ marginLeft: 10, fontSize: 12, fontWeight: 400, color: "var(--panel-muted)" }}>
                    {statusText} · {plainText.length} 字
                  </span>
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                  {authed && (
                    <button
                      type="button"
                      className="notes-copy-btn"
                      disabled={syncStatus === "loading" || syncStatus === "saving"}
                      onClick={handleManualSync}
                      title={statusTitle}
                    >
                      ↻ 同步
                    </button>
                  )}
                  <button
                    type="button"
                    className={`notes-copy-btn${fb.get("copy-notes") ? ` ${fbClass(fb.get("copy-notes"))}` : ""}`}
                    disabled={!plainText}
                    onClick={() => void copyPlainText()}
                    title="复制纯文本"
                  >
                    {fb.get("copy-notes") ? fb.get("copy-notes")?.text : <><IconCopy size={12} /> 复制</>}
                  </button>
                  <button
                    type="button"
                    className="iconbtn close"
                    aria-label="关闭"
                    style={{ marginLeft: 0 }}
                    onClick={closeExpanded}
                  >
                    <IconX size={15} />
                  </button>
                </div>
              </div>
              <div className="notes-modal-body">
                <RichNoteEditor value={content} onChange={handleChange} mode="full" onUploadImage={handleUploadNoteImage} />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
