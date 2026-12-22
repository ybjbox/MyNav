/* 番茄钟 WeTab 风格组件：全尺寸自适应（1×1 紧凑计时 / 2×1 横排舒展 / 2×2 & 4×2 SVG 环形表盘） */
import { useEffect, useRef, useState } from "react";
import { IconPlay, IconRefresh } from "../components/icons";
import { Tip } from "../components/Tip";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { restorePomodoroState, type PersistedPomodoro, type PomodoroMode } from "../lib/modalHelpers";
import { useStore } from "../state/store";
import type { WidgetProps } from "./registry";

const POMODORO_KEY = "nav:pomodoro:v1";

const DURATIONS: Record<PomodoroMode, number> = {
  focus: 25 * 60,
  break: 5 * 60,
};

function loadInitialPomodoro() {
  try {
    const raw = localStorage.getItem(POMODORO_KEY);
    if (!raw) return restorePomodoroState(null, DURATIONS);
    return restorePomodoroState(JSON.parse(raw) as Partial<PersistedPomodoro>, DURATIONS);
  } catch {
    return restorePomodoroState(null, DURATIONS);
  }
}

function savePomodoro(state: PersistedPomodoro) {
  try {
    localStorage.setItem(POMODORO_KEY, JSON.stringify(state));
  } catch {
    /* 隐私模式或存储受限时静默降级为内存态 */
  }
}

function fmtTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function WidgetPomodoro(props: WidgetProps) {
  const { toast } = useStore();
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const initialRef = useRef<ReturnType<typeof loadInitialPomodoro> | null>(null);
  if (!initialRef.current) initialRef.current = loadInitialPomodoro();

  const [mode, setMode] = useState<PomodoroMode>(initialRef.current.mode);
  const [left, setLeft] = useState(initialRef.current.left);
  const [running, setRunning] = useState(initialRef.current.running);
  const endAtRef = useRef<number | null>(initialRef.current.endAt);

  useEffect(() => {
    if (initialRef.current?.expiredWhileAway) {
      initialRef.current.expiredWhileAway = false;
      savePomodoro({ mode, running: false, endAt: null, left: 0 });
      toast(mode === "focus" ? "专注完成，休息一下吧" : "短休结束，准备开始下一轮专注");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!running) {
      endAtRef.current = null;
      return;
    }
    if (!endAtRef.current) {
      endAtRef.current = Date.now() + left * 1000;
      savePomodoro({ mode, running: true, endAt: endAtRef.current, left });
    }
    const tick = () => {
      if (!endAtRef.current) return;
      const remain = Math.max(0, Math.ceil((endAtRef.current - Date.now()) / 1000));
      setLeft(remain);
      if (remain <= 0) {
        endAtRef.current = null;
        setRunning(false);
        savePomodoro({ mode, running: false, endAt: null, left: 0 });
        toast(mode === "focus" ? "专注完成，休息一下吧" : "短休结束，准备开始下一轮专注");
      }
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, mode, toast]);

  const toggleRun = () => {
    if (running) {
      const remain = endAtRef.current ? Math.max(0, Math.ceil((endAtRef.current - Date.now()) / 1000)) : left;
      endAtRef.current = null;
      setLeft(remain);
      setRunning(false);
      savePomodoro({ mode, running: false, endAt: null, left: remain });
      return;
    }
    const startFrom = left <= 0 ? DURATIONS[mode] : left;
    if (left <= 0) setLeft(startFrom);
    const nextEnd = Date.now() + startFrom * 1000;
    endAtRef.current = nextEnd;
    setRunning(true);
    savePomodoro({ mode, running: true, endAt: nextEnd, left: startFrom });
  };

  const switchMode = (next: PomodoroMode) => {
    endAtRef.current = null;
    setRunning(false);
    setMode(next);
    setLeft(DURATIONS[next]);
    savePomodoro({ mode: next, running: false, endAt: null, left: DURATIONS[next] });
  };

  const reset = () => {
    endAtRef.current = null;
    setRunning(false);
    setLeft(DURATIONS[mode]);
    savePomodoro({ mode, running: false, endAt: null, left: DURATIONS[mode] });
  };

  const total = DURATIONS[mode];
  const pct = Math.max(0, Math.min(100, ((total - left) / total) * 100));
  const themeColor = mode === "focus" ? "#ef4444" : "#10b981";
  const ringR = 54;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - pct / 100);
  const timeText = fmtTimer(left);

  return (
    <div className={`widget-pomodoro mode-${mode}`}>
      <div className="wpm-head">
        <div className="wpm-modes">
          {hasCustomIcon && (
            <span className="w-hdr-ico">
              <WidgetIcon icon={props.inst?.icon} name="番茄钟" size={14} />
            </span>
          )}
          {(["focus", "break"] as const).map((m) => {
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                className={`wpm-mode-btn${active ? " on" : ""}${m === "focus" ? " is-focus" : " is-break"}`}
                aria-pressed={active}
                onClick={() => switchMode(m)}
              >
                {m === "focus" ? "专注" : "短休"}
                <span className="wpm-dur">{m === "focus" ? " 25m" : " 5m"}</span>
              </button>
            );
          })}
        </div>

        <div className="wpm-ctrl">
          <Tip title={running ? "暂停" : "开始"}>
            <button
              type="button"
              className="wpm-play"
              onClick={toggleRun}
              aria-label={running ? "暂停" : "开始"}
              style={{ background: themeColor }}
            >
              {running ? (
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <IconPlay size={13} />
              )}
            </button>
          </Tip>
          <Tip title="重置">
            <button
              type="button"
              className="wpm-reset"
              onClick={reset}
              aria-label="重置"
            >
              <IconRefresh size={12} />
            </button>
          </Tip>
        </div>
      </div>

      {/* 紧凑/宽条计时数字（1×1 / 2×1 显示，2×2 / 4×2 切换为环形表盘） */}
      <div className="wpm-compact-body">
        <div className="wpm-time">{timeText}</div>
        <div className="wpm-bar">
          <div className="wpm-bar-fill" style={{ width: `${pct}%`, background: themeColor }} />
        </div>
      </div>

      {/* 2×2 / 4×2 环形进度表盘 + 主操作栏 */}
      <div className="wpm-large-body">
        <div className="wpm-ring-wrap">
          <svg className="wpm-ring-svg" viewBox="0 0 124 124" aria-hidden="true">
            <circle
              cx="62"
              cy="62"
              r={ringR}
              fill="none"
              stroke="rgba(15, 23, 42, 0.08)"
              strokeWidth="7"
            />
            <circle
              cx="62"
              cy="62"
              r={ringR}
              fill="none"
              stroke={themeColor}
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={ringC}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 62 62)"
              style={{ transition: "stroke-dashoffset 0.3s ease" }}
            />
          </svg>
          <div className="wpm-ring-center">
            <div className="wpm-ring-time">{timeText}</div>
            <div className="wpm-ring-sub">
              {running ? (mode === "focus" ? "专注进行中" : "短休放松中") : (mode === "focus" ? "准备专注 25 分钟" : "短休 5 分钟")}
            </div>
          </div>
        </div>

        <div className="wpm-lg-actions">
          <button
            type="button"
            className="wpm-lg-primary"
            onClick={toggleRun}
            style={{ background: themeColor }}
          >
            {running ? "暂停计时" : mode === "focus" ? "开始专注" : "开始短休"}
          </button>
          <button
            type="button"
            className="wpm-lg-secondary"
            onClick={reset}
          >
            重置
          </button>
        </div>
      </div>
    </div>
  );
}
