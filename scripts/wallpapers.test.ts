import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  wallpapers,
  wallpaperImage,
  isLightTopChrome,
  wallpaperTopColor,
} from "../frontend/src/lib/wallpapers";

test("isLightTopChrome is true only for light theme with none/null/grid wallpaper", () => {
  assert.equal(isLightTopChrome(null, "light"), true);
  assert.equal(isLightTopChrome(undefined, "light"), true);
  assert.equal(isLightTopChrome("none", "light"), true);
  assert.equal(isLightTopChrome("grid", "light"), true);

  assert.equal(isLightTopChrome(null, "dark"), false);
  assert.equal(isLightTopChrome("none", "dark"), false);
  assert.equal(isLightTopChrome("grid", "dark"), false);

  for (const preset of ["meadow", "aurora", "sunset", "ocean", "nebula", "dune", "tide", "ember"]) {
    assert.equal(isLightTopChrome(preset, "light"), false, `preset=${preset} in light theme`);
    assert.equal(isLightTopChrome(preset, "dark"), false, `preset=${preset} in dark theme`);
  }

  assert.equal(isLightTopChrome("https://example.com/bg.jpg", "light"), false);
  assert.equal(isLightTopChrome("https://example.com/bg.jpg", "dark"), false);
});

test("wallpaperTopColor returns exact topColor for every dark preset regardless of theme", () => {
  const expected: Record<string, string> = {
    meadow: "#5b7379",
    aurora: "#0f242c",
    sunset: "#2d254c",
    ocean: "#12384c",
    nebula: "#0f1024",
    dune: "#1b1814",
    tide: "#0b131c",
    ember: "#1a1114",
  };

  for (const [id, color] of Object.entries(expected)) {
    const preset = wallpapers.find((w) => w.id === id);
    assert.ok(preset, `preset ${id} exists`);
    assert.equal(preset.topColor, color);
    assert.equal(wallpaperTopColor(id, "dark"), color);
    assert.equal(wallpaperTopColor(id, "light"), color);
  }
});

test("wallpaperTopColor handles light surface, dark fallback, and custom URLs", () => {
  assert.equal(wallpaperTopColor("none", "light"), "#f4f6f8");
  assert.equal(wallpaperTopColor("grid", "light"), "#f4f6f8");
  assert.equal(wallpaperTopColor(null, "light"), "#f4f6f8");

  assert.equal(wallpaperTopColor("none", "dark"), "#0b0f14");
  assert.equal(wallpaperTopColor("grid", "dark"), "#0b0f14");
  assert.equal(wallpaperTopColor(null, "dark"), "#0b0f14");

  assert.equal(wallpaperTopColor("https://cdn.example.com/wallpaper.webp", "light"), "#0b0f14");
  assert.equal(wallpaperTopColor("https://cdn.example.com/wallpaper.webp", "dark"), "#0b0f14");
  assert.equal(wallpaperImage("https://cdn.example.com/wallpaper.webp"), "url('https://cdn.example.com/wallpaper.webp')");
});

test("PWA metadata keeps black-translucent and avoids hardcoded theme-color so Safari/PWA wallpaper extends seamlessly", () => {
  const html = fs.readFileSync(path.resolve("frontend/index.html"), "utf8");
  assert.ok(html.includes('name="apple-mobile-web-app-status-bar-style" content="black-translucent"'));
  assert.equal(html.includes('name="theme-color"'), false);

  const manifest = JSON.parse(fs.readFileSync(path.resolve("frontend/public/manifest.json"), "utf8")) as Record<string, unknown>;
  assert.equal("theme_color" in manifest, false);

  const storeTsx = fs.readFileSync(path.resolve("frontend/src/state/store.tsx"), "utf8");
  assert.ok(storeTsx.includes("if (isStandalone || hasWallpaper)"));
});

test("overlay and drawer respect iOS safe-area-inset-top in standalone PWA mode after base rules", () => {
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  const baseOverlayIdx = css.indexOf(".overlay {\n  position: fixed; inset: 0;");
  const baseOverlayIdxCr = baseOverlayIdx !== -1 ? baseOverlayIdx : css.indexOf(".overlay {\r\n  position: fixed; inset: 0;");
  assert.ok(baseOverlayIdxCr !== -1, "base .overlay rule exists");

  const mobileOverlayIdx = css.indexOf(".overlay .settings-modal {");
  assert.ok(mobileOverlayIdx > baseOverlayIdxCr, "mobile .overlay/.settings-modal rules must appear after base .overlay rule");

  assert.ok(css.includes("html.pwa-standalone .overlay"));
  assert.ok(css.includes("@media (max-width: 768px) and (display-mode: standalone)"));
  assert.ok(css.includes("max-height: 100% !important;"));
  assert.ok(css.includes("html.pwa-standalone .drawer .dhead"));
  assert.ok(css.includes(".drawer .dhead { display: flex; align-items: center; gap: 10px; padding: calc(env(safe-area-inset-top, 0px) + 18px)"));
});

test("mobile SideRail defaults to collapsed FAB with standalone top clearance on .app", () => {
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  const railTsx = fs.readFileSync(path.resolve("frontend/src/components/SideRail.tsx"), "utf8");

  assert.ok(railTsx.includes("const [mobileOpen, setMobileOpen] = useState(false);"));
  assert.ok(railTsx.includes("siderail-fab"));
  assert.ok(railTsx.includes("siderail-backdrop"));
  assert.ok(css.includes("html.pwa-standalone .app {"));
  assert.ok(css.includes(".siderail.is-open .siderail-inner {"));
  assert.ok(css.includes("@media (max-width: 768px) and (display-mode: standalone)"));
});

