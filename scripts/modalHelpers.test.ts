import test from "node:test";
import assert from "node:assert/strict";
import {
  extractPublicFaviconHost,
  fitPreviewScale,
  initServiceCheckFromUrl,
  initTcpCheckFromUrl,
  isUnsetServiceIcon,
  normalizeServiceUrl,
  restorePomodoroState,
  shouldAutoFetchFavicon,
  stripHtmlToPlainText,
  validateServiceCheck,
  validateTcpCheck,
} from "../frontend/src/lib/modalHelpers.ts";

test("initTcpCheckFromUrl extracts host/port and provides editable fallback when URL is empty", () => {
  assert.deepEqual(initTcpCheckFromUrl("http://nas.local:8096/web"), {
    type: "tcp",
    host: "nas.local",
    port: 8096,
  });
  assert.deepEqual(initTcpCheckFromUrl("https://github.com"), {
    type: "tcp",
    host: "github.com",
    port: 443,
  });
  assert.deepEqual(initTcpCheckFromUrl("192.168.1.1:8080"), {
    type: "tcp",
    host: "192.168.1.1",
    port: 8080,
  });
  assert.deepEqual(initTcpCheckFromUrl(""), {
    type: "tcp",
    host: "",
    port: 80,
  });
  assert.deepEqual(initTcpCheckFromUrl("not a valid url :::"), {
    type: "tcp",
    host: "",
    port: 80,
  });
  // Existing populated check is preserved
  assert.deepEqual(
    initTcpCheckFromUrl("https://example.com", { type: "tcp", host: "10.0.0.2", port: 22 }),
    { type: "tcp", host: "10.0.0.2", port: 22 },
  );
});

test("validateTcpCheck rejects empty host or out-of-range ports", () => {
  assert.equal(validateTcpCheck({ type: "tcp", host: "nas.local", port: 443 }), null);
  assert.ok(validateTcpCheck(undefined));
  assert.ok(validateTcpCheck({ type: "tcp", host: "   ", port: 80 }));
  assert.ok(validateTcpCheck({ type: "tcp", host: "nas.local", port: 0 }));
  assert.ok(validateTcpCheck({ type: "tcp", host: "nas.local", port: 70000 }));
  assert.ok(validateTcpCheck({ type: "tcp", host: "nas.local", port: 80.5 }));
});

test("initServiceCheckFromUrl and validateServiceCheck support HTTP/HTTPS and TCP modes", () => {
  assert.deepEqual(initServiceCheckFromUrl("https://nas.example.com:8443/web"), {
    type: "http",
    host: "nas.example.com",
    port: 8443,
    url: "https://nas.example.com:8443/web",
  });
  assert.deepEqual(
    initServiceCheckFromUrl("https://nas.example.com:8443/web", undefined, "tcp"),
    {
      type: "tcp",
      host: "nas.example.com",
      port: 8443,
    },
  );
  assert.equal(
    validateServiceCheck({ type: "http", host: "nas.local", port: 443, url: "https://nas.local", expectStatus: 204 }),
    null,
  );
  assert.ok(validateServiceCheck({ type: "http", host: "nas.local", port: 443, url: "javascript:alert(1)" }));
  assert.ok(validateServiceCheck({ type: "http", host: "nas.local", port: 443, url: "" }));
  assert.ok(validateServiceCheck({ type: "http", host: "nas.local", port: 443, url: "https://nas.local", expectStatus: 99 }));
  assert.ok(validateServiceCheck({ type: "http", host: "nas.local", port: 443, url: "https://nas.local", expectStatus: 650 }));
});

test("fitPreviewScale clamps wide widget stages inside narrow mobile preview boxes", () => {
  // 4x2 canvas (780x360) with desktop baseScale 0.42 inside a 268x128 mobile preview box
  const scale = fitPreviewScale(780, 360, 268, 128, 0.42);
  assert.ok(780 * scale <= 268 + 0.5);
  assert.ok(360 * scale <= 128 + 0.5);
  assert.ok(scale < 0.42);

  // Desktop box with plenty of room keeps baseScale unchanged
  const desktopScale = fitPreviewScale(184, 184, 300, 140, 0.72);
  assert.equal(desktopScale, 0.72);
});

