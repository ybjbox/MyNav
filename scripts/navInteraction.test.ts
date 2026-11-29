import test from "node:test";
import assert from "node:assert/strict";
import {
  formatWidgetSizeBadge,
  resolveSearchAction,
  resolveFolderGridColumns,
  clampPopupPosition,
  nextFocusIndex,
} from "../frontend/src/lib/navInteraction.ts";

test("formatWidgetSizeBadge maps standard 8-col spans to WeTab semantic labels", () => {
  assert.deepEqual(formatWidgetSizeBadge(2, 2), {
    label: "1×1",
    preset: "1x1",
    nextPreset: "2x1",
    isStandard: true,
  });
  assert.deepEqual(formatWidgetSizeBadge(4, 2), {
    label: "2×1",
    preset: "2x1",
    nextPreset: "2x2",
    isStandard: true,
  });
  assert.deepEqual(formatWidgetSizeBadge(4, 4), {
    label: "2×2",
    preset: "2x2",
    nextPreset: "4x2",
    isStandard: true,
  });
  assert.deepEqual(formatWidgetSizeBadge(8, 4), {
    label: "4×2",
    preset: "4x2",
    nextPreset: "1x1",
    isStandard: true,
  });
});

test("formatWidgetSizeBadge preserves custom free-resized spans clearly", () => {
  const custom = formatWidgetSizeBadge(3, 2);
  assert.equal(custom.label, "3×2格");
  assert.equal(custom.isStandard, false);
  assert.equal(custom.preset, "2x1");
  assert.equal(custom.nextPreset, "2x2");
});

test("resolveSearchAction matches single bookmark vs web search consistently", () => {
  assert.equal(resolveSearchAction("   ", [], "Google").kind, "none");

  const openOne = resolveSearchAction(
    "git",
    [{ item: { name: "GitHub", url: "https://github.com" } }],
    "Google",
  );
  assert.equal(openOne.kind, "open-item");
  assert.equal(openOne.hint, "按 Enter 打开「GitHub」");

  // Single folder should NOT open URL; falls back to web search
  const singleFolder = resolveSearchAction(
    "工具",
    [{ item: { name: "效率工具", url: "", children: [] } }],
    "Google",
  );
  assert.equal(singleFolder.kind, "web-search");
  assert.equal(singleFolder.hint, "按 Enter 用 Google 搜索");

  // Multiple matches fall back to web search
  const multi = resolveSearchAction(
    "cloud",
    [
      { item: { name: "Cloudflare", url: "https://dash.cloudflare.com" } },
      { item: { name: "iCloud", url: "https://icloud.com" } },
    ],
    "Bing",
  );
  assert.equal(multi.kind, "web-search");
  assert.equal(multi.hint, "按 Enter 用 Bing 搜索");
});

test("resolveFolderGridColumns centers small folders without trailing empty columns", () => {
  assert.equal(resolveFolderGridColumns(0, false), 1);
  assert.equal(resolveFolderGridColumns(1, false), 1);
  assert.equal(resolveFolderGridColumns(2, false), 2);
  assert.equal(resolveFolderGridColumns(3, false), 3);
  assert.equal(resolveFolderGridColumns(4, false), 4);
  assert.equal(resolveFolderGridColumns(9, false), 4);
  assert.equal(resolveFolderGridColumns(4, true), 3);
  assert.equal(resolveFolderGridColumns(2, true), 2);
});

test("clampPopupPosition keeps context menu inside viewport bounds", () => {
  assert.deepEqual(clampPopupPosition(100, 120, 180, 140, 1440, 900), { x: 100, y: 120 });
  assert.deepEqual(clampPopupPosition(1400, 860, 180, 140, 1440, 900), { x: 1252, y: 752 });
  assert.deepEqual(clampPopupPosition(-20, -10, 180, 140, 1440, 900), { x: 8, y: 8 });
});

test("nextFocusIndex wraps cleanly for roving keyboard focus", () => {
  assert.equal(nextFocusIndex(-1, 4, "ArrowDown"), 0);
  assert.equal(nextFocusIndex(3, 4, "ArrowDown"), 0);
  assert.equal(nextFocusIndex(0, 4, "ArrowUp"), 3);
  assert.equal(nextFocusIndex(-1, 4, "ArrowUp"), 3);
  assert.equal(nextFocusIndex(2, 4, "Home"), 0);
  assert.equal(nextFocusIndex(1, 4, "End"), 3);
  assert.equal(nextFocusIndex(0, 0, "ArrowDown"), -1);
});
