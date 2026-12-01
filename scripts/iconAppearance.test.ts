import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ICON_APPEARANCE,
  computeIconCssVars,
  iconAppearanceToSitePatch,
  isDefaultIconAppearance,
  resolveIconAppearance,
} from "../frontend/src/lib/iconAppearance";

test("resolveIconAppearance preserves backward compatibility with legacy sm/md/lg and iconRadius px", () => {
  const sm = resolveIconAppearance({ iconSize: "sm", iconRadius: 16 });
  assert.equal(sm.sizePx, 40);
  assert.equal(sm.radiusPct, 40);
  assert.equal(sm.hideLabel, false);
  assert.equal(sm.openMode, "new_tab");

  const md = resolveIconAppearance({ iconSize: "md", iconRadius: 12 });
  assert.equal(md.sizePx, 48);
  assert.equal(md.radiusPct, 25);

  const lg = resolveIconAppearance({ iconSize: "lg", iconRadius: 14 });
  assert.equal(lg.sizePx, 56);
  assert.equal(lg.radiusPct, 25);
});

test("resolveIconAppearance clamps out-of-range numeric values safely", () => {
  const clamped = resolveIconAppearance({
    iconSizePx: 200,
    iconRadiusPct: 99,
    iconGapX: 1,
    iconGapY: 120,
    iconAreaWidth: 20,
    hideIconLabel: true,
    iconLabelSize: 40,
    iconOpacity: 10,
    iconOpenMode: "same_tab",
  });
  assert.deepEqual(clamped, {
    sizePx: 88,
    radiusPct: 50,
    gapX: 8,
    gapY: 36,
    areaWidthPct: 60,
    hideLabel: true,
    labelSize: 16,
    opacity: 60,
    openMode: "same_tab",
  });
});

test("iconAppearanceToSitePatch syncs legacy iconSize/iconRadius and round-trips cleanly", () => {
  const custom = {
    sizePx: 72,
    radiusPct: 50,
    gapX: 24,
    gapY: 22,
    areaWidthPct: 80,
    hideLabel: true,
    labelSize: 14,
    opacity: 85,
    openMode: "same_tab" as const,
  };
  const patch = iconAppearanceToSitePatch(custom);
  assert.equal(patch.iconSize, "lg");
  assert.equal(patch.iconRadius, 36);
  assert.deepEqual(resolveIconAppearance(patch), custom);
  assert.equal(isDefaultIconAppearance(custom), false);
  assert.equal(isDefaultIconAppearance(DEFAULT_ICON_APPEARANCE), true);
});

test("computeIconCssVars produces proportional track widths, clamped circular folder radius, and opacity", () => {
  const vars = computeIconCssVars({
    ...DEFAULT_ICON_APPEARANCE,
    sizePx: 80,
    radiusPct: 50,
    gapX: 24,
    gapY: 28,
    areaWidthPct: 85,
    labelSize: 14,
    opacity: 85,
  });
  assert.equal(vars["--ico-size"], "80px");
  assert.equal(vars["--ico-radius"], "40px");
  assert.equal(vars["--ico-folder-radius"], "40px"); // clamped at 50% (never > 40px)
  assert.equal(vars["--ico-cell-min"], "112px");
  assert.equal(vars["--ico-name-max"], "116px");
  assert.equal(vars["--ico-gap-x"], "24px");
  assert.equal(vars["--ico-gap-y"], "28px");
  assert.equal(vars["--ico-area-max"], "85%");
  assert.equal(vars["--ico-label-size"], "14px");
  assert.equal(vars["--ico-opacity"], "0.85");
});
