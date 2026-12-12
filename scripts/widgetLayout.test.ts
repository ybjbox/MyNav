import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  fmtCompactUptime,
  fmtIfaceName,
} from "../frontend/src/lib/format";
import {
  buildMonthCalendar,
  buildWeekStrip,
  computeWidgetRowHeight,
  deriveResponsiveWidgetLayout,
  formatHotValue,
  nextWidgetSize,
  previewCanvasForSize,
  WIDGET_GRID_MARGIN,
  WIDGET_LABEL_HEIGHT,
  whToPresetSize,
  widgetSizeToWH,
} from "../frontend/src/lib/widgetLayout";

test("widgetSizeToWH maps presets to 8-col grid dimensions", () => {
  assert.deepEqual(widgetSizeToWH("1x1"), { w: 2, h: 2 });
  assert.deepEqual(widgetSizeToWH("2x1"), { w: 4, h: 2 });
  assert.deepEqual(widgetSizeToWH("2x2"), { w: 4, h: 4 });
  assert.deepEqual(widgetSizeToWH("4x2"), { w: 8, h: 4 });
});

test("whToPresetSize and nextWidgetSize cycle consistently", () => {
  assert.equal(whToPresetSize(2, 2), "1x1");
  assert.equal(whToPresetSize(1, 1), "1x1");
  assert.equal(whToPresetSize(4, 2), "2x1");
  assert.equal(whToPresetSize(4, 4), "2x2");
  assert.equal(whToPresetSize(8, 4), "4x2");

  assert.equal(nextWidgetSize(2, 2), "2x1");
  assert.equal(nextWidgetSize(4, 2), "2x2");
  assert.equal(nextWidgetSize(4, 4), "4x2");
  assert.equal(nextWidgetSize(8, 4), "1x1");
});

test("computeWidgetRowHeight yields true 1:1 square cards across desktop, tablet, and mobile", () => {
  const cases: { name: string; width: number; cols: 8 | 4 | 2; wUnits: number; hUnits: number }[] = [
    { name: "desktop-1440", width: 1100, cols: 8, wUnits: 2, hUnits: 2 },
    { name: "desktop-1024", width: 860, cols: 8, wUnits: 2, hUnits: 2 },
    { name: "tablet-768", width: 707, cols: 4, wUnits: 1, hUnits: 2 },
    { name: "mobile-390", width: 358, cols: 2, wUnits: 1, hUnits: 2 },
    { name: "mobile-360", width: 328, cols: 2, wUnits: 1, hUnits: 2 },
  ];

  for (const tc of cases) {
    const rowH = computeWidgetRowHeight(tc.width, tc.cols);
    const colW = (tc.width - WIDGET_GRID_MARGIN * (tc.cols - 1)) / tc.cols;
    const cardW = tc.wUnits * colW + (tc.wUnits - 1) * WIDGET_GRID_MARGIN;
    const cardH = tc.hUnits * rowH + (tc.hUnits - 1) * WIDGET_GRID_MARGIN - WIDGET_LABEL_HEIGHT;
    const ratio = cardW / cardH;
    assert.ok(
      ratio >= 0.98 && ratio <= 1.02,
      `${tc.name}: expected 1x1 ratio ~1.00, got ${ratio.toFixed(3)} (${cardW.toFixed(1)}x${cardH.toFixed(1)})`,
    );
  }
});

test("deriveResponsiveWidgetLayout promotes dense w>=3 widgets to full width on mobile while keeping 1x1 pairs", () => {
  const seeds = [
    { i: "cal", x: 0, y: 0, w: 2, h: 2, type: "calendar" as const },
    { i: "cd", x: 2, y: 0, w: 2, h: 2, type: "countdown" as const },
    { i: "todo-narrow", x: 4, y: 0, w: 3, h: 4, type: "todo" as const },
    { i: "router-1x1", x: 0, y: 2, w: 2, h: 2, type: "monitor-router" as const },
    { i: "nas-wide", x: 2, y: 2, w: 3, h: 4, type: "monitor-nas" as const },
    { i: "notes-3col", x: 5, y: 2, w: 3, h: 4, type: "notes" as const },
  ];

  const sm = deriveResponsiveWidgetLayout(seeds, 2);
  const byId = new Map(sm.map((it) => [it.i, it]));
  assert.equal(byId.get("cal")?.w, 1);
  assert.equal(byId.get("cd")?.w, 1);
  assert.equal(byId.get("todo-narrow")?.w, 2);
  assert.equal(byId.get("router-1x1")?.w, 1);
  assert.equal(byId.get("nas-wide")?.w, 2);
  assert.equal(byId.get("notes-3col")?.w, 1);

  const md = deriveResponsiveWidgetLayout(seeds, 4);
  const mdById = new Map(md.map((it) => [it.i, it]));
  assert.equal(mdById.get("cal")?.w, 1);
  assert.equal(mdById.get("todo-narrow")?.w, 2);
});

