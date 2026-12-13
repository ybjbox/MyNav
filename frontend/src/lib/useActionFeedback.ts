/* 按钮原地动效反馈 Hook：替代底部全局 Toast，在原触发按钮上短暂展示成功/失败状态后自动恢复 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface ActionFeedbackState {
  status: "ok" | "err";
  text: string;
  detail?: string;
}

export function useActionFeedback() {
  const [map, setMap] = useState<Record<string, ActionFeedbackState | undefined>>({});
  const timersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      Object.values(timersRef.current).forEach((id) => window.clearTimeout(id));
      timersRef.current = {};
    };
  }, []);

  const clear = useCallback((key: string) => {
    if (timersRef.current[key]) {
      window.clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }
    setMap((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const trigger = useCallback(
    (key: string, status: "ok" | "err", text: string, detail?: string, durationMs?: number) => {
      if (timersRef.current[key]) {
        window.clearTimeout(timersRef.current[key]);
      }
      setMap((prev) => ({ ...prev, [key]: { status, text, detail } }));
      const ms = durationMs ?? (status === "ok" ? 2200 : 3200);
      timersRef.current[key] = window.setTimeout(() => {
        delete timersRef.current[key];
        setMap((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }, ms);
    },
    [],
  );

  const ok = useCallback(
    (key: string, text: string, durationMs?: number) => trigger(key, "ok", text, undefined, durationMs),
    [trigger],
  );

  const err = useCallback(
    (key: string, text: string, detail?: string, durationMs?: number) => trigger(key, "err", text, detail, durationMs),
    [trigger],
  );

  const get = useCallback((key: string): ActionFeedbackState | undefined => map[key], [map]);

  return { get, ok, err, clear };
}

/** 根据反馈状态返回对应的按钮动效样式类 */
export function fbClass(fb?: ActionFeedbackState): string {
  if (!fb) return "";
  return fb.status === "ok" ? "btn-fb-ok" : "btn-fb-err";
}
