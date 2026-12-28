import assert from "node:assert/strict";
import { api } from "../src/api.js";
import { initStore, saveNow } from "../src/store.js";
import { BUILTIN_IDS } from "../src/pluginCatalog.js";
import { initPluginHost, onNavChanged, pluginViews, taskActions, emitPluginEvent, getRegistry, setEnabled } from "../src/pluginHost.js";

globalThis.localStorage = { getItem: () => null, setItem() {} };
const plugins = Object.fromEntries(BUILTIN_IDS.map(id => [id, { enabled: false }]));
await initStore({ tasks: [], blocks: [], plugins });
api.listPlugins = async () => [{ id: "fixture" }, { id: "other" }];
api.readPluginFile = async path => {
  const id = path.split("/")[0];
  if (path.endsWith("manifest.json")) return JSON.stringify({ id, name: id, permissions: ["ui", "events"] });
  return `
    tide.ui.registerView({ id: tide.id + "-a", render() {} });
    tide.ui.registerView({ id: tide.id + "-b", render() {} });
    if (tide.id === "fixture") globalThis.registerLater = id => {
      tide.ui.registerView({ id, render() {} });
      tide.ui.registerTaskAction({ id, run() {} });
      tide.events.on("fixture:check", () => id);
    };
  `;
};
const draws = [];
const off = onNavChanged(() => draws.push(pluginViews.map(v => v.id)));
await initPluginHost();
assert.deepEqual(draws, [["fixture-a", "fixture-b", "other-a", "other-b"]], "启动同步注册只公布一次完整导航");
assert.equal(structuredClone(getRegistry()).filter(r => r.loaded).length, 2);
const previous = globalThis.registerLater;
previous("extra");
assert.equal(draws.length, 2, "入口结束后新增页面仍需立即更新");
await setEnabled("fixture", false);
assert.deepEqual(draws.at(-1), ["other-a", "other-b"]);
await setEnabled("fixture", true);
assert.equal(draws.length, 4, "重启插件不逐页刷新");
previous("stale");
assert.equal(draws.length, 4, "停用前的延迟注册不能污染新实例");
assert.equal(taskActions.length, 0);
assert.deepEqual(await emitPluginEvent("fixture:check"), []);
globalThis.registerLater("fresh");
assert.deepEqual(taskActions.map(action => action.id), ["fresh"]);
assert.deepEqual((await emitPluginEvent("fixture:check")).map(event => event.value), ["fresh"]);
assert.deepEqual(draws.at(-1), ["other-a", "other-b", "fixture-a", "fixture-b", "fresh"]);
off();
await saveNow();
console.log("PASS: 插件启动批量注册、迟到回调隔离、启停和异步注册");
