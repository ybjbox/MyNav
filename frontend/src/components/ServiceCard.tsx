import React, { useEffect, useRef, useState } from "react";
import { IconCheck, IconEdit, IconTrash, IconX } from "./icons";
import { IconBlock } from "./IconBlock";
import { useStore } from "../state/store";
import { recordVisit } from "../lib/storage";
import { resolveFolderGridColumns } from "../lib/navInteraction";
import { resolveServiceUrl } from "../lib/networkMode";
import type { ServiceItem, ServiceStatus } from "../types";

type StatusInfo = Omit<ServiceStatus, "name">;

export function isFolder(item: ServiceItem): boolean {
  return Array.isArray(item.children);
}

/** 聚合子卡片最差状态（文件夹徽章用） */
export function folderWorst(children: ServiceItem[] | undefined, statusOf: (name: string) => StatusInfo | undefined):
  "ok" | "off" | "warn" | "unknown" {
  const kids = children || [];
  if (kids.length === 0) return "unknown";
  let worst: "ok" | "off" | "warn" | "unknown" = "unknown";
  for (const k of kids) {
    if (!k.check) continue;
    const st = statusOf(k.name);
    if (!st) { worst = worst === "unknown" ? "unknown" : worst; continue; }
    if (st.status === "offline") return "off";
    if (st.status === "slow" || (st.cert_days !== undefined && st.cert_days <= 14)) worst = "warn";
    else if (worst !== "warn") worst = "ok";
  }
  return worst;
}

