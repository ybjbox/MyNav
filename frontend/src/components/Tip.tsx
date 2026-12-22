/* 统一悬停提示（基于 Ant Design Tooltip）：仅在支持精细悬停的桌面端启用，避免移动端触控误触发或残留 */
import type { ReactElement, ReactNode } from "react";
import { Tooltip, type TooltipProps } from "antd";

function canHoverPointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export function Tip(props: {
  title?: ReactNode;
  placement?: TooltipProps["placement"];
  delay?: number;
  disabled?: boolean;
  children: ReactElement;
}) {
  if (props.disabled || !props.title || !canHoverPointer()) {
    return props.children;
  }
  return (
    <Tooltip
      title={props.title}
      placement={props.placement ?? "top"}
      mouseEnterDelay={props.delay ?? 0.32}
      mouseLeaveDelay={0.05}
      zIndex={1400}
    >
      {props.children}
    </Tooltip>
  );
}
