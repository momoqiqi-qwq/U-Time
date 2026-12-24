import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseReleaseHistory, packReleaseHistory, readReleaseNotes } from "../dev/release-history-data.js";
import { releaseHistoryBuild } from "../dev/release-history-build.js";
import { unpackReleaseHistory, iterateReleaseRows } from "../src/releaseHistoryModel.js";

const docs = fileURLToPath(new URL("../../docs/", import.meta.url));
const { files, changelogs } = readReleaseNotes(docs);
const parsed = parseReleaseHistory(changelogs);
const packed = packReleaseHistory(parsed);
const history = unpackReleaseHistory(packed);
assert.deepEqual(history, parsed, "每一条历史正文、版本、标题标记和预发布状态均无损");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
assert.equal(history.length, files.length, "所有本地版本说明都可离线查看");
assert.equal(history[0].version, pkg.version, "新版本记录必须位于首条");
assert.ok(history[0].lines.some(line => line.text.trim().length > 0), "最新版本说明必须能解析出可读正文");
assert.ok(history.find(item => item.version === "0.150.1").lines.some(line => line.text.includes("附件")), "保留真实历史修复内容");
const fixture = parseReleaseHistory({
  "CHANGELOG-v0.9.0.md": "# v0.9.0\n- 旧版",
  "CHANGELOG-v0.100.0.md": "# v0.100.0\n## 功能\n- **新功能**与 [说明](https://example.com)\n```js\nalert('code')\n```",
  "CHANGELOG-v0.100.0-beta.1.md": "# 预览\n- 预览内容",
});
assert.deepEqual(fixture.map(item => item.version), ["0.100.0", "0.100.0-beta.1", "0.9.0"], "按数字排序，正式版本在同版本预发布之前");
assert.equal(fixture[1].preview, true);
assert.deepEqual(fixture[0].lines, [{ heading: true, text: "功能" }, { heading: false, text: "新功能与 说明" }], "隐藏代码块并清理 Markdown 格式");
console.log("PASS: release history packages all real changelogs, sorts numeric versions, marks previews and preserves readable notes");

const plugin = releaseHistoryBuild();
plugin.configResolved({ root: fileURLToPath(new URL("../", import.meta.url)) });
const id = plugin.resolveId("virtual:utime-release-history");
const watched = [];
const code = plugin.load.call({ addWatchFile: p => watched.push(p) }, id);
assert.deepEqual(JSON.parse(code.slice("export default ".length, -1)), packed);
assert.equal(watched.length, files.length + 1, "构建监听所有版本文件与目录");
assert.deepEqual([...iterateReleaseRows(fixture)], ["v0.100.0", "功能", "新功能与 说明", "v0.100.0-beta.1", "预览内容", "v0.9.0", "旧版"]);
let olderRead = false;
const rows = iterateReleaseRows([
  { version: "0.2.0", lines: [{ text: "first" }] },
  { version: "0.1.0", get lines() { olderRead = true; return [{ text: "older" }]; } },
]);
assert.equal(rows.next().value, "v0.2.0");
assert.equal(rows.next().value, "first");
assert.equal(olderRead, false, "首页不预读后续版本行");
assert.equal(rows.next().value, "v0.1.0");
assert.equal(rows.next().value, "older");
assert.equal(olderRead, true);
assert.equal(rows.next().done, true);
console.log("PASS: compact build data round-trips every real note; history rows are iterated lazily");
