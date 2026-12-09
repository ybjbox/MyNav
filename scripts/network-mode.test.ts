/* 内外网自动识别与双地址解析单元测试 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  describeNetworkSource,
  hasAnyLanUrl,
  isPrivateHostname,
  parseDirectIpResponse,
  resolveAltServiceUrl,
  resolveNetworkState,
  resolveServiceUrl,
} from "../frontend/src/lib/networkMode";
import { resolveSearchAction } from "../frontend/src/lib/navInteraction";
import { computeDirtyTabs } from "../frontend/src/lib/settingsValidation";
import { cloneConfig, defaultConfig } from "../frontend/src/lib/defaultConfig";
import type { Group } from "../frontend/src/types";

test("isPrivateHostname identifies LAN/private hosts and rejects public hosts", () => {
  const privateHosts = [
    "localhost",
    "nav.localhost",
    "nas.local",
    "router.lan",
    "home.home.arpa",
    "nas",
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.5",
    "172.31.255.254",
    "192.168.1.2",
    "169.254.1.1",
    "100.64.0.1",
    "100.127.255.254",
    "::1",
    "[::1]",
    "fd12:3456:789a::1",
    "[fc00::1]",
    "fe80::1",
  ];
  for (const h of privateHosts) {
    assert.equal(isPrivateHostname(h), true, `expected ${h} to be private`);
  }

  const publicHosts = [
    "",
    "nav.example.com",
    "github.com",
    "172.15.0.1",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "8.8.8.8",
    "1.1.1.1",
    "240e:3b0::1",
  ];
  for (const h of publicHosts) {
    assert.equal(isPrivateHostname(h), false, `expected ${h} to be public`);
  }
});

test("resolveServiceUrl and resolveAltServiceUrl handle all WAN/LAN combinations", () => {
  const dual = { url: "https://nas.example.com", lanUrl: "http://192.168.1.2:5666" };
  assert.equal(resolveServiceUrl(dual, true), "http://192.168.1.2:5666");
  assert.equal(resolveServiceUrl(dual, false), "https://nas.example.com");
  assert.deepEqual(resolveAltServiceUrl(dual, true), { url: "https://nas.example.com", targetLabel: "外网" });
  assert.deepEqual(resolveAltServiceUrl(dual, false), { url: "http://192.168.1.2:5666", targetLabel: "内网" });

  const wanOnly = { url: "https://github.com" };
  assert.equal(resolveServiceUrl(wanOnly, true), "https://github.com");
  assert.equal(resolveServiceUrl(wanOnly, false), "https://github.com");
  assert.equal(resolveAltServiceUrl(wanOnly, true), null);

  const lanOnly = { url: "", lanUrl: "http://192.168.1.1" };
  assert.equal(resolveServiceUrl(lanOnly, true), "http://192.168.1.1");
  assert.equal(resolveServiceUrl(lanOnly, false), "http://192.168.1.1");
  assert.equal(resolveAltServiceUrl(lanOnly, false), null);

  const identical = { url: "https://same.example.com", lanUrl: "https://same.example.com" };
  assert.equal(resolveAltServiceUrl(identical, true), null);
});

test("resolveNetworkState obeys manual override, autoDetect toggle, and 3-layer detection order", () => {
  assert.deepEqual(
    resolveNetworkState({ preference: "lan", autoDetect: false, hostname: "nav.example.com" }),
    { effective: "lan", source: "manual-lan" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "wan", autoDetect: true, hostname: "192.168.1.2", inLanHint: true, probeHit: true }),
    { effective: "wan", source: "manual-wan" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "auto", autoDetect: false, hostname: "192.168.1.2", inLanHint: true, probeHit: true }),
    { effective: "wan", source: "default-wan" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "auto", autoDetect: true, hostname: "192.168.1.2" }),
    { effective: "lan", source: "hostname" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "auto", autoDetect: true, hostname: "nav.example.com", inLanHint: true, directIpHit: true, probeHit: true }),
    { effective: "lan", source: "collector-ip" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "auto", autoDetect: true, hostname: "nav.example.com", inLanHint: false, directIpHit: true, probeHit: true }),
    { effective: "lan", source: "direct-ip" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "auto", autoDetect: true, hostname: "nav.example.com", inLanHint: false, directIpHit: false, probeHit: true }),
    { effective: "lan", source: "probe" },
  );
  assert.deepEqual(
    resolveNetworkState({ preference: "auto", autoDetect: true, hostname: "nav.example.com", inLanHint: false, directIpHit: false, probeHit: false }),
    { effective: "wan", source: "default-wan" },
  );
  assert.equal(describeNetworkSource("collector-ip"), "同宽带出口自动匹配");
  assert.equal(describeNetworkSource("direct-ip"), "国内直连出口匹配");
});

test("parseDirectIpResponse parses plain IPv4 and JSON payloads while rejecting private and Fake-IPs", () => {
  assert.equal(parseDirectIpResponse("180.140.129.66\n"), "180.140.129.66");
  assert.equal(parseDirectIpResponse('{"ret":"ok","data":{"ip":"180.140.129.66","location":["中国"]}}'), "180.140.129.66");
  assert.equal(parseDirectIpResponse('{"ip":"180.140.129.66"}'), "180.140.129.66");

  assert.equal(parseDirectIpResponse(""), null);
  assert.equal(parseDirectIpResponse("not-an-ip"), null);
  assert.equal(parseDirectIpResponse("999.1.1.1"), null);
  assert.equal(parseDirectIpResponse("10.0.0.1"), null);
  assert.equal(parseDirectIpResponse("192.168.1.1"), null);
  assert.equal(parseDirectIpResponse("198.18.0.230"), null);
  assert.equal(parseDirectIpResponse("0.0.0.0"), null);
  assert.equal(parseDirectIpResponse('{"data":{"ip":"198.18.5.43"}}'), null);
});

test("worker CSP connect-src whitelists domestic direct IP endpoints", () => {
  const entry = fs.readFileSync(path.join(process.cwd(), "worker", "entry.ts"), "utf8");
  assert.match(entry, /connect-src[^"]*https:\/\/ipv4\.gdt\.qq\.com/);
  assert.match(entry, /connect-src[^"]*https:\/\/myip\.ipip\.net/);
});

test("hasAnyLanUrl checks top-level services and folder children", () => {
  const emptyGroups: Group[] = [
    { id: "g1", name: "常用", services: [{ id: "s1", name: "GitHub", url: "https://github.com" }] },
  ];
  assert.equal(hasAnyLanUrl(emptyGroups), false);

  const nestedGroups: Group[] = [
    {
      id: "g1",
      name: "常用",
      services: [
        {
          id: "f1",
          name: "内网",
          url: "",
          children: [{ id: "c1", name: "NAS", url: "https://nas.example.com", lanUrl: "http://192.168.1.2:5666" }],
        },
      ],
    },
  ];
  assert.equal(hasAnyLanUrl(nestedGroups), true);
});

test("resolveSearchAction opens LAN URL when in LAN mode", () => {
  const filtered = [
    {
      item: {
        id: "s1",
        name: "飞牛 fnOS",
        url: "https://nas.example.com",
        lanUrl: "http://192.168.1.2:5666",
      },
    },
  ];
  const lanAction = resolveSearchAction("飞牛", filtered, "Google", true);
  assert.equal(lanAction.kind, "open-item");
  if (lanAction.kind === "open-item") {
    assert.equal(lanAction.url, "http://192.168.1.2:5666");
  }

  const wanAction = resolveSearchAction("飞牛", filtered, "Google", false);
  assert.equal(wanAction.kind, "open-item");
  if (wanAction.kind === "open-item") {
    assert.equal(wanAction.url, "https://nas.example.com");
  }
});

test("computeDirtyTabs detects site.network changes under appearance tab", () => {
  const base = cloneConfig(defaultConfig);
  const draft = cloneConfig(defaultConfig);
  assert.equal(computeDirtyTabs(draft, base).size, 0);

  draft.site.network = { autoDetect: true, probeUrl: "https://nas.home.arpa/favicon.ico" };
  const dirty = computeDirtyTabs(draft, base);
  assert.equal(dirty.has("appearance"), true);
});
