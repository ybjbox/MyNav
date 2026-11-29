import { useEffect, useMemo, useState } from "react";
import { IconWarn, IconX } from "./icons";
import { useStore } from "../state/store";
import { fmtDur } from "../lib/format";

/** 顶部告警条：显示最严重的活动告警，支持平滑收起与多条告警计数提示 */
export function AlertBar(props: { onOpenAlerts?: () => void }) {
  const { snapshot } = useStore();
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const { worst, totalActive } = useMemo(() => {
    if (!snapshot) return { worst: null, totalActive: 0 };
    const active = snapshot.alerts.filter((a) => !a.resolved_at && !dismissed.has(a.id));
    if (active.length === 0) return { worst: null, totalActive: 0 };
    const sorted = [...active].sort((a, b) => (a.severity === "critical" ? -1 : 1) - (b.severity === "critical" ? -1 : 1));
    return { worst: sorted[0], totalActive: active.length };
  }, [snapshot, dismissed]);

  useEffect(() => {
    if (!worst) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [worst]);

  if (!worst) return null;
  const crit = worst.severity === "critical";
  const isLeaving = leavingId === worst.id;

  const handleDismiss = () => {
    if (isLeaving) return;
    const id = worst.id;
    setLeavingId(id);
    window.setTimeout(() => {
      setDismissed((s) => new Set(s).add(id));
      setLeavingId((cur) => (cur === id ? null : cur));
    }, 180);
  };

  return (
    <div className={`alertbar${crit ? " crit" : ""}${isLeaving ? " leaving" : ""}`} role="status">
      <IconWarn size={16} />
      {props.onOpenAlerts ? (
        <button
          type="button"
          className="alertbar-link"
          onClick={props.onOpenAlerts}
          title="查看全部告警详情"
        >
          <span className="txt">
            <b>{worst.device}</b>&nbsp;{worst.message}
          </span>
        </button>
      ) : (
        <span className="txt">
          <b>{worst.device}</b>&nbsp;{worst.message}
        </span>
      )}
      {totalActive > 1 && (
        <span className="alertbar-count" title={`当前共 ${totalActive} 条未处理告警`}>
          +{totalActive - 1}
        </span>
      )}
      <span className="meta">已持续 {fmtDur(Math.max(0, now - worst.first_seen))}</span>
      <button
        type="button"
        className="dismiss"
        aria-label="关闭提醒"
        onClick={handleDismiss}
      >
        <IconX size={14} />
      </button>
    </div>
  );
}
