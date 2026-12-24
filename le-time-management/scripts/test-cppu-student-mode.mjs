import { readProductSource } from "./lib/read-product-source.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

/* 「我是 CPPU 学生」总闸回归守卫（v0.305.0）。
 *
 * 需求（用户原话）：「警大通知插件需要你先在设置中打开我是cppu学生按钮才显示」
 * → 「添加这个设置」。
 *
 * 这个闸只做一件事：警大系插件（现在只有 cppu-notify 一个，但它注册了七个视图）
 * 在**没打开**时不进侧栏 / 命令面板 / 手机底栏直达；打开后原样回来。
 * 插件的加载与 state.plugins[id].enabled 一概不碰 —— 关掉不该丢登录态与已同步内容。
 *
 * 这里钉住四件事，都是改的时候最容易只顾一半的：
 *   ① 判定口径：只认 "cppu" 前缀；视图 id 的 "plug:" 要先剥掉再判；
 *      偏好必须是布尔 true（"true" / 1 都不算开）。
 *   ② 开闸时返回**同一个数组引用**（pluginViews 是 live 数组，拷贝会让调用方拿到
 *      过期快照）；关闸时只摘 cppu，非 cppu 的相对顺序不能变。
 *   ③ 过滤必须收在 orderedPluginViews() 一处 —— 侧栏、翻页序、置顶表、插件顺序
 *      落库都从那儿取数，漏一处就会出现「侧栏没了但置顶槽还在」。
 *   ④ 源码接线：设置里有 cppu-mode 分区、命令面板按同一口径过滤、插件卡会说明
 *      「已隐藏」，且 setUiPreferences 真的写这个字段。
 */
import {
  CPPU_PLUGIN_PREFIX,
  isCppuPluginId,
  isCppuViewId,
  cppuStudentEnabled,
  filterCppuPluginViews,
  isCppuViewVisible,
} from "../src/cppuStudentMode.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => readProductSource(path.join(here, "..", rel), "utf8");

// ── ① 判定口径 ──────────────────────────────────────────────────
assert.equal(CPPU_PLUGIN_PREFIX, "cppu");

for (const id of ["cppu-notify", "cppu-credit", "cppu-award", "cppu"]) {
  assert.equal(isCppuPluginId(id), true, `${id} 属警大系`);
}
for (const id of ["school-notice", "shiguang-schedule", "exam-calendar", "not-cppu", "", "  cppu-notify"]) {
  assert.equal(isCppuPluginId(id), false, `${JSON.stringify(id)} 不属警大系`);
}
// 非字符串一律不算：插件表里混进 null / 数字时不能把普通插件一起藏掉。
for (const bad of [null, undefined, 0, 42, {}, []]) {
  assert.equal(isCppuPluginId(bad), false, `${JSON.stringify(bad)} 不是插件 id`);
}

// 视图 id 带 "plug:" 前缀，判定前必须剥掉 —— 这是最容易写错的一处。
assert.equal(isCppuViewId("plug:cppu-credit"), true);
assert.equal(isCppuViewId("cppu-credit"), true, "已经剥过前缀的也要认");
assert.equal(isCppuViewId("plug:shiguang-schedule"), false);
assert.equal(isCppuViewId("plug:not-cppu"), false, "中间含 cppu 不算前缀");
assert.equal(isCppuViewId(null), false);
assert.equal(isCppuViewId(undefined), false);

// 偏好只认布尔 true。
assert.equal(cppuStudentEnabled({ cppuStudent: true }), true);
for (const bad of [
  {},
  { cppuStudent: false },
  { cppuStudent: "true" },   // localStorage 里存成字符串很常见，但语义上不等于用户点了开关
  { cppuStudent: 1 },
  { cppuStudent: null },
  null,
  undefined,
]) {
  assert.equal(cppuStudentEnabled(bad), false, `${JSON.stringify(bad)} 不算开启`);
}

// ── ② 过滤口径 ──────────────────────────────────────────────────
const views = [
  { id: "plug:shiguang-schedule", pluginId: "shiguang-schedule" },
  { id: "plug:cppu-notify", pluginId: "cppu-notify" },
  { id: "plug:exam-calendar", pluginId: "exam-calendar" },
  { id: "plug:cppu-credit", pluginId: "cppu-credit" },
];