/** 服务卡片（WeTab 极简图标风格）：1×1 圆角品牌图标块 + 下方名称；文件夹为磨砂 2×2 缩略方块 + 弹层 */
export function ServiceCard(props: {
  item: ServiceItem;
  status?: StatusInfo;
  statusOf?: (name: string) => StatusInfo | undefined;
  onEdit?: () => void;
  onDelete?: () => void;
  onOpenFolder?: (item: ServiceItem) => void;
  onContext?: (e: React.MouseEvent, item: ServiceItem) => void;
  onDragOutFromFolder?: (folder: ServiceItem, child: ServiceItem, clientX: number, clientY: number) => void;
  onReorderFolder?: (folderId: string, fromIdx: number, toIdx: number) => void;
  style?: React.CSSProperties;
}) {
  const { item, status } = props;
  const { admin, config, previewSite, effectiveNet } = useStore();
  const isLan = effectiveNet === "lan";
  const openSameTab = (previewSite?.iconOpenMode ?? config.site.iconOpenMode) === "same_tab";
  const folder = isFolder(item);
  const [popupOpen, setPopupOpen] = useState(false);

  const visit = () => { if (!folder) recordVisit(item.id); };

  const openFolder = () => {
    if (props.onOpenFolder) props.onOpenFolder(item);
    else setPopupOpen(true);
  };

  const onClick = (e: React.MouseEvent) => {
    if (admin) {
      e.preventDefault();
      // 管理模式下单击普通卡片直接打开编辑弹窗（拖拽时由 dnd-kit 拦截不会触发 click）
      if (!folder) props.onEdit?.();
      return;
    }
    visit();
    if (folder) { e.preventDefault(); openFolder(); }
  };

  const folderWorstCls = folder ? folderWorst(item.children, (n) => props.statusOf?.(n)) : "";
  const folderOffline = folder && folderWorstCls === "off";

  // 文件夹卡：磨砂圆角方块 + 2×2 子卡图标缩略 + 名称
  if (folder) {
    const kids = (item.children || []).slice(0, 4);
    return (
      <>
        <a
          className={`card wetab-icon folder-card enter${folderOffline ? " bad" : ""}`}
          style={props.style}
          href="#"
          onClick={(e) => { e.preventDefault(); openFolder(); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); props.onContext?.(e, item); }}
          aria-label={`文件夹 ${item.name}，${(item.children || []).length} 个卡片`}
          title={`${item.name} (${(item.children || []).length})`}
        >
          <span className="ico-wrap">
            <span className="folder-thumb">
              {kids.map((k) => (
                <IconBlock className="mini-ico" key={k.id} url={k.url || k.lanUrl || ""} name={k.name} icon={k.icon} size={15} />
              ))}
              {(item.children || []).length === 0 && <span className="mini-ico empty"><IconEdit size={14} /></span>}
            </span>
            {folderWorstCls !== "unknown" && (
              <span className={`badge-dot dot ${folderWorstCls === "ok" ? "" : folderWorstCls}`} aria-hidden="true" />
            )}
            {admin && props.onEdit && (
              <span className="editfloat" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.preventDefault()}>
                <button type="button" className="iconbtn" title="编辑" aria-label={`编辑文件夹 ${item.name}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onEdit!(); }}>
                  <IconEdit size={13} />
                </button>
                <button type="button" className="iconbtn del" title="删除" aria-label={`删除文件夹 ${item.name}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onDelete!(); }}>
                  <IconTrash size={12} />
                </button>
              </span>
            )}
          </span>
          <span className="name">{item.name}</span>
        </a>
        {!props.onOpenFolder && popupOpen && (
          <FolderPopup
            item={item}
            admin={admin}
            statusOf={props.statusOf}
            onClose={() => setPopupOpen(false)}
            onContext={props.onContext}
            onDragOut={props.onDragOutFromFolder}
            onReorder={props.onReorderFolder}
          />
        )}
      </>
    );
  }

  // 普通卡片：干净圆角品牌图标块 + 名称 + 启用探活时的右上角状态点
  let dotCls = "unknown";
  let statTxt = "";
  if (item.check) {
    const httpTag = status?.status_code ? `HTTP ${status.status_code}` : "";
    const certWarn = status?.cert_days !== undefined && status.cert_days <= 14;
    const certTag =
      status?.cert_days !== undefined
        ? status.cert_days <= 0
          ? "证书已过期"
          : certWarn
            ? `证书仅剩 ${status.cert_days} 天`
            : `证书 ${status.cert_days} 天`
        : "";
    if (!status) {
      dotCls = "unknown";
      statTxt = "等待采集器";
    } else if (status.status === "online") {
      dotCls = certWarn ? "warn" : "";
      statTxt = [certWarn ? "注意" : "在线", httpTag, `${status.latency_ms ?? "—"}ms`, certTag].filter(Boolean).join(" · ");
    } else if (status.status === "slow") {
      dotCls = "warn";
      statTxt = ["慢", httpTag, `${status.latency_ms}ms`, certTag].filter(Boolean).join(" · ");
    } else {
      dotCls = "off";
      statTxt = ["离线", httpTag, status.fails ? `${status.fails} 次探活失败` : ""].filter(Boolean).join(" · ");
    }
  }
  const stateCls = dotCls === "off" ? "bad" : dotCls === "warn" ? "slowish" : "ok";
  const targetUrl = resolveServiceUrl(item, isLan);
  const hasBothUrls = Boolean(item.url.trim() && item.lanUrl?.trim() && item.url.trim() !== item.lanUrl.trim());
  const netHint = hasBothUrls ? (isLan ? "当前内网" : "当前外网") : "";

  return (
    <a
      className={`card wetab-icon enter state-${stateCls}${dotCls === "off" ? " bad" : ""}`}
      style={props.style}
      href={targetUrl}
      target={openSameTab ? "_self" : "_blank"}
      rel={openSameTab ? undefined : "noopener noreferrer"}
      onClick={onClick}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); props.onContext?.(e, item); }}
      aria-label={`${item.name}${item.desc ? "，" + item.desc : ""}`}
      title={[item.name, item.desc, statTxt, netHint].filter(Boolean).join(" · ")}
    >
      <span className="ico-wrap">
        <IconBlock className="ico-block" url={item.url || item.lanUrl || ""} name={item.name} icon={item.icon} size={26} />
        {item.check && (
          <span className={`badge-dot dot ${dotCls}`} title={statTxt} aria-hidden="true" />
        )}
        {admin && props.onEdit && (
          <span className="editfloat" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.preventDefault()}>
            <button type="button" className="iconbtn" title="编辑" aria-label={`编辑 ${item.name}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onEdit!(); }}>
              <IconEdit size={13} />
            </button>
            <button type="button" className="iconbtn del" title="删除" aria-label={`删除 ${item.name}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); props.onDelete!(); }}>
              <IconTrash size={12} />
            </button>
          </span>
        )}
      </span>
      <span className="name">{item.name}</span>
    </a>
  );
}

