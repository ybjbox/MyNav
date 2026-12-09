import test from "node:test";
import assert from "node:assert/strict";
import { edgeCacheGet, edgeCachePut } from "../worker/_shared.ts";
import { getConfig, hotsearch, weather } from "../worker/handlers.ts";

function installMockCaches() {
  const store = new Map<string, Response>();
  const prevCaches = (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = {
    default: {
      async match(req: Request | string) {
        const key = typeof req === "string" ? req : req.url;
        const hit = store.get(key);
        return hit ? hit.clone() : undefined;
      },
      async put(req: Request | string, res: Response) {
        const key = typeof req === "string" ? req : req.url;
        store.set(key, res.clone());
      },
    },
  };
  return {
    store,
    restore() {
      if (prevCaches === undefined) delete (globalThis as { caches?: unknown }).caches;
      else (globalThis as { caches?: unknown }).caches = prevCaches;
    },
  };
}

function createKvEnv(initialConfig?: Record<string, unknown>) {
  let kvPutCount = 0;
  return {
    env: {
      JWT_SECRET: "test-secret",
      KV: {
        async get(key: string) {
          if (key === "config" && initialConfig) return JSON.stringify(initialConfig);
          return null;
        },
        async put() {
          kvPutCount += 1;
        },
      },
    } as unknown as Parameters<typeof weather>[0],
    getKvPutCount: () => kvPutCount,
  };
}

test("edgeCacheGet/Put stores JSON in Cache API and degrades safely when caches is absent", async () => {
  const prevCaches = (globalThis as { caches?: unknown }).caches;
  try {
    delete (globalThis as { caches?: unknown }).caches;
    assert.equal(await edgeCacheGet("missing"), null);
    await edgeCachePut("missing", { a: 1 }, 60);

    const mock = installMockCaches();
    await edgeCachePut("sample:key", { ok: true, count: 42 }, 300);
    assert.deepEqual(await edgeCacheGet("sample:key"), { ok: true, count: 42 });
    assert.equal(mock.store.size, 1);
  } finally {
    if (prevCaches === undefined) delete (globalThis as { caches?: unknown }).caches;
    else (globalThis as { caches?: unknown }).caches = prevCaches;
  }
});

test("weather uses Edge Cache API with zero KV writes and locates via request.cf coords with fallback", async () => {
  const cacheMock = installMockCaches();
  const prevFetch = globalThis.fetch;
  const fetchUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchUrls.push(url);
    if (url.includes("geocoding-api.open-meteo.com")) {
      return new Response(
        JSON.stringify({ results: [{ latitude: 22.817, longitude: 108.366, name: "南宁" }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("api.open-meteo.com/v1/forecast")) {
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 23.4, weather_code: 2 },
          daily: { temperature_2m_max: [26.1], temperature_2m_min: [17.8] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  try {
    const { env, getKvPutCount } = createKvEnv();

    // 1. 首次基于 request.cf 经纬度查询并写入 Cache API（零 KV.put）
    const reqWithCf = new Request("https://nav.403333.xyz/api/weather?auto=1");
    Object.defineProperty(reqWithCf, "cf", {
      value: { latitude: "22.817", longitude: "108.366", city: "Nanning" },
    });

    const r1 = await weather(env, "北京", { auto: true, req: reqWithCf });
    assert.equal(r1.status, 200);
    const d1 = (await r1.json()) as { city: string; temp: number; autoLocated?: boolean };
    assert.equal(d1.city, "南宁");
    assert.equal(d1.temp, 23);
    assert.equal(d1.autoLocated, true);
    assert.equal(getKvPutCount(), 0);

    // 2. 第二次同坐标命中 Edge Cache API，不再发起外部 fetch
    const callsBeforeHit = fetchUrls.length;
    const r2 = await weather(env, "北京", { auto: true, req: reqWithCf });
    assert.equal(r2.status, 200);
    assert.equal(fetchUrls.length, callsBeforeHit);
    assert.equal(getKvPutCount(), 0);

    // 3. 无 request.cf 时平滑回退到传入的兜底城市
    const reqNoCf = new Request("https://nav.403333.xyz/api/weather?auto=1&city=南宁");
    const r3 = await weather(env, "南宁", { auto: true, req: reqNoCf });
    assert.equal(r3.status, 200);
    const d3 = (await r3.json()) as { city: string; autoLocated?: boolean };
    assert.equal(d3.city, "南宁");
    assert.equal(d3.autoLocated, undefined);
    assert.equal(getKvPutCount(), 0);
    assert.ok(cacheMock.store.size >= 2);
  } finally {
    globalThis.fetch = prevFetch;
    cacheMock.restore();
  }
});

test("hotsearch caches results in Edge Cache API without touching KV.put", async () => {
  const cacheMock = installMockCaches();
  const prevFetch = globalThis.fetch;
  let upstreamCalls = 0;

  globalThis.fetch = (async () => {
    upstreamCalls += 1;
    return new Response(
      JSON.stringify({
        data: {
          cards: [
            {
              content: [
                { word: "测试热搜词条", url: "https://www.baidu.com/s?wd=1", hotScore: "99999" },
              ],
            },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const { env, getKvPutCount } = createKvEnv();
    const res1 = await hotsearch(env, "baidu");
    assert.equal(res1.status, 200);
    const b1 = (await res1.json()) as { fallback: boolean; items: { title: string }[] };
    assert.equal(b1.fallback, false);
    assert.equal(b1.items[0].title, "测试热搜词条");
    assert.equal(upstreamCalls, 1);
    assert.equal(getKvPutCount(), 0);

    const res2 = await hotsearch(env, "baidu");
    assert.equal(res2.status, 200);
    assert.equal(upstreamCalls, 1);
    assert.equal(getKvPutCount(), 0);
  } finally {
    globalThis.fetch = prevFetch;
    cacheMock.restore();
  }
});

test("getConfig public view preserves weather.autoLocate while stripping qweatherKey", async () => {
  const { env } = createKvEnv({
    version: 3,
    privacy: { publicNav: true },
    site: {
      title: "MyNav",
      weather: {
        enabled: true,
        city: "南宁",
        autoLocate: true,
        provider: "qweather",
        qweatherHost: "secret.host",
        qweatherKey: "secret-key",
      },
    },
    groups: [],
  });
  const res = await getConfig(new Request("https://nav.403333.xyz/api/config"), env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    config: { site: { weather: { autoLocate?: boolean; qweatherKey?: string } } };
  };
  assert.equal(body.config.site.weather.autoLocate, true);
  assert.equal(body.config.site.weather.qweatherKey, undefined);
});
