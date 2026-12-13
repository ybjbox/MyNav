/* AI 日志诊断弹窗（Cloudflare Workers AI）：自动读取采集器上报的 OpenWrt / OpenClash / NAS 日志进行分析 */
import { useEffect, useRef, useState } from "react";
import { Button, Input, Segmented, Select } from "antd";
import { api } from "../api/client";
import { AI_FALLBACK_MODELS, formatAiModelOption, resolveActiveModelId, type AiModelInfo, type AiUsageInfo } from "../lib/aiModels";
import { cloneConfig } from "../lib/defaultConfig";
import { fbClass, useActionFeedback } from "../lib/useActionFeedback";
import { useStore } from "../state/store";
import { AiMarkdown } from "./AiMarkdown";
import { IconSparkles, IconX } from "./icons";

export interface AiPromptPreset {
  id: string;
  name: string;
  content: string;
}

const DEFAULT_AI_PROMPTS: AiPromptPreset[] = [
  { id: "preset-net", name: "排查断网/丢包", content: "重点排查近期路由器是否有断网、丢包、WAN 重连或 DNS 解析异常，忽略常规例行日志。" },
  { id: "preset-clash", name: "分析 OpenClash 节点", content: "重点分析 OpenClash 日志，检查节点频繁切换、高延迟超时、Fake-IP 或规则报错并给出优化建议。" },
  { id: "preset-nas", name: "检查 NAS 状态", content: "重点检查飞牛 NAS 日志与监控指标，关注磁盘占用、温度、内存压力和服务异常告警。" },
  { id: "preset-health", name: "综合健康体检", content: "结合近 24 小时所有日志与监控数据，按严重程度排序给出整体健康评估与精简优化建议。" },
];

function resolveInitialPresets(monitor?: { aiPrompts?: AiPromptPreset[]; aiPrompt?: string }): AiPromptPreset[] {
  if (Array.isArray(monitor?.aiPrompts)) {
    return monitor.aiPrompts
      .filter((x) => x && typeof x.id === "string" && typeof x.name === "string" && typeof x.content === "string")
      .map((x) => ({ id: x.id, name: x.name, content: x.content }));
  }
  const legacy = (monitor?.aiPrompt || "").trim();
  if (legacy) {
    return [{ id: "preset-custom-1", name: "自定义条件", content: legacy }, ...DEFAULT_AI_PROMPTS];
  }
  return DEFAULT_AI_PROMPTS.map((x) => ({ ...x }));
}

