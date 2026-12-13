/* 快捷便签组件（Tiptap v3 双态混合模式）：登录后自动多端同步，未登录仅保存在本机 */
import { useEffect, useMemo, useRef, useState } from "react";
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

function loadLocalNotes(): string {
  try {
    return localStorage.getItem(NOTES_KEY) || "";
  } catch {
    return "";
  }
}

function saveLocalNotes(content: string) {
  try {
    localStorage.setItem(NOTES_KEY, content);
  } catch {
    /* 忽略 */
  }
}

export function WidgetNotes(props: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const { authed, toast } = useStore();
  const fb = useActionFeedback();
  const [content, setContent] = useState(() => loadLocalNotes());
  const [statusText, setStatusText] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const hydratedRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const lastRemoteRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const plainText = useMemo(() => stripHtmlToPlainText(content), [content]);

  // 登录后拉取远程便签（若远程为空且本机有内容，自动迁移同步）
  useEffect(() => {
    if (!authed) {
      hydratedRef.current = true;
      lastRemoteRef.current = null;
      setStatusText(null);
      return;
    }
    let alive = true;
    hydratedRef.current = false;
    setStatusText("同步中…");
    api
      .getNotes()
      .then((res) => {
        if (!alive) return;
        const remote = typeof res.content === "string" ? res.content : "";
        const local = loadLocalNotes();
        if (remote) {
          lastRemoteRef.current = remote;
          if (remote !== content) {
            skipNextPushRef.current = true;
            setContent(remote);
          }
          saveLocalNotes(remote);
          setStatusText("已同步");
        } else if (local && stripHtmlToPlainText(local)) {
          lastRemoteRef.current = local;
          void api
            .putNotes(local)
            .then(() => {
              if (alive) setStatusText("已同步");
            })
            .catch(() => {
              if (alive) setStatusText("同步失败");
            });
        } else {
          lastRemoteRef.current = "";
          setStatusText("已同步");
        }
        hydratedRef.current = true;
      })
      .catch(() => {
        if (!alive) return;
        hydratedRef.current = true;
        setStatusText("同步失败");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);

  // 监听多端实时推送
  useEffect(() => {
    if (!authed) return;
    const onRemoteUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ content?: string }>).detail;
      if (!detail || typeof detail.content !== "string") return;
      if (detail.content === lastRemoteRef.current) return;
      lastRemoteRef.current = detail.content;
      skipNextPushRef.current = true;
      setContent(detail.content);
      saveLocalNotes(detail.content);
      setStatusText("已同步");
    };
    window.addEventListener("nav:notes-updated", onRemoteUpdate);
    return () => window.removeEventListener("nav:notes-updated", onRemoteUpdate);
  }, [authed]);

  // 内容变更时本地立即持久化；登录态防抖同步至服务端
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    saveLocalNotes(content);
    if (!authed) {
      setStatusText("已存本机");
      return;
    }
    if (content === lastRemoteRef.current) return;
    setStatusText("保存中…");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      api
        .putNotes(content)
        .then(() => {
          lastRemoteRef.current = content;
          setStatusText("已保存");
        })
        .catch(() => {
          setStatusText("同步失败");
        });
    }, 650);
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [content, authed]);

  // 访客模式下监听同浏览器跨标签页更新
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === NOTES_KEY && !authed) {
        skipNextPushRef.current = true;
        setContent(e.newValue || "");
        setStatusText("已存本机");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [authed]);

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

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        setExpanded(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [expanded]);

  const fallbackStatus = authed ? "已同步" : "仅存本机";
  const displayStatus = statusText || fallbackStatus;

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
            <span className="notes-saved">{displayStatus}</span>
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
          <RichNoteEditor value={content} onChange={setContent} mode="compact" onUploadImage={handleUploadNoteImage} />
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
              if (e.target === e.currentTarget) setExpanded(false);
            }}
          >
            <div className="modal notes-modal">
              <div className="modal-head">
                <span className="t" style={{ fontSize: 15, fontWeight: 600 }}>
                  随手便签
                  <span style={{ marginLeft: 10, fontSize: 12, fontWeight: 400, color: "var(--panel-muted)" }}>
                    {displayStatus} · {plainText.length} 字
                  </span>
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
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
                    onClick={() => setExpanded(false)}
                  >
                    <IconX size={15} />
                  </button>
                </div>
              </div>
              <div className="notes-modal-body">
                <RichNoteEditor value={content} onChange={setContent} mode="full" onUploadImage={handleUploadNoteImage} />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
