import test from "node:test";
import assert from "node:assert/strict";
import { aiDiagnose, fetchCustomAiModels, normalizeOpenAiEndpoint } from "../worker/ai.ts";
import { signSession, type Env } from "../worker/_shared.ts";
import { computeDirtyTabs } from "../frontend/src/lib/settingsValidation.ts";
import { defaultConfig } from "../frontend/src/lib/defaultConfig.ts";

function createCustomAiMockEnv(monitorConfig: Record<string, unknown>) {
  const kvData = new Map<string, string>([
    ["config", JSON.stringify({ version: 1, monitor: monitorConfig })],
  ]);

  const prepare = (sql: string) => {
    const stmt = {
      bind() {
        return stmt;
      },
      async run() {
        return { success: true };
      },
      async first<T>() {
        if (sql.includes("FROM users")) {
          return { id: 1, username: "admin", role: "admin", token_version: 1 } as T;
        }
        return null as T;
      },
      async all<T>() {
        if (sql.includes("FROM logs_hourly")) {
          return {
            results: [
              {
                kind: "openwrt",
                lines_json: JSON.stringify(["Tue Dec 8 12:00:00 2026 daemon.info fwxd: wan online"]),
              },
            ] as unknown as T[],
          };
        }
        if (sql.includes("FROM latest")) {
          return {
            results: [
              {
                source: "router",
                updated_at: Date.now(),
                snapshot: JSON.stringify({
                  devices: [{ name: "主路由", status: "online", cpu: 8, mem: 32 }],
                  alerts: [],
                }),
              },
            ] as unknown as T[],
          };
        }
        return { results: [] as T[] };
      },
    };
    return stmt;
  };

  return {
    JWT_SECRET: "test-custom-ai-secret",
    DB: {
      prepare,
      async exec() {
        return { count: 0, duration: 0 };
      },
      async batch() {
        return [];
      },
    },
    KV: {
      async get(key: string) {
        return kvData.get(key) ?? null;
      },
      async put(key: string, val: string) {
        kvData.set(key, val);
      },
    },
  } as unknown as Env;
}

