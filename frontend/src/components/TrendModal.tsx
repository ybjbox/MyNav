import { useEffect, useState } from "react";
import { Empty, Modal, Segmented, Skeleton } from "antd";
import { TrendChart } from "./primitives";
import { useStore } from "../state/store";
import { fmtGB } from "../lib/format";

const RANGES = [
  { id: "24h", name: "24 小时" },
  { id: "7d", name: "7 天" },
  { id: "30d", name: "30 天" },
];

/** 趋势弹层：历史流量面积图 + 日累计统计（Ant Design Modal） */
export function TrendModal(props: { deviceId: string; onClose: () => void }) {
  const { snapshot, fetchHistory, toast } = useStore();
  const [range, setRange] = useState("24h");
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchHistory>> | null>(null);
  const [loading, setLoading] = useState(true);

  const device = snapshot?.devices.find((d) => d.id === props.deviceId);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchHistory(props.deviceId, range)
      .then((r) => { if (alive) { setData(r); setLoading(false); } })
      .catch((e) => { if (alive) { toast(`趋势加载失败：${(e as Error).message}`, true); setLoading(false); } });
    return () => { alive = false; };
  }, [props.deviceId, range, fetchHistory, toast]);

  return (
    <Modal
      open
      centered
      width={680}
      footer={null}
      title={`${device ? device.name : props.deviceId} · 流量趋势`}
      onCancel={props.onClose}
    >
      <div className="range" role="group" aria-label="时间范围" style={{ marginTop: 8 }}>
        <Segmented
          value={range}
          onChange={(v) => setRange(String(v))}
          options={RANGES.map((r) => ({ label: r.name, value: r.id }))}
        />
      </div>
      {loading ? (
        <Skeleton active paragraph={{ rows: 5 }} style={{ padding: "24px 0" }} />
      ) : data ? (
        <TrendChart points={data.points} />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无数据" style={{ margin: "28px 0" }} />
      )}
      {!loading && data && data.points.length >= 2 && (
        <div className="legend"><span><i />下行</span><span><i className="alt" />上行</span></div>
      )}
      {!loading && data && data.daily.length > 0 && (
        <>
          <div className="daystats">
            {data.daily.map((d) => (
              <div className="d" key={d.day}>
                <div className="k">{d.day}</div>
                <div className="v">{d.rx_gb} GB</div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 10, fontSize: 12, color: "var(--panel-muted)" }}>
            {device?.traffic && ((device.traffic.rx_total ?? 0) > 0 || (device.traffic.tx_total ?? 0) > 0)
              ? `运行以来累计：下行 ${fmtGB(device.traffic.rx_total ?? 0)} · 上行 ${fmtGB(device.traffic.tx_total ?? 0)}`
              : `近 ${RANGES.find((r) => r.id === range)?.name ?? range} 下行合计 ${fmtGB(data.daily.reduce((a, b) => a + b.rx_gb * 1e9, 0))}`}
          </div>
        </>
      )}
    </Modal>
  );
}
