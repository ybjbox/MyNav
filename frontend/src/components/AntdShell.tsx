import React, { useEffect, useState } from "react";
import { ConfigProvider, theme as antdTheme } from "antd";
import zhCN from "antd/locale/zh_CN";
import { useStore } from "../state/store";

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
      {children}
    </ConfigProvider>
  );
}