test("normalizeOpenAiEndpoint normalizes standard, versioned, and full endpoint URLs safely", () => {
  assert.equal(normalizeOpenAiEndpoint("https://api.openai.com", "chat/completions"), "https://api.openai.com/v1/chat/completions");
  assert.equal(normalizeOpenAiEndpoint("https://api.openai.com/", "models"), "https://api.openai.com/v1/models");
  assert.equal(normalizeOpenAiEndpoint("https://api.deepseek.com/v1/", "chat/completions"), "https://api.deepseek.com/v1/chat/completions");
  assert.equal(normalizeOpenAiEndpoint("https://dashscope.aliyuncs.com/compatible-mode/v1", "chat/completions"), "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
  assert.equal(normalizeOpenAiEndpoint("https://generativelanguage.googleapis.com/v1beta/openai/", "models"), "https://generativelanguage.googleapis.com/v1beta/openai/models");
  assert.equal(normalizeOpenAiEndpoint("https://proxy.example.com/api/v1/chat/completions", "chat/completions"), "https://proxy.example.com/api/v1/chat/completions");
  assert.equal(normalizeOpenAiEndpoint("https://proxy.example.com/api/v1/chat/completions", "models"), "https://proxy.example.com/api/v1/models");

  assert.equal(normalizeOpenAiEndpoint("http://127.0.0.1:8080/v1", "chat/completions"), null);
  assert.equal(normalizeOpenAiEndpoint("http://localhost:11434/v1", "chat/completions"), null);
  assert.equal(normalizeOpenAiEndpoint("ftp://example.com/v1", "chat/completions"), null);
  assert.equal(normalizeOpenAiEndpoint("", "chat/completions"), null);
});

test("aiDiagnose streams reasoning, deltas, and cumulative usage from custom OpenAI-compatible API without Workers AI binding", async () => {
  const env = createCustomAiMockEnv({
    aiProvider: "openai-compatible",
    aiCustom: {
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-test-123",
      model: "deepseek-reasoner",
    },
  });
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedAuth = "";
  let capturedBody: Record<string, unknown> = {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedAuth = (init?.headers as Record<string, string>)?.authorization || "";
    capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    const enc = new TextEncoder();
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"检查 WAN 状态..."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"1. 整体健康"}}],"usage":{"prompt_tokens":100,"completion_tokens":5}}\n\n',
      'data: {"choices":[{"delta":{"content":"：正常"}}],"usage":{"prompt_tokens":100,"completion_tokens":12}}\n\n',
      "data: [DONE]\n\n",
    ];
    return new Response(
      new ReadableStream({
        start(c) {
          for (const frame of sse) c.enqueue(enc.encode(frame));
          c.close();
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }) as typeof fetch;

  try {
    const res = await aiDiagnose(
      new Request("https://nav.403333.xyz/api/ai/diagnose", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `nav_session=${jwt}`,
        },
        body: JSON.stringify({ stream: true, model: "@cf/qwen/qwen3.8-27b" }),
      }),
      env,
    );

    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(capturedUrl, "https://api.example.com/v1/chat/completions");
    assert.equal(capturedAuth, "Bearer sk-test-123");
    assert.equal(capturedBody.model, "deepseek-reasoner");
    assert.equal(capturedBody.stream, true);
    const events = text
      .split(/\r?\n\r?\n/)
      .map((f) => f.trim())
      .filter((f) => f.startsWith("data:"))
      .map((f) => JSON.parse(f.slice(5).trim()) as Record<string, unknown>);

    const reasoning = events.filter((e) => e.type === "reasoning").map((e) => e.delta).join("");
    const deltas = events.filter((e) => e.type === "delta").map((e) => e.text).join("");
    const done = events.find((e) => e.type === "done") as {
      provider?: string;
      model?: string;
      usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; estimatedNeurons?: number };
    };

    assert.equal(reasoning, "检查 WAN 状态...");
    assert.equal(deltas, "1. 整体健康：正常");
    assert.equal(done.provider, "openai-compatible");
    assert.equal(done.model, "deepseek-reasoner");
    assert.equal(done.usage?.promptTokens, 100);
    assert.equal(done.usage?.completionTokens, 12);
    assert.equal(done.usage?.totalTokens, 112);
    assert.equal(done.usage?.estimatedNeurons, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("aiDiagnose retries minimal payload on HTTP 400 for strict reasoning endpoints and supports non-stream JSON", async () => {
  const env = createCustomAiMockEnv({
    aiProvider: "openai-compatible",
    aiCustom: {
      baseUrl: "https://api.example.com",
      apiKey: "sk-o3",
      model: "o3",
    },
  });
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  const originalFetch = globalThis.fetch;
  const payloads: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    payloads.push(body);
    if (payloads.length === 1) {
      return new Response(JSON.stringify({ error: { message: "Unsupported parameter: temperature" } }), { status: 400 });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "路由器运行正常" } }],
        usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const res = await aiDiagnose(
      new Request("https://nav.403333.xyz/api/ai/diagnose", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `nav_session=${jwt}`,
        },
        body: JSON.stringify({ stream: false }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(payloads.length, 2);
    assert.equal("temperature" in payloads[0], true);
    assert.equal("temperature" in payloads[1], false);
    const out = (await res.json()) as { ok: boolean; provider: string; model: string; report: string; usage?: { totalTokens?: number } };
    assert.equal(out.ok, true);
    assert.equal(out.provider, "openai-compatible");
    assert.equal(out.model, "o3");
    assert.equal(out.report, "路由器运行正常");
    assert.equal(out.usage?.totalTokens, 60);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchCustomAiModels parses OpenAI /models catalog", async () => {
  const env = createCustomAiMockEnv({});
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ data: [{ id: "gpt-4.1" }, { id: "claude-sonnet-4" }, { id: "gpt-4.1" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  try {
    const res = await fetchCustomAiModels(
      new Request("https://nav.403333.xyz/api/ai/custom-models", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
        body: JSON.stringify({ baseUrl: "https://api.example.com", apiKey: "sk-1" }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; endpoint: string; models: { id: string }[] };
    assert.equal(body.ok, true);
    assert.equal(body.endpoint, "https://api.example.com/v1/models");
    assert.deepEqual(
      body.models.map((m) => m.id),
      ["claude-sonnet-4", "gpt-4.1"],
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("computeDirtyTabs detects changes to aiProvider and aiCustom", () => {
  const base = structuredClone(defaultConfig);
  const next = structuredClone(defaultConfig);
  assert.equal(computeDirtyTabs(next, base).has("ai"), false);

  next.monitor.aiProvider = "openai-compatible";
  assert.equal(computeDirtyTabs(next, base).has("ai"), true);

  next.monitor.aiProvider = "cloudflare";
  next.monitor.aiCustom = { baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-1", cfAigToken: "", model: "deepseek-chat" };
  assert.equal(computeDirtyTabs(next, base).has("ai"), true);

  const savedWithCustom = structuredClone(next);
  next.monitor.aiCustom = { ...savedWithCustom.monitor.aiCustom!, cfAigToken: "cf-aig-token-123" };
  assert.equal(computeDirtyTabs(next, savedWithCustom).has("ai"), true);
});

test("aiDiagnose supports Cloudflare AI Gateway BYOK mode with cf-aig-authorization and no authorization header", async () => {
  const env = createCustomAiMockEnv({
    aiProvider: "openai-compatible",
    aiCustom: {
      baseUrl: "https://gateway.ai.cloudflare.com/v1/acc123/mynav/compat",
      apiKey: "",
      cfAigToken: "Bearer cf-aig-secret",
      model: "google-ai-studio/gemini-2.5-pro",
    },
  });
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });

  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedHeaders: Record<string, string> = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers as Record<string, string>) || {};
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "BYOK 网关诊断完成" } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const res = await aiDiagnose(
      new Request("https://nav.403333.xyz/api/ai/diagnose", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
        body: JSON.stringify({ stream: false }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(capturedUrl, "https://gateway.ai.cloudflare.com/v1/acc123/mynav/compat/chat/completions");
    assert.equal(capturedHeaders["cf-aig-authorization"], "Bearer cf-aig-secret");
    assert.equal("authorization" in capturedHeaders, false);
    const out = (await res.json()) as { ok: boolean; model: string; report: string };
    assert.equal(out.ok, true);
    assert.equal(out.model, "google-ai-studio/gemini-2.5-pro");
    assert.equal(out.report, "BYOK 网关诊断完成");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchCustomAiModels falls back to chat completion ping when AI Gateway /compat /models returns 404", async () => {
  const env = createCustomAiMockEnv({
    aiProvider: "openai-compatible",
    aiCustom: {
      baseUrl: "https://gateway.ai.cloudflare.com/v1/acc123/mynav/compat",
      apiKey: "old-key-should-be-ignored-when-cleared",
      cfAigToken: "",
      model: "",
    },
  });
  const jwt = await signSession(env, { username: "admin", role: "admin", token_version: 1 });
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method: string; headers: Record<string, string> }[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || "GET";
    const headers = (init?.headers as Record<string, string>) || {};
    calls.push({ url, method, headers });
    if (url.endsWith("/models")) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "OK" } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const res = await fetchCustomAiModels(
      new Request("https://nav.403333.xyz/api/ai/custom-models", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `nav_session=${jwt}` },
        body: JSON.stringify({
          baseUrl: "https://gateway.ai.cloudflare.com/v1/acc123/mynav/compat",
          apiKey: "",
          cfAigToken: "cf-aig-byok",
          model: "openai/gpt-4.1",
        }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://gateway.ai.cloudflare.com/v1/acc123/mynav/compat/models");
    assert.equal(calls[1].url, "https://gateway.ai.cloudflare.com/v1/acc123/mynav/compat/chat/completions");
    assert.equal(calls[1].headers["cf-aig-authorization"], "Bearer cf-aig-byok");
    assert.equal("authorization" in calls[1].headers, false);
    const body = (await res.json()) as { ok: boolean; testedByPing?: boolean; models: { id: string }[] };
    assert.equal(body.ok, true);
    assert.equal(body.testedByPing, true);
    assert.deepEqual(body.models.map((m) => m.id), ["openai/gpt-4.1"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
