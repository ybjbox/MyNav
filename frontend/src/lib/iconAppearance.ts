/* WeTab 风格图标外观纯逻辑模块：新旧配置兼容解析、范围钳制、预设档位与 CSS 变量计算（零 DOM 依赖） */
import type { NavConfig } from "../types";

export type IconOpenMode = "new_tab" | "same_tab";

export interface IconAppearance {
  sizePx: number;        // 图标块尺寸（36–88 px）
  radiusPct: number;     // 图标圆角比例（0–50 %）
  gapX: number;          // 列间距（8–32 px）
  gapY: number;          // 行间距（10–36 px）
  areaWidthPct: number;  // 图标区域最大宽度占比（60–100 %）
  hideLabel: boolean;    // 隐藏图标下方名称
  labelSize: number;     // 图标名称字号（11–16 px）
  opacity: number;       // 图标块不透明度（60–100 %）
  openMode: IconOpenMode; // 图标链接打开方式
}

export const ICON_SIZE_BOUNDS = { min: 36, max: 88 } as const;
export const ICON_RADIUS_PCT_BOUNDS = { min: 0, max: 50 } as const;
export const ICON_GAP_X_BOUNDS = { min: 8, max: 32 } as const;
export const ICON_GAP_Y_BOUNDS = { min: 10, max: 36 } as const;
export const ICON_AREA_WIDTH_BOUNDS = { min: 60, max: 100 } as const;
export const ICON_LABEL_SIZE_BOUNDS = { min: 11, max: 16 } as const;
export const ICON_OPACITY_BOUNDS = { min: 60, max: 100 } as const;

export const ICON_SIZE_PRESETS = [
  { label: "小", value: 44 },
  { label: "标准", value: 56 },
  { label: "大", value: 68 },
  { label: "特大", value: 80 },
] as const;

export const ICON_RADIUS_PRESETS = [
  { label: "方圆", value: 14 },
  { label: "标准", value: 25 },
  { label: "大圆角", value: 36 },
  { label: "圆形", value: 50 },
] as const;

export const DEFAULT_ICON_APPEARANCE: IconAppearance = {
  sizePx: 56,
  radiusPct: 25,
  gapX: 16,
  gapY: 18,
  areaWidthPct: 100,
  hideLabel: false,
  labelSize: 12,
  opacity: 100,
  openMode: "new_tab",
};

const LEGACY_SIZE_MAP: Record<string, number> = {
  sm: 40,
  md: 48,
  lg: 56,
};

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

/** 将 NavConfig["site"]（含旧版 sm/md/lg + iconRadius px）解析为统一的图标外观配置 */
export function resolveIconAppearance(site?: Partial<NavConfig["site"]> | null): IconAppearance {
  const s = site || {};

  const sizePx =
    typeof s.iconSizePx === "number" && Number.isFinite(s.iconSizePx)
      ? clampNum(s.iconSizePx, ICON_SIZE_BOUNDS.min, ICON_SIZE_BOUNDS.max, DEFAULT_ICON_APPEARANCE.sizePx)
      : LEGACY_SIZE_MAP[s.iconSize || ""] ?? DEFAULT_ICON_APPEARANCE.sizePx;

  let radiusPct: number;
  if (typeof s.iconRadiusPct === "number" && Number.isFinite(s.iconRadiusPct)) {
    radiusPct = clampNum(
      s.iconRadiusPct,
      ICON_RADIUS_PCT_BOUNDS.min,
      ICON_RADIUS_PCT_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.radiusPct,
    );
  } else if (typeof s.iconRadius === "number" && Number.isFinite(s.iconRadius)) {
    const derived = Math.round((Math.max(0, s.iconRadius) / Math.max(1, sizePx)) * 100);
    radiusPct = Math.min(ICON_RADIUS_PCT_BOUNDS.max, Math.max(ICON_RADIUS_PCT_BOUNDS.min, derived));
  } else {
    radiusPct = DEFAULT_ICON_APPEARANCE.radiusPct;
  }

  return {
    sizePx,
    radiusPct,
    gapX: clampNum(s.iconGapX, ICON_GAP_X_BOUNDS.min, ICON_GAP_X_BOUNDS.max, DEFAULT_ICON_APPEARANCE.gapX),
    gapY: clampNum(s.iconGapY, ICON_GAP_Y_BOUNDS.min, ICON_GAP_Y_BOUNDS.max, DEFAULT_ICON_APPEARANCE.gapY),
    areaWidthPct: clampNum(
      s.iconAreaWidth,
      ICON_AREA_WIDTH_BOUNDS.min,
      ICON_AREA_WIDTH_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.areaWidthPct,
    ),
    hideLabel: Boolean(s.hideIconLabel),
    labelSize: clampNum(
      s.iconLabelSize,
      ICON_LABEL_SIZE_BOUNDS.min,
      ICON_LABEL_SIZE_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.labelSize,
    ),
    opacity: clampNum(
      s.iconOpacity,
      ICON_OPACITY_BOUNDS.min,
      ICON_OPACITY_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.opacity,
    ),
    openMode: s.iconOpenMode === "same_tab" ? "same_tab" : "new_tab",
  };
}

