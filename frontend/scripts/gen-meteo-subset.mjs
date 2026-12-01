/* 从 @iconify-json/meteocons 抽取天气卡片所需图标子集 → src/lib/meteo-subset.json
 * 运行：npm run icons:meteo（新增映射图标后重跑一次即可） */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { getIcons } from "@iconify/utils";

const require = createRequire(import.meta.url);
const meteo = require("@iconify-json/meteocons/icons.json");

const NAMES = [
  // 昼夜基础（-fill 实底变体：白卡上更饱和醒目，WeTab 式）
  "clear-day-fill", "clear-night-fill",
  "partly-cloudy-day-fill", "partly-cloudy-night-fill",
  "overcast-day-fill", "overcast-night-fill",
  "cloudy-fill",
  // 雾
  "fog-fill", "fog-night-fill",
  // 降水（时间无关；阵雨/小雨统一用 rain/drizzle）
  "drizzle-fill", "rain-fill", "snow-fill", "sleet-fill",
  // 雷暴
  "thunderstorms-day-fill", "thunderstorms-night-fill",
  // 兜底
  "not-available-fill",
];

function normalizeMeteoBody(body, name) {
  // Iconify/SVGO 会剥离 <symbol> 上的 overflow="visible"，导致带 viewBox 的云朵/雾/雨雪在动画位移时被硬裁切
  let out = body.replace(/<symbol\b(?![^>]*\boverflow=)([^>]*)>/g, '<symbol overflow="visible"$1>');

  // 阴天背景灰云改为反向柔和漂移，与前景白云形成轻微视差层次
  if (name === "overcast-day-fill" || name === "overcast-night-fill") {
    out = out.replace('values="-9 0; 9 0; -9 0"', 'values="9 0; -9 0; 9 0"');
  }

  // 为三段往返动画（values="A; B; A"）注入平滑缓动曲线，避免端点生硬折返；连续旋转（如太阳射线 2 帧）保持匀速
  out = out.replace(/<animateTransform\b([^>]*?)\/>/g, (full, attrs) => {
    if (/\bcalcMode=|\bkeyTimes=/.test(attrs)) return full;
    const m = attrs.match(/\bvalues="([^"]+)"/);
    if (!m) return full;
    const parts = m[1].split(";").map((s) => s.trim()).filter(Boolean);
    if (parts.length === 3 && parts[0] === parts[2]) {
      return `<animateTransform${attrs} calcMode="spline" keyTimes="0; 0.5; 1" keySplines="0.42 0 0.58 1; 0.42 0 0.58 1"/>`;
    }
    return full;
  });

  return out;
}

const subset = getIcons(meteo, NAMES);
const missing = NAMES.filter((n) => !subset.icons[n]);
if (missing.length) {
  console.error("图标缺失（需调整映射）:", missing.join(", "));
  process.exit(1);
}
for (const [name, icon] of Object.entries(subset.icons)) {
  if (icon && typeof icon.body === "string") {
    icon.body = normalizeMeteoBody(icon.body, name);
  }
}
const out = new URL("../src/lib/meteo-subset.json", import.meta.url);
writeFileSync(out, JSON.stringify(subset));
console.log(`已写入 ${Object.keys(subset.icons).length} 个图标 → src/lib/meteo-subset.json`);
