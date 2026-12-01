import test from "node:test";
import assert from "node:assert/strict";
import {
  clampInt,
  computeDirtyTabs,
  isValidHttpUrl,
  parseImportConfigJson,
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

test("computeDirtyTabs isolates dirty state per configuration tab", () => {
  const base = cloneConfig(defaultConfig);
  const draft = cloneConfig(defaultConfig);
  assert.equal(computeDirtyTabs(draft, base).size, 0);

  draft.site.iconSizePx = 72;
  assert.deepEqual([...computeDirtyTabs(draft, base)], ["iconStyle"]);

  draft.site.title = "CustomNav";
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["appearance", "iconStyle"]);

  draft.monitor.aiReasoningEffort = "low";
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["ai", "appearance", "iconStyle"]);

  draft.monitor.thresholds.cpu = 75;
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["ai", "appearance", "iconStyle", "monitor"]);

  draft.search.history = !draft.search.history;
  assert.deepEqual([...computeDirtyTabs(draft, base)].sort(), ["ai", "appearance", "iconStyle", "monitor", "search"]);
});
