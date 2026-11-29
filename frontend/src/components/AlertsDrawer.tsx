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
          {active.length === 0 ? (
            <div className="empty">当前没有活动告警</div>
          ) : (
            active.map((a) => <Row key={`${a.id}-${a.last_seen}`} a={a} />)
          )}
          <div className="group-head" style={{ marginTop: 20 }}>
            <span className="title" style={{ fontSize: 14 }}>已恢复历史</span>
            {hist && resolvedHist.length > 0 && <span className="count">{resolvedHist.length}</span>}
          </div>
          {!hist ? (
            <div className="skel" style={{ height: 80 }} />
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
  return (
    <div className={`alert-item ${a.severity === "critical" ? "crit" : "warn"}${resolved ? " resolved" : ""}`}>
      <span className="sev" />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="msg">{a.message}</div>
        <div className="meta">
          <span className="dev">{a.device}</span> · {fmtTime(a.first_seen)} 起 · 持续 {fmtDur((a.resolved_at ?? a.last_seen) - a.first_seen)}
          {resolved && a.resolved_at ? ` · ${fmtTime(a.resolved_at)} 已恢复` : " · 进行中"}
        </div>
      </div>
    </div>
  );
}
