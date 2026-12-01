/* 小组件尺寸映射与纯逻辑计算（无 DOM/Node 依赖，浏览器与单测共用） */
import type { WidgetSize } from "../types";

export const WIDGET_SIZE_ORDER: readonly WidgetSize[] = ["1x1", "2x1", "2x2", "4x2"] as const;

export function widgetSizeToWH(size: WidgetSize): { w: number; h: number } {
  switch (size) {
    case "1x1": return { w: 2, h: 2 };
    case "2x1": return { w: 4, h: 2 };
    case "2x2": return { w: 4, h: 4 };
    case "4x2": return { w: 8, h: 4 };
    default: return { w: 4, h: 2 };
  }
}

/** 将自由网格宽高归一化到最接近的标准预设尺寸 */
export function whToPresetSize(w: number, h: number): WidgetSize {
  if (w >= 6) return "4x2";
  if (w >= 3 && h >= 3) return "2x2";
  if (w >= 3) return "2x1";
  return "1x1";
}

/** 管理模式点击尺寸徽标时，按 1×1 → 2×1 → 2×2 → 4×2 顺序轮换 */
export function nextWidgetSize(w: number, h: number): WidgetSize {
  const cur = whToPresetSize(w, h);
  const idx = WIDGET_SIZE_ORDER.indexOf(cur);
  return WIDGET_SIZE_ORDER[(idx + 1) % WIDGET_SIZE_ORDER.length];
}

export const WIDGET_GRID_MARGIN = 14;
/** `.wetab-wlabel` 占位高度（margin-top 6px + 12px * 1.5 行高 ≈ 25px） */
export const WIDGET_LABEL_HEIGHT = 25;

/** 按网格宽度与列数精确求解 rowHeight，使 1×1 卡片在桌面（8列 w=2,h=2）、平板（4列 w=1,h=2）、手机（2列 w=1,h=2）下均为 1:1 宽高等距 */
export function computeWidgetRowHeight(gridWidth: number, activeCols: 8 | 4 | 2): number {
  const safeWidth = gridWidth > 0 ? gridWidth : activeCols === 8 ? 1100 : activeCols === 4 ? 700 : 358;
  const colWidth = (safeWidth - WIDGET_GRID_MARGIN * (activeCols - 1)) / activeCols;
  if (activeCols === 8) {
    // 1×1 (w=2, h=2): 2*rowH + 14 - 25 = 2*colWidth + 14  =>  rowH = colWidth + 12.5
    return Math.max(88, Math.min(156, Math.round(colWidth + WIDGET_LABEL_HEIGHT / 2)));
  }
  // 4 列平板 / 2 列手机下 1×1 派生为 (w=1, h=2): 2*rowH + 14 - 25 = colWidth  =>  rowH = (colWidth + 11) / 2
  const delta = WIDGET_LABEL_HEIGHT - WIDGET_GRID_MARGIN;
  return Math.max(70, Math.min(126, Math.round((colWidth + delta) / 2)));
}

/** 组件库预览区按目标尺寸计算的等比虚拟容器宽高（供 container-type: size 精准触发对应断点） */
export function previewCanvasForSize(size: WidgetSize): { width: number; height: number; scale: number } {
  switch (size) {
    case "1x1":
      return { width: 256, height: 256, scale: 0.62 };
    case "2x1":
      return { width: 496, height: 248, scale: 0.52 };
    case "2x2":
      return { width: 440, height: 440, scale: 0.36 };
    case "4x2":
      return { width: 780, height: 390, scale: 0.32 };
    default:
      return { width: 496, height: 248, scale: 0.52 };
  }
}

export interface CalendarCell {
  key: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
}

export interface WeekDayCell {
  key: string;
  day: number;
  label: string;
  isToday: boolean;
  isWeekend: boolean;
}

const WEEK_SHORT = ["一", "二", "三", "四", "五", "六", "日"];

/** 生成周一为起始日的月历单元格（35 或 42 格） */
export function buildMonthCalendar(now: Date): CalendarCell[] {
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();

  const firstDay = new Date(year, month, 1);
  // 转换 JS getDay() (0=周日..6=周六) → 周一起始索引 (0=周一..6=周日)
  const leading = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();

  const totalCells = leading + daysInMonth <= 35 ? 35 : 42;
  const cells: CalendarCell[] = [];

  for (let i = 0; i < totalCells; i++) {
    const col = i % 7;
    const isWeekend = col >= 5;
    if (i < leading) {
      const d = prevMonthDays - leading + i + 1;
      cells.push({ key: `prev-${d}`, day: d, inMonth: false, isToday: false, isWeekend });
    } else if (i < leading + daysInMonth) {
      const d = i - leading + 1;
      cells.push({ key: `cur-${d}`, day: d, inMonth: true, isToday: d === today, isWeekend });
    } else {
      const d = i - (leading + daysInMonth) + 1;
      cells.push({ key: `next-${d}`, day: d, inMonth: false, isToday: false, isWeekend });
    }
  }
  return cells;
}

/** 生成当前日期所在周（周一至周日）的 7 天条 */
export function buildWeekStrip(now: Date): WeekDayCell[] {
  const dow = (now.getDay() + 6) % 7; // 0=周一..6=周日
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    return {
      key: `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`,
      day: d.getDate(),
      label: WEEK_SHORT[i],
      isToday: i === dow,
      isWeekend: i >= 5,
    };
  });
}

/** 格式化热搜热度值为紧凑短文案（如 2154000 → "215.4万"） */
export function formatHotValue(hot?: string | number): string {
  if (hot === undefined || hot === null || hot === "") return "";
  if (typeof hot === "number") {
    if (!Number.isFinite(hot) || hot <= 0) return "";
    if (hot >= 10000) return `${(hot / 10000).toFixed(hot >= 1000000 ? 0 : 1)}万`;
    return String(Math.round(hot));
  }
  const s = String(hot).trim();
  if (!s) return "";
  if (/^\d+$/.test(s)) return formatHotValue(Number(s));
  return s.replace(/热度$/, "");
}
