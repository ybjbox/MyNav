import { useEffect, useRef, useState } from "react";
import { IconX } from "./icons";
import { api } from "../api/client";
import { useStore } from "../state/store";
import { fmtDur, fmtTime } from "../lib/format";
import type { AlertItem } from "../types";

/** 告警抽屉：活动告警 + 近期历史（支持平滑右侧滑入与退场过渡） */
export function AlertsDrawer(props: { open: boolean; onClose: () => void }) {
  const { snapshot } = useStore();
  const [hist, setHist] = useState<AlertItem[] | null>(null);
  const [rendered, setRendered] = useState(props.open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (props.open) {
      setRendered(true);
      const raf1 = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => setVisible(true));
      });
      return () => window.cancelAnimationFrame(raf1);
    }
    setVisible(false);
    const timer = window.setTimeout(() => setRendered(false), 240);
    return () => window.clearTimeout(timer);
  }, [props.open]);

  useEffect(() => {
    if (!props.open) return;
    api.alerts()
      .then((r) => setHist(r.alerts))
      .catch(() => setHist([]));
  }, [props.open]);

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

  if (!rendered) return null;

  const active = snapshot?.alerts
    ? snapshot.alerts.filter((a) => !a.resolved_at)
    : (hist ?? []).filter((a) => !a.resolved_at);
  const resolvedHist = (hist ?? []).filter((a) => Boolean(a.resolved_at));

  return (
    <>
      <div
        className={`drawer-backdrop${visible ? " show" : ""}`}
        onClick={props.onClose}
        aria-hidden="true"
      />
      <div
        className={`drawer${visible ? " open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="告警面板"
        aria-hidden={!visible}
      >
        <div className="dhead">
          <span className="t">告警</span>
          {active.length > 0 && <span className="tag">{active.length} 条活动</span>}
          <button type="button" className="iconbtn close" aria-label="关闭" onClick={props.onClose}><IconX size={15} /></button>
        </div>
        <div className="dbody">
          <div className="group-head alert-section-head">
            <span className="title">活动告警</span>
            {active.length > 0 && <span className="count">{active.length}</span>}
          </div>
          {active.length === 0 ? (
            <div className="empty">当前没有活动告警</div>
          ) : (
            active.map((a) => <Row key={`${a.id}-${a.last_seen}`} a={a} />)
          )}
          <div className="group-head alert-section-head" style={{ marginTop: 22 }}>
            <span className="title">已恢复历史</span>
            {hist && resolvedHist.length > 0 && <span className="count">{resolvedHist.length}</span>}
          </div>
          {!hist ? (
            <>
              <div className="skel alert-skel" />
              <div className="skel alert-skel" />
            </>
          ) : resolvedHist.length === 0 ? (
            <div className="empty">暂无已恢复的历史记录</div>
          ) : (
            resolvedHist.slice(0, 50).map((a) => <Row key={`${a.id}-${a.resolved_at}`} a={a} resolved />)
          )}
        </div>
      </div>
    </>
  );
}

function Row({ a, resolved }: { a: AlertItem; resolved?: boolean }) {
  const isCrit = a.severity === "critical";
  const durMs = Math.max(0, (a.resolved_at ?? a.last_seen) - a.first_seen);
  const statusLabel = resolved ? "已恢复" : isCrit ? "严重 · 进行中" : "警告 · 进行中";

  return (
    <div className={`alert-item ${isCrit ? "crit" : "warn"}${resolved ? " resolved" : ""}`}>
      <div className="alert-head">
        <div className="alert-head-left">
          <span className="sev" aria-hidden="true" />
          <span className="alert-dev" title={a.device}>{a.device}</span>
        </div>
        <span className="alert-status">{statusLabel}</span>
      </div>
      <div className="alert-msg">{a.message}</div>
      <div className="alert-meta">
        <span>开始 {fmtTime(a.first_seen)}</span>
        <span>持续 {fmtDur(durMs)}</span>
        {resolved && a.resolved_at ? <span>恢复 {fmtTime(a.resolved_at)}</span> : null}
      </div>
    </div>
  );
}