test("previewCanvasForSize produces true square/2:1 ratios and triggers matching container queries", () => {
  const c11 = previewCanvasForSize("1x1");
  const c21 = previewCanvasForSize("2x1");
  const c22 = previewCanvasForSize("2x2");
  const c42 = previewCanvasForSize("4x2");

  assert.equal(c11.width, c11.height);
  assert.ok(c11.width <= 320 && c11.height <= 300);

  assert.equal(c21.width / c21.height, 2);
  assert.ok(c21.width >= 321 && c21.height <= 300);

  assert.equal(c22.width, c22.height);
  assert.ok(c22.width >= 321 && c22.height >= 301);

  assert.equal(c42.width / c42.height, 2);
  assert.ok(c42.width >= 720 && c42.height >= 301);
});

test("buildMonthCalendar creates valid Monday-first grid with exact today marker", () => {
  // 2026-11-28 is a Saturday; Nov 2026 starts on Sunday (leading = 6, 30 days -> 36 -> 42 cells)
  const cells = buildMonthCalendar(new Date(2026, 10, 28));
  assert.equal(cells.length, 42);
  assert.equal(cells.filter((c) => c.inMonth).length, 30);
  const todays = cells.filter((c) => c.isToday);
  assert.equal(todays.length, 1);
  assert.equal(todays[0].day, 28);
  assert.equal(todays[0].isWeekend, true);

  // 2026-02-10: Feb 2026 starts on Sunday (leading = 6, 28 days -> 34 -> 35 cells)
  const feb = buildMonthCalendar(new Date(2026, 1, 10));
  assert.equal(feb.length, 35);
  assert.equal(feb.filter((c) => c.inMonth).length, 28);
});

test("buildWeekStrip produces 7 days Monday through Sunday", () => {
  const strip = buildWeekStrip(new Date(2026, 10, 28)); // Saturday Nov 28, 2026
  assert.equal(strip.length, 7);
  assert.equal(strip[0].label, "一");
  assert.equal(strip[0].day, 23);
  assert.equal(strip[5].label, "六");
  assert.equal(strip[5].day, 28);
  assert.equal(strip[5].isToday, true);
  assert.equal(strip[6].label, "日");
  assert.equal(strip[6].day, 29);
});

test("formatHotValue formats numeric and string heat cleanly", () => {
  assert.equal(formatHotValue(2154000), "215万");
  assert.equal(formatHotValue(95200), "9.5万");
  assert.equal(formatHotValue("1420万热度"), "1420万");
  assert.equal(formatHotValue("498万"), "498万");
  assert.equal(formatHotValue(""), "");
});

test("deriveResponsiveWidgetLayout preserves 1x1 mini square aspect ratio on tablet and mobile", () => {
  const seeds = [
    { i: "cd-mini", x: 0, y: 0, w: 1, h: 1, type: "countdown" as const },
    { i: "cal-mini", x: 1, y: 0, w: 1, h: 1, type: "calendar" as const },
    { i: "strip-wide", x: 2, y: 0, w: 2, h: 1, type: "weather" as const },
  ];

  for (const cols of [4, 2] as const) {
    const derived = deriveResponsiveWidgetLayout(seeds, cols);
    const byId = new Map(derived.map((it) => [it.i, it]));
    assert.deepEqual({ w: byId.get("cd-mini")?.w, h: byId.get("cd-mini")?.h }, { w: 1, h: 2 });
    assert.deepEqual({ w: byId.get("cal-mini")?.w, h: byId.get("cal-mini")?.h }, { w: 1, h: 2 });
    assert.equal(byId.get("strip-wide")?.h, 1);
  }
});

