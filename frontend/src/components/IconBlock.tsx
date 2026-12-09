/* 图标块：支持纯色文字图标、自定义图片/DataURL、自维护 D1 图标库、内置基础图形与首字母回退 */
import React, { useEffect, useState } from "react";
import { apiUrl } from "../api/client";
import { ICON_LIB_EVENT, getIconBySlug, matchIconEntry } from "../lib/iconLibrary";
import { contrastTextColor, parseSolidIcon, resolveSolidDisplayText, solidTextSizeRatio } from "../lib/iconStyle";
import { DynIcon } from "./icons";
import { brandBg, firstGlyph } from "../lib/brands";

export const IconBlock = React.memo(function IconBlock(props: {
  url?: string;
  name: string;
  icon?: string; // solid:<#hex>:<text>、brand:<slug>、内置图形键名、或 data:image/ / 本地引用路径
  size?: number; // 图形尺寸 px
  className?: string; // 容器类：ico-block / mini-ico / fq-ico / folder-ico
}) {
  const { url, name, icon, size = 24 } = props;
  const [imgErr, setImgErr] = useState(false);
  const [, setLibVer] = useState(0);

  const cls = props.className || "";

  useEffect(() => {
    setImgErr(false);
  }, [icon, url, name]);

  useEffect(() => {
    const onLibChange = () => setLibVer((v) => v + 1);
    window.addEventListener(ICON_LIB_EVENT, onLibChange);
    return () => window.removeEventListener(ICON_LIB_EVENT, onLibChange);
  }, []);

  // 0. WeTab 纯色文字图标（solid:<#rrggbb>:<encodedText>）
  const solid = parseSolidIcon(icon);
  if (solid) {
    const label = resolveSolidDisplayText(solid.text, name);
    const fg = contrastTextColor(solid.bg);
    const ratio = solidTextSizeRatio(label);
    const isMini = cls.includes("mini-ico") || cls.includes("fq-ico");
    const fontSize = isMini
      ? `${Math.max(8, Math.round(size * Math.min(0.86, ratio * 1.9)))}px`
      : `calc(var(--ico-size, 56px) * ${ratio})`;
    return (
      <span
        className={`${cls} ico-solid`.trim()}
        style={{ background: solid.bg, color: fg }}
      >
        {label ? (
          <span className="ico-solid-text" style={{ fontSize, color: fg }}>
            {label}
          </span>
        ) : null}
      </span>
    );
  }

  // 1. 显式自定义图片内容 / 本地路径（data:image/、/assets/... 或历史 http URL）
  if (icon && (/^(data:|https?:\/\/|\/)/.test(icon)) && !imgErr) {
    return (
      <span className={`${cls} ico-site`.trim()}>
        <img
          src={icon.startsWith("/api/") ? apiUrl(icon) : icon}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setImgErr(true)}
        />
      </span>
    );
  }

  // 2. 自维护 D1 图标库匹配：显式 brand:<slug> 优先，否则按站点 URL / 卡片名平滑匹配
  const explicitSlug = icon?.startsWith("brand:") ? icon.slice(6) : null;
  const dbEntry = explicitSlug ? getIconBySlug(explicitSlug) : matchIconEntry(url, name);
  if (dbEntry) {
    const content = dbEntry.icon_content;
    if (content.startsWith("glyph:")) {
      return (
        <span className={cls} style={{ background: dbEntry.color || brandBg(url, name) }}>
          <DynIcon name={content.slice(6) || "globe"} size={size} className="ico-svg" />
        </span>
      );
    }
    if (!imgErr) {
      return (
        <span className={`${cls} ico-site`.trim()}>
          <img
            src={content.startsWith("/api/") ? apiUrl(content) : content}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setImgErr(true)}
          />
        </span>
      );
    }
  }

  // 3. 回退：显式内置基础线性图形（排除旧占位 "globe" 且无匹配的场景）或品牌色 + 首字母
  if (icon && !icon.startsWith("brand:") && !/^(data:|https?:\/\/|\/)/.test(icon)) {
    const glyphKey = icon.startsWith("glyph:") ? icon.slice(6) : icon;
    if (glyphKey !== "globe" || !name.trim()) {
      return (
        <span className={cls} style={{ background: brandBg(url, name) }}>
          <DynIcon name={glyphKey || "globe"} size={size} className="ico-svg" />
        </span>
      );
    }
  }

  return (
    <span className={cls} style={{ background: brandBg(url, name) }}>
      <span className="ico-glyph">{firstGlyph(name)}</span>
    </span>
  );
});
