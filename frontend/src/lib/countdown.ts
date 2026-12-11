/* 纪念日 / 倒数日纯函数计算与配置规范化：
 * 支持一次性目标/纪念日、每年循环（含 2 月 29 日闰年安全处理）、每月循环（含 31 日安全钳制）、
 * 多事件列表与 6 套纯 CSS 渐变主题，并向下兼容历史 { title, targetDate } 字段。 */

export type CountdownRepeat = "none" | "yearly" | "monthly";

export type CountdownThemeId = "clean" | "calendar" | "sky" | "frosted" | "glass" | "mist";

export interface CountdownEventItem {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  repeat?: CountdownRepeat;
}

export interface CountdownConfig {
  title: string;
  date: string;
  repeat: CountdownRepeat;
  theme: CountdownThemeId;
  items: CountdownEventItem[];
}

export interface CountdownThemeMeta {
  id: CountdownThemeId;
  name: string;
  preview: string;
  light?: boolean;
}

export interface CountdownMetrics {
  days: number;
  mode: "future" | "past" | "today";
  nextDate: string;
  displayDate: string;
  spanLabel: string | null;
  cycleLabel: string | null;
  badgeText: string;
}

export interface CountdownPreset {
  label: string;
  title: string;
  date: string;
  repeat: CountdownRepeat;
}

export const DEFAULT_COUNTDOWN_TITLE = "与你相识";
export const DEFAULT_COUNTDOWN_DATE = "2020-05-20";
export const DEFAULT_COUNTDOWN_THEME: CountdownThemeId = "clean";

export const COUNTDOWN_THEMES: readonly CountdownThemeMeta[] = [
  {
    id: "clean",
    name: "纯白蓝调",
    preview: "linear-gradient(135deg, #ffffff 0%, #eff4ff 100%)",
    light: true,
  },
  {
    id: "calendar",
    name: "日历红顶",
    preview: "linear-gradient(180deg, #ef4444 0%, #ef4444 34%, #ffffff 34%, #ffffff 100%)",
    light: true,
  },
  {
    id: "sky",
    name: "晴空蓝调",
    preview: "linear-gradient(135deg, #2e5996 0%, #557aa8 100%)",
  },
  {
    id: "frosted",
    name: "亮色毛玻璃",
    preview: "linear-gradient(135deg, rgba(255,255,255,0.88) 0%, rgba(226,232,240,0.78) 100%)",
    light: true,
  },
  {
    id: "glass",
    name: "暗色毛玻璃",
    preview: "linear-gradient(135deg, #1f2630 0%, #334155 100%)",
  },
  {
    id: "mist",
    name: "晨雾原版",
    preview: "linear-gradient(180deg, #8aa6b5 0%, #a9bcc0 62%, #cdb484 100%)",
  },
];

const VALID_THEME_IDS = new Set<string>(COUNTDOWN_THEMES.map((t) => t.id));
const LEGACY_THEME_MAP: Record<string, CountdownThemeId> = {
  paper: "clean",
  indigo: "sky",
  sunset: "calendar",
  pine: "glass",
  amber: "frosted",
};
const VALID_REPEATS = new Set<string>(["none", "yearly", "monthly"]);

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function parseIsoDate(dateStr: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;
  return { year, month, day };
}

export function isValidIsoDate(dateStr: string): boolean {
  return parseIsoDate(dateStr) !== null;
}

export function formatIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(month).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDateZh(dateStr: string): string {
  const p = parseIsoDate(dateStr);
  if (!p) return dateStr;
  return `${p.year}年${p.month}月${p.day}日`;
}

function diffDaysLocal(
  a: { year: number; month: number; day: number },
  b: { year: number; month: number; day: number },
): number {
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcA - utcB) / 86_400_000);
}

function formatReadableSpan(days: number): string | null {
  if (days < 60) return null;
  const years = Math.floor(days / 365);
  const remAfterYears = days - years * 365;
  const months = Math.floor(remAfterYears / 30);
  if (years > 0 && months > 0) return `约 ${years} 年 ${months} 个月`;
  if (years > 0) return `约 ${years} 年`;
  if (months > 0) return `约 ${months} 个月`;
  return null;
}

function clampDate(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const maxD = daysInMonth(year, month);
  return { year, month, day: Math.min(day, maxD) };
}

