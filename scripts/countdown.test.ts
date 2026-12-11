import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildQuickPresets,
  computeCountdown,
  formatDateZh,
  isValidIsoDate,
  nextCarouselIndex,
  normalizeCountdownConfig,
} from "../frontend/src/lib/countdown.ts";

test("isValidIsoDate validates calendar dates strictly", () => {
  assert.equal(isValidIsoDate("2026-11-28"), true);
  assert.equal(isValidIsoDate("2024-02-29"), true);
  assert.equal(isValidIsoDate("2026-02-29"), false);
  assert.equal(isValidIsoDate("2026-04-31"), false);
  assert.equal(isValidIsoDate("2026-13-01"), false);
  assert.equal(isValidIsoDate("not-a-date"), false);
});

test("computeCountdown handles one-off future, past, and today accurately", () => {
  const now = new Date(2026, 10, 28, 12, 0, 0); // 2026-11-28

  const future = computeCountdown({ date: "2027-01-01", repeat: "none" }, now);
  assert.equal(future.mode, "future");
  assert.equal(future.days, 34);
  assert.equal(future.badgeText, "目标倒计时");
  assert.equal(future.spanLabel, null);

  const past = computeCountdown({ date: "2020-05-20", repeat: "none" }, now);
  assert.equal(past.mode, "past");
  assert.equal(past.days, 2383);
  assert.equal(past.badgeText, "已走过");
  assert.equal(past.spanLabel, "约 6 年 6 个月");
  assert.ok(past.cycleLabel?.includes("7 周年"));

  const today = computeCountdown({ date: "2026-11-28", repeat: "none" }, now);
  assert.equal(today.mode, "today");
  assert.equal(today.days, 0);
  assert.equal(today.badgeText, "就是今天");
});

test("computeCountdown handles yearly repeat including leap day Feb 29 and anniversary counts", () => {
  const now = new Date(2026, 10, 28); // 2026-11-28

  // Past date in current year rolls to next year (2027-05-20, 7th anniversary)
  const anniv = computeCountdown({ date: "2020-05-20", repeat: "yearly" }, now);
  assert.equal(anniv.mode, "future");
  assert.equal(anniv.nextDate, "2027-05-20");
  assert.equal(anniv.days, 173);
  assert.equal(anniv.cycleLabel, "第 7 周年");

  // Leap day Feb 29 clamps to Feb 28 in non-leap year 2027
  const leap = computeCountdown({ date: "2024-02-29", repeat: "yearly" }, now);
  assert.equal(leap.mode, "future");
  assert.equal(leap.nextDate, "2027-02-28");
  assert.equal(leap.cycleLabel, "第 3 周年");

  // Today anniversary
  const sameDay = computeCountdown({ date: "2021-11-28", repeat: "yearly" }, now);
  assert.equal(sameDay.mode, "today");
  assert.equal(sameDay.days, 0);
  assert.equal(sameDay.cycleLabel, "第 5 周年");
});

test("computeCountdown handles monthly repeat including 31st day clamping", () => {
  // On 2026-02-10, monthly repeat for day 31 clamps to 2026-02-28 (18 days left)
  const feb = new Date(2026, 1, 10);
  const res = computeCountdown({ date: "2025-01-31", repeat: "monthly" }, feb);
  assert.equal(res.mode, "future");
  assert.equal(res.nextDate, "2026-02-28");
  assert.equal(res.days, 18);
  assert.equal(res.cycleLabel, "每月 31 日");

  // On 2026-11-28, monthly repeat for day 15 rolls to 2026-12-15 (17 days left)
  const nov = new Date(2026, 10, 28);
  const payday = computeCountdown({ date: "2026-01-15", repeat: "monthly" }, nov);
  assert.equal(payday.mode, "future");
  assert.equal(payday.nextDate, "2026-12-15");
  assert.equal(payday.days, 17);
});

test("normalizeCountdownConfig maintains full backward compatibility with targetDate and legacy themes", () => {
  const legacy = normalizeCountdownConfig({ title: "元旦倒计时", targetDate: "2027-01-01" });
  assert.equal(legacy.title, "元旦倒计时");
  assert.equal(legacy.date, "2027-01-01");
  assert.equal(legacy.repeat, "none");
  assert.equal(legacy.theme, "clean");
  assert.equal(legacy.items.length, 1);

  const multi = normalizeCountdownConfig({
    theme: "sunset", // legacy theme ID maps cleanly to calendar
    items: [
      { id: "a", title: "结婚纪念日", date: "2022-05-20", repeat: "yearly" },
      { id: "b", title: "发薪日", date: "2026-01-15", repeat: "monthly" },
      { id: "bad", title: "无效日期", date: "2026-02-31", repeat: "none" },
    ],
  });
  assert.equal(multi.theme, "calendar");
  assert.equal(multi.items.length, 2);
  assert.equal(multi.title, "结婚纪念日");
  assert.equal(multi.repeat, "yearly");

  const sky = normalizeCountdownConfig({ theme: "sky" });
  assert.equal(sky.theme, "sky");
});

test("formatDateZh and buildQuickPresets produce valid outputs", () => {
  assert.equal(formatDateZh("2027-01-01"), "2027年1月1日");
  const presets = buildQuickPresets(new Date(2026, 10, 28));
  assert.equal(presets.length, 4);
  for (const p of presets) {
    assert.equal(isValidIsoDate(p.date), true);
  }
});

test("nextCarouselIndex wraps cleanly across multi-event bounds", () => {
  assert.equal(nextCarouselIndex(0, 0), 0);
  assert.equal(nextCarouselIndex(0, 1), 0);
  assert.equal(nextCarouselIndex(0, 3, 1), 1);
  assert.equal(nextCarouselIndex(2, 3, 1), 0);
  assert.equal(nextCarouselIndex(0, 3, -1), 2);
  assert.equal(nextCarouselIndex(5, 3, 1), 0);
});

test("WidgetCountdown wires smooth vertical auto-carousel with hover pause and reduced motion", () => {
  const widget = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetCountdown.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");

  assert.ok(widget.includes("CAROUSEL_INTERVAL_MS") && widget.includes("VerticalSlideSlot"));
  assert.ok(widget.includes("nextCarouselIndex") && widget.includes("visibilityState"));
  assert.ok(widget.includes("onMouseEnter={() => setPaused(true)}") && widget.includes("onFocusCapture={() => setPaused(true)}"));
  assert.ok(css.includes("@keyframes wcd-slide-in-up") && css.includes("@keyframes wcd-slide-out-up"));
  assert.ok(css.includes(".widget-countdown .wcd-vlayer-out"));
  assert.ok(css.includes("prefers-reduced-motion: reduce") && css.includes(".widget-countdown .wcd-vlayer-in { animation: none; }"));
});

test("WidgetCountdown syncs directly to cloud when logged in without requiring admin mode", () => {
  const widget = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetCountdown.tsx"), "utf8");
  const section = fs.readFileSync(path.resolve("frontend/src/widgets/WidgetsSection.tsx"), "utf8");
  const app = fs.readFileSync(path.resolve("frontend/src/App.tsx"), "utf8");

  assert.ok(section.includes("props.admin || props.authed") && section.includes("authed?: boolean"));
  assert.ok(app.includes("authed={authed}"));
  assert.ok(widget.includes("useStore") && widget.includes("Boolean((admin || authed) && onUpdateData)"));
  assert.ok(widget.includes("保存并同步") && widget.includes("导入本机旧记录"));
});
