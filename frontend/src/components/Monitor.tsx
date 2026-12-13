/* 设备监控：NetPulse + Apple Bento 遥测卡片 */
import { IconDown, IconUp, IconRouter, IconNas, IconChevron, IconLink } from "./icons";
import { MiniRing, Sparkline } from "./primitives";
import { WidgetIcon, useWidgetIconResolved } from "./WidgetIcon";
import { fmtBps, fmtCompactUptime, fmtGB, fmtIfaceName, fmtMemBytes } from "../lib/format";
import { useStore } from "../state/store";
import type { DeviceSample, NavConfig, WidgetInstance } from "../types";

function barColor(pct: number, threshold: number, dangerAt?: number): string {
  const crit = dangerAt ?? threshold;
  if (pct >= crit) return "#ef4444";
  if (pct >= threshold - 15) return "#f59e0b";
  return "#10b981";
}

function proxyDelayTone(delayMs?: number): "ok" | "warn" | "bad" | "muted" {
  if (!delayMs || delayMs <= 0) return "muted";
  if (delayMs >= 350) return "bad";
  if (delayMs >= 150) return "warn";
  return "ok";
}

function clashModeLabel(mode?: string): string {
  switch ((mode || "").toLowerCase()) {
    case "rule":
      return "规则模式";
    case "global":
      return "全局模式";
    case "direct":
      return "直连模式";
    default:
      return "运行中";
  }
}

function clashModeShort(mode?: string): string {
  switch ((mode || "").toLowerCase()) {
    case "rule":
      return "规则";
    case "global":
      return "全局";
    case "direct":
      return "直连";
    default:
      return "运行";
  }
}

