/* 设置中心纯逻辑校验与状态辅助函数（零 DOM 依赖，便于单元测试与 Cloudflare 静态打包） */
import type { NavConfig } from "../types";
import { resolveIconAppearance } from "./iconAppearance";

export type SettingsDirtyTab = "appearance" | "general" | "search" | "monitor" | "ai" | "account";

/** 校验自定义壁纸（允许空值、内置预设 ID、R2 图床相对路径或 http(s) 外链） */
export function validateCustomWallpaperUrl(
  raw: string | null | undefined,
  presetIds: readonly string[],
): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  if (presetIds.includes(s)) return null;
  if (!s.includes("..") && !s.includes("//") && /^\/api\/media\/[a-z0-9/_.-]+$/i.test(s)) return null;
  if (isValidHttpUrl(s)) return null;
  return "请输入以 http:// 或 https:// 开头的有效图片地址";
}

export interface ImportPreviewOk {
  ok: true;
  config: NavConfig;
  groupCount: number;
  serviceCount: number;
  widgetCount: number;
}

export interface ImportPreviewErr {
  ok: false;
  error: string;
}

export type ImportPreviewResult = ImportPreviewOk | ImportPreviewErr;

/** 校验是否为合法的 http:// 或 https:// URL */
export function isValidHttpUrl(raw: string): boolean {
  const s = raw.trim();
  if (!/^https?:\/\/\S+/i.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/** 校验搜索引擎 URL（须为 http(s):// 且包含 %s 占位符） */
export function validateSearchEngineUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "请输入搜索地址";
  if (!isValidHttpUrl(s)) return "需以 http:// 或 https:// 开头";
  if (!s.includes("%s")) return "需包含 %s 作为搜索词占位符";
  return null;
}

/** 整数安全钳制：清空或非数字时回退到 fallback 并限制在 [min, max] */
export function clampInt(value: number | string | null | undefined, min: number, max: number, fallback: number): number {
  if (value === null || value === undefined || value === "") {
    return Math.min(max, Math.max(min, Math.round(fallback)));
  }
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return Math.min(max, Math.max(min, Math.round(fallback)));
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** 校验管理员账号名称（2-32 位字母数字或 ._-） */
export function validateUsername(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "账号名称不能为空";
  if (s.length < 2 || s.length > 32) return "账号长度需为 2-32 位";
  if (!/^[A-Za-z0-9._-]+$/.test(s)) return "仅支持字母、数字及 . _ -";
  return null;
}

/** 校验新密码与确认密码（若留空表示不修改密码） */
export function validateNewPassword(pwNew: string, pwConfirm: string): { pwError: string | null; confirmError: string | null } {
  const pwError = pwNew && pwNew.length < 6 ? "新密码至少 6 位" : null;
  const confirmError = pwNew && pwConfirm && pwNew !== pwConfirm ? "两次输入的新密码不一致" : null;
  return { pwError, confirmError };
}

/** 校验并解析导入配置 JSON，返回结构摘要 */
export function parseImportConfigJson(text: string): ImportPreviewResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: "请粘贴 JSON 文本或选择备份文件" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "JSON 语法格式有误，请检查引号或逗号" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "配置根节点必须是 JSON 对象" };
  }
  const obj = parsed as Partial<NavConfig>;
  if (!obj.site || typeof obj.site !== "object") {
    return { ok: false, error: "缺少 site 站点配置字段" };
  }
  if (!Array.isArray(obj.groups)) {
    return { ok: false, error: "缺少 groups 分组数组字段" };
  }
  const groupCount = obj.groups.length;
  const serviceCount = obj.groups.reduce((sum, g) => sum + (Array.isArray(g?.services) ? g.services.length : 0), 0);
  const widgetCount = Array.isArray(obj.widgets) ? obj.widgets.length : 0;
  return {
    ok: true,
    config: obj as NavConfig,
    groupCount,
    serviceCount,
    widgetCount,
  };
}

/** 计算哪些配置标签页存在未保存修改 */
export function computeDirtyTabs(draft: NavConfig, saved: NavConfig): Set<SettingsDirtyTab> {
  const dirty = new Set<SettingsDirtyTab>();
  const visualSite = (s: NavConfig["site"]) => ({
    wallpaper: s.wallpaper ?? null,
    accent: s.accent ?? null,
    theme: s.theme,
    iconAppearance: resolveIconAppearance(s),
  });
  if (JSON.stringify(visualSite(draft.site)) !== JSON.stringify(visualSite(saved.site))) {
    dirty.add("appearance");
  }
  const generalSite = (s: NavConfig["site"]) => ({
    title: s.title,
    weather: s.weather,
    frequentBar: s.frequentBar,
    network: {
      autoDetect: s.network?.autoDetect ?? true,
      probeUrl: (s.network?.probeUrl || "").trim(),
    },
  });
  if (JSON.stringify(generalSite(draft.site)) !== JSON.stringify(generalSite(saved.site))) {
    dirty.add("general");
  }
  if (JSON.stringify(draft.search) !== JSON.stringify(saved.search)) {
    dirty.add("search");
  }
  const monBase = (m: NavConfig["monitor"]) => ({
    thresholds: {
      cpu: m.thresholds.cpu,
      mem: m.thresholds.mem,
      disk: m.thresholds.disk,
      temp: m.thresholds.temp,
      conn: m.thresholds.conn,
    },
    staleAlert: m.staleAlert,
  });
  if (JSON.stringify(monBase(draft.monitor)) !== JSON.stringify(monBase(saved.monitor))) {
    dirty.add("monitor");
  }
  const aiBase = (m: NavConfig["monitor"]) => ({
    aiProvider: m.aiProvider || "openai-compatible",
    aiModel: m.aiModel || "",
    aiReasoningEffort: m.aiReasoningEffort || "high",
    aiPrompt: (m.aiPrompt || "").trim(),
    aiDefaultPromptId: (m.aiDefaultPromptId || "").trim(),
    aiPrompts: Array.isArray(m.aiPrompts)
      ? m.aiPrompts.map((p) => ({ id: p.id, name: p.name.trim(), content: p.content.trim() }))
      : [],
    aiCustom: {
      baseUrl: (m.aiCustom?.baseUrl || "").trim(),
      apiKey: (m.aiCustom?.apiKey || "").trim(),
      model: (m.aiCustom?.model || "").trim(),
      appendV1: m.aiCustom?.appendV1 !== false,
    },
  });
  if (JSON.stringify(aiBase(draft.monitor)) !== JSON.stringify(aiBase(saved.monitor))) {
    dirty.add("ai");
  }
  if (Boolean(draft.privacy?.publicNav) !== Boolean(saved.privacy?.publicNav)) {
    dirty.add("account");
  }
  return dirty;
}
