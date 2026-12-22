import React, { useEffect, useState } from "react";
import { App as AntdApp, ConfigProvider, theme as antdTheme } from "antd";
import zhCN from "antd/locale/zh_CN";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import { registerToastHandler, useStore } from "../state/store";

dayjs.locale("zh-cn");

function ToastBridge() {
  const { message } = AntdApp.useApp();
  useEffect(() => {
    registerToastHandler((text, err) => {
      if (err) {
        void message.error({ content: text, duration: 3.5 });
      } else {
        void message.success({ content: text, duration: 2.6 });
      }
    });
    return () => registerToastHandler(null);
  }, [message]);
  return null;
}

function useResolvedDarkMode(pref: "dark" | "light" | "auto"): boolean {
  const [sysDark, setSysDark] = useState<boolean>(() =>
    typeof window !== "undefined" ? !window.matchMedia("(prefers-color-scheme: light)").matches : true,
  );

  useEffect(() => {
    if (pref !== "auto" || typeof window === "undefined") return;
    const mql = window.matchMedia("(prefers-color-scheme: light)");
    const sync = () => setSysDark(!mql.matches);
    sync();
    mql.addEventListener?.("change", sync);
    return () => mql.removeEventListener?.("change", sync);
  }, [pref]);

  if (pref === "dark") return true;
  if (pref === "light") return false;
  return sysDark;
}

export default function AntdShell({ children }: { children: React.ReactNode }) {
  const { config, previewSite } = useStore();
  const activeAccent = previewSite && "accent" in previewSite ? previewSite.accent : config.site.accent;
  const activeThemePref = (previewSite && "theme" in previewSite && previewSite.theme) || config.site.theme;
  const isDark = useResolvedDarkMode(activeThemePref);

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: activeAccent || "#3261e3",
          borderRadius: 10,
          controlHeight: 34,
          fontFamily: "var(--font-ui)",
          ...(isDark
            ? {
                colorBgContainer: "#151e2c",
                colorBgElevated: "#1b2536",
                colorBorder: "rgba(255, 255, 255, 0.14)",
              }
            : {}),
        },
      }}
    >
      <AntdApp component={false} message={{ maxCount: 3, top: 20 }}>
        <ToastBridge />
        {children}
      </AntdApp>
    </ConfigProvider>
  );
}
