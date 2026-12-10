/* SVG 图元：迷你曲线与趋势图（自绘，无图表库） */
import React from "react";

/** 迷你平滑面积曲线：data 为采样数组，纵向自适应 */
export function Sparkline({ data, color = "var(--accent)" }: { data: number[]; color?: string }) {
  const gradId = React.useId().replace(/[:]/g, "");
  const { line, area, last } = React.useMemo(() => {
    const src = data.length > 1 ? data : [0, 0];
    const min = Math.min(...src);
    const max = Math.max(...src);
    const span = Math.max(max - min, 1e-9);
    const W = 300;
    const H = 56;
    const coords = src.map((v, i) => {
      const x = (i / (src.length - 1)) * W;
      const y = H - 7 - ((v - min) / span) * (H - 14);
      return [x, y] as const;
    });
    // 中点二次贝塞尔平滑，避免生硬折角
    let d = `M${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
    for (let i = 1; i < coords.length - 1; i++) {
      const mx = ((coords[i][0] + coords[i + 1][0]) / 2).toFixed(1);
      const my = ((coords[i][1] + coords[i + 1][1]) / 2).toFixed(1);
      d += ` Q${coords[i][0].toFixed(1)} ${coords[i][1].toFixed(1)}, ${mx} ${my}`;
    }
    const end = coords[coords.length - 1];
    d += ` L${end[0].toFixed(1)} ${end[1].toFixed(1)}`;
    return {
      line: d,
      area: `${d} L${W} ${H} L0 ${H} Z`,
      last: end,
    };
  }, [data]);
  return (
    <svg viewBox="0 0 300 56" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".24" />
          <stop offset="1" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.6" fill={color} />
    </svg>
  );
}

/** 轻量 SVG 圆环进度仪（NetPulse + Apple Bento 风格） */
export function MiniRing({
  pct,
  color,
  value,
  unit,
  label,
  size = 48,
}: {
  pct: number;
  color: string;
  value: string;
  unit?: string;
  label: string;
  size?: number;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const stroke = 4.2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return (
    <div className="wm-ring-item">
      <div className="wm-ring-wrap" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <circle
            className="wm-ring-track"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ transition: "stroke-dashoffset 0.35s ease" }}
          />
        </svg>
        <span className="wm-ring-val">
          {value}
          {unit && <small>{unit}</small>}
        </span>
      </div>
      <span className="wm-ring-lbl">{label}</span>
    </div>
  );
}

export interface TrendProps {
  points: { ts: number; rx_avg: number; tx_avg: number; conn_avg?: number }[];
  height?: number;
}

/** 趋势图（带 hover crosshair）：rx 为主面积线，tx 为副虚线 */
export function TrendChart({ points, height = 220 }: TrendProps) {
  const hasConn = points.some((p) => p.conn_avg !== undefined);
  const [hover, setHover] = React.useState<{ x: number; i: number } | null>(null);
  const ref = React.useRef<SVGSVGElement>(null);
  const gradId = React.useId().replace(/[:]/g, "");
  const W = 700;
  const H = height;

  const geo = React.useMemo(() => {
    if (points.length < 2) return null;
    const max = Math.max(...points.map((p) => Math.max(p.rx_avg, p.tx_avg)), 1e-9);
    const x = (i: number) => (i / (points.length - 1)) * W;
    const y = (v: number) => H - 10 - (v / max) * (H - 26);
    const line = (pick: (p: (typeof points)[number]) => number) =>
      points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(pick(p)).toFixed(1)}`).join(" ");
    const rxLine = line((p) => p.rx_avg);
    const txLine = line((p) => p.tx_avg);
    const area = `${rxLine} L${W} ${H} L0 ${H} Z`;
    return { x, y, max, rxLine, txLine, area };
  }, [points, H]);

  if (!geo) return <div className="empty">暂无趋势数据，采集器需要先运行一段时间</div>;

  const updateHoverFromClientX = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const rel = ((clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(points.length - 1, Math.round((rel / W) * (points.length - 1))));
    setHover({ x: geo.x(i), i });
  };

  const hp = hover ? points[hover.i] : null;
  const pctX = hover ? (hover.x / W) * 100 : 0;

  return (
    <div style={{ position: "relative" }}>
      <svg
        ref={ref}
        className="chart"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        style={{ touchAction: "pan-y" }}
        onPointerDown={(e) => updateHoverFromClientX(e.clientX)}
        onPointerMove={(e) => updateHoverFromClientX(e.clientX)}
        onPointerLeave={() => setHover(null)}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity=".25" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={geo.area} fill={`url(#${gradId})`} />
        <path d={geo.rxLine} fill="none" stroke="var(--accent)" strokeWidth="1.8" />
        <path d={geo.txLine} fill="none" stroke="var(--faint)" strokeWidth="1.4" strokeDasharray="3 4" />
        <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke="var(--border)" />
        {hover && (
          <line x1={hover.x} y1="0" x2={hover.x} y2={H} stroke="var(--border-2)" strokeWidth="1" />
        )}
      </svg>
      {hp && (
        <div
          style={{
            position: "absolute",
            left: `clamp(6px, calc(${pctX.toFixed(1)}% - 72px), calc(100% - 156px))`,
            top: 8,
            background: "var(--panel-bg)",
            color: "var(--panel-fg)",
            border: "1px solid var(--panel-border)",
            boxShadow: "var(--shadow-1)",
            borderRadius: 8,
            padding: "6px 10px",
            fontSize: 12,
            pointerEvents: "none",
            fontFamily: "var(--font-num)",
            whiteSpace: "nowrap",
          }}
        >
          <div style={{ color: "var(--panel-muted)" }}>{new Date(hp.ts).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
          <div>↓ {(hp.rx_avg / 1024 / 1024).toFixed(1)} MB/s</div>
          <div>↑ {(hp.tx_avg / 1024 / 1024).toFixed(1)} MB/s</div>
          {hasConn && hp.conn_avg !== undefined && <div>连接 {Math.round(hp.conn_avg)}</div>}
        </div>
      )}
    </div>
  );
}