test("app.css guards flat-strip max-height container query so 1x1 mini squares are not hijacked", () => {
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  assert.ok(css.includes("@container wcard (min-width: 156px) and (max-height: 118px)"));
  assert.equal(/@container\s+wcard\s*\(\s*max-height:\s*118px\s*\)\s*\{/.test(css), false);
});

test("widgets enforce responsive ring sizing, overflow containment, and boundary breakpoints", () => {
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  const primitives = fs.readFileSync(path.resolve("frontend/src/components/primitives.tsx"), "utf8");
  const monitor = fs.readFileSync(path.resolve("frontend/src/components/Monitor.tsx"), "utf8");
  const countdown = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetCountdown.tsx"), "utf8");

  // MiniRing 应由 CSS --ring-size 控制真实尺寸，避免 transform:scale 留下占位空白
  assert.ok(css.includes("--ring-size"));
  assert.ok(primitives.includes("wm-ring-svg") && !primitives.includes("style={{ width: size, height: size }}"));
  assert.ok(monitor.includes("wm-card ${roleTone}"));
  assert.ok(countdown.includes("h >= 301"));

  // 单设备监控防滚动条溢出 + OpenClash 2x1 专用双栏 + 手机 1x2 流体月历 + AI 横向指标宽屏保护
  assert.ok(/\.widget-monitor\.is-single\s*\{[^}]*overflow:\s*hidden/.test(css));
  assert.ok(css.includes(".widget-monitor .wm-card.is-clash .wm-pills"));
  assert.ok(css.includes(".widget-calendar .wcal-mgrid.rows-6 .wcal-mcell"));
  assert.ok(css.includes("@container wcard (min-width: 450px) and (max-height: 300px)"));
  assert.ok(css.includes("@container wcard (max-width: 245px) and (max-height: 245px)"));
  assert.ok(css.includes("@container wcard (min-width: 321px) and (max-width: 440px) and (max-height: 220px)"));

  // w=1,h=1 微缩方卡（≤155px）：3 层紧凑 Bento 信息架构（速率 + 3 格资源微卡 / OpenClash 节点+模式+代理速率）
  assert.ok(monitor.includes('className="wm-rlbl-txt"'));
  assert.ok(monitor.includes('className="wm-tiny-stats"'));
  assert.ok(monitor.includes('className="wm-mode-chip"'));
  assert.ok(monitor.includes("clashModeShort"));
  assert.ok(css.includes(".widget-monitor .wm-rlbl-txt"));
  assert.ok(css.includes(".widget-monitor .wm-tiny-stats"));
  assert.ok(css.includes(".widget-monitor .wm-card.is-clash .wm-delay-chip"));
  assert.ok(css.includes(".widget-monitor .wm-card.is-clash .wm-mode-chip"));
  assert.equal(css.includes(".widget-monitor .wm-card.is-clash .wm-throughput { display: none; }"), false);

  // 主路由卡片：中文宽带在线时间、连接数替补宽带质量、不显示固件版本
  assert.equal(fmtCompactUptime(6 * 3600 + 28 * 60), "6小时28分");
  assert.equal(fmtCompactUptime(5 * 86400 + 21 * 3600), "5天21小时");
  assert.equal(fmtCompactUptime(18 * 60), "18分钟");
  assert.equal(fmtIfaceName("pppoe-wan", "router"), "宽带拨号");
  assert.equal(fmtIfaceName("clash", "service"), "代理通道");
  assert.equal(fmtIfaceName("eth0", "nas"), "有线网卡");
  assert.ok(monitor.includes("Math.min(dev.wan_uptime_s, dev.uptime_s)"));
  assert.ok(monitor.includes("宽带在线 ${fmtCompactUptime"));
  assert.ok(monitor.includes("系统运行 ${fmtCompactUptime"));
  assert.ok(monitor.includes("tx_total"));
  assert.ok(monitor.includes("流量统计"));
  assert.ok(monitor.includes('"连接数"'));
  assert.ok(css.includes("@keyframes wm-pill-roll"));
  assert.ok(css.includes("prefers-reduced-motion: reduce"));
  assert.equal(monitor.includes("宽带质量"), false);
  assert.equal(monitor.includes("dev.version"), false);
});

test("widgets support custom icon configuration backed by icon library", () => {
  const types = fs.readFileSync(path.resolve("frontend/src/types.ts"), "utf8");
  const handlers = fs.readFileSync(path.resolve("worker/handlers.ts"), "utf8");
  const widgetIcon = fs.readFileSync(path.resolve("frontend/src/components/WidgetIcon.tsx"), "utf8");
  const section = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetsSection.tsx"), "utf8");
  const storeModal = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetStoreModal.tsx"), "utf8");
  const iconLibModal = fs.readFileSync(path.resolve("frontend/src/components/IconLibraryModal.tsx"), "utf8");
  const monitor = fs.readFileSync(path.resolve("frontend/src/components/Monitor.tsx"), "utf8");
  const app = fs.readFileSync(path.resolve("frontend/src/App.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");

  assert.ok(/interface\s+WidgetInstance[\s\S]*?icon\?:\s*string;/.test(types));
  assert.ok(handlers.includes("c.widgets") && handlers.includes("brand:|glyph:"));
  assert.ok(widgetIcon.includes("export function WidgetIcon") && widgetIcon.includes("export function useWidgetIconResolved"));
  assert.ok(section.includes("onPickIcon") && section.includes("onContextWidget") && section.includes("wetab-icon-btn"));
  assert.ok(storeModal.includes("onUpdateWidgetIcon") && storeModal.includes("IconLibraryModal") && storeModal.includes("...(icon ? { icon } : {})"));
  assert.ok(iconLibModal.includes("onReset") && iconLibModal.includes("selectedIcon") && iconLibModal.includes("is-selected"));
  assert.ok(monitor.includes("WidgetIcon") && monitor.includes("props.inst?.icon"));
  assert.ok(app.includes("updateWidgetIcon") && app.includes("LazyIconLibraryModal") && app.includes("`brand:${entry.slug}`"));
  assert.ok(css.includes(".wico-block") && css.includes(".wetab-icon-btn") && css.includes(".iconlib-card.is-selected"));
});
