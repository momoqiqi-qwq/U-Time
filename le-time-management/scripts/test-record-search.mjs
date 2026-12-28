import assert from "node:assert/strict";
import { indexRecord, normalizeRecordQuery, taskSearchFields, scoreRecord, scoreSearchEntry } from "../src/searchMatch.js";
import { insertRanked } from "../src/limitedList.js";

const fields = indexRecord(taskSearchFields({ title: "数学　建模", note: "王晨听", project: "AI 项目", tags: ["张三", "李四"] }));
const score = query => scoreRecord(fields, normalizeRecordQuery(query));
for (const q of ["数学建模", "数 学", "建模", "sxjm", "S J M", "xj", "jm", "ct", "WT", "w", "ai项目", "zs", "ls"]) {
  assert.ok(score(q) >= 0, q + " 必须命中");
}
for (const q of ["sl", "三李", "模王", "mw", "qqqzz", "xxxx", "　z z　"]) {
  assert.equal(score(q), -1, q + " 不可跨字段或跨标签误配");
}
assert.ok(score("数学建模") > score("sxjm") && score("sxjm") > score("sjm"));
assert.equal(score("  "), 0);
const dynamic = { title: "数学建模", sub: "", keywords: "" };
assert.ok(scoreSearchEntry(dynamic, "sxjm") >= 0, "首次搜索应建立条目索引");
dynamic.title = "英语口语";
assert.equal(scoreSearchEntry(dynamic, "sxjm"), -1, "条目字段变化后不能继续使用旧拼音索引");
assert.ok(scoreSearchEntry(dynamic, "yy") >= 0, "条目字段变化后应重建新索引");
const collator = new Intl.Collator("zh-CN");
const compare = (a,b) => b.score - a.score || collator.compare(a.title,b.title);
const rows = Array.from({ length: 3000 }, (_, i) => ({ title: ["七月", "六月", "任务", "周报"][i % 4], score: i % 5, id: i }));
const top = [];
for (const row of rows) {
  insertRanked(top, row, 30, compare);
  assert.ok(top.length <= 30);
}
assert.deepEqual(top, rows.slice().sort(compare).slice(0, 30), "同分同名保持输入次序，边界不漏项");
console.log("PASS: 逐字段搜索原文、拼音、跳字、空白、负例和同名稳定排序");