test("restorePomodoroState resumes active timer, detects expiry, and restores paused state", () => {
  const durs = { focus: 1500, break: 300 };
  const now = 1_700_000_000_000;

  const active = restorePomodoroState(
    { mode: "focus", running: true, endAt: now + 95_400, left: 100 },
    durs,
    now,
  );
  assert.equal(active.mode, "focus");
  assert.equal(active.running, true);
  assert.equal(active.left, 96);
  assert.equal(active.expiredWhileAway, false);

  const expired = restorePomodoroState(
    { mode: "break", running: true, endAt: now - 5_000, left: 10 },
    durs,
    now,
  );
  assert.equal(expired.mode, "break");
  assert.equal(expired.running, false);
  assert.equal(expired.left, 0);
  assert.equal(expired.expiredWhileAway, true);

  const paused = restorePomodoroState(
    { mode: "break", running: false, endAt: null, left: 120 },
    durs,
    now,
  );
  assert.equal(paused.running, false);
  assert.equal(paused.left, 120);
  assert.equal(paused.expiredWhileAway, false);

  const fallback = restorePomodoroState(null, durs, now);
  assert.equal(fallback.mode, "focus");
  assert.equal(fallback.left, 1500);
});

test("stripHtmlToPlainText extracts readable text and decodes common HTML entities", () => {
  assert.equal(
    stripHtmlToPlainText("<p>Hello&nbsp;<strong>World</strong></p><p>A &amp; B &lt;3&gt;</p>"),
    "Hello World\nA & B <3>",
  );
  assert.equal(stripHtmlToPlainText("<p><br></p>"), "");
  assert.equal(stripHtmlToPlainText(""), "");
});

test("normalizeServiceUrl and extractPublicFaviconHost allow public web URLs and block private/invalid ones", () => {
  assert.equal(normalizeServiceUrl("vercel.com"), "https://vercel.com");
  assert.equal(normalizeServiceUrl("http://nas.local:8096"), "http://nas.local:8096");
  assert.equal(normalizeServiceUrl("javascript:alert(1)"), null);
  assert.equal(normalizeServiceUrl("   "), null);

  assert.equal(extractPublicFaviconHost("https://docs.cloudflare.com/workers"), "docs.cloudflare.com");
  assert.equal(extractPublicFaviconHost("linear.app"), "linear.app");
  assert.equal(extractPublicFaviconHost("http://192.168.1.2:8096"), null);
  assert.equal(extractPublicFaviconHost("http://localhost:3000"), null);
  assert.equal(extractPublicFaviconHost("http://nas.local:5666"), null);
  assert.equal(extractPublicFaviconHost("http://router.lan"), null);
  assert.equal(extractPublicFaviconHost("intranet"), null);
});

test("isUnsetServiceIcon and shouldAutoFetchFavicon gate automated fetching accurately", () => {
  assert.equal(isUnsetServiceIcon(undefined), true);
  assert.equal(isUnsetServiceIcon(""), true);
  assert.equal(isUnsetServiceIcon("globe"), true);
  assert.equal(isUnsetServiceIcon("glyph:globe"), true);
  assert.equal(isUnsetServiceIcon("brand:github"), false);
  assert.equal(isUnsetServiceIcon("data:image/png;base64,abc"), false);

  // New ServiceCard with public URL and no icon or library match -> should fetch
  assert.deepEqual(
    shouldAutoFetchFavicon({
      isNew: true,
      isFolder: false,
      userPickedIcon: false,
      url: "vercel.com",
      hasLibraryMatch: false,
    }),
    { shouldFetch: true, normalizedUrl: "https://vercel.com", host: "vercel.com" },
  );

  // Skips when user already provided an icon
  assert.equal(
    shouldAutoFetchFavicon({
      isNew: true,
      isFolder: false,
      userPickedIcon: true,
      url: "https://vercel.com",
      hasLibraryMatch: false,
    }).shouldFetch,
    false,
  );

  // Skips when D1 icon library already matches domain
  assert.equal(
    shouldAutoFetchFavicon({
      isNew: true,
      isFolder: false,
      userPickedIcon: false,
      url: "https://github.com",
      hasLibraryMatch: true,
    }).shouldFetch,
    false,
  );

  // Skips when editing an existing card, creating a folder, or entering private LAN URL
  assert.equal(
    shouldAutoFetchFavicon({
      isNew: false,
      isFolder: false,
      userPickedIcon: false,
      url: "https://vercel.com",
      hasLibraryMatch: false,
    }).shouldFetch,
    false,
  );
  assert.equal(
    shouldAutoFetchFavicon({
      isNew: true,
      isFolder: true,
      userPickedIcon: false,
      url: "https://vercel.com",
      hasLibraryMatch: false,
    }).shouldFetch,
    false,
  );
  assert.equal(
    shouldAutoFetchFavicon({
      isNew: true,
      isFolder: false,
      userPickedIcon: false,
      url: "http://192.168.1.10:8096",
      hasLibraryMatch: false,
    }).shouldFetch,
    false,
  );
});