test("mobile browser mode paints wallpaper on html root canvas instead of clipped fixed body::before", () => {
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  assert.ok(css.includes("html.has-wallpaper:not(.pwa-standalone) {"));
  assert.ok(css.includes("html.has-wallpaper:not(.pwa-standalone) body::before {"));
  assert.ok(css.includes("html.has-wallpaper:not(.pwa-standalone) body.has-wallpaper-scrim,"));
  assert.ok(css.includes("var(--wp-bg, var(--bg)) 0%,"));
  assert.ok(css.includes("var(--wp-bg, var(--bg)) 100%"));
  assert.equal(css.includes("background-attachment: fixed"), false);
});

test("search engine icons integrate with icon library and edit/network controls live in SideRail", () => {
  const heroTsx = fs.readFileSync(path.resolve("frontend/src/components/Hero.tsx"), "utf8");
  const settingsTsx = fs.readFileSync(path.resolve("frontend/src/components/SettingsDrawer.tsx"), "utf8");
  const appTsx = fs.readFileSync(path.resolve("frontend/src/App.tsx"), "utf8");
  const railTsx = fs.readFileSync(path.resolve("frontend/src/components/SideRail.tsx"), "utf8");
  const handlersTs = fs.readFileSync(path.resolve("worker/handlers.ts"), "utf8");

  assert.ok(heroTsx.includes("engine-dot-ico"));
  assert.ok(heroTsx.includes("<IconBlock"));
  assert.ok(heroTsx.includes('用 ${activeEngine?.name || "默认引擎"} 搜索或筛选书签'));
  assert.ok(settingsTsx.includes("setEngineIconPickerTarget"));

  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  assert.ok(css.includes(".engine-dot.engine-dot-ico.ico-site img"));
  assert.ok(css.includes("filter: none !important;"));
  assert.ok(css.includes(".widget-weather .wc-ico { width: 60px; height: 60px; }"));
  assert.ok(settingsTsx.includes("...(icon ? { icon } : {})"));
  assert.ok(handlersTs.includes("eng?.icon"));

  assert.equal(appTsx.includes("net-indicator-wrap"), false);
  assert.equal(appTsx.includes("edit-trigger-zone"), false);
  assert.ok(appTsx.includes("showNetworkToggle"));
  assert.ok(appTsx.includes("onToggleEdit"));
  assert.ok(railTsx.includes("props.onToggleEdit"));
  assert.ok(railTsx.includes("siderail-fab-net"));
  assert.ok(railTsx.includes("siderail-net-pill"));
  assert.ok(railTsx.includes("netPillState"));
  assert.ok(railTsx.includes("Math.abs(window.scrollY - shownScrollYRef.current)"));

  const cssCheck = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");
  assert.ok(cssCheck.includes(".siderail-net-pill {"));
  assert.ok(cssCheck.includes(".siderail-net-pill.is-leaving {"));
});

test("true dark mode covers AntdShell, tokens, search bar, widgets, settings, modals, and drawers", () => {
  const antdShell = fs.readFileSync(path.resolve("frontend/src/components/AntdShell.tsx"), "utf8");
  const tokens = fs.readFileSync(path.resolve("frontend/src/styles/tokens.css"), "utf8");
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");

  assert.ok(antdShell.includes("antdTheme.darkAlgorithm"));
  assert.ok(tokens.includes("--panel-surface:"));
  assert.ok(tokens.includes("--panel-soft:"));

  for (const selector of [
    'html[data-theme="dark"] .search.pill',
    'html[data-theme="dark"] .widget-calendar',
    'html[data-theme="dark"] .widget-countdown',
    'html[data-theme="dark"] .widget-notes',
    'html[data-theme="dark"] .widget-todo',
    'html[data-theme="dark"] .widget-monitor',
    'html[data-theme="dark"] .settings-modal',
    'html[data-theme="dark"] .overlay .modal',
    'html[data-theme="dark"] .drawer',
  ]) {
    assert.ok(css.includes(selector), `expected dark mode rule for ${selector}`);
  }
});

test("desktop SideRail aligns network pill to network button, enlarges mini weather icon, and shows calendar year-month", () => {
  const railTsx = fs.readFileSync(path.resolve("frontend/src/components/SideRail.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve("frontend/src/styles/app.css"), "utf8");

  assert.ok(railTsx.includes("netBtnRef"));
  assert.ok(railTsx.includes('"--net-pill-y"'));

  assert.ok(css.includes("@media (min-width: 769px)"));
  assert.ok(css.includes("top: var(--net-pill-y, 50%);"));
  assert.ok(css.includes("left: calc(100% + 10px);"));

  const miniBlockMatch = css.match(/@container wcard \(max-width: 155px\) \{([\s\S]*?)\n\}/);
  assert.ok(miniBlockMatch, "expected desktop 1x1 wcard container block");
  const miniBlock = miniBlockMatch[1];
  assert.ok(miniBlock.includes(".widget-weather .wc-ico { width: 54px; height: 54px; }"));
  assert.ok(!miniBlock.includes(".widget-calendar .wcal-banner-ym { display: none; }"));
  assert.ok(miniBlock.includes("justify-content: space-between;"));
  assert.ok(miniBlock.includes(".widget-calendar .wcal-banner-ym { display: inline; }"));
});