export function AiDiagnoseModal(props: { open: boolean; onClose: () => void }) {
  const { config, saveConfig, toast, lastAiReport: report, setLastAiReport: setReport } = useStore();
  const fb = useActionFeedback();
  const isCustomProvider = config.monitor?.aiProvider !== "cloudflare";
  const configuredCustomModel = (config.monitor?.aiCustom?.model || "").trim();
  const [models, setModels] = useState<AiModelInfo[]>(AI_FALLBACK_MODELS);
  const [customModels, setCustomModels] = useState<{ id: string; name: string }[]>([]);
  const [model, setModel] = useState<string>(() =>
    isCustomProvider ? configuredCustomModel : resolveActiveModelId(config.monitor?.aiModel),
  );
  const [effort, setEffort] = useState<"low" | "medium" | "high">(() => config.monitor?.aiReasoningEffort || "high");
  const [usage, setUsage] = useState<AiUsageInfo | null>(null);
  const [usageBusy, setUsageBusy] = useState(false);
  const [question, setQuestion] = useState("");
  const [presets, setPresets] = useState<AiPromptPreset[]>(() => resolveInitialPresets(config.monitor));
  const [defaultPresetId, setDefaultPresetId] = useState<string>(() => (config.monitor?.aiDefaultPromptId || "").trim());
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() => (config.monitor?.aiDefaultPromptId || "").trim());
  const [promptMgrOpen, setPromptMgrOpen] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editContent, setEditContent] = useState("");
  const [promptSaving, setPromptSaving] = useState(false);
  const [meta, setMeta] = useState<{
    available: boolean;
    aiBound: boolean;
    meta: {
      updated_at: number;
      oldest_at?: number;
      retentionHours?: number;
      retentionDays?: number;
      source: string;
      counts: { openwrt: number; openclash: number; nas: number };
      counts7d?: { openwrt: number; openclash: number; nas: number };
    } | null;
  } | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsBusy, setLogsBusy] = useState(false);
  const [onlyWarnLogs, setOnlyWarnLogs] = useState(false);
  const [logDays, setLogDays] = useState<1 | 3 | 7>(1);
  const [logTab, setLogTab] = useState<"openwrt" | "openclash" | "nas">("openwrt");
  const [logCache, setLogCache] = useState<{
    updatedAt: number;
    byKey: Record<string, string[]>;
  }>({ updatedAt: 0, byKey: {} });
  const [busy, setBusy] = useState(false);
  const [stageMsg, setStageMsg] = useState("");
  const [reasoningChars, setReasoningChars] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const abortRef = useRef<AbortController | null>(null);


  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [props.open]);

  useEffect(() => {
    if (!props.open) return;
    setModel(isCustomProvider ? configuredCustomModel : resolveActiveModelId(config.monitor?.aiModel));
    setEffort(config.monitor?.aiReasoningEffort || "high");
    const nextList = resolveInitialPresets(config.monitor);
    const nextDefId = (config.monitor?.aiDefaultPromptId || "").trim();
    setPresets(nextList);
    setDefaultPresetId(nextDefId);
    setSelectedPresetId((prev) => (prev && nextList.some((p) => p.id === prev) ? prev : nextDefId));
    // 打开弹窗只拉轻量统计元信息；原始日志文本仅在点击「查看上报日志」时按需加载
    api.aiLogs(false)
      .then((res) => setMeta({ available: res.available, aiBound: res.aiBound, meta: res.meta }))
      .catch(() => setMeta(null));
    if (isCustomProvider) {
      setUsage(null);
      api.aiCustomModels()
        .then((res) => {
          const list = res.models || [];
          if (configuredCustomModel && !list.some((m) => m.id === configuredCustomModel)) {
            setCustomModels([{ id: configuredCustomModel, name: configuredCustomModel }, ...list]);
          } else {
            setCustomModels(list);
          }
        })
        .catch(() => {
          setCustomModels(configuredCustomModel ? [{ id: configuredCustomModel, name: configuredCustomModel }] : []);
        });
    } else {
      api.aiModels()
        .then((res) => {
          if (res.models?.length) setModels(res.models);
        })
        .catch(() => { /* 回退内置模型列表 */ });
      api.aiUsage(false)
        .then(setUsage)
        .catch(() => setUsage(null));
    }
  }, [props.open, isCustomProvider, configuredCustomModel, config.monitor?.aiModel, config.monitor?.aiReasoningEffort, config.monitor?.aiPrompt, config.monitor?.aiPrompts, config.monitor?.aiDefaultPromptId]);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Math.round((Date.now() - t0) / 100) / 10);
    }, 200);
    return () => window.clearInterval(id);
  }, [busy]);

  useEffect(() => {
    return () => { abortRef.current?.abort(); };
  }, []);

  if (!props.open) return null;

  const refreshUsage = async (manual = false) => {
    setUsageBusy(true);
    try {
      setUsage(await api.aiUsage(true));
      if (manual) fb.ok("ai-usage", "✓ 已更新");
    } catch {
      if (manual) fb.err("ai-usage", "✕ 刷新失败");
    } finally {
      setUsageBusy(false);
    }
  };

  const logCacheKey = (kind: "openwrt" | "openclash" | "nas", days: 1 | 3 | 7, onlyWarn: boolean) =>
    `${kind}:${days}:${onlyWarn ? "w" : "a"}`;

  const fetchLogsDetail = async (
    kind: "openwrt" | "openclash" | "nas",
    days: 1 | 3 | 7,
    onlyWarn: boolean,
    force = false,
  ) => {
    const key = logCacheKey(kind, days, onlyWarn);
    if (!force && meta?.meta && logCache.updatedAt === meta.meta.updated_at && logCache.byKey[key]) return;
    setLogsBusy(true);
    try {
      const res = await api.aiLogs({ detail: true, kind, days, onlyWarn, limit: 600 });
      setMeta({ available: res.available, aiBound: res.aiBound, meta: res.meta });
      const lines =
        kind === "openwrt"
          ? (res.logs?.openwrt ?? [])
          : kind === "openclash"
            ? (res.logs?.openclash ?? [])
            : (res.logs?.nas ?? []);
      setLogCache((prev) => {
        const nextUpdated = res.meta?.updated_at ?? prev.updatedAt;
        const base = prev.updatedAt === nextUpdated ? prev.byKey : {};
        return { updatedAt: nextUpdated, byKey: { ...base, [key]: lines } };
      });
      if (force) fb.ok("refresh-logs", "✓ 已刷新");
    } catch (e) {
      if (force) fb.err("refresh-logs", "✕ 刷新失败");
      else toast((e as Error).message, true);
    } finally {
      setLogsBusy(false);
    }
  };

  const toggleLogsViewer = () => {
    const next = !logsOpen;
    setLogsOpen(next);
    if (next) void fetchLogsDetail(logTab, logDays, onlyWarnLogs, false);
  };

  const switchLogTab = (nextTab: "openwrt" | "openclash" | "nas") => {
    setLogTab(nextTab);
    if (logsOpen) void fetchLogsDetail(nextTab, logDays, onlyWarnLogs, false);
  };

  const switchLogDays = (nextDays: 1 | 3 | 7) => {
    setLogDays(nextDays);
    if (logsOpen) void fetchLogsDetail(logTab, nextDays, onlyWarnLogs, false);
  };

  const toggleWarnFilter = () => {
    const nextWarn = !onlyWarnLogs;
    setOnlyWarnLogs(nextWarn);
    if (logsOpen) void fetchLogsDetail(logTab, logDays, nextWarn, false);
  };

  const stopRun = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setStageMsg("");
  };

  const run = async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setStageMsg("正在连接分析接口…");
    setReasoningChars(0);
    let activeModel = model;
    let gotDelta = false;
    setReport({ text: "", model: activeModel, analyzedAt: Date.now() });
    try {
      await api.aiDiagnoseStream(
        {
          model,
          reasoningEffort: effort,
          question: question.trim() || undefined,
          customPrompt: (presets.find((p) => p.id === selectedPresetId)?.content || "").trim(),
        },
        {
          onStage: (_stage, message, m) => {
            if (m) activeModel = m;
            if (message) setStageMsg(message);
          },
          onReasoning: (delta) => {
            setReasoningChars((n) => n + delta.length);
            setStageMsg("AI 正在推理日志线索…");
          },
          onDelta: (chunk) => {
            gotDelta = true;
            setStageMsg("正在生成诊断报告…");
            setReport((prev) => ({
              text: (prev?.text || "") + chunk,
              model: activeModel,
              analyzedAt: Date.now(),
              usage: prev?.usage,
            }));
          },
          onDone: (info) => {
            setReport((prev) => ({
              text: prev?.text || "",
              model: info.model || activeModel,
              analyzedAt: info.analyzedAt,
              usage: info.usage,
            }));
            if (!isCustomProvider) void refreshUsage();
          },
        },
        ac.signal,
      );
      if (!gotDelta) setReport(null);
    } catch (e) {
      if (!gotDelta) setReport(null);
      if ((e as Error).name !== "AbortError") {
        toast((e as Error).message, true);
      }
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  };

  const persistPresets = async (nextList: AiPromptPreset[], nextDefId: string, silentMsg?: string) => {
    setPromptSaving(true);
    try {
      const cleaned = nextList.map((p) => ({
        id: p.id,
        name: p.name.trim().slice(0, 24),
        content: p.content.trim().slice(0, 1500),
      })).filter((p) => p.name && p.content);
      const validDefId = cleaned.some((p) => p.id === nextDefId) ? nextDefId : "";
      const defContent = cleaned.find((p) => p.id === validDefId)?.content || "";
      const next = cloneConfig(config);
      next.monitor = {
        ...next.monitor,
        aiPrompts: cleaned,
        aiDefaultPromptId: validDefId,
        aiPrompt: defContent,
      };
      await saveConfig(next);
      setPresets(cleaned);
      setDefaultPresetId(validDefId);
      if (selectedPresetId && !cleaned.some((p) => p.id === selectedPresetId)) {
        setSelectedPresetId(validDefId);
      }
      if (silentMsg) toast(silentMsg);
    } catch (e) {
      toast(`保存失败：${(e as Error).message}`, true);
    } finally {
      setPromptSaving(false);
    }
  };

  const startCreatePreset = () => {
    setEditingPresetId("__new__");
    setEditName("");
    setEditContent("");
  };

  const startEditPreset = (p: AiPromptPreset) => {
    setEditingPresetId(p.id);
    setEditName(p.name);
    setEditContent(p.content);
  };

  const commitPresetEdit = async () => {
    const name = editName.trim().slice(0, 24);
    const content = editContent.trim().slice(0, 1500);
    if (!name) { toast("请填写提示词标签名称", true); return; }
    if (!content) { toast("请填写提示词内容", true); return; }
    if (editingPresetId === "__new__") {
      const id = `preset-${Date.now().toString(36)}`;
      const nextList = [...presets, { id, name, content }];
      await persistPresets(nextList, defaultPresetId);
      setSelectedPresetId(id);
    } else if (editingPresetId) {
      const nextList = presets.map((p) => (p.id === editingPresetId ? { ...p, name, content } : p));
      await persistPresets(nextList, defaultPresetId);
    }
    setEditingPresetId(null);
    setEditName("");
    setEditContent("");
  };

  const movePreset = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= presets.length) return;
    const nextList = [...presets];
    const [item] = nextList.splice(idx, 1);
    nextList.splice(target, 0, item);
    await persistPresets(nextList, defaultPresetId);
  };

  const deletePreset = async (id: string) => {
    const nextList = presets.filter((p) => p.id !== id);
    const nextDef = defaultPresetId === id ? "" : defaultPresetId;
    if (editingPresetId === id) setEditingPresetId(null);
    await persistPresets(nextList, nextDef);
  };

  const toggleDefaultPreset = async (id: string) => {
    const nextDef = defaultPresetId === id ? "" : id;
    await persistPresets(presets, nextDef);
    if (nextDef) setSelectedPresetId(nextDef);
  };

  const selectedPreset = presets.find((p) => p.id === selectedPresetId) || null;

  const copyReport = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.text);
      fb.ok("copy-report", "✓ 已复制");
    } catch {
      fb.err("copy-report", "✕ 复制失败");
    }
  };

  const counts = meta?.meta?.counts;
  const counts7d = meta?.meta?.counts7d;
  const hasAutoLogs = !!(
    (counts && (counts.openwrt > 0 || counts.openclash > 0 || counts.nas > 0)) ||
    (counts7d && (counts7d.openwrt > 0 || counts7d.openclash > 0 || counts7d.nas > 0))
  );
  const activeKey = logCacheKey(logTab, logDays, onlyWarnLogs);
  const activeLogLines = logCache.byKey[activeKey];

  return (
    <div
      className="overlay show"
      role="dialog"
      aria-modal="true"
      aria-label="AI 日志诊断"
      onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}
    >
      <div className="modal" style={{ width: "min(760px, 95vw)", maxHeight: "88vh", display: "flex", flexDirection: "column" }}>
        <div className="modal-head">
          <span className="brand" style={{ gap: 8 }}>
            <span className="mark"><IconSparkles size={15} /></span>
            AI 日志诊断
          </span>
          <button type="button" className="iconbtn close" aria-label="关闭" onClick={props.onClose}>
            <IconX size={15} />
          </button>
        </div>

        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 12, overflowY: "auto", paddingRight: 2 }}>
          <div className="ai-toolbar-row">
            <span className="ai-toolbar-title" style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>当前引擎</span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  padding: "1px 7px",
                  borderRadius: 999,
                  background: "rgba(50, 97, 227, 0.12)",
                  color: "#3261e3",
                }}
              >
                {isCustomProvider ? "自定义 API" : "Workers AI"}
              </span>
              <Button
                size="small"
                type="link"
                style={{ paddingInline: 4, height: "auto", fontSize: 12 }}
                onClick={() => window.dispatchEvent(new CustomEvent("nav:open-settings", { detail: { tab: "ai" } }))}
              >
                配置
              </Button>
              <Button
                size="small"
                type={promptMgrOpen ? "primary" : "default"}
                style={{ fontSize: 11.5, height: 22, paddingInline: 8 }}
                onClick={() => {
                  setPromptMgrOpen((v) => !v);
                  setEditingPresetId(null);
                }}
              >
                {promptMgrOpen ? "收起提示词管理" : "管理提示词"}
              </Button>
            </span>
            <div className="ai-toolbar-controls">
              {isCustomProvider ? (
                <>
                  <Select
                    className="ai-model-select"
                    value={model || undefined}
                    onChange={setModel}
                    placeholder="请先配置自定义模型"
                    options={(customModels.length > 0 ? customModels : configuredCustomModel ? [{ id: configuredCustomModel, name: configuredCustomModel }] : []).map((m) => ({
                      label: m.id,
                      value: m.id,
                    }))}
                    size="small"
                    showSearch
                    optionFilterProp="label"
                    aria-label="选择自定义 AI 模型"
                  />
                  {!configuredCustomModel && customModels.length === 0 && (
                    <Button
                      size="small"
                      type="link"
                      style={{ paddingInline: 4 }}
                      onClick={() => window.dispatchEvent(new CustomEvent("nav:open-settings", { detail: { tab: "ai" } }))}
                    >
                      前往设置
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Select
                    className="ai-model-select"
                    value={model}
                    onChange={setModel}
                    options={models.map(formatAiModelOption)}
                    size="small"
                    showSearch
                    optionFilterProp="label"
                    aria-label="选择 AI 模型"
                  />
                  <Segmented
                    size="small"
                    value={effort}
                    onChange={(v) => setEffort(v as "low" | "medium" | "high")}
                    options={[
                      { label: "思考:高", value: "high" },
                      { label: "中", value: "medium" },
                      { label: "低", value: "low" },
                    ]}
                  />
                </>
              )}
            </div>
          </div>

          {!isCustomProvider && usage?.available && typeof usage.todayNeurons === "number" && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "8px 12px",
                borderRadius: 10,
                background: "var(--panel-soft, rgba(127, 127, 127, 0.08))",
                border: "1px solid var(--panel-border, rgba(127, 127, 127, 0.16))",
                fontSize: 12,
                color: "var(--panel-muted)",
                flexWrap: "wrap",
              }}
            >
              <span>
                今日免费额度已用 <strong style={{ color: "var(--panel-fg)" }}>{usage.todayNeurons}</strong> / {usage.dailyFreeLimit || 10000}
                （{Math.min(100, Math.round((usage.todayNeurons / (usage.dailyFreeLimit || 10000)) * 1000) / 10)}% · {usage.requests || 0} 次请求）
              </span>
              <Button size="small" className={fbClass(fb.get("ai-usage"))} loading={usageBusy} onClick={() => void refreshUsage(true)}>
                {fb.get("ai-usage")?.text || "刷新额度"}
              </Button>
            </div>
          )}

          <div style={{ padding: "12px 14px", borderRadius: 12, background: "var(--panel-soft, rgba(127, 127, 127, 0.08))", border: "1px solid var(--panel-border, rgba(127, 127, 127, 0.16))", fontSize: 12.5, color: "var(--panel-muted)" }}>
            {hasAutoLogs && meta?.meta ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <div style={{ fontWeight: 600, color: "var(--panel-fg)" }}>
                      日志已就绪 · 更新于 {new Date(meta.meta.updated_at).toLocaleTimeString()}（留存 {meta.meta.retentionDays || 7} 天，默认分析近 24h）
                    </div>
                    <div>
                      近 24h：OpenWrt {meta.meta.counts.openwrt} 行 · OpenClash {meta.meta.counts.openclash} 行 · NAS {meta.meta.counts.nas} 行
                    </div>
                  </div>
                  <Button size="small" onClick={toggleLogsViewer}>
                    {logsOpen ? "收起日志" : "查看日志"}
                  </Button>
                </div>
                {logsOpen && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 6, borderTop: "1px dashed var(--panel-border, rgba(127, 127, 127, 0.2))" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                      <Segmented
                        size="small"
                        value={logTab}
                        onChange={(v) => switchLogTab(v as "openwrt" | "openclash" | "nas")}
                        options={[
                          { label: `OpenWrt (${meta.meta.counts.openwrt})`, value: "openwrt" },
                          { label: `OpenClash (${meta.meta.counts.openclash})`, value: "openclash" },
                          { label: `NAS (${meta.meta.counts.nas})`, value: "nas" },
                        ]}
                      />
                      <Segmented
                        size="small"
                        value={logDays}
                        onChange={(v) => switchLogDays(v as 1 | 3 | 7)}
                        options={[
                          { label: "近 1 天", value: 1 },
                          { label: "近 3 天", value: 3 },
                          { label: "近 7 天", value: 7 },
                        ]}
                      />
                      <div style={{ display: "flex", gap: 6 }}>
                        <Button
                          size="small"
                          type={onlyWarnLogs ? "primary" : "default"}
                          onClick={toggleWarnFilter}
                        >
                          {onlyWarnLogs ? "只看异常中" : "过滤异常"}
                        </Button>
                        <Button size="small" className={fbClass(fb.get("refresh-logs"))} loading={logsBusy} onClick={() => void fetchLogsDetail(logTab, logDays, onlyWarnLogs, true)}>
                          {fb.get("refresh-logs")?.text || "刷新"}
                        </Button>
                      </div>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        maxHeight: 220,
                        overflow: "auto",
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: "#0f172a",
                        color: "#e2e8f0",
                        fontSize: 11.5,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                      }}
                    >
                      {logsBusy && !activeLogLines
                        ? "按需加载该时段日志中…"
                        : activeLogLines && activeLogLines.length > 0
                          ? activeLogLines.join("\n")
                          : onlyWarnLogs
                            ? `近 ${logDays} 天内未匹配到 warn/err/timeout 等异常日志`
                            : logTab === "nas"
                              ? "暂无 NAS 日志（如需采集请在路由器 LuCI → NAV 采集器 → 飞牛 NAS 开启「采集 NAS 系统日志」）"
                              : `近 ${logDays} 天暂无该类日志`}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <div>
                  暂无采集器自动上报的日志（需在路由器插件 <code>nav-collector</code> 开启并等待推送）。
                  <br />
                  直接点下方「开始诊断」仍可结合当前设备监控与告警分析。
                </div>
                <Button
                  size="small"
                  onClick={() => window.dispatchEvent(new CustomEvent("nav:open-settings", { detail: { tab: "monitor" } }))}
                >
                  查看接入配置
                </Button>
              </div>
            )}
          </div>

          {promptMgrOpen && (
            <div
              style={{
                padding: "12px 14px",
                borderRadius: 12,
                background: "var(--panel-soft, rgba(127, 127, 127, 0.08))",
                border: "1px solid var(--panel-border, rgba(127, 127, 127, 0.16))",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "var(--panel-fg)" }}>自定义诊断提示词</div>
                  <div style={{ fontSize: 11.5, color: "var(--panel-muted)" }}>
                    可自定义标签名称、调整排序或设为默认（默认项同步生效于桌面小组件一键诊断）
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <Button
                    size="small"
                    disabled={promptSaving}
                    onClick={() => void persistPresets(DEFAULT_AI_PROMPTS.map((x) => ({ ...x })), "")}
                  >
                    恢复预设
                  </Button>
                  <Button size="small" type="primary" disabled={promptSaving} onClick={startCreatePreset}>
                    + 新增提示词
                  </Button>
                </div>
              </div>

              {editingPresetId && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--panel-bg, rgba(127, 127, 127, 0.06))",
                    border: "1px solid var(--panel-border, rgba(127, 127, 127, 0.2))",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <Input
                    size="small"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={24}
                    placeholder="标签名称（如：排查断网/丢包、OpenClash 专项）"
                    aria-label="提示词标签名称"
                  />
                  <Input.TextArea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    autoSize={{ minRows: 3, maxRows: 5 }}
                    maxLength={1500}
                    showCount
                    placeholder="输入预设诊断条件，例如：忽略常规例行日志；重点关注 OpenClash 延迟 >200ms 与 NAS 磁盘占用…"
                  />
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                    <Button size="small" disabled={promptSaving} onClick={() => setEditingPresetId(null)}>
                      取消
                    </Button>
                    <Button size="small" type="primary" loading={promptSaving} onClick={() => void commitPresetEdit()}>
                      保存
                    </Button>
                  </div>
                </div>
              )}

              {presets.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
                  {presets.map((p, idx) => {
                    const isDef = defaultPresetId === p.id;
                    return (
                      <div
                        key={p.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          padding: "7px 10px",
                          borderRadius: 10,
                          background: "var(--panel-bg, rgba(127, 127, 127, 0.06))",
                          border: "1px solid var(--panel-border, rgba(127, 127, 127, 0.14))",
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--panel-fg)" }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                            {isDef && (
                              <span
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 500,
                                  padding: "0 6px",
                                  borderRadius: 999,
                                  background: "rgba(50, 97, 227, 0.14)",
                                  color: "#3261e3",
                                  flexShrink: 0,
                                }}
                              >
                                默认
                              </span>
                            )}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              color: "var(--panel-muted)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              marginTop: 2,
                            }}
                          >
                            {p.content}
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                          <Button
                            size="small"
                            disabled={promptSaving || idx === 0}
                            title="上移"
                            aria-label={`上移 ${p.name}`}
                            onClick={() => void movePreset(idx, -1)}
                            style={{ paddingInline: 6 }}
                          >
                            ↑
                          </Button>
                          <Button
                            size="small"
                            disabled={promptSaving || idx === presets.length - 1}
                            title="下移"
                            aria-label={`下移 ${p.name}`}
                            onClick={() => void movePreset(idx, 1)}
                            style={{ paddingInline: 6 }}
                          >
                            ↓
                          </Button>
                          <Button
                            size="small"
                            type={isDef ? "primary" : "default"}
                            ghost={isDef}
                            disabled={promptSaving}
                            onClick={() => void toggleDefaultPreset(p.id)}
                          >
                            {isDef ? "已默认" : "设为默认"}
                          </Button>
                          <Button size="small" disabled={promptSaving} onClick={() => startEditPreset(p)}>
                            编辑
                          </Button>
                          <Button size="small" danger disabled={promptSaving} onClick={() => void deletePreset(p.id)}>
                            删除
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "var(--panel-muted)", padding: "4px 2px" }}>
                  暂无自定义提示词，点击右上角「+ 新增提示词」添加。
                </div>
              )}
            </div>
          )}

          {presets.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                {presets.map((p) => {
                  const active = selectedPresetId === p.id;
                  const isDef = defaultPresetId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={busy}
                      title={p.content}
                      onClick={() => setSelectedPresetId(active ? "" : p.id)}
                      style={{
                        padding: "3px 10px",
                        borderRadius: 999,
                        fontSize: 12,
                        cursor: busy ? "not-allowed" : "pointer",
                        border: active
                          ? "1px solid var(--accent, #3261e3)"
                          : "1px solid var(--panel-border, rgba(127, 127, 127, 0.22))",
                        background: active ? "rgba(50, 97, 227, 0.14)" : "var(--panel-soft, rgba(127, 127, 127, 0.08))",
                        color: active ? "var(--accent, #3261e3)" : "var(--panel-muted)",
                        fontWeight: active ? 600 : 400,
                        transition: "all 0.15s ease",
                      }}
                    >
                      {p.name}{isDef ? " · 默认" : ""}
                    </button>
                  );
                })}
              </div>
              {selectedPreset && (
                <div style={{ fontSize: 11.5, color: "var(--panel-muted)", lineHeight: 1.45 }}>
                  当前诊断条件（{selectedPreset.name}）：{selectedPreset.content}
                </div>
              )}
            </div>
          )}

          <div className="ai-ask-row">
            <Input
              className="ai-ask-input"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !busy) void run(); }}
              placeholder="补充问题（可选），例如：为什么最近 DNS 解析变慢或节点频繁切换？"
            />
            <div className="ai-ask-actions">
              <Button type="primary" loading={busy} onClick={() => void run()}>
                {busy ? `分析中 ${elapsedSec.toFixed(1)}s` : report?.text ? "重新诊断" : "开始诊断"}
              </Button>
              {busy && (
                <Button onClick={stopRun}>停止</Button>
              )}
            </div>
          </div>

          {busy && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 12px",
                borderRadius: 10,
                background: "rgba(16, 185, 129, 0.1)",
                border: "1px solid rgba(16, 185, 129, 0.24)",
                fontSize: 12.5,
                color: "var(--panel-fg)",
                flexWrap: "wrap",
              }}
            >
              <span>
                <strong>实时进度：</strong>{stageMsg || "准备中…"}
                {reasoningChars > 0 && !report?.text ? `（已思考 ${reasoningChars} 字）` : ""}
              </span>
              <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>{elapsedSec.toFixed(1)}s</span>
            </div>
          )}

          {report && report.text.trim().length > 0 && (
            <div style={{ padding: "14px 16px", borderRadius: 14, background: "var(--panel-soft, rgba(127, 127, 127, 0.08))", border: "1px solid var(--panel-border, rgba(127, 127, 127, 0.16))" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, fontSize: 11.5, color: "var(--panel-muted)", flexWrap: "wrap", gap: 6 }}>
                <span>
                  模型：{report.model || "默认模型"} · {busy ? "生成中…" : new Date(report.analyzedAt).toLocaleTimeString()}
                  {report.usage?.totalTokens ? ` · ${report.usage.promptTokens ?? 0}入/${report.usage.completionTokens ?? 0}出 tokens` : ""}
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  <Button size="small" className={fbClass(fb.get("copy-report"))} onClick={() => void copyReport()}>{fb.get("copy-report")?.text || "复制报告"}</Button>
                  {!busy && <Button size="small" onClick={() => setReport(null)}>清空</Button>}
                </div>
              </div>
              <AiMarkdown content={report.text} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