// 开闸：必须原样返回**同一个数组**，不能拷贝（pluginViews 是 live 数组）。
const keptSame = filterCppuPluginViews(views, { cppuStudent: true });
assert.equal(keptSame, views, "开闸时必须返回原数组引用");

// 关闸：只摘 cppu，其余相对顺序不变。
const closed = filterCppuPluginViews(views, { cppuStudent: false });
assert.deepEqual(closed.map((v) => v.id), [
  "plug:shiguang-schedule",
  "plug:exam-calendar",
], "关闸后只剩非警大视图，且顺序不变");

// 全被摘掉时给空数组 —— 「对不上时仍给空结果」是这套判定的负例重点。
const onlyCppu = [{ id: "plug:cppu-notify", pluginId: "cppu-notify" }];
assert.deepEqual(filterCppuPluginViews(onlyCppu, {}), []);
// 空输入不能炸。
assert.deepEqual(filterCppuPluginViews([], { cppuStudent: false }), []);

// 单个插件级判定（命令面板 / 插件卡用这个）。
assert.equal(isCppuViewVisible("cppu-notify", { cppuStudent: true }), true);
assert.equal(isCppuViewVisible("cppu-notify", { cppuStudent: false }), false);
assert.equal(isCppuViewVisible("shiguang-schedule", { cppuStudent: false }), true,
  "非警大插件不受这个闸影响");

// ── ③④ 源码接线 ────────────────────────────────────────────────
const prefs = read("src/uiPreferences.js");
const shell = read("src/shell.js");
const settings = read("src/views/settings.js");
const palette = read("src/commandPalette.js");
const pluginCard = read("src/views/settings/plugins.js");
const card = read("src/views/settings/cppuMode.js");

// 默认关 + normalize 只认严格 true。
assert.match(prefs, /cppuStudent: false/, "默认必须是关闭（用户要先在设置里打开）");
assert.match(prefs, /next\.cppuStudent = next\.cppuStudent === true;/, "normalize 必须严格判 true");

// 过滤收在一处：orderedPluginViews。
assert.match(shell, /function orderedPluginViews\(\) \{[^}]*filterCppuPluginViews/, 
  "orderedPluginViews 必须走过滤口径（侧栏 / 翻页 / 置顶表 / 落库的唯一取数口）");
assert.match(shell, /import \{[^}]*filterCppuPluginViews[^}]*\} from "\.\/cppuStudentMode\.js"/,
  "shell.js 必须从 cppuStudentMode.js 取判定");
// viewDef 必须挡：藏起来的视图不能被 switchTo 打开。
assert.match(shell, /if \(!v \|\| !isCppuViewVisible\(v\.pluginId, getUiPreferences\(\)\)\) return null;/,
  "viewDef 必须挡住被隐藏的视图");
// 手机底栏直达键要跟着门走（「成绩」就是 cppu-credit）。
assert.match(shell, /\.filter\(\(\[id\]\) => !isCppuViewId\(id\) \|\| cppuStudentEnabled\(getUiPreferences\(\)\)\)\)/,
  "APK 底栏直达键必须跟着开关走");
// 开关一变，侧栏要重绘；正停在警大页面时要被送回插件中心。
assert.match(shell, /addEventListener\("tide:ui-preferences-changed"/, "开关变化必须接偏好事件");
assert.match(shell, /switchTo\("market"\)/, "关掉时停在警大页面必须切回插件中心");

// 设置分区 + 卡片。
assert.match(settings, /id: "cppu-mode"/, "设置里必须有「警大专用」分区");
assert.match(settings, /label: "警大专用"/, "分区标题");
assert.match(settings, /我是 CPPU 学生/, "分区 hint / 关键词里要能搜到「我是 CPPU 学生」");
assert.match(card, /setUiPreferences\(\{ cppuStudent: on \}\)/, "开关必须真的写偏好");
assert.match(card, /role: "switch"/, "开关要是可访问的 switch");

// 命令面板与插件卡同口径，避免「能看到却点进去空白」。
assert.match(palette, /isCppuViewVisible\(rec\.id, getUiPreferences\(\)\)/,
  "命令面板必须按同一口径过滤警大插件");
assert.match(pluginCard, /已隐藏（设置 → 警大专用 → 我是 CPPU 学生）/, 
  "插件卡必须说明「插件是开着的、只是被隐藏了」");

console.log("PASS: CPPU student gate hides police-university plugins until switched on");
