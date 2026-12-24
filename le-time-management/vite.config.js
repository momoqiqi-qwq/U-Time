import { defineConfig } from "vite";
import { cppuDevBridge } from "./dev/cppu-bridge.js";
import { releaseHistoryBuild } from "./dev/release-history-build.js";
import { runtimeAssets } from "./dev/runtime-assets.js";

export default defineConfig({
  clearScreen: false,
  plugins: [cppuDevBridge(), releaseHistoryBuild(), runtimeAssets()],
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2021",
    minify: "esbuild",
    sourcemap: false,
    copyPublicDir: false, // runtimeAssets only ships the runtime subset
    outDir: "dist",
  },
});
