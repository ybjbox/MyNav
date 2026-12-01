/* WeTab 图标编辑纯逻辑：纯色文字图标编解码、色板常量、对比度与多候选去重 */

/** WeTab 实测 19 个精选纯色色板（2 行 × 10 列，第 20 位为自定义彩虹取色轮） */
export const WETAB_SOLID_PALETTE = [
  // Row 1: 活力品牌色
  "#f4ab12",
  "#4ac55c",
  "#23cfa8",
  "#4385f1",
  "#3864ff",
  "#7621f9",
  "#e04e96",
  "#e04e4e",
  "#fd5a5a",
  "#b7a396",
  // Row 2: 莫兰迪与中性深色
  "#ab8383",
  "#b69687",
  "#6d835f",
  "#7dab88",
  "#9eacaf",
  "#677caa",
  "#969696",
  "#3a3a3c",
  "#1c1c1e",
] as const;

/** WeTab 图标裁剪器背景色板（含透明底 + 纯白 + 深炭 + 16 个精选色，第 20 位为自定义取色轮） */
export const WETAB_CROP_BG_PALETTE: ReadonlyArray<string | "transparent"> = [
  "transparent",
  "#ffffff",
  "#3a3a3c",
  "#1c1c1e",
  "#f4ab12",
  "#4ac55c",
  "#23cfa8",
  "#4385f1",
  "#3864ff",
  "#7621f9",
  "#e04e96",
  "#e04e4e",
  "#fd5a5a",
  "#b7a396",
  "#ab8383",
  "#b69687",
  "#6d835f",
  "#7dab88",
  "#9eacaf",
];

export interface SolidIconSpec {
  bg: string; // 规范化的 #rrggbb
  text: string; // 自定义展示文字（可为空，空时回退卡片首字）
}

const HEX6_RE = /^#[0-9a-f]{6}$/i;
const HEX3_RE = /^#[0-9a-f]{3}$/i;

/** 将 #rgb 或 #rrggbb 规范化为小写 6 位十六进制颜色，非法值返回 fallback */
export function normalizeHexColor(raw: string | undefined, fallback = "#3864ff"): string {
  const s = (raw || "").trim();
  if (HEX6_RE.test(s)) return s.toLowerCase();
  if (HEX3_RE.test(s)) {
    const r = s[1], g = s[2], b = s[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback.toLowerCase();
}

/** 编码纯色文字图标：solid:<#rrggbb>:<encodeURIComponent(text)> */
export function encodeSolidIcon(bg: string, text: string): string {
  const color = normalizeHexColor(bg);
  const cleanText = Array.from(text.trim()).slice(0, 4).join("");
  return `solid:${color}:${encodeURIComponent(cleanText)}`;
}

/** 解码纯色文字图标，非 solid: 前缀返回 null */
export function parseSolidIcon(icon: string | undefined): SolidIconSpec | null {
  if (!icon || !icon.startsWith("solid:")) return null;
  const rest = icon.slice(6);
  const sep = rest.indexOf(":");
  const rawHex = sep >= 0 ? rest.slice(0, sep) : rest;
  const rawText = sep >= 0 ? rest.slice(sep + 1) : "";
  const bg = normalizeHexColor(rawHex, "");
  if (!bg) return null;
  let text = "";
  if (rawText) {
    try {
      text = decodeURIComponent(rawText);
    } catch {
      text = rawText;
    }
  }
  return { bg, text: Array.from(text).slice(0, 4).join("") };
}

/** 计算 WCAG 感知亮度并返回高对比前景文字色 */
export function contrastTextColor(hex: string): "#ffffff" | "#1c1c1e" {
  const c = normalizeHexColor(hex, "#3864ff");
  const r = parseInt(c.slice(1, 3), 16) / 255;
  const g = parseInt(c.slice(3, 5), 16) / 255;
  const b = parseInt(c.slice(5, 7), 16) / 255;
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.52 ? "#1c1c1e" : "#ffffff";
}

/** 纯色图标默认占位文字：优先取自定义文字，否则提取卡片名首 1-2 个字符 */
export function resolveSolidDisplayText(customText: string, cardName: string): string {
  const t = Array.from(customText.trim()).slice(0, 4).join("");
  if (t) return t;
  const n = cardName.trim();
  if (!n) return "";
  const chars = Array.from(n);
  if (/^[A-Za-z0-9]/.test(chars[0])) {
    // 英文/数字取前 2 字符并大写首字母或短词
    const word = n.split(/[\s\-_.]+/)[0] || n;
    return Array.from(word).slice(0, 2).join("").toUpperCase();
  }
  return chars[0] || "";
}

/** 根据字符视觉宽度返回相对容器宽度的字号系数 */
export function solidTextSizeRatio(text: string): number {
  const chars = Array.from(text.trim());
  if (chars.length <= 1) return 0.46;
  const weighted = chars.reduce((acc, ch) => acc + (/[\u3000-\u9fff\uf900-\ufaff]/.test(ch) ? 1.5 : 1), 0);
  if (weighted <= 2.2) return 0.36;
  if (weighted <= 3.2) return 0.28;
  return 0.23;
}

export interface OnlineIconCandidate {
  id: string;
  /** 存入 ServiceItem.icon 的真实值（data: / brand:<slug> / https:// / /...） */
  iconValue: string;
  /** 用于 <img> 展示的图片地址；若为空则交由 IconBlock 渲染 */
  previewSrc?: string;
  label: string;
  source: "current" | "library" | "fetched";
}

/** 去重并合并在线图标候选列表（按 iconValue 与 previewSrc 双重去重，保留先后优先级） */
export function dedupeIconCandidates(items: OnlineIconCandidate[]): OnlineIconCandidate[] {
  const seenValues = new Set<string>();
  const seenSrcs = new Set<string>();
  const out: OnlineIconCandidate[] = [];
  for (const item of items) {
    const val = (item.iconValue || "").trim();
    if (!val || seenValues.has(val)) continue;
    const src = (item.previewSrc || "").trim();
    if (src && seenSrcs.has(src)) continue;
    seenValues.add(val);
    if (src) seenSrcs.add(src);
    out.push(item);
  }
  return out;
}
