import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { devApiPlugin } from "./dev-api";

const useWranglerProxy = process.env.WRANGLER_PROXY === "1";
const isExtBuild = process.env.BUILD_TARGET === "extension";

// 本地开发默认启用内存 /api 模拟（端口 3000）；BUILD_TARGET=extension 输出全离线 MV3 扩展到 dist-ext
export default defineConfig(({ command }) => ({
  base: isExtBuild ? "./" : "/",
  plugins: [react(), ...(command === "serve" && !useWranglerProxy ? [devApiPlugin()] : [])],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    allowedHosts: true,
    hmr: process.env.DISABLE_HMR !== "true",
    ...(useWranglerProxy
      ? {
          proxy: {
            "/api": { target: "http://127.0.0.1:8788", changeOrigin: true },
          },
        }
      : {}),
  },
  build: {
    outDir: isExtBuild ? "../dist-ext" : "dist",
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: {
      resolveDependencies: (_filename, deps) =>
        deps.filter(
          (d) =>
            !d.includes("vendor-antd") &&
            !d.includes("SettingsDrawer") &&
            !d.includes("IconLibraryModal") &&
            !d.includes("EditServiceModal") &&
            !d.includes("GroupModal") &&
            !d.includes("AntdShell"),
        ),
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("commonjsHelpers")) return "vendor-react";
          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "vendor-react";
          if (/node_modules[\\/]@dnd-kit[\\/]/.test(id)) return "vendor-dnd";
          if (/node_modules[\\/]@iconify[\\/]/.test(id)) return "vendor-icons";
          if (/node_modules[\\/](antd|@ant-design|rc-[^\\/]+)[\\/]/.test(id)) return "vendor-antd";
        },
      },
    },
  },
}));