/** 文件夹弹层：WeTab / iOS / HyperOS 磨砂居中文件夹弹层（自适应列数居中、显式关闭、内联重命名、排序目标高亮） */
export function FolderPopup(props: {
  item: ServiceItem;
  admin?: boolean;
  statusOf?: (name: string) => StatusInfo | undefined;
  onClose: () => void;
  onContext?: (e: React.MouseEvent, item: ServiceItem) => void;
  onDragOut?: (folder: ServiceItem, child: ServiceItem, clientX: number, clientY: number) => void;
  onReorder?: (folderId: string, fromIdx: number, toIdx: number) => void;
  onRenameFolder?: (folderId: string, nextName: string) => void;
}) {
  const { config, previewSite, effectiveNet } = useStore();
  const isLan = effectiveNet === "lan";
  const openSameTab = (previewSite?.iconOpenMode ?? config.site.iconOpenMode) === "same_tab";
  const kids = props.item.children || [];
  const boxRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(props.item.name);
  const [isNarrow, setIsNarrow] = useState(() => (typeof window !== "undefined" ? window.innerWidth <= 480 : false));
  const suppressClickRef = useRef(false);

  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    setNameDraft(props.item.name);
  }, [props.item.name]);

  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth <= 480);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (renaming) {
          setRenaming(false);
          setNameDraft(props.item.name);
          return;
        }
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [renaming, props.item.name]);

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renaming]);

  const commitRename = () => {
    const trimmed = nameDraft.trim();
    setRenaming(false);
    if (trimmed && trimmed !== props.item.name) {
      props.onRenameFolder?.(props.item.id, trimmed);
    } else {
      setNameDraft(props.item.name);
    }
  };

  const hitFolderIdx = (clientX: number, clientY: number): number | null => {
    const els = boxRef.current?.querySelectorAll<HTMLElement>("[data-folder-idx]");
    if (!els) return null;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        const idx = Number(el.dataset.folderIdx);
        return Number.isFinite(idx) ? idx : null;
      }
    }
    return null;
  };

  const startChildPointer = (e: React.PointerEvent, child: ServiceItem, idx: number) => {
    if (!props.admin || e.button !== 0) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let active = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!active && Math.hypot(dx, dy) < 6) return;
      active = true;
      suppressClickRef.current = true;
      setDraggingIdx(idx);
      setDragPos({ x: ev.clientX, y: ev.clientY });

      const box = boxRef.current?.getBoundingClientRect();
      if (box && (ev.clientX < box.left || ev.clientX > box.right || ev.clientY < box.top || ev.clientY > box.bottom)) {
        cleanup();
        setDraggingIdx(null);
        setHoverIdx(null);
        setDragPos(null);
        props.onDragOut?.(props.item, child, ev.clientX, ev.clientY);
        props.onClose();
        return;
      }

      const targetIdx = hitFolderIdx(ev.clientX, ev.clientY);
      setHoverIdx(targetIdx !== null && targetIdx !== idx ? targetIdx : null);
    };

    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (active) {
        const toIdx = hitFolderIdx(ev.clientX, ev.clientY);
        if (toIdx !== null && toIdx !== idx) {
          props.onReorder?.(props.item.id, idx, toIdx);
        }
        window.setTimeout(() => { suppressClickRef.current = false; }, 50);
      }
      setDraggingIdx(null);
      setHoverIdx(null);
      setDragPos(null);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const gridCols = resolveFolderGridColumns(kids.length, isNarrow);

  return (
    <div
      className="overlay show folder-pop"
      role="dialog"
      aria-modal="true"
      aria-label={props.item.name}
      onClick={(e) => { if (e.target === e.currentTarget && !suppressClickRef.current) props.onClose(); }}
    >
      <div className="folder-wrap" onClick={(e) => { if (e.target === e.currentTarget && !suppressClickRef.current) props.onClose(); }}>
        <div className="folder-head">
          <div className="folder-title">
            {props.admin && renaming ? (
              <form
                className="folder-rename-form"
                onSubmit={(e) => { e.preventDefault(); commitRename(); }}
              >
                <input
                  ref={renameInputRef}
                  className="folder-rename-input"
                  value={nameDraft}
                  maxLength={24}
                  aria-label="重命名文件夹"
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={commitRename}
                />
                <button type="submit" className="folder-head-btn" aria-label="确认重命名" title="确认">
                  <IconCheck size={14} />
                </button>
              </form>
            ) : (
              <div className="folder-title-row">
                <span
                  onDoubleClick={() => { if (props.admin && props.onRenameFolder) setRenaming(true); }}
                  title={props.admin && props.onRenameFolder ? "双击或点击右侧图标重命名" : undefined}
                >
                  {props.item.name}
                </span>
                {props.admin && props.onRenameFolder && (
                  <button
                    type="button"
                    className="folder-head-btn"
                    aria-label="重命名文件夹"
                    title="重命名文件夹"
                    onClick={() => setRenaming(true)}
                  >
                    <IconEdit size={13} />
                  </button>
                )}
              </div>
            )}
            {props.admin && (
              <span className="folder-subtitle">
                拖动图标可排序，拖出框外即可移回桌面
              </span>
            )}
          </div>
          <button
            type="button"
            className="folder-close"
            aria-label="关闭文件夹"
            title="关闭 (Esc)"
            onClick={props.onClose}
          >
            <IconX size={15} />
          </button>
        </div>

        <div
          className={`folder-box${kids.length < 4 ? " is-compact" : ""}`}
          ref={boxRef}
          style={{ ["--folder-cols" as string]: String(gridCols) }}
        >
          {kids.length === 0 ? (
            <div className="folder-empty">文件夹暂无卡片</div>
          ) : (
            <div className="folder-grid">
              {kids.map((k, idx) => {
                const st = k.check ? props.statusOf?.(k.name) : undefined;
                const certWarn = st?.cert_days !== undefined && st.cert_days <= 14;
                const dotCls = !st ? "unknown" : st.status === "online" ? (certWarn ? "warn" : "") : st.status === "slow" ? "warn" : "off";
                const off = st?.status === "offline";
                const httpTag = st?.status_code ? `HTTP ${st.status_code}` : "";
                const certTag = st?.cert_days !== undefined ? (st.cert_days <= 0 ? "证书已过期" : `证书 ${st.cert_days} 天`) : "";
                const childStat = k.check
                  ? !st
                    ? "等待采集器"
                    : [st.status === "offline" ? "离线" : st.status === "slow" ? "慢" : "在线", httpTag, st.latency_ms !== undefined ? `${st.latency_ms}ms` : "", certTag].filter(Boolean).join(" · ")
                  : "";
                const isDrag = draggingIdx === idx;
                const isDropTarget = hoverIdx === idx;
                return (
                  <a
                    key={k.id}
                    data-folder-idx={idx}
                    className={`folder-item${off ? " bad" : ""}${isDropTarget ? " drop-target" : ""}`}
                    href={resolveServiceUrl(k, isLan)}
                    target={openSameTab ? "_self" : "_blank"}
                    rel={openSameTab ? undefined : "noopener noreferrer"}
                    onPointerDown={(e) => startChildPointer(e, k, idx)}
                    onClick={(e) => {
                      if (props.admin || suppressClickRef.current) { e.preventDefault(); return; }
                      recordVisit(k.id);
                    }}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); props.onContext?.(e, k); }}
                    style={{
                      opacity: isDrag ? 0.28 : 1,
                      cursor: props.admin ? (isDrag ? "grabbing" : "grab") : undefined,
                      touchAction: props.admin ? "none" : undefined,
                    }}
                  >
                    <span className="folder-ico-wrap">
                      <IconBlock className={`folder-ico${off ? " off" : ""}`} url={k.url || k.lanUrl || ""} name={k.name} icon={k.icon} size={26} />
                      {k.check && <span className={`badge-dot dot ${dotCls}`} title={childStat} aria-hidden="true" />}
                    </span>
                    <span className="name">{k.name}</span>
                  </a>
                );
              })}
            </div>
          )}
        </div>
        {draggingIdx !== null && dragPos && kids[draggingIdx] && (
          <div
            style={{
              position: "fixed",
              left: dragPos.x,
              top: dragPos.y,
              transform: "translate(-50%, -50%) scale(1.08)",
              pointerEvents: "none",
              zIndex: 160,
              filter: "drop-shadow(0 16px 32px rgba(0, 0, 0, 0.45))",
            }}
          >
            <div className="folder-item folder-drag-ghost">
              <span className="folder-ico-wrap">
                <IconBlock className="folder-ico" url={kids[draggingIdx].url || kids[draggingIdx].lanUrl || ""} name={kids[draggingIdx].name} icon={kids[draggingIdx].icon} size={26} />
              </span>
              <span className="name">{kids[draggingIdx].name}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
