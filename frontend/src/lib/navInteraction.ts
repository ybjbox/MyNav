/* 导航页交互纯逻辑辅助（无 DOM/Node 依赖，浏览器与单测共用） */
import type { WidgetSize } from "../types";
import { nextWidgetSize, whToPresetSize } from "./widgetLayout";

export interface WidgetSizeBadgeInfo {
  label: string;
  preset: WidgetSize;
  nextPreset: WidgetSize;
  isStandard: boolean;
}

const STANDARD_LABELS: Record<string, { label: string; preset: WidgetSize }> = {
  "2x2": { label: "1×1", preset: "1x1" },
  "4x2": { label: "2×1", preset: "2x1" },
  "4x4": { label: "2×2", preset: "2x2" },
  "8x4": { label: "4×2", preset: "4x2" },
};

/** 将 8 列网格的 (w, h) 格式化为用户可理解的 WeTab 语义尺寸标签 */
export function formatWidgetSizeBadge(w: number, h: number): WidgetSizeBadgeInfo {
  const safeW = Math.max(1, Math.round(w));
  const safeH = Math.max(1, Math.round(h));
  const hit = STANDARD_LABELS[`${safeW}x${safeH}`];
  const preset = hit ? hit.preset : whToPresetSize(safeW, safeH);
  return {
    label: hit ? hit.label : `${safeW}×${safeH}格`,
    preset,
    nextPreset: nextWidgetSize(safeW, safeH),
    isStandard: !!hit,
  };
}

export type SearchEnterAction =
  | { kind: "none"; hint: string }
  | { kind: "open-item"; name: string; url: string; hint: string }
  | { kind: "web-search"; engineName: string; query: string; hint: string };

/** 统一决策搜索框按 Enter 时的真实行为与界面提示文案 */
export function resolveSearchAction(
  rawQuery: string,
  filtered: ReadonlyArray<{ item: { name: string; url?: string; lanUrl?: string; children?: unknown[] } }> | null | undefined,
  engineName: string,
  isLan = false,
): SearchEnterAction {
  const q = rawQuery.trim();
  if (!q) {
    return { kind: "none", hint: "" };
  }
  if (filtered && filtered.length === 1) {
    const only = filtered[0].item;
    const wan = (only.url || "").trim();
    const lan = (only.lanUrl || "").trim();
    const targetUrl = isLan ? (lan || wan) : (wan || lan);
    if (targetUrl && !Array.isArray(only.children)) {
      return {
        kind: "open-item",
        name: only.name,
        url: targetUrl,
        hint: `按 Enter 打开「${only.name}」`,
      };
    }
  }
  const eng = engineName.trim() || "搜索引擎";
  return {
    kind: "web-search",
    engineName: eng,
    query: q,
    hint: `按 Enter 用 ${eng} 搜索`,
  };
}

/** 根据文件夹子项数与窄屏状态计算居中网格列数，避免少于 4 项时右侧大片留白 */
export function resolveFolderGridColumns(itemCount: number, isNarrow: boolean): number {
  const maxCols = isNarrow ? 3 : 4;
  if (itemCount <= 0) return 1;
  return Math.max(1, Math.min(maxCols, itemCount));
}

/** 右键菜单或弹层视口边界钳制，保证不超出屏幕四周安全边距 */
export function clampPopupPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): { x: number; y: number } {
  const maxX = Math.max(margin, viewportWidth - width - margin);
  const maxY = Math.max(margin, viewportHeight - height - margin);
  return {
    x: Math.round(Math.max(margin, Math.min(x, maxX))),
    y: Math.round(Math.max(margin, Math.min(y, maxY))),
  };
}

/** 列表/菜单键盘导航的下一高亮索引计算 */
export function nextFocusIndex(
  current: number,
  total: number,
  key: "ArrowDown" | "ArrowUp" | "Home" | "End",
): number {
  if (total <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  if (key === "ArrowDown") {
    if (current < 0 || current >= total - 1) return 0;
    return current + 1;
  }
  // ArrowUp
  if (current <= 0 || current >= total) return total - 1;
  return current - 1;
}
