/* 通用右键菜单（基于 Ant Design Dropdown）：自动边界防溢出、键盘导航、深浅色与动画统一 */
import React, { useEffect, useMemo, useRef } from "react";
import { Dropdown, type MenuProps } from "antd";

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
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  const itemsRef = useRef(props.items);
  itemsRef.current = props.items;

  // 右键点击页面空白处或按 Escape 时关闭菜单（延后一帧挂载避免打开当次事件误关）
  useEffect(() => {
    const onContextOutside = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    const raf = window.requestAnimationFrame(() => {
      document.addEventListener("contextmenu", onContextOutside);
    });
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("contextmenu", onContextOutside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  const menuItems = useMemo<NonNullable<MenuProps["items"]>>(() => {
    const out: NonNullable<MenuProps["items"]> = [];
    props.items.forEach((it, idx) => {
      if (it.dividerBefore && idx > 0) {
        out.push({ type: "divider", key: `div-${it.key}` });
      }
      out.push({
        key: it.key,
        label: it.label,
        icon: it.icon ? <span className="nav-dd-ico">{it.icon}</span> : undefined,
        danger: it.danger,
      });
    });
    return out;
  }, [props.items]);

  const handleMenuClick: MenuProps["onClick"] = ({ key, domEvent }) => {
    domEvent.stopPropagation();
    const target = itemsRef.current.find((x) => x.key === key);
    target?.onSelect?.();
    onCloseRef.current();
  };

  return (
    <Dropdown
      key={`${props.x}:${props.y}`}
      open
      autoFocus
      placement="bottomLeft"
      autoAdjustOverflow
      destroyOnHidden
      styles={{ root: { minWidth: 176, zIndex: 1350 } }}
      classNames={{ root: "nav-ctx-dropdown" }}
      menu={{ items: menuItems, onClick: handleMenuClick }}
      onOpenChange={(open) => {
        if (!open) onCloseRef.current();
      }}
      popupRender={(menu) => (
        <div onContextMenu={(e) => e.preventDefault()}>
          {menu}
        </div>
      )}
    >
      <span
        aria-hidden="true"
        style={{
          position: "fixed",
          left: props.x,
          top: props.y,
          width: 1,
          height: 1,
          pointerEvents: "none",
        }}
      />
    </Dropdown>
  );
}
