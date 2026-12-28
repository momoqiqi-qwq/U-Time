// 「我是 CPPU 学生」总开关（v0.305.0）
//
// 为什么需要它：cppu-notify 一个插件注册了七个视图（通知 / 一卡通 / 教务 / 成绩 /
// 考勤风险 / 校历 / 获奖名单…），对非警大用户全是噪音 —— 他们要的是「学校通知网站」
// 那种通用抓取插件。所以给一个身份开关：关着时这些视图整体不进侧栏、不进命令面板、
// 不进手机底栏直达；开着时与以前完全一致。
//
// 口径三条（改之前先读）：
// 1) **只过滤显示，不动插件加载**。插件照常 load、storage 照常读写 —— 关掉再打开，
//    登录态与已同步的数据都还在。想真正停用请去插件管理的开关，那是另一回事。
// 2) **判定只看插件 id 前缀**，不看视图 id 里的关键字：视图 id 是插件自己起的名字，
//    靠 `cppu-` 猜出来的结论迟早和 manifest 对不上。
// 3) **本模块零依赖**（不 import uiPreferences / store），偏好由调用方传进来：
//    `cppuStudentEnabled(getUiPreferences())`。这样 scripts 里能直接 import 做纯断言，
//    不必给 window / document 打桩。
//
// 消费方：shell.js（orderedPluginViews / viewDef / ensureActiveView / renderNav 的
// 手机底栏直达）、commandPalette.js、views/settings/plugins.js、views/settings/cppuMode.js。

/** 警大系插件的 id 前缀。现在只有 cppu-notify 一个，但它的视图有一串。 */
export const CPPU_PLUGIN_PREFIX = "cppu";

/** `cppu-notify` → true；`school-notice` / `shiguang-schedule` → false。 */
export function isCppuPluginId(pluginId) {
  return typeof pluginId === "string" && pluginId.startsWith(CPPU_PLUGIN_PREFIX);
}

/** 视图 id 可能是 `cppu-credit`，也可能是导航用的 `plug:cppu-credit`。 */
export function isCppuViewId(viewId) {
  const raw = String(viewId ?? "").replace(/^plug:/, "");
  return isCppuPluginId(raw);
}

/** 偏好里只有显式 true 才算开（缺键 / 老存档 / "true" 字符串都按关处理）。 */
export function cppuStudentEnabled(prefs) {
  return prefs?.cppuStudent === true;
}

/**
 * 把 cppu 系插件的视图摘掉。
 * 开启时**返回原数组本身**（不拷贝）：pluginViews 是个 live 数组，各处拿到的必须是同一份
 * 快照口径，多一层拷贝会让「注册完新视图但列表还是旧的」这类时序问题重新出现。
 */
export function filterCppuPluginViews(views, prefs) {
  const list = Array.isArray(views) ? views : [];
  if (cppuStudentEnabled(prefs)) return list;
  return list.filter((view) => !isCppuPluginId(view?.pluginId));
}

/** 某个插件此刻的视图该不该出现在界面里（非 cppu 插件恒为 true）。 */
export function isCppuViewVisible(pluginId, prefs) {
  return !isCppuPluginId(pluginId) || cppuStudentEnabled(prefs);
}