/** 将更新后的 IconAppearance 转回写盘到 NavConfig["site"] 的局部补丁（同步旧字段以保持向后兼容） */
export function iconAppearanceToSitePatch(next: IconAppearance): Partial<NavConfig["site"]> {
  const sizePx = clampNum(next.sizePx, ICON_SIZE_BOUNDS.min, ICON_SIZE_BOUNDS.max, DEFAULT_ICON_APPEARANCE.sizePx);
  const radiusPct = clampNum(
    next.radiusPct,
    ICON_RADIUS_PCT_BOUNDS.min,
    ICON_RADIUS_PCT_BOUNDS.max,
    DEFAULT_ICON_APPEARANCE.radiusPct,
  );
  const radiusPx = Math.round((sizePx * radiusPct) / 100);
  const legacySize: NavConfig["site"]["iconSize"] = sizePx <= 44 ? "sm" : sizePx <= 60 ? "md" : "lg";

  return {
    iconSize: legacySize,
    iconRadius: radiusPx,
    iconSizePx: sizePx,
    iconRadiusPct: radiusPct,
    iconGapX: clampNum(next.gapX, ICON_GAP_X_BOUNDS.min, ICON_GAP_X_BOUNDS.max, DEFAULT_ICON_APPEARANCE.gapX),
    iconGapY: clampNum(next.gapY, ICON_GAP_Y_BOUNDS.min, ICON_GAP_Y_BOUNDS.max, DEFAULT_ICON_APPEARANCE.gapY),
    iconAreaWidth: clampNum(
      next.areaWidthPct,
      ICON_AREA_WIDTH_BOUNDS.min,
      ICON_AREA_WIDTH_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.areaWidthPct,
    ),
    hideIconLabel: Boolean(next.hideLabel),
    iconLabelSize: clampNum(
      next.labelSize,
      ICON_LABEL_SIZE_BOUNDS.min,
      ICON_LABEL_SIZE_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.labelSize,
    ),
    iconOpacity: clampNum(
      next.opacity,
      ICON_OPACITY_BOUNDS.min,
      ICON_OPACITY_BOUNDS.max,
      DEFAULT_ICON_APPEARANCE.opacity,
    ),
    iconOpenMode: next.openMode === "same_tab" ? "same_tab" : "new_tab",
  };
}

/** 根据归一化图标外观生成根级 CSS 变量映射 */
export function computeIconCssVars(app: IconAppearance): Record<string, string> {
  const radiusPx = Math.round((app.sizePx * app.radiusPct) / 100);
  const folderRadiusPx = Math.min(Math.round(app.sizePx * 0.5), radiusPx + 4);
  const cellMin = Math.max(72, Math.round(app.sizePx + 32));
  const nameMax = Math.max(76, Math.round(app.sizePx + 36));
  const glyphSize = Math.max(16, Math.round(app.sizePx * 0.46));

  return {
    "--ico-size": `${app.sizePx}px`,
    "--ico-radius": `${radiusPx}px`,
    "--ico-folder-radius": `${folderRadiusPx}px`,
    "--ico-glyph-size": `${glyphSize}px`,
    "--ico-gap-x": `${app.gapX}px`,
    "--ico-gap-y": `${app.gapY}px`,
    "--ico-cell-min": `${cellMin}px`,
    "--ico-name-max": `${nameMax}px`,
    "--ico-area-max": `${app.areaWidthPct}%`,
    "--ico-label-size": `${app.labelSize}px`,
    "--ico-opacity": (app.opacity / 100).toFixed(2),
  };
}

/** 判断当前图标外观是否与默认推荐一致（用于控制“恢复默认”按钮状态） */
export function isDefaultIconAppearance(app: IconAppearance): boolean {
  return (
    app.sizePx === DEFAULT_ICON_APPEARANCE.sizePx &&
    app.radiusPct === DEFAULT_ICON_APPEARANCE.radiusPct &&
    app.gapX === DEFAULT_ICON_APPEARANCE.gapX &&
    app.gapY === DEFAULT_ICON_APPEARANCE.gapY &&
    app.areaWidthPct === DEFAULT_ICON_APPEARANCE.areaWidthPct &&
    app.hideLabel === DEFAULT_ICON_APPEARANCE.hideLabel &&
    app.labelSize === DEFAULT_ICON_APPEARANCE.labelSize &&
    app.opacity === DEFAULT_ICON_APPEARANCE.opacity &&
    app.openMode === DEFAULT_ICON_APPEARANCE.openMode
  );
}
