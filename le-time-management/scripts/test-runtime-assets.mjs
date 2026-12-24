import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runtimeAssets, runtimePublicFiles, SOURCE_ONLY_ASSETS } from "../dev/runtime-assets.js";
import { COMPACT_PLUGIN_ENTRIES } from "../dev/compact-plugin-entry.js";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const all = readdirSync(publicDir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(publicDir.length).replaceAll("\\", "/"));
const shipped = [...runtimePublicFiles(publicDir)].sort();
assert.deepEqual(all.filter(file => !shipped.includes(file)).sort(), [...SOURCE_ONLY_ASSETS].sort(),
  "仅允许四份确认重复的生成器输入不进入发布包");
const emitted = new Map();
const watched = [];
const plugin = runtimeAssets();
plugin.configResolved({ publicDir });
await plugin.generateBundle.call({
  addWatchFile: path => watched.push(path),
  emitFile: ({ fileName, source, type }) => {
    assert.equal(type, "asset");
    assert.ok(!emitted.has(fileName));
    emitted.set(fileName, source);
  },
});
assert.deepEqual([...emitted.keys()].sort(), shipped);
let sourceEntryBytes = 0, compactEntryBytes = 0;
const compactEntries = new Set(COMPACT_PLUGIN_ENTRIES);
for (const [file, bytes] of emitted) {
  const original = readFileSync(join(publicDir, file));
  if (compactEntries.has(file)) {
    sourceEntryBytes += original.length; compactEntryBytes += bytes.length;
    assert.ok(bytes.length < original.length, "已审核入口须缩小：" + file);
    assert.doesNotThrow(() => new Function("tide", '"use strict";\n' + bytes.toString("utf8")), file);
  } else assert.deepEqual(bytes, original, "其余资源逐字节保留：" + file);
}
assert.equal(COMPACT_PLUGIN_ENTRIES.filter(file => emitted.has(file)).length, COMPACT_PLUGIN_ENTRIES.length);
assert.ok(compactEntryBytes < sourceEntryBytes * 0.85, "压缩后的已审核入口总量应有明显下降");
assert.ok(emitted.get("plugins/shiguang-schedule/main.js").toString("utf8").includes("// Copyright (C) 2025 XingHeYuZhuan. Apache-2.0; see LICENSE."));

assert.equal(watched.length, shipped.length);
for (const file of SOURCE_ONLY_ASSETS) assert.ok(existsSync(join(publicDir, file)), "开发源仍保留");
for (const file of shipped.filter(file => /^plugins\/[^/]+\/manifest\.json$/.test(file))) {
  const manifest = JSON.parse(readFileSync(join(publicDir, file), "utf8"));
  const entry = file.replace(/manifest\.json$/, manifest.entry);
  assert.ok(emitted.has(entry), "每个内置插件入口都保留：" + entry);
}
for (const file of [
  "plugins/shiguang-schedule/school_index.pb", "plugins/shiguang-schedule/adapters/cppu.js",
  "plugins/shiguang-schedule/LICENSE", "plugins/shiguang-schedule/NOTICE.md",
  "plugins/shiguang-schedule/SHIGUANG-WAREHOUSE-LICENSE", "OPEN_SOURCE_NOTICES.md",
  "icons/fontawesome/solid.svg", "icons/fontawesome/LICENSE.txt",
  "plugins/plugin-guide/plugin-development.md", "fonts/OFL.txt", "browser-toolbox.html",
]) assert.ok(emitted.has(file), "运行数据、文档与许可证不能漏：" + file);
console.log(`PASS: ${COMPACT_PLUGIN_ENTRIES.length} compacted entries (${sourceEntryBytes} → ${compactEntryBytes} B), ${shipped.length-COMPACT_PLUGIN_ENTRIES.length} remaining public assets identical; source-only inputs preserved`);
