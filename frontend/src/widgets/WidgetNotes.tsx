/* 快捷便签 WeTab 风格组件（Tiptap v3 双态混合模式）：localStorage (nav:notes) 自动保存 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, apiUrl } from "../api/client";
import { RichNoteEditor } from "../components/RichNoteEditor";
import { IconCopy, IconX } from "../components/icons";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { stripHtmlToPlainText } from "../lib/modalHelpers";
import { useStore } from "../state/store";
import type { WidgetProps } from "./registry";

const NOTES_KEY = "nav:notes";

function loadNotes(): string {
  try {
    return localStorage.getItem(NOTES_KEY) || "";
  } catch {
    return "";
  }
}

export function WidgetNotes(props: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const { authed, toast } = useStore();
  const [content, setContent] = useState(() => loadNotes());
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const mountedRef = useRef(false);
  const plainText = useMemo(() => stripHtmlToPlainText(content), [content]);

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
      toast("便签内容已复制");
    } catch {
      toast("复制失败", true);
    }
  };

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    try {
      localStorage.setItem(NOTES_KEY, content);
      setSavedAt("已保存");
    } catch {
      /* 忽略 */
    }
  }, [content]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === NOTES_KEY) {
        setContent(e.newValue || "");
        setSavedAt("已同步");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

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
            <span className="notes-saved">{savedAt || "本机存储"}</span>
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
                  <span style={{ marginLeft: 10, fontSize: 12, fontWeight: 400, color: "#64748b" }}>
                    {savedAt || "自动保存"} · {plainText.length} 字
                  </span>
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                  <button
                    type="button"
                    className="notes-copy-btn"
                    disabled={!plainText}
                    onClick={() => void copyPlainText()}
                    title="复制纯文本"
                  >
                    <IconCopy size={12} /> 复制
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
