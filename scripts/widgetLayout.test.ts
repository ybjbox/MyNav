import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMonthCalendar,
  buildWeekStrip,
  formatHotValue,
  nextWidgetSize,
  previewCanvasForSize,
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

test("previewCanvasForSize triggers the right container query widths/heights", () => {
  const c11 = previewCanvasForSize("1x1");
  const c21 = previewCanvasForSize("2x1");
  const c22 = previewCanvasForSize("2x2");
  const c42 = previewCanvasForSize("4x2");

  assert.ok(c11.width <= 320 && c11.height >= 140);
  assert.ok(c21.width >= 380 && c21.height <= 240);
  assert.ok(c22.width >= 380 && c22.height >= 290);
  assert.ok(c42.width >= 720 && c42.height >= 290);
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
