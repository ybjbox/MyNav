/* AI 日志诊断桌面小组件：展示上报日志状态、直接一键 Workers AI 诊断或展开完整诊断面板 */
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { IconSparkles } from "../components/icons";
import { Tip } from "../components/Tip";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { useStore } from "../state/store";
import type { WidgetProps } from "./registry";

export function WidgetAiDiagnose(props: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const { authed, config, snapshot, toast, lastAiReport, setLastAiReport } = useStore();
  const [logMeta, setLogMeta] = useState<{
    available: boolean;
    meta: { updated_at: number; source: string; counts: { openwrt: number; openclash: number; nas: number } } | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [stageHint, setStageHint] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const report = lastAiReport?.text ?? null;
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => { abortRef.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => setElapsedSec(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => window.clearInterval(id);
  }, [busy]);

  useEffect(() => {
    if (!authed) {
      setLogMeta(null);
      return;
    }
    let cancelled = false;
    api.aiLogs(false)
      .then((res) => {
        if (!cancelled) setLogMeta({ available: res.available, meta: res.meta });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [authed, snapshot?.ts]);

  const openModal = () => {
    window.dispatchEvent(new CustomEvent("nav:open-ai"));
  };

  const stopDiagnose = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setStageHint("");
  };

  const runQuickDiagnose = async () => {
    if (!authed) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setStageHint("连接 AI 中…");
    let activeModel =
      config.monitor?.aiProvider !== "cloudflare"
        ? (config.monitor?.aiCustom?.model || "")
        : (config.monitor?.aiModel || "");
    setLastAiReport({ text: "", model: activeModel, analyzedAt: Date.now() });
    let gotDelta = false;
    try {
      await api.aiDiagnoseStream(
        {
          model: activeModel || undefined,
          reasoningEffort: config.monitor?.aiReasoningEffort || "high",
          customPrompt: config.monitor?.aiPrompt?.trim() || undefined,
        },
        {
          onStage: (_st, message, m) => {
            if (m) activeModel = m;
            if (message) setStageHint(message);
          },
          onReasoning: () => setStageHint("AI 正在推理中…"),
          onDelta: (chunk) => {
            gotDelta = true;
            setStageHint("生成中…");
            setLastAiReport((prev) => ({
              text: (prev?.text || "") + chunk,
              model: activeModel || prev?.model || "",
              analyzedAt: Date.now(),
              usage: prev?.usage,
            }));
          },
          onDone: (info) => {
            setLastAiReport((prev) =>
              prev && prev.text
                ? { ...prev, model: info.model || activeModel || prev.model, analyzedAt: info.analyzedAt, usage: info.usage }
                : prev,
            );
          },
        },
        ac.signal,
      );
      if (!gotDelta) setLastAiReport(null);
    } catch (e) {
      if (!gotDelta) setLastAiReport(null);
      if ((e as Error).name !== "AbortError") {
        toast((e as Error).message, true);
      }
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
      setStageHint("");
    }
  };

  const owCount = logMeta?.meta?.counts.openwrt ?? 0;
  const ocCount = logMeta?.meta?.counts.openclash ?? 0;
  const nasCount = logMeta?.meta?.counts.nas ?? 0;
  const activeAlerts = snapshot?.alerts?.filter((a) => !a.resolved_at).length ?? 0;

  return (
    <div className="widget-ai">
      <div className="wai-head">
        <span className="wai-brand">
          <span className={`wai-icon${hasCustomIcon ? " is-custom" : ""}`}>
            <WidgetIcon icon={props.inst?.icon} name="AI 日志诊断" size={13} fallback={<IconSparkles size={13} />} />
          </span>
          <span className="wai-title">AI 日志诊断</span>
        </span>
        {authed && (
          <Tip title="打开完整 AI 诊断面板">
            <button
              type="button"
              className="wai-expand"
              aria-label="打开 AI 诊断面板"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={openModal}
            >
              面板
            </button>
          </Tip>
        )}
      </div>

      {!authed ? (
        <div className="wai-guest">
          <span className="wai-guest-desc">登录后可使用 AI 一键分析路由器、NAS 与 OpenClash 日志</span>
          <span className="wai-guest-short">登录后一键 AI 排错</span>
          <button
            type="button"
            className="btn small primary wai-login-btn"
            onClick={() => window.dispatchEvent(new CustomEvent("nav:open-login"))}
          >
            登录查看
          </button>
        </div>
      ) : (
        <>
          <div className="wai-metrics">
            <div className="wai-metric">
              <span className="wai-mk">
                <span className="wai-mk-full">OpenWrt</span>
                <span className="wai-mk-short">路由</span>
              </span>
              <span className="wai-mv">{owCount}<small>行</small></span>
            </div>
            <div className="wai-metric">
              <span className="wai-mk">
                <span className="wai-mk-full">OpenClash</span>
                <span className="wai-mk-short">Clash</span>
              </span>
              <span className="wai-mv">{ocCount}<small>行</small></span>
            </div>
            <div className="wai-metric">
              <span className="wai-mk">
                <span className="wai-mk-full">{activeAlerts > 0 ? "活动告警" : "NAS 日志"}</span>
                <span className="wai-mk-short">{activeAlerts > 0 ? "告警" : "NAS"}</span>
              </span>
              <span className={`wai-mv${activeAlerts > 0 ? " is-alert" : ""}`}>
                {activeAlerts > 0 ? activeAlerts : nasCount}
                <small>{activeAlerts > 0 ? "条" : "行"}</small>
              </span>
            </div>
          </div>

          {report !== null && (report.length > 0 || busy) ? (
            <div className="wai-report">
              {report || `${stageHint || "分析中…"} (${elapsedSec}s)`}
            </div>
          ) : (
            <div className="wai-hint">
              {logMeta?.meta
                ? `近 24h 日志已同步（更新 ${new Date(logMeta.meta.updated_at).toLocaleTimeString()}），点击下方自动排错`
                : "可直接结合设备监控快照分析，或点右上角「面板」查看日志并提问"}
            </div>
          )}

          <div className="wai-actions">
            <button
              type="button"
              className="wai-run"
              onClick={() => void runQuickDiagnose()}
              disabled={busy}
            >
              {busy ? `分析中 ${elapsedSec}s…` : report ? "重新诊断" : "一键 AI 诊断"}
            </button>
            {busy && (
              <button type="button" className="wai-stop" onClick={stopDiagnose}>
                停止
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
