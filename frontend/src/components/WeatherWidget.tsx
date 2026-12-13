/* 天气卡片：Meteocons 精致图标 + 大温度 + 状态/城市 + 高低温。
 * 同时支持 Hero 独立卡片与 WeTab 全尺寸自适应 Bento 组件（1×1 / 2×1 / 2×2 / 4×2 / 微缩格）。 */
import { useEffect, useState } from "react";
import { apiUrl } from "../api/client";
import { clearWeatherCache, loadWeatherCache, saveWeatherCache, weatherInfo, type WeatherData } from "../lib/storage";
import { useStore } from "../state/store";
import { WeatherIcon } from "./WeatherIcon";
import { WidgetIcon, useWidgetIconResolved } from "./WidgetIcon";
import type { WidgetInstance } from "../types";

function weatherGradient(code: number, isDay: boolean): string {
  if (code === 0) {
    return isDay
      ? "linear-gradient(135deg, #1d6fe8 0%, #38bdf8 100%)"
      : "linear-gradient(135deg, #172554 0%, #312e81 100%)";
  }
  if (code <= 3) {
    return isDay
      ? "linear-gradient(135deg, #3b5998 0%, #64748b 100%)"
      : "linear-gradient(135deg, #1e293b 0%, #334155 100%)";
  }
  if (code === 45 || code === 48) return "linear-gradient(135deg, #475569 0%, #64748b 100%)";
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return "linear-gradient(135deg, #4b6cb7 0%, #7c9ce0 100%)";
  if (code >= 95) return "linear-gradient(135deg, #1e1b4b 0%, #3730a3 100%)";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "linear-gradient(135deg, #1e3a5f 0%, #3b6998 100%)";
  return "linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)";
}

