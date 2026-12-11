/* 日历 WeTab 风格组件：全尺寸自适应（1×1 经典红顶日历卡 / 2×1 本周进度条 / 2×2 & 4×2 完整月历网格） */
import { useEffect, useMemo, useState } from "react";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { buildMonthCalendar, buildWeekStrip } from "../lib/widgetLayout";
import type { WidgetProps } from "./registry";

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const WEEK_HEADERS = ["一", "二", "三", "四", "五", "六", "日"];
const LUNAR_DAYS = [
  "", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

function getLunarDate(d: Date): string {
  try {
    const fmt = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      month: "long",
      day: "numeric",
    });
    const parts = fmt.formatToParts(d);
    const month = parts.find((p) => p.type === "month")?.value ?? "";
    const dayRaw = parts.find((p) => p.type === "day")?.value ?? "";
    const num = parseInt(dayRaw, 10);
    const dayStr = !Number.isNaN(num) && num >= 1 && num <= 30 ? LUNAR_DAYS[num] : dayRaw;
    return `${month}${dayStr}`.trim() || fmt.format(d);
  } catch {
    return "";
  }
}

export function WidgetCalendar(props: WidgetProps) {
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const weekday = WEEKDAYS[now.getDay()];
  const dayKey = `${year}-${month}-${day}`;

  const lunar = useMemo(() => getLunarDate(now), [dayKey]);
  const weekStrip = useMemo(() => buildWeekStrip(now), [dayKey]);
  const monthCells = useMemo(() => buildMonthCalendar(now), [dayKey]);

  return (
    <div className="widget-calendar">
      {/* 1×1 经典红色顶栏（默认隐藏，1×1 容器查询下显示） */}
      <div className="wcal-banner">
        <span className="wcal-banner-ym">
          {hasCustomIcon && (
            <span className="w-hdr-ico">
              <WidgetIcon icon={props.inst?.icon} name="日历" size={13} />
            </span>
          )}
          <span>{year}年{month}月</span>
        </span>
        <span className="wcal-banner-week">{weekday}</span>
      </div>

      {/* 主体：今日日期与年月农历 */}
      <div className="wcal-hero">
        <div className="wc-left">
          <div className="wc-day">{day}</div>
          <div className="wc-week">{weekday}</div>
        </div>

        <div className="wc-meta">
          <div className="wc-ym">
            {hasCustomIcon && (
              <span className="w-hdr-ico">
                <WidgetIcon icon={props.inst?.icon} name="日历" size={13} />
              </span>
            )}
            <span>{year}年{month}月</span>
          </div>
          {lunar && <div className="wc-lunar">农历 {lunar}</div>}
        </div>
      </div>

      {/* 2×1 宽卡本周 7 天指示条 */}
      <div className="wcal-weekstrip" aria-label="本周日历">
        {weekStrip.map((c) => (
          <div
            key={c.key}
            className={`wcal-wcell${c.isToday ? " is-today" : ""}${c.isWeekend ? " is-wknd" : ""}`}
          >
            <span className="wcal-wlbl">{c.label}</span>
            <span className="wcal-wnum">{c.day}</span>
          </div>
        ))}
      </div>

      {/* 2×2 / 4×2 完整月历 7 列网格 */}
      <div className="wcal-month" aria-label={`${year}年${month}月月历`}>
        <div className="wcal-mhead">
          {WEEK_HEADERS.map((w, idx) => (
            <span key={w} className={`wcal-mhd${idx >= 5 ? " is-wknd" : ""}`}>
              {w}
            </span>
          ))}
        </div>
        <div className={`wcal-mgrid${monthCells.length > 35 ? " rows-6" : ""}`}>
          {monthCells.map((c) => (
            <span
              key={c.key}
              className={`wcal-mcell${c.inMonth ? "" : " is-other"}${c.isToday ? " is-today" : ""}${c.isWeekend ? " is-wknd" : ""}`}
            >
              {c.day}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
