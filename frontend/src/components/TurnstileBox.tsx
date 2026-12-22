import { useEffect, useRef, useState } from "react";
import { isExtensionRuntime } from "../api/client";

interface TurnstileApi {
  render: (
    container: HTMLElement | string,
    options: {
      sitekey: string;
      action?: string;
      theme?: "light" | "dark" | "auto";
      size?: "normal" | "compact" | "flexible";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
      "timeout-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_LOAD_TIMEOUT_MS = 10_000;
let scriptLoadPromise: Promise<TurnstileApi> | null = null;

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("window unavailable"));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (scriptLoadPromise) return scriptLoadPromise;

  scriptLoadPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile-api="1"]');
    const script = existing || document.createElement("script");
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
    };

    const fail = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      script.remove();
      scriptLoadPromise = null;
      reject(new Error(msg));
    };

    const onLoad = () => {
      if (settled) return;
      if (window.turnstile) {
        settled = true;
        cleanup();
        resolve(window.turnstile);
      } else {
        fail("Turnstile SDK unavailable");
      }
    };

    const onError = () => fail("Turnstile SDK load failed");

    const timer = window.setTimeout(() => fail("Turnstile SDK load timeout"), SCRIPT_LOAD_TIMEOUT_MS);

    script.addEventListener("load", onLoad);
    script.addEventListener("error", onError);

    if (!existing) {
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.setAttribute("data-turnstile-api", "1");
      document.head.appendChild(script);
    }
  });

  return scriptLoadPromise;
}

/** 显式渲染 Cloudflare Turnstile 人机验证组件（仅 Web 端挂载；单次提交后通过 resetSeq 自动重置） */
export function TurnstileBox(props: {
  siteKey: string;
  action?: string;
  resetSeq: number;
  onToken: (token: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(props.onToken);
  onTokenRef.current = props.onToken;

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (isExtensionRuntime() || !props.siteKey) return;
    let disposed = false;
    setStatus("loading");

    loadTurnstileScript()
      .then((ts) => {
        if (disposed || !containerRef.current) return;
        if (widgetIdRef.current) {
          try {
            ts.remove(widgetIdRef.current);
          } catch { /* ignore */ }
          widgetIdRef.current = null;
        }
        const currentTheme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
        const id = ts.render(containerRef.current, {
          sitekey: props.siteKey,
          action: props.action || "login",
          theme: currentTheme,
          size: "flexible",
          callback: (token: string) => {
            if (!disposed) {
              setStatus("ready");
              onTokenRef.current(token);
            }
          },
          "expired-callback": () => {
            if (!disposed) onTokenRef.current("");
          },
          "error-callback": () => {
            if (!disposed) {
              onTokenRef.current("");
              setStatus("error");
            }
          },
          "timeout-callback": () => {
            if (!disposed) {
              onTokenRef.current("");
              setStatus("error");
            }
          },
        });
        widgetIdRef.current = id;
        setStatus("ready");
      })
      .catch(() => {
        if (!disposed) {
          onTokenRef.current("");
          setStatus("error");
        }
      });

    return () => {
      disposed = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch { /* ignore */ }
        widgetIdRef.current = null;
      }
    };
  }, [props.siteKey, props.action, reloadNonce]);

  useEffect(() => {
    if (props.resetSeq <= 0) return;
    onTokenRef.current("");
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch { /* ignore */ }
    }
  }, [props.resetSeq]);

  return (
    <div className="turnstile-wrap">
      {status === "loading" && <div className="turnstile-status">正在加载安全验证...</div>}
      {status === "error" && (
        <div className="turnstile-status">
          <span>安全验证加载失败</span>
          <button
            type="button"
            className="turnstile-retry"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            点击重试
          </button>
        </div>
      )}
      <div ref={containerRef} />
    </div>
  );
}
