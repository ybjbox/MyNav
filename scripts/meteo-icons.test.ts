import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const subsetPath = path.resolve(process.cwd(), "frontend/src/lib/meteo-subset.json");
const subset = JSON.parse(fs.readFileSync(subsetPath, "utf8")) as {
  icons: Record<string, { body: string }>;
};

test("all meteo-subset SVG symbols preserve overflow=visible so animated elements never clip", () => {
  const iconEntries = Object.entries(subset.icons);
  assert.ok(iconEntries.length >= 16, "expected full weather icon subset");

  for (const [name, icon] of iconEntries) {
    const symbols = icon.body.match(/<symbol\b[^>]*>/g) ?? [];
    for (const tag of symbols) {
      assert.match(
        tag,
        /\boverflow="visible"/,
        `icon ${name} has a <symbol> missing overflow="visible": ${tag}`
      );
    }
  }
});

test("oscillating weather animations use valid spline easing and overcast clouds counter-drift", () => {
  for (const name of ["overcast-day-fill", "overcast-night-fill"]) {
    const body = subset.icons[name]?.body ?? "";
    assert.match(body, /values="9 0; -9 0; 9 0"/, `${name} back cloud should counter-drift`);
    assert.match(body, /values="-18 0; 18 0; -18 0"/, `${name} front cloud should drift smoothly`);
  }

  for (const [name, icon] of Object.entries(subset.icons)) {
    const anims = icon.body.match(/<animateTransform\b[^>]*\/>/g) ?? [];
    for (const tag of anims) {
      const valuesMatch = tag.match(/\bvalues="([^"]+)"/);
      if (!valuesMatch) continue;
      const parts = valuesMatch[1].split(";").map((s) => s.trim()).filter(Boolean);
      if (parts.length === 3 && parts[0] === parts[2]) {
        assert.match(tag, /calcMode="spline"/, `${name} oscillating animation should use spline easing`);
        assert.match(tag, /keyTimes="0; 0\.5; 1"/, `${name} spline animation should have 3 keyTimes`);
        assert.match(
          tag,
          /keySplines="0\.42 0 0\.58 1; 0\.42 0 0\.58 1"/,
          `${name} spline animation should have 2 keySplines`
        );
      }
    }
  }

  // Ensure fog-night-fill preserves its intentional moon clipPath
  assert.match(subset.icons["fog-night-fill"].body, /<clipPath\b/, "fog-night-fill clipPath must remain intact");
});
