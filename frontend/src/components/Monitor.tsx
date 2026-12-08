/* 设备监控 WeTab 风格卡片：全尺寸自适应（1×1 精简指标 / 2×1 双栏横排 / 2×2 完整曲线 / 4×2 多卡并排） */
import { IconDown, IconUp, IconRouter, IconNas, IconChevron, IconLink } from "./icons";
import { Sparkline } from "./primitives";
import { fmtBps, fmtUptime } from "../lib/format";
import { useStore } from "../state/store";
import type { DeviceSample, NavConfig } from "../types";

function barColor(pct: number, threshold: number, dangerAt?: number): string {
  const crit = dangerAt ?? threshold;
  if (pct >= crit) return "#ef4444";
  if (pct >= threshold - 15) return "#f59e0b";
  return "#10b981";
}

function DeviceCard({
  dev,
  thresholds,
  activeAlerts: _activeAlerts,
  onTrend,
}: {
  dev: DeviceSample;
  thresholds: NavConfig["monitor"]["thresholds"];
  activeAlerts: { device: string; severity: string }[];
  onTrend: () => void;
}) {
  const offline = dev.status === "offline";
  const isService = dev.kind === "service";
  const disks = dev.disks || [];
  const worstDisk = disks.length ? Math.max(...disks.map((d) => d.used_pct)) : undefined;

  const kpis: { k: string; v: string; unit?: string; pct?: number; color?: string }[] = [];
  if (!isService && dev.cpu !== undefined) kpis.push({ k: "CPU", v: String(Math.round(dev.cpu)), unit: "%", pct: dev.cpu, color: barColor(dev.cpu, thresholds.cpu) });
  if (!isService && dev.mem !== undefined) kpis.push({ k: "内存", v: String(Math.round(dev.mem)), unit: "%", pct: dev.mem, color: barColor(dev.mem, thresholds.mem) });
  if (!isService && dev.load1 !== undefined && dev.load1 < 100) kpis.push({ k: "负载", v: dev.load1.toFixed(2), pct: Math.min(100, dev.load1 * 50), color: barColor(Math.min(100, dev.load1 * 50), thresholds.cpu) });
  if (worstDisk !== undefined) {
    const d = disks.find((x) => x.used_pct === worstDisk)!;
    kpis.push({ k: `磁盘 ${d.mount}`, v: String(Math.round(worstDisk)), unit: "%", pct: worstDisk, color: barColor(worstDisk, thresholds.disk, thresholds.disk + 1) });
  }

  const rx = dev.traffic ? fmtBps(dev.traffic.rx_bps) : null;
  const tx = dev.traffic ? fmtBps(dev.traffic.tx_bps) : null;
  const kindLabel = isService ? "服务" : dev.kind === "router" ? "路由器" : dev.kind === "nas" ? "NAS" : "设备";

  return (
    <div className={`dev wm-dev enter${offline ? " offline" : ""}`}>
      <div className="dev-head">
        <span className="devico">
          {isService ? <IconLink size={15} /> : dev.kind === "router" ? <IconRouter size={15} /> : <IconNas size={15} />}
        </span>
        <span className="dname">{dev.name}</span>
        {dev.internet === false && (
          <span className="tag is-danger">断网</span>
        )}
        {dev.stale && (
          <span className="tag is-warn">数据滞后</span>
        )}
        <span className="tag is-kind">{kindLabel}</span>
        {dev.version && (
          <span className="tag is-ver" title={dev.version}>{dev.version}</span>
        )}
        <span className={`up${offline ? " is-off" : ""}`}>
          {offline ? "离线" : isService ? "运行中" : fmtUptime(dev.uptime_s)}
        </span>
      </div>

      <div className="wm-dev-body">
        {dev.traffic && rx && tx && (
          <div className="rates">
            <div className="rate">
              <span className="rlbl">
                <IconDown size={12} /><span className="r-iface">{dev.traffic.iface} </span>下行
              </span>
              <span className="rv">
                {rx.val}<small>{rx.unit}</small>
              </span>
            </div>
            <div className="rate">
              <span className="rlbl">
                <IconUp size={12} /><span className="r-iface">{dev.traffic.iface} </span>上行
              </span>
              <span className="rv">
                {tx.val}<small>{tx.unit}</small>
              </span>
            </div>
          </div>
        )}

        {kpis.length > 0 && (
          <div className="kpis" style={{ gridTemplateColumns: `repeat(${Math.min(kpis.length, 3)}, minmax(0, 1fr))` }}>
            {kpis.map((r) => (
              <div className="kpi" key={r.k}>
                <span className="k">{r.k}</span>
                <span className="v">
                  {r.v}{r.unit && <small>{r.unit}</small>}
                </span>
                <span className="bar">
                  <i style={{ width: `${Math.max(2, Math.min(100, r.pct ?? 0))}%`, background: r.color }} />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {dev.spark && dev.spark.length > 1 && (
        <div className="spark" aria-hidden="true">
          <Sparkline data={dev.spark} color={dev.status === "degraded" ? "#f59e0b" : "var(--accent)"} />
        </div>
      )}

      <div className="dev-foot">
        <span className="temp">
          {dev.connections !== undefined && dev.connections > 0 && `连接 ${dev.connections} · `}
          {dev.temp !== undefined && !isService && `${Math.round(dev.temp)}°C · `}
          {offline ? "等待恢复" : dev.traffic ? (isService ? "代理速率" : dev.kind === "router" ? "WAN 口速率" : "主网卡速率") : isService ? "等待流量数据" : "指标监控中"}
        </span>
        <button type="button" className="trend" onClick={onTrend}>
          查看趋势 <IconChevron size={13} />
        </button>
      </div>
    </div>
  );
}

/** 设备监控 widget 内容（支持按 kind 过滤为独立路由器 / NAS / OpenClash 监控卡片） */
export function WidgetMonitor(props: { admin: boolean; onTrend?: (deviceId: string) => void; kind?: "router" | "nas" | "service" }) {
  const { snapshot, config, authed } = useStore();
  const kindTitle = props.kind === "router" ? "路由器" : props.kind === "nas" ? "NAS" : props.kind === "service" ? "OpenClash" : "设备";
  const KindIcon = props.kind === "nas" ? IconNas : props.kind === "service" ? IconLink : IconRouter;

  if (!authed) {
    return (
      <div className="widget-monitor is-guest">
        <span className="wm-guest-ico">
          <KindIcon size={18} />
        </span>
        <span className="wm-guest-title">{kindTitle}监控</span>
        <span className="wm-guest-sub">登录后可见{kindTitle}实时指标与历史趋势</span>
        <button
          type="button"
          className="btn small primary wm-login-btn"
          onClick={() => window.dispatchEvent(new CustomEvent("nav:open-login"))}
        >
          登录查看
        </button>
      </div>
    );
  }
  if (!snapshot) {
    return (
      <div className="devgrid widget-monitor is-single">
        <div className="skel wm-skel" />
      </div>
    );
  }

  const devices = props.kind
    ? props.kind === "service"
      ? snapshot.devices.filter((d) => d.kind === "service" || d.id === "openclash")
      : snapshot.devices.filter((d) => d.kind === props.kind)
    : snapshot.devices;

  if (devices.length === 0) {
    return (
      <div className="widget-monitor is-guest">
        <span className="wm-guest-ico">
          <KindIcon size={18} />
        </span>
        <span className="wm-guest-title">尚未发现{kindTitle}设备</span>
        <span className="wm-guest-sub">在设备上部署采集器并配置推送后，{kindTitle}状态会出现在这里</span>
      </div>
    );
  }
  return (
    <div className={`devgrid widget-monitor${devices.length === 1 ? " is-single" : " is-multi"}`}>
      {devices.map((d) => (
        <DeviceCard
          key={d.id}
          dev={d}
          thresholds={config.monitor.thresholds}
          activeAlerts={snapshot.alerts.filter((a) => !a.resolved_at).map((a) => ({ device: a.device, severity: a.severity }))}
          onTrend={() => props.onTrend?.(d.id)}
        />
      ))}
    </div>
  );
}

export function WidgetMonitorRouter(props: { admin: boolean; onTrend?: (deviceId: string) => void }) {
  return <WidgetMonitor {...props} kind="router" />;
}

export function WidgetMonitorNas(props: { admin: boolean; onTrend?: (deviceId: string) => void }) {
  return <WidgetMonitor {...props} kind="nas" />;
}

export function WidgetMonitorOpenClash(props: { admin: boolean; onTrend?: (deviceId: string) => void }) {
  return <WidgetMonitor {...props} kind="service" />;
}
