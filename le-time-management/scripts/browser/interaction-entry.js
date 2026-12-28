// 让 Vite 统一解析热更新后的依赖 URL，所有视图共享同一个 store。
export * as S from "../../src/store.js";
export { renderQuadrant } from "../../src/views/quadrant.js";
export { renderTimeblock } from "../../src/views/timeblock.js";
export { renderTimeView } from "../../src/views/timeViews.js";
export { initCommandPalette } from "../../src/commandPalette.js";
export { getRegistry, pluginViews } from "../../src/pluginHost.js";
