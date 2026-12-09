/* Cloudflare Turnstile 人机验证工具：仅在配置 TURNSTILE_SECRET 时启用服务端校验 */
import type { Env } from "./_shared";

export const TURNSTILE_ACTION_LOGIN = "login";
export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

interface SiteverifyResponse {
  success?: boolean;
  action?: string;
  hostname?: string;
  "error-codes"?: string[];
}

export function isTurnstileEnabled(env: Env): boolean {
  return Boolean(env.TURNSTILE_SECRET?.trim());
}

export function getPublicTurnstileSiteKey(env: Env): string | null {
  const secret = env.TURNSTILE_SECRET?.trim();
  const siteKey = env.TURNSTILE_SITE_KEY?.trim();
  if (!secret || !siteKey) return null;
  return siteKey;
}

export function parseExpectedHostnames(raw?: string): Set<string> {
  return new Set(
    String(raw || "")
      .split(",")
      .map((hostname) => hostname.trim().toLowerCase())
      .filter(Boolean),
  );
}

export async function verifyTurnstileToken(
  env: Env,
  req: Request,
  token: unknown,
  expectedAction = TURNSTILE_ACTION_LOGIN,
): Promise<{ ok: boolean; error?: string }> {
  const secret = env.TURNSTILE_SECRET?.trim() || "";
  const expectedHostnames = parseExpectedHostnames(env.TURNSTILE_HOSTNAMES);
  if (!secret || expectedHostnames.size === 0) {
    return { ok: false, error: "人机验证配置未完成" };
  }

  const trimmed = typeof token === "string" ? token.trim() : "";
  if (!trimmed || token !== String(token) || trimmed.length > 2048) {
    return { ok: false, error: "请先完成人机验证" };
  }

  const clientIp = (req.headers.get("cf-connecting-ip") || "").trim();
  const params = new URLSearchParams({
    secret,
    response: trimmed,
  });
  if (clientIp) params.set("remoteip", clientIp);

  let result: SiteverifyResponse;
  try {
    const res = await fetch(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: params,
    });
    if (!res.ok) {
      return { ok: false, error: "人机验证服务校验失败，请稍后重试" };
    }
    result = (await res.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, error: "人机验证服务校验失败，请稍后重试" };
  }

  const hostname = typeof result?.hostname === "string" ? result.hostname.trim().toLowerCase() : "";
  if (
    !result ||
    result.success !== true ||
    result.action !== expectedAction ||
    !hostname ||
    !expectedHostnames.has(hostname)
  ) {
    return { ok: false, error: "人机验证未通过，请重新验证" };
  }

  return { ok: true };
}
