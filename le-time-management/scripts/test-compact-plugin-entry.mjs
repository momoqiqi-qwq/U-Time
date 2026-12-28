import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COMPACT_PLUGIN_ENTRIES, compactPluginEntry } from "../dev/compact-plugin-entry.js";

const root = new URL("../public/", import.meta.url);
const stringify = data => JSON.parse(JSON.stringify(data, (_key, val) =>
  typeof val === "function" ? { function: val.name, length: val.length } : val));

// Run only reviewed built-in code in a new in-memory environment with synthetic
// dates, empty storage, dummy timers/DOM and no IO. Comparing both entry forms
// captures startup/registration behavior rather than only checking syntax.
async function startup(source, manifest) {
  const operations = [];
  const actions = [];
  const errors = [];
  const storage = new Map();
  const fixed = Date.UTC(2026, 0, 1, 12);
  class SimDate extends Date {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  }
  const randomMath = Object.create(Math);
  randomMath.random = () => 0.123456789;
  const record = key => (...args) => { operations.push([key, stringify(args)]); };
  const clock = (name) => (_callback, time) => { operations.push([name, time]); return operations.length; };
  const denyNetwork = () => { throw Error("Mock forbids network"); };
  const tide = {
    id: manifest.id, manifest,
    app: { links: { website: "", repository: "" } },
    ui: {
      registerView: def => {
        assert.equal(typeof def.render, "function");
        operations.push(["registerView", stringify(def)]);
      },
      registerTaskAction: def => { actions.push(def); record("registerTaskAction")(def); },
      onDispose: () => { operations.push(["onDispose"]); },
    },
    events: { on: (event) => { operations.push(["eventOn", event]); return () => {}; }, emit: record("eventEmit") },
    schoolImporter: { onMessage: () => { operations.push(["schoolImporter"]); return () => {}; } },
    storage: {
      get: async (key, fallback = null) => storage.has(key) ? storage.get(key) : fallback,
      set: async (key, value) => { storage.set(key, value); operations.push(["storageSet", key, stringify([value])]); },
    },
    tasks: { list: () => [], update: record("taskUpdate") }, blocks: { list: () => [] }, inbox: {}, messages: { list: () => [] },
    plugins: { list: () => [] },
    notify: record("notify"),
    sound: { play: record("sound"), presets: () => [] },
    util: {
      today: () => "2026-01-01",
      addDays: (date, days) => new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10),
      mmOf: text => text.split(":").map(Number).reduce((h, m) => 60 * h + m),
      guessQuad: () => 2,
    },
    http: { fetch: denyNetwork, get: denyNetwork, getCached: denyNetwork, session: denyNetwork },
    vault: { get: async () => null },
  };
  const context = {
    tide,
    Date: SimDate, Math: randomMath,
    TextEncoder, TextDecoder, URL, URLSearchParams, structuredClone,
    location: new URL("https://tauri.localhost/"),
    setTimeout: clock("timeout"), setInterval: clock("interval"), clearTimeout: () => {}, clearInterval: () => {},
    document: {
      addEventListener: (event) => { operations.push(["documentEvent", event]); },
      removeEventListener: () => {},
    },
    console: { log: () => {}, warn: (...args) => errors.push(args.map(String)), error: (...args) => errors.push(args.map(String)) },
  };
  vm.runInNewContext('(function(tide){"use strict";\n' + source + "\n})(tide);", context, {
    timeout: 2000,
    contextCodeGeneration: { strings: false, wasm: false },
  });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  if (manifest.id === "exam-calendar") {
    // Exercise the actual registered task action, not just the registration.
    assert.equal(actions.length, 1);
    await actions[0].run({ id: "synthetic-exam-task", title: "大学英语四级考试" });
    await actions[0].run({ id: "synthetic-unmatched-task", title: "整理桌面" });
    assert.ok(operations.some(([key]) => key === "taskUpdate"), "真实考试匹配应更新模拟任务的截止日期");
    assert.ok(operations.some(([key, args]) => key === "notify" && String(args[0]).includes("没匹配到")), "无关任务必须不误配");
  }
  const views = operations.filter(([key]) => key === "registerView");
  assert.ok(views.length > 0, manifest.id + " 必须成功注册视图");
  assert.deepEqual(errors, [], manifest.id + " 启动时不能出现异常");
  return operations;
}

let totalViews = 0;
let originalSize = 0, outputSize = 0;
for (const entry of COMPACT_PLUGIN_ENTRIES) {
  const file = fileURLToPath(new URL(entry, root));
  const manifest = JSON.parse(readFileSync(new URL(entry.replace(/main\.js$/, "manifest.json"), root), "utf8"));
  const original = readFileSync(file);
  const packed = await compactPluginEntry(entry, original);
  const old = await startup(original.toString("utf8"), manifest);
  const next = await startup(packed.toString("utf8"), manifest);
  assert.deepEqual(next, old, manifest.id + " 压缩前后注册与初始化行为一致");
  totalViews += old.filter(([key]) => key === "registerView").length;
  originalSize += original.length; outputSize += packed.length;
  assert.deepEqual(readFileSync(file), original, entry + " 原始源码未改");
}
const unknown = Buffer.from('/* 用户插件不做构建压缩 */\n(function () { return 1; })();');
assert.equal(await compactPluginEntry("plugins/custom-user/main.js", unknown), unknown);
assert.equal(await compactPluginEntry("plugins/cppu-notify/profile.js", unknown), unknown);
console.log(`PASS: ${COMPACT_PLUGIN_ENTRIES.length} built-in script initializations, ${totalViews} views, exact behavior; ${originalSize} → ${outputSize} B. Unknown plugins and runtime helper files untouched.`);