export function WeatherWidget(props: {
  city?: string;
  enabled?: boolean;
  admin?: boolean;
  inst?: WidgetInstance;
  data?: Record<string, unknown>;
}) {
  const { config, authed } = useStore();
  const isWidget = !!props.inst;
  const hasCustomIcon = useWidgetIconResolved(isWidget ? props.inst?.icon : undefined);
  const dataCity = typeof (props.data?.city ?? props.inst?.data?.city) === "string"
    ? String(props.data?.city ?? props.inst?.data?.city).trim()
    : "";
  const city = dataCity || props.city || config.site.weather?.city || "南宁";
  const autoLocate = !dataCity && !props.city && Boolean(config.site.weather?.autoLocate);
  const cacheKey = autoLocate ? "__auto__" : city.trim();
  const provider = config.site.weather?.provider || "open-meteo";
  const enabled = props.enabled !== undefined ? props.enabled : (config.site.weather?.enabled ?? true);

  const [data, setData] = useState<WeatherData | null>(() => (enabled ? loadWeatherCache(cacheKey, provider) : null));
  const [failed, setFailed] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    if (!enabled || (!autoLocate && !city.trim())) { setData(null); setFailed(false); return; }
    if (retrySeq === 0) {
      const cached = loadWeatherCache(cacheKey, provider);
      if (cached) { setData(cached); setFailed(false); return; }
    }
    const ac = new AbortController();
    let alive = true;
    setData(null);
    setFailed(false);
    (async () => {
      try {
        const path = autoLocate
          ? `/api/weather?auto=1${city.trim() ? `&city=${encodeURIComponent(city.trim())}` : ""}`
          : `/api/weather?city=${encodeURIComponent(city.trim())}`;
        const r = await fetch(apiUrl(path), { signal: ac.signal });
        if (!r.ok) throw new Error(`天气接口 ${r.status}`);
        const d = (await r.json()) as WeatherData;
        if (d?.temp === undefined) throw new Error("天气数据缺失");
        saveWeatherCache({ ...d, cacheKey });
        if (alive) { setData(d); setFailed(false); }
      } catch (e) {
        if (alive && (e as Error).name !== "AbortError") setFailed(true);
      }
    })();
    return () => { alive = false; ac.abort(); };
  }, [city, autoLocate, cacheKey, provider, enabled, retrySeq]);

  const h = new Date().getHours();
  const isDay = h >= 6 && h < 18;
  const info = data ? weatherInfo(data.code) : null;
  const bgGradient = data ? weatherGradient(data.code, isDay) : "linear-gradient(135deg, #3b5998 0%, #64748b 100%)";

  const widgetShell: React.CSSProperties | undefined = isWidget
    ? {
        background: data ? bgGradient : "rgba(255, 255, 255, 0.94)",
        color: data ? "#ffffff" : "#1e2430",
      }
    : undefined;

  if (!enabled) {
    return isWidget ? (
      <div className="widget-weather is-fallback">
        <span>天气已关闭</span>
        {authed && (
          <button
            type="button"
            className="ww-retry"
            onClick={() => window.dispatchEvent(new CustomEvent("nav:open-settings", { detail: { tab: "general" } }))}
          >
            去开启
          </button>
        )}
      </div>
    ) : null;
  }
  if (failed) {
    return isWidget ? (
      <div className="widget-weather is-fallback">
        <span>天气加载失败（{city}）</span>
        <button
          type="button"
          className="ww-retry"
          onClick={() => { clearWeatherCache(); setRetrySeq((n) => n + 1); }}
        >
          重试
        </button>
      </div>
    ) : null;
  }

  if (!data) {
    return (
      <div className={`weather-card skel${isWidget ? " widget-weather" : ""}`} style={widgetShell} aria-hidden="true">
        <div className="wc-main">
          <span className="wc-temp skel-bar" style={{ width: 74 }} />
          <span className="wc-cond skel-bar" style={{ width: 96 }} />
          <span className="wc-sub skel-bar" style={{ width: 70 }} />
        </div>
        <span className="wc-ico skel-bar" />
      </div>
    );
  }

  const sourceLabel = data.source === "qweather" ? "和风天气" : "Open-Meteo";
  const spread = Math.max(0, Math.round(data.dailyMax - data.dailyMin));

  if (!isWidget) {
    return (
      <div className="weather-card" title={`${data.city} · ${info!.text}（${sourceLabel}）`}>
        <div className="wc-main">
          <span className="wc-temp">
            {data.temp}<i>°</i>
          </span>
          <span className="wc-cond">{info!.text}</span>
          <span className="wc-sub">
            <span className="wc-city">
              {hasCustomIcon && (
                <span className="w-hdr-ico">
                  <WidgetIcon icon={props.inst?.icon} name="天气" size={13} />
                </span>
              )}
              <span>{data.city}</span>
            </span>
            <span className="wc-range">{data.dailyMax}° / {data.dailyMin}°</span>
          </span>
        </div>
        <WeatherIcon code={data.code} isDay={isDay} size={56} className="wc-ico" />
      </div>
    );
  }

  return (
    <div
      className="weather-card widget-weather"
      style={widgetShell}
      title={`${data.city} · ${info!.text}（${sourceLabel}）`}
    >
      <div className="ww-top">
        <div className="wc-main">
          <span className="wc-temp">
            {data.temp}<i>°</i>
          </span>
          <span className="wc-cond">{info!.text}</span>
          <span className="wc-sub">
            <span className="wc-city">
              {hasCustomIcon && (
                <span className="w-hdr-ico">
                  <WidgetIcon icon={props.inst?.icon} name="天气" size={13} />
                </span>
              )}
              <span>{data.city}</span>
            </span>
            <span className="wc-range">{data.dailyMax}° / {data.dailyMin}°</span>
          </span>
        </div>
        <span className="wc-ico-wrap">
          <WeatherIcon code={data.code} isDay={isDay} size={96} className="wc-ico" />
        </span>
      </div>

      {/* 2×2 / 4×2 大卡片底部气象详情栏（默认隐藏，大容器查询下展开） */}
      <div className="ww-stats">
        <div className="ww-stat">
          <span className="ww-sk">今日最高</span>
          <span className="ww-sv">{data.dailyMax}°</span>
        </div>
        <div className="ww-stat">
          <span className="ww-sk">今日最低</span>
          <span className="ww-sv">{data.dailyMin}°</span>
        </div>
        <div className="ww-stat">
          <span className="ww-sk">昼夜温差</span>
          <span className="ww-sv">{spread}°</span>
        </div>
        <div className="ww-stat ww-stat-src">
          <span className="ww-sk">数据源</span>
          <span className="ww-sv">{sourceLabel}</span>
        </div>
      </div>
    </div>
  );
}