function DeviceCard({
  dev,
  thresholds,
  activeAlerts: _activeAlerts,
  onTrend,
  customIcon,
  admin,
}: {
  dev: DeviceSample;
  thresholds: NavConfig["monitor"]["thresholds"];
  activeAlerts: { device: string; severity: string }[];
  onTrend: () => void;
  customIcon?: string;
  admin: boolean;
}) {
  const hasCustomIcon = useWidgetIconResolved(customIcon);
  const offline = dev.status === "offline";
  const degraded = dev.status === "degraded";
  const isService = dev.kind === "service" || dev.id === "openclash";
  const isRouter = dev.kind === "router";
  const disks = dev.disks || [];
  const worstDisk = disks.length ? disks.reduce((a, b) => (b.used_pct > a.used_pct ? b : a), disks[0]) : undefined;

  const rx = dev.traffic ? fmtBps(dev.traffic.rx_bps) : null;
  const tx = dev.traffic ? fmtBps(dev.traffic.tx_bps) : null;

  // 宽带在线时长不可超过设备开机总时长，统一使用同等中文精度避免视觉倒挂
  const safeWanUptime = dev.wan_uptime_s && dev.uptime_s ? Math.min(dev.wan_uptime_s, dev.uptime_s) : dev.wan_uptime_s;
  const wanUptimeText = safeWanUptime && safeWanUptime > 0 ? `宽带在线 ${fmtCompactUptime(safeWanUptime)}` : "";
  const sysUptimeText = dev.uptime_s && dev.uptime_s > 0 ? `系统运行 ${fmtCompactUptime(dev.uptime_s)}` : "";
  const rollItems = !offline && isRouter && wanUptimeText && sysUptimeText ? [wanUptimeText, sysUptimeText] : null;

  const statusPillText = offline
    ? "离线"
    : isService
      ? clashModeLabel(dev.proxy_mode)
      : isRouter
        ? wanUptimeText || sysUptimeText || "在线"
        : sysUptimeText || "在线";

  const statusPillTitle = isRouter && (wanUptimeText || sysUptimeText)
    ? [wanUptimeText, sysUptimeText].filter(Boolean).join(" · ")
    : sysUptimeText || undefined;

  const pulseCls = offline || dev.internet === false ? "is-off" : degraded || dev.stale ? "is-warn" : "is-ok";
  const roleTone = isService ? "is-clash" : isRouter ? "is-router" : "is-nas";

  // 组装圆环仪表（Router: CPU / 内存 / 负载；NAS: CPU / 内存 / 磁盘或负载）
  const rings: { label: string; value: string; unit?: string; pct: number; color: string }[] = [];
  if (!isService) {
    if (dev.cpu !== undefined) {
      rings.push({ label: "CPU", value: String(Math.round(dev.cpu)), unit: "%", pct: dev.cpu, color: barColor(dev.cpu, thresholds.cpu) });
    }
    if (dev.mem !== undefined) {
      rings.push({ label: "内存", value: String(Math.round(dev.mem)), unit: "%", pct: dev.mem, color: barColor(dev.mem, thresholds.mem) });
    }
    if (!isRouter && worstDisk) {
      rings.push({
        label: `磁盘 ${worstDisk.mount}`,
        value: String(Math.round(worstDisk.used_pct)),
        unit: "%",
        pct: worstDisk.used_pct,
        color: barColor(worstDisk.used_pct, thresholds.disk, thresholds.disk + 1),
      });
    } else if (dev.load1 !== undefined && dev.load1 < 100) {
      const loadPct = Math.min(100, dev.load1 * 50);
      rings.push({ label: "负载", value: dev.load1.toFixed(2), pct: loadPct, color: barColor(loadPct, thresholds.cpu) });
    }
  }

  // 底部 NetPulse Bento 胶囊指标
  const pills: { label: string; value: string; tone?: "ok" | "warn" | "bad" | "muted" }[] = [];
  if (isService) {
    pills.push({ label: "规则数", value: dev.proxy_rules ? String(dev.proxy_rules) : "—" });
    pills.push({ label: "连接", value: dev.connections !== undefined ? String(dev.connections) : "—" });
    pills.push({ label: "内存", value: dev.load1 && dev.load1 > 0 ? fmtMemBytes(dev.load1) : "—" });
  } else if (isRouter) {
    pills.push({
      label: "在线终端",
      value: dev.clients !== undefined && dev.clients > 0 ? `${dev.clients} 台` : "—",
    });
    const connLimit = thresholds.conn > 0 ? thresholds.conn : 30000;
    pills.push({
      label: "连接数",
      value: dev.connections !== undefined ? String(dev.connections) : "—",
      tone:
        dev.connections !== undefined
          ? dev.connections >= connLimit
            ? "bad"
            : dev.connections >= connLimit * 0.75
              ? "warn"
              : undefined
          : "muted",
    });
    if (dev.temp !== undefined && dev.temp > 0) {
      pills.push({
        label: "温度",
        value: `${Math.round(dev.temp)}°C`,
        tone: dev.temp >= thresholds.temp ? "bad" : dev.temp >= thresholds.temp - 10 ? "warn" : "ok",
      });
    } else if (dev.traffic?.rx_total && dev.traffic.rx_total > 0) {
      pills.push({ label: "累计下行", value: fmtGB(dev.traffic.rx_total) });
    }
  } else {
    if (dev.load1 !== undefined && dev.load1 < 100) {
      pills.push({ label: "负载", value: dev.load1.toFixed(2) });
    }
    if (dev.temp !== undefined && dev.temp > 0) {
      pills.push({
        label: "温度",
        value: `${Math.round(dev.temp)}°C`,
        tone: dev.temp >= thresholds.temp ? "bad" : dev.temp >= thresholds.temp - 10 ? "warn" : "ok",
      });
    }
    if (worstDisk && worstDisk.total_gb > 0) {
      const cap = worstDisk.total_gb >= 1024 ? `${(worstDisk.total_gb / 1024).toFixed(1)} TB` : `${Math.round(worstDisk.total_gb)} GB`;
      pills.push({ label: "主存储", value: cap });
    }
  }

  const ifaceLabel = dev.traffic?.iface ? fmtIfaceName(dev.traffic.iface, dev.kind) : "";
  const hasTotalRx = Boolean(dev.traffic?.rx_total && dev.traffic.rx_total > 0);
  const hasTotalTx = Boolean(dev.traffic?.tx_total && dev.traffic.tx_total > 0);
  const totals: string[] = [];
  if (hasTotalRx) totals.push(`↓ ${fmtGB(dev.traffic!.rx_total!)}`);
  if (hasTotalTx) totals.push(`↑ ${fmtGB(dev.traffic!.tx_total!)}`);
  const footInfo = offline
    ? "等待设备恢复"
    : totals.length > 0
      ? `流量统计 · ${totals.join("\u00A0\u00A0\u00A0")}`
      : ifaceLabel || "遥测同步中";
  const footTitle = offline
    ? footInfo
    : [
        dev.traffic?.iface ? `${ifaceLabel} (${dev.traffic.iface})` : "",
        hasTotalRx ? `累计下行 ${fmtGB(dev.traffic!.rx_total!)}` : "",
        hasTotalTx ? `累计上行 ${fmtGB(dev.traffic!.tx_total!)}` : "",
      ]
        .filter(Boolean)
        .join(" · ") || footInfo;
  const compactFootText = offline
    ? "离线"
    : isService
      ? clashModeLabel(dev.proxy_mode)
      : isRouter
        ? safeWanUptime && safeWanUptime > 0
          ? `宽带 ${fmtCompactUptime(safeWanUptime)}`
          : dev.uptime_s && dev.uptime_s > 0
            ? `运行 ${fmtCompactUptime(dev.uptime_s)}`
            : "在线"
        : dev.uptime_s && dev.uptime_s > 0
          ? `运行 ${fmtCompactUptime(dev.uptime_s)}`
          : "在线";
  const delayTone = proxyDelayTone(dev.proxy_delay_ms);

  // 1×1 微缩方卡（≤155px）专用紧凑指标格：Router (CPU/内存/终端) · NAS (CPU/内存/磁盘) · OpenClash 无速率时回退 (连接/规则)
  const tinyStats: { label: string; value: string; pct?: number; color?: string; tone?: "ok" | "warn" | "bad" | "muted" }[] = [];
  if (isService) {
    if (!dev.traffic || !rx || !tx) {
      tinyStats.push({ label: "连接", value: dev.connections !== undefined ? String(dev.connections) : "—" });
      tinyStats.push({ label: "规则", value: dev.proxy_rules ? String(dev.proxy_rules) : "—" });
    }
  } else {
    if (dev.cpu !== undefined) {
      const cpuPct = Math.round(dev.cpu);
      tinyStats.push({
        label: "CPU",
        value: `${cpuPct}%`,
        pct: dev.cpu,
        color: barColor(dev.cpu, thresholds.cpu),
        tone: dev.cpu >= thresholds.cpu ? "bad" : dev.cpu >= thresholds.cpu - 15 ? "warn" : undefined,
      });
    }
    if (dev.mem !== undefined) {
      const memPct = Math.round(dev.mem);
      tinyStats.push({
        label: "内存",
        value: `${memPct}%`,
        pct: dev.mem,
        color: barColor(dev.mem, thresholds.mem),
        tone: dev.mem >= thresholds.mem ? "bad" : dev.mem >= thresholds.mem - 15 ? "warn" : undefined,
      });
    }
    if (isRouter) {
      if (dev.clients !== undefined && dev.clients > 0) {
        tinyStats.push({ label: "终端", value: `${dev.clients}台` });
      } else if (dev.connections !== undefined) {
        const connLimit = thresholds.conn > 0 ? thresholds.conn : 30000;
        tinyStats.push({
          label: "连接",
          value: String(dev.connections),
          tone: dev.connections >= connLimit ? "bad" : dev.connections >= connLimit * 0.75 ? "warn" : undefined,
        });
      } else if (dev.temp !== undefined && dev.temp > 0) {
        tinyStats.push({
          label: "温度",
          value: `${Math.round(dev.temp)}°`,
          tone: dev.temp >= thresholds.temp ? "bad" : dev.temp >= thresholds.temp - 10 ? "warn" : undefined,
        });
      } else if (dev.load1 !== undefined && dev.load1 < 100) {
        tinyStats.push({ label: "负载", value: dev.load1.toFixed(1) });
      }
    } else if (worstDisk) {
      const diskPct = Math.round(worstDisk.used_pct);
      tinyStats.push({
        label: "磁盘",
        value: `${diskPct}%`,
        pct: worstDisk.used_pct,
        color: barColor(worstDisk.used_pct, thresholds.disk, thresholds.disk + 1),
        tone: worstDisk.used_pct >= thresholds.disk + 1 ? "bad" : worstDisk.used_pct >= thresholds.disk - 15 ? "warn" : undefined,
      });
    } else if (dev.temp !== undefined && dev.temp > 0) {
      tinyStats.push({
        label: "温度",
        value: `${Math.round(dev.temp)}°`,
        tone: dev.temp >= thresholds.temp ? "bad" : dev.temp >= thresholds.temp - 10 ? "warn" : undefined,
      });
    } else if (dev.load1 !== undefined && dev.load1 < 100) {
      tinyStats.push({ label: "负载", value: dev.load1.toFixed(1) });
    }
  }

  return (
    <div
      className={`wm-card ${roleTone} enter${offline ? " is-offline" : ""}`}
      onClick={(e) => {
        if (admin) return;
        if ((e.target as HTMLElement).closest("button")) return;
        if (e.currentTarget.clientWidth <= 155) onTrend();
      }}
    >
      <div className="wm-head">
        <span className={`wm-ico ${roleTone}${hasCustomIcon ? " is-custom" : ""}`}>
          <WidgetIcon
            icon={customIcon}
            name={dev.name}
            size={15}
            fallback={isService ? <IconLink size={15} /> : isRouter ? <IconRouter size={15} /> : <IconNas size={15} />}
          />
        </span>
        <div className="wm-title-wrap">
          <span className="wm-name">{dev.name}</span>
          <span className={`wm-pulse ${pulseCls}`} aria-hidden="true" />
        </div>
        <div className="wm-badges">
          {dev.internet === false && <span className="wm-tag is-danger">断网</span>}
          {dev.stale && <span className="wm-tag is-warn">滞后</span>}
          {rollItems ? (
            <span className="wm-status-pill is-rolling" title={statusPillTitle} aria-label={statusPillTitle}>
              <span className="wm-pill-track">
                <span className="wm-pill-slide">{rollItems[0]}</span>
                <span className="wm-pill-slide">{rollItems[1]}</span>
                <span className="wm-pill-slide" aria-hidden="true">{rollItems[0]}</span>
              </span>
            </span>
          ) : (
            <span className={`wm-status-pill${offline ? " is-off" : ""}`} title={statusPillTitle}>
              {statusPillText}
            </span>
          )}
        </div>
      </div>

      <div className="wm-bento-body">
        {isService && (
          <div className="wm-clash-node" title={dev.proxy_node || "尚未获取当前代理节点"}>
            <div className="wm-node-main">
              <span className={`wm-node-dot is-${delayTone}`} aria-hidden="true" />
              <span className="wm-node-lbl">节点</span>
              <span className="wm-node-name">{dev.proxy_node || "待采集"}</span>
            </div>
            <div className="wm-node-meta">
              <span className={`wm-delay-chip is-${delayTone}`}>
                {dev.proxy_delay_ms && dev.proxy_delay_ms > 0 ? `${dev.proxy_delay_ms} ms` : "—"}
              </span>
              <span className="wm-mode-chip">{clashModeShort(dev.proxy_mode)}</span>
            </div>
          </div>
        )}

        {dev.traffic && rx && tx && (
          <div className="wm-throughput">
            <div className="wm-rate-row">
              <div className="wm-rate">
                <span className="wm-rlbl">
                  <span className="wm-dot is-rx" aria-hidden="true" />
                  <IconDown size={11} />
                  <span className="wm-rlbl-txt">下行</span>
                </span>
                <span className="wm-rv">
                  {rx.val}
                  <small>{rx.unit}</small>
                </span>
              </div>
              <div className="wm-rate-sep" aria-hidden="true" />
              <div className="wm-rate">
                <span className="wm-rlbl">
                  <span className="wm-dot is-tx" aria-hidden="true" />
                  <IconUp size={11} />
                  <span className="wm-rlbl-txt">上行</span>
                </span>
                <span className="wm-rv">
                  {tx.val}
                  <small>{tx.unit}</small>
                </span>
              </div>
            </div>
            {dev.spark && dev.spark.length > 1 && (
              <div className="wm-spark" aria-hidden="true">
                <Sparkline data={dev.spark} color={degraded ? "#f59e0b" : "var(--accent)"} />
              </div>
            )}
          </div>
        )}

        {rings.length > 0 && (
          <div className="wm-rings" style={{ gridTemplateColumns: `repeat(${Math.min(rings.length, 3)}, minmax(0, 1fr))` }}>
            {rings.map((r) => (
              <MiniRing key={r.label} pct={r.pct} color={r.color} value={r.value} unit={r.unit} label={r.label} />
            ))}
          </div>
        )}

        {pills.length > 0 && (
          <div className="wm-pills" style={{ gridTemplateColumns: `repeat(${Math.min(pills.length, 3)}, minmax(0, 1fr))` }}>
            {pills.map((p) => (
              <div className={`wm-pill${p.tone ? ` is-${p.tone}` : ""}`} key={p.label} title={`${p.label}: ${p.value}`}>
                <span className="wm-pk">{p.label}</span>
                <span className="wm-pv">{p.value}</span>
              </div>
            ))}
          </div>
        )}

        {tinyStats.length > 0 && (
          <div className="wm-tiny-stats" style={{ gridTemplateColumns: `repeat(${Math.min(tinyStats.length, 3)}, minmax(0, 1fr))` }}>
            {tinyStats.slice(0, 3).map((s) => (
              <div className="wm-tstat" key={s.label} title={`${s.label}: ${s.value}`}>
                <span className="wm-tstat-k">{s.label}</span>
                <span className={`wm-tstat-v${s.tone ? ` is-${s.tone}` : ""}`}>{s.value}</span>
                {s.pct !== undefined && (
                  <span className="wm-tstat-bar" aria-hidden="true">
                    <i style={{ width: `${Math.max(4, Math.min(100, s.pct))}%`, background: s.color }} />
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="wm-foot">
        <span className="wm-meta" title={footTitle}>
          {footInfo}
        </span>
        <span className="wm-meta-compact" title={statusPillTitle || footTitle}>
          {compactFootText}
        </span>
        <button type="button" className="wm-trend-btn" onClick={onTrend}>
          趋势 <IconChevron size={12} />
        </button>
      </div>
    </div>
  );
}

/** 设备监控 widget 内容（支持按 kind 过滤为独立路由器 / NAS / OpenClash 监控卡片） */
export function WidgetMonitor(props: { admin: boolean; inst?: WidgetInstance; onTrend?: (deviceId: string) => void; kind?: "router" | "nas" | "service" }) {
  const { snapshot, config, authed } = useStore();
  const customIcon = props.inst?.icon;
  const hasCustomIcon = useWidgetIconResolved(customIcon);
  const kindTitle = props.kind === "router" ? "路由器" : props.kind === "nas" ? "NAS" : props.kind === "service" ? "OpenClash" : "设备";
  const KindIcon = props.kind === "nas" ? IconNas : props.kind === "service" ? IconLink : IconRouter;

  if (!authed) {
    return (
      <div className="widget-monitor is-guest">
        <span className={`wm-guest-ico${hasCustomIcon ? " is-custom" : ""}`}>
          <WidgetIcon icon={customIcon} name={kindTitle} size={18} fallback={<KindIcon size={18} />} />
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
      <div className="widget-monitor is-single">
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
        <span className={`wm-guest-ico${hasCustomIcon ? " is-custom" : ""}`}>
          <WidgetIcon icon={customIcon} name={kindTitle} size={18} fallback={<KindIcon size={18} />} />
        </span>
        <span className="wm-guest-title">尚未发现{kindTitle}设备</span>
        <span className="wm-guest-sub">在设备上部署采集器并配置推送后，{kindTitle}状态会出现在这里</span>
        {authed && (
          <button
            type="button"
            className="wm-guest-btn"
            onClick={() => window.dispatchEvent(new CustomEvent("nav:open-settings", { detail: { tab: "monitor" } }))}
          >
            查看接入配置
          </button>
        )}
      </div>
    );
  }
  return (
    <div className={`widget-monitor${devices.length === 1 ? " is-single" : " is-multi"}`}>
      {devices.map((d) => (
        <DeviceCard
          key={d.id}
          dev={d}
          thresholds={config.monitor.thresholds}
          activeAlerts={snapshot.alerts.filter((a) => !a.resolved_at).map((a) => ({ device: a.device, severity: a.severity }))}
          onTrend={() => props.onTrend?.(d.id)}
          customIcon={customIcon}
          admin={props.admin}
        />
      ))}
    </div>
  );
}

export function WidgetMonitorRouter(props: { admin: boolean; inst?: WidgetInstance; onTrend?: (deviceId: string) => void }) {
  return <WidgetMonitor {...props} kind="router" />;
}

export function WidgetMonitorNas(props: { admin: boolean; inst?: WidgetInstance; onTrend?: (deviceId: string) => void }) {
  return <WidgetMonitor {...props} kind="nas" />;
}

export function WidgetMonitorOpenClash(props: { admin: boolean; inst?: WidgetInstance; onTrend?: (deviceId: string) => void }) {
  return <WidgetMonitor {...props} kind="service" />;
}
