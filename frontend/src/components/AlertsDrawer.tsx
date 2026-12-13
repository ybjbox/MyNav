import { useEffect, useState } from "react";
import { Drawer, Empty, Skeleton, Tag } from "antd";
import { api } from "../api/client";
import { useStore } from "../state/store";
import { fmtDur, fmtTime } from "../lib/format";
import type { AlertItem } from "../types";

/** 告警抽屉：活动告警 + 近期历史（Ant Design Drawer） */
export function AlertsDrawer(props: { open: boolean; onClose: () => void }) {
  const { snapshot } = useStore();
  const [hist, setHist] = useState<AlertItem[] | null>(null);

  useEffect(() => {
    if (!props.open) return;
    api.alerts()
      .then((r) => setHist(r.alerts))
      .catch(() => setHist([]));
  }, [props.open]);

  const active = snapshot?.alerts
    ? snapshot.alerts.filter((a) => !a.resolved_at)
    : (hist ?? []).filter((a) => !a.resolved_at);
  const resolvedHist = (hist ?? []).filter((a) => Boolean(a.resolved_at));

  return (
    <Drawer
      open={props.open}
      placement="right"
      size={420}
      onClose={props.onClose}
      title={
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span>告警</span>
          {active.length > 0 && <Tag color="error" style={{ marginInlineEnd: 0 }}>{active.length} 条活动</Tag>}
        </div>
      }
      styles={{
        header: { paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)" },
        body: { padding: "16px 20px" },
      }}
    >
      <div className="group-head alert-section-head">
        <span className="title">活动告警</span>
        {active.length > 0 && <span className="count">{active.length}</span>}
      </div>
      {active.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前没有活动告警" style={{ margin: "18px 0" }} />
      ) : (
        active.map((a) => <Row key={`${a.id}-${a.last_seen}`} a={a} />)
      )}

      <div className="group-head alert-section-head" style={{ marginTop: 22 }}>
        <span className="title">已恢复历史</span>
        {hist && resolvedHist.length > 0 && <span className="count">{resolvedHist.length}</span>}
      </div>
      {!hist ? (
        <Skeleton active paragraph={{ rows: 4 }} style={{ marginTop: 12 }} />
      ) : resolvedHist.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无已恢复的历史记录" style={{ margin: "18px 0" }} />
      ) : (
        resolvedHist.slice(0, 50).map((a) => <Row key={`${a.id}-${a.resolved_at}`} a={a} resolved />)
      )}
    </Drawer>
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
