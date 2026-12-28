import assert from "node:assert/strict";
import { collectTimelineData as collect } from "../src/views/timeViews.js";

let state = {
  tasks: [
    { id: "a", title: "逆序排程", project: "项目 A" },
    { id: "b", title: "截止优先", tags: ["学习"], due: "2026-02-01T09:00" },
    { id: "c", title: "没有排程", createdAt: new Date(2026, 0, 1).getTime() },
    { id: "d", title: "已完成", done: true },
    { id: "a", title: "重复 ID", project: "项目 A" },
  ],
  blocks: [
    { id: "a3", taskId: "a", date: "2026-12-31", title: "最后", start: "09:00", durMin: 30 },
    { id: "a1", taskId: "a", date: "2026-01-02", title: "最早", start: "09:00", durMin: 30 },
    { id: "a2", taskId: "a", date: "2026-06-01", title: "中间", start: "09:00", durMin: 30 },
    { id: "b1", taskId: "b", date: "2026-03-01", title: "截止后", start: "09:00", durMin: 30 },
    { id: "orphan", taskId: "missing", date: "2026-04-01", title: "独立安排", start: "09:00", durMin: 30 },
  ],
};
const before = structuredClone(state);
const result = collect(state, "gantt");
assert.deepEqual(result.projects, [
  ["项目 A", [
    { id: "a", group: "项目 A", title: "逆序排程", start: "2026-01-02", end: "2026-12-31", cat: "work" },
    { id: "a", group: "项目 A", title: "重复 ID", start: "2026-01-02", end: "2026-12-31", cat: "work" },
  ]],
  ["学习", [{ id: "b", group: "学习", title: "截止优先", start: "2026-02-01", end: "2026-03-01", cat: "study" }]],
  ["未分类任务", [{ id: "c", group: "未分类任务", title: "没有排程", start: "2026-01-01", end: "2026-01-01", cat: "work" }]],
]);
assert.equal(collect(state, "cards").events.length, 6, "保留独立时间块和截止事件");
for (const mode of ["wakeup", "swimlane"]) {
  const onlyBlocks = { blocks: state.blocks, get tasks() { throw Error("不需要读取任务"); } };
  assert.equal(collect(onlyBlocks, mode).blocks, state.blocks, "时间块引用保持不变");
}
assert.deepEqual(state, before, "统计不能修改原始任务和排程");

// 重复 ID 会共享同一组排程；逐任务复制并排序会退化为平方复杂度。
const count = 1500;
let dateReads = 0;
state = {
  tasks: Array.from({ length: count }, (_, i) => ({ id: "shared", title: `任务 ${i}` })),
  blocks: Array.from({ length: count }, (_, i) => ({
    id: `b${i}`, taskId: "shared", title: `排程 ${i}`, start: "09:00", durMin: 30,
    get date() { dateReads++; return i % 2 ? "2026-12-31" : "2026-01-01"; },
  })),
};
let sortedItems = 0;
const nativeSort = Array.prototype.sort;
Array.prototype.sort = function (...args) { sortedItems += this.length; return nativeSort.apply(this, args); };
let scaleResult;
try { scaleResult = collect(state, "gantt"); } finally { Array.prototype.sort = nativeSort; }
assert.ok(dateReads <= count * 4, `日期读取应随排程数线性增长，实际 ${dateReads}`);
assert.equal(scaleResult.projects[0][1].length, count);
assert.equal(scaleResult.projects[0][1].at(-1).end, "2026-12-31");
assert.equal(sortedItems, 0, "年度甘特无需对事件或排程排序");
const tied = {
  tasks: [{ id: "first", title: "早", due: "2026-01-01" }, { id: "done", title: "忽略", done: true, due: "2025-12-31" }],
  blocks: Array.from({ length: 80 }, (_, i) => ({ id: i, title: "同名" + i % 3, date: i % 3 ? "2026-02-01" : "2026-03-01" })),
};
const expected = ["first", ...tied.blocks.slice().sort((a,b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)).map(b => b.id)];
for (const [mode, cap] of [["cards", 16], ["milestone", 12], ["chronicle", 30]]) {
  assert.deepEqual(collect(tied, mode).events.map(e => e.id), expected.slice(0, cap), mode + "：截止与同名排程须保持完整排序的前缀");
}
console.log(`PASS: 项目日期边界、截止优先、孤立排程、重复 ID 和输入保护；${count} 条排程读取日期 ${dateReads} 次`);