export function computeCountdown(
  event: { date: string; repeat?: CountdownRepeat },
  now: Date,
): CountdownMetrics {
  const parsed = parseIsoDate(event.date);
  const today = { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
  const todayIso = formatIsoDate(today.year, today.month, today.day);
  const repeat: CountdownRepeat = event.repeat && VALID_REPEATS.has(event.repeat) ? event.repeat : "none";

  if (!parsed) {
    return {
      days: 0,
      mode: "today",
      nextDate: todayIso,
      displayDate: event.date,
      spanLabel: null,
      cycleLabel: null,
      badgeText: "就是今天",
    };
  }

  if (repeat === "yearly") {
    let target = clampDate(today.year, parsed.month, parsed.day);
    let diff = diffDaysLocal(target, today);
    if (diff < 0) {
      target = clampDate(today.year + 1, parsed.month, parsed.day);
      diff = diffDaysLocal(target, today);
    }
    const nextIso = formatIsoDate(target.year, target.month, target.day);
    const anniv = target.year - parsed.year;
    const cycleLabel = anniv > 0 ? `第 ${anniv} 周年` : "每年循环";
    if (diff === 0) {
      return {
        days: 0,
        mode: "today",
        nextDate: nextIso,
        displayDate: nextIso,
        spanLabel: anniv > 0 ? `第 ${anniv} 周年纪念日` : "年度纪念日",
        cycleLabel,
        badgeText: anniv > 0 ? `第 ${anniv} 周年` : "就是今天",
      };
    }
    return {
      days: diff,
      mode: "future",
      nextDate: nextIso,
      displayDate: nextIso,
      spanLabel: anniv > 0 ? `即将迎来第 ${anniv} 周年` : formatReadableSpan(diff),
      cycleLabel,
      badgeText: "每年循环",
    };
  }

  if (repeat === "monthly") {
    let target = clampDate(today.year, today.month, parsed.day);
    let diff = diffDaysLocal(target, today);
    if (diff < 0) {
      const nextMonth = today.month === 12 ? 1 : today.month + 1;
      const nextYear = today.month === 12 ? today.year + 1 : today.year;
      target = clampDate(nextYear, nextMonth, parsed.day);
      diff = diffDaysLocal(target, today);
    }
    const nextIso = formatIsoDate(target.year, target.month, target.day);
    const cycleLabel = `每月 ${parsed.day} 日`;
    if (diff === 0) {
      return {
        days: 0,
        mode: "today",
        nextDate: nextIso,
        displayDate: nextIso,
        spanLabel: cycleLabel,
        cycleLabel,
        badgeText: "就是今天",
      };
    }
    return {
      days: diff,
      mode: "future",
      nextDate: nextIso,
      displayDate: nextIso,
      spanLabel: cycleLabel,
      cycleLabel,
      badgeText: "每月循环",
    };
  }

  // repeat === "none"
  const diff = diffDaysLocal(parsed, today);
  const originIso = formatIsoDate(parsed.year, parsed.month, parsed.day);
  if (diff > 0) {
    return {
      days: diff,
      mode: "future",
      nextDate: originIso,
      displayDate: originIso,
      spanLabel: formatReadableSpan(diff),
      cycleLabel: null,
      badgeText: "目标倒计时",
    };
  }
  if (diff < 0) {
    const absDays = Math.abs(diff);
    let nextAnniv = clampDate(today.year, parsed.month, parsed.day);
    let toNext = diffDaysLocal(nextAnniv, today);
    if (toNext <= 0) {
      nextAnniv = clampDate(today.year + 1, parsed.month, parsed.day);
      toNext = diffDaysLocal(nextAnniv, today);
    }
    const nextAnnivNum = nextAnniv.year - parsed.year;
    const cycleLabel = nextAnnivNum > 0 ? `距 ${nextAnnivNum} 周年还有 ${toNext} 天` : null;
    return {
      days: absDays,
      mode: "past",
      nextDate: formatIsoDate(nextAnniv.year, nextAnniv.month, nextAnniv.day),
      displayDate: originIso,
      spanLabel: formatReadableSpan(absDays),
      cycleLabel,
      badgeText: "已走过",
    };
  }
  return {
    days: 0,
    mode: "today",
    nextDate: originIso,
    displayDate: originIso,
    spanLabel: "重要时刻就在今天",
    cycleLabel: null,
    badgeText: "就是今天",
  };
}

export function normalizeTheme(raw: unknown): CountdownThemeId {
  if (typeof raw !== "string") return DEFAULT_COUNTDOWN_THEME;
  if (VALID_THEME_IDS.has(raw)) return raw as CountdownThemeId;
  if (raw in LEGACY_THEME_MAP) return LEGACY_THEME_MAP[raw];
  return DEFAULT_COUNTDOWN_THEME;
}

export function normalizeRepeat(raw: unknown): CountdownRepeat {
  return typeof raw === "string" && VALID_REPEATS.has(raw) ? (raw as CountdownRepeat) : "none";
}

export function normalizeCountdownConfig(
  data?: Record<string, unknown> | null,
  fallback?: Partial<CountdownConfig>,
): CountdownConfig {
  const fbTitle = fallback?.title?.trim() || DEFAULT_COUNTDOWN_TITLE;
  const fbDate = fallback?.date && isValidIsoDate(fallback.date) ? fallback.date : DEFAULT_COUNTDOWN_DATE;
  const fbRepeat = normalizeRepeat(fallback?.repeat);
  const fbTheme = normalizeTheme(fallback?.theme);

  const rawTitle = typeof data?.title === "string" && data.title.trim() ? data.title.trim() : fbTitle;
  const rawDateCandidate =
    typeof data?.date === "string"
      ? data.date
      : typeof data?.targetDate === "string"
        ? data.targetDate
        : fbDate;
  const rawDate = isValidIsoDate(rawDateCandidate) ? rawDateCandidate.trim() : fbDate;
  const rawRepeat = data?.repeat !== undefined ? normalizeRepeat(data.repeat) : fbRepeat;
  const theme = data?.theme !== undefined ? normalizeTheme(data.theme) : fbTheme;

  const parsedItems: CountdownEventItem[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(data?.items)) {
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i] as Record<string, unknown> | null | undefined;
      if (!it || typeof it !== "object") continue;
      const t = typeof it.title === "string" ? it.title.trim() : "";
      const d = typeof it.date === "string" ? it.date.trim() : typeof it.targetDate === "string" ? it.targetDate.trim() : "";
      if (!t || !isValidIsoDate(d)) continue;
      const rawId = typeof it.id === "string" && it.id.trim() ? it.id.trim() : `cd-${i + 1}`;
      let uniqueId = rawId;
      let suffix = 2;
      while (seenIds.has(uniqueId)) {
        uniqueId = `${rawId}-${suffix++}`;
      }
      seenIds.add(uniqueId);
      parsedItems.push({
        id: uniqueId,
        title: t.slice(0, 24),
        date: d,
        repeat: normalizeRepeat(it.repeat),
      });
      if (parsedItems.length >= 6) break;
    }
  }

  const items: CountdownEventItem[] =
    parsedItems.length > 0
      ? parsedItems
      : [{ id: "cd-1", title: rawTitle.slice(0, 24), date: rawDate, repeat: rawRepeat }];

  const primary = items[0];
  return {
    title: primary.title,
    date: primary.date,
    repeat: primary.repeat || "none",
    theme,
    items,
  };
}

export function buildQuickPresets(now: Date): CountdownPreset[] {
  const y = now.getFullYear();
  const nextNewYear = formatIsoDate(y + 1, 1, 1);
  const hundred = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 100);
  const hundredIso = formatIsoDate(hundred.getFullYear(), hundred.getMonth() + 1, hundred.getDate());
  const payday = formatIsoDate(y, now.getMonth() + 1, 15);
  const national = formatIsoDate(y, 10, 1);
  return [
    { label: "元旦（每年）", title: "元旦倒计时", date: nextNewYear, repeat: "yearly" },
    { label: "国庆（每年）", title: "国庆假期", date: national, repeat: "yearly" },
    { label: "发薪日（每月15日）", title: "发薪日", date: payday, repeat: "monthly" },
    { label: "100 天目标", title: "百日计划", date: hundredIso, repeat: "none" },
  ];
}

export function nextCarouselIndex(current: number, total: number, step = 1): number {
  if (total <= 1 || !Number.isFinite(total)) return 0;
  const n = Math.trunc(total);
  const cur = Number.isFinite(current) ? Math.trunc(current) : 0;
  const s = Number.isFinite(step) ? Math.trunc(step) : 1;
  return (((cur + s) % n) + n) % n;
}
