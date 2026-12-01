import test from "node:test";
import assert from "node:assert/strict";
import {
  WETAB_SOLID_PALETTE,
  WETAB_CROP_BG_PALETTE,
  normalizeHexColor,
  encodeSolidIcon,
  parseSolidIcon,
  contrastTextColor,
  resolveSolidDisplayText,
  solidTextSizeRatio,
  dedupeIconCandidates,
} from "../frontend/src/lib/iconStyle.ts";

test("WeTab palettes match expected sizes and hex formatting", () => {
  assert.equal(WETAB_SOLID_PALETTE.length, 19);
  assert.equal(WETAB_CROP_BG_PALETTE.length, 19);
  assert.equal(WETAB_CROP_BG_PALETTE[0], "transparent");
  for (const c of WETAB_SOLID_PALETTE) {
    assert.match(c, /^#[0-9a-f]{6}$/);
  }
});

test("encodeSolidIcon and parseSolidIcon round-trip safely including CJK and colons", () => {
  const encoded = encodeSolidIcon("#3864FF", "AI:工具");
  assert.equal(encoded, "solid:#3864ff:AI%3A%E5%B7%A5");
  const parsed = parseSolidIcon(encoded);
  assert.deepEqual(parsed, { bg: "#3864ff", text: "AI:工" });

  // 3-digit shorthand hex
  assert.equal(normalizeHexColor("#0f8"), "#00ff88");
  assert.deepEqual(parseSolidIcon("solid:#abc:"), { bg: "#aabbcc", text: "" });

  // Non-solid values return null
  assert.equal(parseSolidIcon("globe"), null);
  assert.equal(parseSolidIcon("brand:github"), null);
  assert.equal(parseSolidIcon("data:image/png;base64,abc"), null);
  assert.equal(parseSolidIcon("solid:notacolor:hi"), null);
});

test("contrastTextColor chooses dark ink on bright surfaces and white ink on saturated/dark surfaces", () => {
  assert.equal(contrastTextColor("#ffffff"), "#1c1c1e");
  assert.equal(contrastTextColor("#fde047"), "#1c1c1e");
  assert.equal(contrastTextColor("#f4ab12"), "#ffffff");
  assert.equal(contrastTextColor("#1c1c1e"), "#ffffff");
  assert.equal(contrastTextColor("#3864ff"), "#ffffff");
  assert.equal(contrastTextColor("#7621f9"), "#ffffff");
});

test("resolveSolidDisplayText and solidTextSizeRatio scale cleanly across 1-4 chars", () => {
  assert.equal(resolveSolidDisplayText("AI", "GitHub"), "AI");
  assert.equal(resolveSolidDisplayText("", "GitHub"), "GI");
  assert.equal(resolveSolidDisplayText("", "爱淘宝"), "爱");
  assert.equal(resolveSolidDisplayText("", ""), "");

  const r1 = solidTextSizeRatio("A");
  const r2 = solidTextSizeRatio("AI");
  const r3 = solidTextSizeRatio("工具");
  const r4 = solidTextSizeRatio("智能工具");
  assert.ok(r1 > r2 && r2 > r3 && r3 > r4);
});

test("dedupeIconCandidates preserves priority order and deduplicates by value and previewSrc", () => {
  const list = dedupeIconCandidates([
    { id: "1", iconValue: "data:image/png;base64,AAA", previewSrc: "data:image/png;base64,AAA", label: "当前", source: "current" },
    { id: "2", iconValue: "brand:github", previewSrc: "data:image/png;base64,AAA", label: "重复图", source: "library" },
    { id: "3", iconValue: "brand:github-alt", previewSrc: "data:image/png;base64,BBB", label: "图标库", source: "library" },
    { id: "4", iconValue: "data:image/png;base64,CCC", previewSrc: "data:image/png;base64,CCC", label: "抓取1", source: "fetched" },
    { id: "5", iconValue: "data:image/png;base64,CCC", previewSrc: "data:image/png;base64,CCC", label: "抓取重复", source: "fetched" },
  ]);
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((x) => x.id), ["1", "3", "4"]);
});
