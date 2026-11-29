/* 通用右键菜单：绘制前精准钳制边界，支持键盘导航与点击外部/Escape 关闭 */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clampPopupPosition, nextFocusIndex } from "../lib/navInteraction";

export interface MenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  onSelect?: () => void;
}

export function ContextMenu(props: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  const [pos, setPos] = useState({ x: props.x, y: props.y });
  const [activeIdx, setActiveIdx] = useState(-1);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos(clampPopupPosition(props.x, props.y, r.width, r.height, window.innerWidth, window.innerHeight, 8));
  }, [props.x, props.y, props.items.length]);

  useEffect(() => {
    // 打开后聚焦菜单容器，确保键盘方向键可直接操作
    ref.current?.focus({ preventScroll: true });
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && ref.current.contains(e.target as Node)) return;
      onCloseRef.current();
    };
    const onContextOutside = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      if (ref.current && ref.current.contains(e.target as Node)) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    // 延后到下一帧挂载外部关闭监听，避免触发打开菜单的那次右键事件冒泡直接将其关闭
    const raf = window.requestAnimationFrame(() => {
      document.addEventListener("mousedown", onMouseDown);
      document.addEventListener("contextmenu", onContextOutside);
    });
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("contextmenu", onContextOutside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = nextFocusIndex(activeIdx, props.items.length, e.key);
      if (next >= 0) {
        setActiveIdx(next);
        itemRefs.current[next]?.focus({ preventScroll: true });
      }
    } else if (e.key === "Tab") {
      onCloseRef.current();
    }
  };

  return (
    <div
      ref={ref}
      className="ctxmenu"
      role="menu"
      tabIndex={-1}
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {props.items.map((it, i) => (
        <React.Fragment key={it.key}>
          {it.dividerBefore && i > 0 && <div className="ctxdivider" role="separator" />}
          <button
            ref={(el) => { itemRefs.current[i] = el; }}
            type="button"
            role="menuitem"
            tabIndex={activeIdx === i ? 0 : -1}
            className={`ctxitem${it.danger ? " danger" : ""}${activeIdx === i ? " active" : ""}`}
            onMouseEnter={() => setActiveIdx(i)}
            onClick={() => { it.onSelect?.(); props.onClose(); }}
          >
            {it.icon}
            <span>{it.label}</span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}
