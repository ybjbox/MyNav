import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  clampInt,
  computeDirtyTabs,
  isValidHttpUrl,
  parseImportConfigJson,
  validateCustomWallpaperUrl,
  validateNewPassword,
  validateSearchEngineUrl,
  validateUsername,
} from "../frontend/src/lib/settingsValidation";
import { cloneConfig, defaultConfig } from "../frontend/src/lib/defaultConfig";

test("isValidHttpUrl accepts valid http(s) URLs and rejects invalid ones", () => {
  assert.equal(isValidHttpUrl("https://api.day.app"), true);
  assert.equal(isValidHttpUrl("http://192.168.1.1:8080/hook"), true);
  assert.equal(isValidHttpUrl("javascript:alert(1)"), false);
  assert.equal(isValidHttpUrl("ftp://example.com/a.png"), false);
  assert.equal(isValidHttpUrl("not-a-url"), false);
  assert.equal(isValidHttpUrl(""), false);
});

test("validateSearchEngineUrl enforces http(s) and %s placeholder", () => {
  assert.equal(validateSearchEngineUrl("https://www.google.com/search?q=%s"), null);
  assert.ok(validateSearchEngineUrl("https://www.google.com/search?q=test")?.includes("%s"));
  assert.ok(validateSearchEngineUrl("google.com/?q=%s")?.includes("http"));
  assert.ok(validateSearchEngineUrl("   "));
});

test("clampInt safely clamps bounds and preserves fallback on empty/NaN", () => {
  assert.equal(clampInt(null, 1, 100, 85), 85);
  assert.equal(clampInt("", 4, 20, 12), 12);
  assert.equal(clampInt(0, 1, 100, 85), 1);
  assert.equal(clampInt(150, 1, 100, 85), 100);
  assert.equal(clampInt(16.6, 4, 20, 12), 17);
});

test("validateUsername and validateNewPassword enforce credential rules", () => {
  assert.equal(validateUsername("admin_01.ok"), null);
  assert.ok(validateUsername("a"));
  assert.ok(validateUsername("bad user!"));
  assert.deepEqual(validateNewPassword("", ""), { pwError: null, confirmError: null });
  assert.equal(validateNewPassword("12345", "12345").pwError, "新密码至少 6 位");
  assert.equal(validateNewPassword("123456", "654321").confirmError, "两次输入的新密码不一致");
  assert.deepEqual(validateNewPassword("123456", "123456"), { pwError: null, confirmError: null });
});

test("parseImportConfigJson validates structure and returns counts", () => {
  const err1 = parseImportConfigJson("{bad json");
  assert.equal(err1.ok, false);
  const err2 = parseImportConfigJson(JSON.stringify({ site: {} }));
  assert.equal(err2.ok, false);

  const ok = parseImportConfigJson(JSON.stringify(defaultConfig));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.groupCount, defaultConfig.groups.length);
    assert.equal(ok.widgetCount, defaultConfig.widgets?.length ?? 0);
    assert.ok(ok.serviceCount > 0);
  }
});

test("validateCustomWallpaperUrl allows empty, preset IDs, R2 media paths, and valid http(s) URLs", () => {
  const presets = ["none", "grid", "aurora", "dune"];
  assert.equal(validateCustomWallpaperUrl(null, presets), null);
  assert.equal(validateCustomWallpaperUrl("", presets), null);
  assert.equal(validateCustomWallpaperUrl("aurora", presets), null);
  assert.equal(validateCustomWallpaperUrl("/api/media/wallpapers/1700000000_bg.webp", presets), null);
  assert.equal(validateCustomWallpaperUrl("https://cdn.example.com/bg.jpg", presets), null);

  assert.ok(validateCustomWallpaperUrl("not-a-url", presets));
  assert.ok(validateCustomWallpaperUrl("javascript:alert(1)", presets));
  assert.ok(validateCustomWallpaperUrl("/api/media/../secret", presets));
});

test("computeDirtyTabs isolates dirty state per streamlined configuration tab", () => {
  const base = cloneConfig(defaultConfig);
  const draft = cloneConfig(defaultConfig);
  assert.equal(computeDirtyTabs(draft, base).size, 0);

  // 未实际展示的废弃字段不应误标脏状态
  draft.monitor.thresholds.downMinutes = 9;
  draft.monitor.sparkMinutes = 90;
  assert.equal(computeDirtyTabs(draft, base).size, 0);

  draft.site.iconSizePx = 72;
  assert.deepEqual([...computeDirtyTabs(draft, base)], ["appearance"]);

  draft.site.title = "CustomNav";
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["appearance", "general"]);

  draft.monitor.aiReasoningEffort = "low";
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["ai", "appearance", "general"]);

  draft.monitor.thresholds.cpu = 75;
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["ai", "appearance", "general", "monitor"]);

  draft.search.history = !draft.search.history;
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["ai", "appearance", "general", "monitor", "search"]);

  draft.privacy.publicNav = !draft.privacy.publicNav;
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["account", "ai", "appearance", "general", "monitor", "search"]);
});

test("SettingsDrawer keeps <=9 nav items, integrates Turnstile, drops dead fields, and states accurate backup schedule", () => {
  const src = fs.readFileSync(path.resolve("frontend/src/components/SettingsDrawer.tsx"), "utf8");
  const navBlock = src.match(/const NAV_ITEMS[\s\S]*?=\s*\[([\s\S]*?)\];/)?.[1] || "";
  const itemCount = (navBlock.match(/\{\s*id:/g) || []).length;
  assert.ok(itemCount > 0 && itemCount <= 9, `expected <=9 nav items, got ${itemCount}`);
  assert.match(src, /<TurnstileBox/);
  assert.doesNotMatch(src, /id="mon-down"|id="mon-spark"/);
  assert.match(src, /12:40（UTC 04:40）/);
});
