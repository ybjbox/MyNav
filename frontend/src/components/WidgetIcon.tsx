/* 小组件自定义图标解析与渲染：统一对接 D1 图标库，并在图标未解析时无缝回退默认图标 */
import React, { useEffect, useState } from "react";
import { ICON_LIB_EVENT, getIconBySlug } from "../lib/iconLibrary";
import { IconBlock } from "./IconBlock";

export function isWidgetIconResolved(icon?: string): boolean {
  const val = icon?.trim();
  if (!val) return false;
  if (val.startsWith("brand:")) {
    return Boolean(getIconBySlug(val.slice(6)));
  }
  return /^(data:image\/|\/|https?:\/\/|glyph:)/i.test(val);
}

export function useWidgetIconResolved(icon?: string): boolean {
  const [, setLibVer] = useState(0);

  useEffect(() => {
    const onLibChange = () => setLibVer((v) => v + 1);
    window.addEventListener(ICON_LIB_EVENT, onLibChange);
    return () => window.removeEventListener(ICON_LIB_EVENT, onLibChange);
  }, []);

  return isWidgetIconResolved(icon);
}

export function WidgetIcon(props: {
  icon?: string;
  name: string;
  size?: number;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const resolved = useWidgetIconResolved(props.icon);
  if (!resolved) {
    return <>{props.fallback ?? null}</>;
  }
  return (
    <IconBlock
      name={props.name}
      icon={props.icon}
      size={props.size ?? 15}
      className={`wico-block${props.className ? ` ${props.className}` : ""}`}
    />
  );
}
