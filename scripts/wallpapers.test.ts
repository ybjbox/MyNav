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

test("PWA metadata scopes theme-color to browser mode so iOS black-translucent stays seamless", () => {
  const html = fs.readFileSync(path.resolve("frontend/index.html"), "utf8");
  assert.ok(html.includes('name="apple-mobile-web-app-status-bar-style" content="black-translucent"'));
  assert.ok(html.includes('name="theme-color" media="(display-mode: browser)"'));

  const manifest = JSON.parse(fs.readFileSync(path.resolve("frontend/public/manifest.json"), "utf8")) as Record<string, unknown>;
  assert.equal("theme_color" in manifest, false);
});
