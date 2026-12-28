// 全局搜索 / 命令面板：任务、时间块、插件与常用命令统一入口。
import * as S from "./store.js";
import { el } from "./ui.js";
import { getRegistry, onNavChanged, pluginViews } from "./pluginHost.js";
import { computePluginShortcutMap, getPluginShortcutCustoms } from "./pluginShortcuts.js";
import { pluginShortcutEntries } from "./pluginShortcutEntries.js";
import { openTaskDrawer } from "./views/drawer.js";
import { openQuickCapture } from "./capture.js";
import { closeLayer } from "./motion.js";
import { SETTINGS_SEARCH_ENTRIES, SETTINGS_SECTION_LABELS } from "./settingsSearchIndex.js";
import { indexRecord, normalizeRecordQuery, scoreRecord, scoreSearchEntry, taskSearchFields } from "./searchMatch.js";
import { insertRanked } from "./limitedList.js";
import { createKeyedNodes } from "./keyedNodes.js";
import { captureUiShot, uiShotSupported } from "./uiShot.js";
import { getUiPreferences } from "./uiPreferences.js";
import { isCppuViewVisible } from "./cppuStudentMode.js";

let modal = null;
let input = null;
let list = null;
let activeIndex = 0;
let visible = [];
let cachedEntries = null;
let previousQuery = "";
let matchingRecords = [];
let cachedDay = "";
let stopWatching = null;
let reconcileResults = null;
const byTitle = new Intl.Collator("zh-CN").compare;
const compareResults = (a, b) => b.score - a.score || byTitle(a.entry.title, b.entry.title);

// 内联 SVG（stroke 风格，跟随 currentColor）：手机端命令面板要显示类型图标与关闭按钮，
// 不走 Icons8 PNG——省一次网络/文件加载，且深浅主题自动跟随文字色。
const SVG = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const SEARCH_ICON = SVG('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>');
const CLOSE_ICON = SVG('<path d="M18 6 6 18M6 6l12 12"/>');
const KIND_ICONS = {
  "命令": SVG('<path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z"/>'),
  "导航": SVG('<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z"/>'),
  "任务": SVG('<circle cx="12" cy="12" r="10"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/>'),
  "已完成任务": SVG('<circle cx="12" cy="12" r="10"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/>'),
  "时间块": SVG('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  "设置": SVG('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06-.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06-.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  // 插件类条目的兜底图标（随包 PNG 加载失败 / 外来插件没有图标时）——齿轮。
  "插件": SVG('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  "已停用插件": SVG('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
};
function iconSpan(cls, svg) {
  const s = el("span", { class: cls, "aria-hidden": "true" });
  s.innerHTML = svg;
  return s;
}
// 插件条目用插件自己的随包图标（public/icons/plugins/<id>.png，Icons8 Color 彩色风格，
// 与主导航/插件中心同一套）；没有随包图标的（外来插件等）回落齿轮 SVG。
function kindIconNode(item) {
  if (item.pluginId) {
    const s = el("span", { class: `cmd-kind-ico cmd-kind-plugin${item.kind === "已停用插件" ? " off" : ""}`, "aria-hidden": "true" });
    const img = el("img", {
      class: "cmd-kind-img",
      src: `/icons/plugins/${encodeURIComponent(item.pluginId)}.png`,
      alt: "", loading: "lazy", decoding: "async", draggable: "false",
    });
    img.addEventListener("error", () => { s.innerHTML = KIND_ICONS["插件"]; }, { once: true });
    s.append(img);
    return s;
  }
  return iconSpan("cmd-kind-ico", KIND_ICONS[item.kind] || "");
}

function navigate(view) {
  window.dispatchEvent(new CustomEvent("tide:navigate", { detail: view }));
}

function normalize(text) { return String(text || "").trim().toLowerCase(); }
// 打分与设置页左栏搜索同一套（src/searchMatch.js）：标题 → 标题词段缩写 → 关键词词段缩写。
// 「zt」在两边都只会落到「字体模式 / 文字大小」这类真的以「字体」开头的条目上。
function score(entry, q, compact) {
  if (!q) return entry.priority || 0;
  if (entry.task || entry.block) {
    // store 更新时会丢弃整批条目和候选集，连续输入无需反复拼接每条记录的全部字段。
    if (!entry.fields) {
      const t = entry.task, b = entry.block;
      entry.fields = indexRecord(t
        ? [...taskSearchFields(t), t.due && `截止 ${t.due}`, t.due && t.dueTime]
        : [b.title, b.date, b.start, S.durLabel(b.durMin), b.cat]);
    }
    return scoreRecord(entry.fields, compact);
  }
  return scoreSearchEntry(entry, q);
}

function entries(today) {
  const core = [
    { kind: "命令", title: "快速捕获", sub: "粘贴一句话，自动识别日期和时间", keywords: "capture 新建 收集", priority: 90, run: () => openQuickCapture() },
    { kind: "命令", title: "新建任务", sub: "创建一条任务并立即编辑", keywords: "task 待办", priority: 85, run: () => { const t = S.addTask({ title: "新任务" }); navigate("quadrant"); setTimeout(() => openTaskDrawer(t.id), 40); } },
    { kind: "导航", title: "今天的时间块", sub: today, keywords: "today 日程 时间轴", priority: 80, run: () => { S.getState().settings.lastDate = S.todayStr(); S.persistSoon(); navigate("timeblock"); } },
    { kind: "导航", title: "任务表", sub: "任务优先级", keywords: "quadrant 任务 任务表 四象限", priority: 70, run: () => navigate("quadrant") },
    { kind: "导航", title: "插件中心", sub: "搜索、启停和管理插件", keywords: "plugin market 插件", priority: 70, run: () => navigate("market") },
    { kind: "导航", title: "设置", sub: "提醒、同步、快捷键、插件权限", keywords: "settings 配置", priority: 60, run: () => navigate("settings") },
    // 桌面端专属：手机端截不了自己的渲染层（见 src/uiShot.js 的说明），直接不出现。
    ...(uiShotSupported() ? [{
      kind: "命令", title: "生成界面演示图", sub: "把当前界面截成 PNG 存到下载目录",
      keywords: "screenshot shot 截图 界面图片 演示图 配图 出图 capture",
      priority: 55,
      // 面板自身会先关闭（run 里已经 closeCommandPalette），延时是为了等遮罩收完再截。
      run: () => captureUiShot({ delay: 320 }),
    }] : []),
  ];

  const tasks = S.getState().tasks.map((t) => ({
    kind: t.done ? "已完成任务" : "任务",
    title: t.title, task: t,
    priority: t.done ? 5 : 30,
    run: () => { navigate("quadrant"); setTimeout(() => openTaskDrawer(t.id), 40); },
  }));

  const blocks = S.getState().blocks.map((b) => ({
    kind: "时间块",
    title: b.title, block: b,
    priority: b.date === today ? 35 : 12,
    run: () => { S.getState().settings.lastDate = b.date; S.persistSoon(); navigate("timeblock"); },
  }));

  const settings = SETTINGS_SEARCH_ENTRIES.map((item) => ({
    kind: "设置",
    title: item.title,
    sub: `设置 · ${SETTINGS_SECTION_LABELS[item.section] || item.section}`,
    keywords: item.keywords,
    // 空查询时让命令、导航、插件和真实任务优先；一旦输入关键词，匹配分仍会把设置项顶上来。
    priority: 4,
    run: () => window.dispatchEvent(new CustomEvent("tide:open-settings", { detail: { section: item.section, target: item.title } })),
  }));

  const regs = getRegistry();
  // 生效的 Alt 字母（与侧栏徽标同一套分配规则），有就亮在副标题里
  const shortcutMap = computePluginShortcutMap(pluginShortcutEntries(), getPluginShortcutCustoms());
  // v0.305.0：「我是 CPPU 学生」关着时警大系插件不进搜索结果 —— 留着的话点进去是
  // 一片空白（视图根本没注册到侧栏），副标题还会说「插件已开启」，自相矛盾。
  const plugins = regs.filter((rec) => isCppuViewVisible(rec.id, getUiPreferences())).map((rec) => {
    const man = rec.manifest || {};
    const pv = pluginViews.find((v) => v.pluginId === rec.id);
    const enabled = S.pluginState(rec.id).enabled !== false;
    const sc = enabled && pv ? shortcutMap.get(rec.id)?.letter || "" : "";
    return {
      kind: enabled ? "插件" : "已停用插件",
      pluginId: rec.id,
      title: man.name || rec.id,
      sub: enabled && pv ? (sc ? `打开插件 · Alt+${sc}` : "打开插件") : enabled ? "插件已开启 · 前往插件设置" : "插件已关闭 · 前往插件设置",
      keywords: `${rec.id} ${man.description || ""} ${man.author || ""}`,
      priority: enabled ? 40 : 10,
      run: () => enabled && pv ? navigate(`plug:${pv.id}`) : navigate("settings"),
    };
  });
  return { commands: [...core, ...settings, ...plugins], records: [...tasks, ...blocks] };
}

function subtitle(item) {
  const { task: t, block: b } = item;
  if (t) return [t.project, t.due ? `截止 ${t.due}${t.dueTime ? ` ${t.dueTime}` : ""}` : "", ...(t.tags || [])].filter(Boolean).join(" · ");
  if (b) return `${b.date} ${b.start} · ${S.durLabel(b.durMin)}`;
  return item.sub;
}

function createResultRow(item) {
  const sub = subtitle(item);
  const row = el("button", { class: "cmd-row", type: "button" },
    el("span", { class: "cmd-kind" }, kindIconNode(item), el("span", { class: "cmd-kind-text" }, item.kind)),
    el("span", { class: "cmd-main" }, el("b", {}, item.title), sub ? el("small", {}, sub) : null),
    el("span", { class: "cmd-enter" }),
  );
  row.addEventListener("mouseenter", () => selectResult(visible.indexOf(item)));
  row.addEventListener("click", () => run(visible.indexOf(item)));
  return row;
}

function markSelected(row, selected) {
  if (row.classList.contains("on") === selected) return;
  row.classList.toggle("on", selected);
  row.querySelector(".cmd-enter").textContent = selected ? "↵" : "";
}

function renderResults(resetSelection = false) {
  if (!list || !input) return;
  const q = normalize(input.value);
  const compact = normalizeRecordQuery(q);
  const today = S.todayStr();
  if (!cachedEntries || cachedDay !== today) {
    cachedEntries = entries(today);
    cachedDay = today;
    previousQuery = "";
    matchingRecords = [];
  }
  const ranked = [];
  // 设置关键词要求完整缩写，前缀未命中也可能在继续输入后命中，必须单独打分。
  for (const entry of cachedEntries.commands) {
    const value = score(entry, q, compact);
    if (value >= 0) insertRanked(ranked, { entry, score: value }, 30, compareResults);
  }
  // 记录的原文、首字母和跳字匹配都能随追加字符收窄。必须保留全部命中，不能只搜前 30 行。
  const candidates = previousQuery && compact.startsWith(previousQuery) ? matchingRecords : cachedEntries.records;
  matchingRecords = [];
  for (const entry of candidates) {
    const value = score(entry, q, compact);
    if (value < 0) continue;
    if (compact) matchingRecords.push(entry);
    insertRanked(ranked, { entry, score: value }, 30, compareResults);
  }
  previousQuery = compact;
  if (ranked.length && ranked.length === visible.length && ranked.every(({ entry }, i) => entry === visible[i])) {
    if (resetSelection) selectResult(0);
    return;
  }
  visible = ranked.map(x => x.entry);
  activeIndex = resetSelection ? 0 : Math.max(0, Math.min(activeIndex, visible.length - 1));
  if (!visible.length) {
    const query = input.value.trim();
    reconcileResults([{ key: "empty", signature: query, create: () => el("div", { class: "cmd-empty", role: "status" },
      `没有找到“${query}”。任务和时间块支持原文、拼音首字母和跳字简写，例如 sxjm 或 sjm。`) }]);
    return;
  }
  // 只保留当前显示的最多 30 行，重排时保留图标和文本，刷新数据后不再持有旧任务。
  reconcileResults(visible.map(item => ({ key: item, signature: item, create: () => createResultRow(item) })));
  visible.forEach((_, idx) => markSelected(list.children[idx], idx === activeIndex));
}

function selectResult(index, scroll = false) {
  if (!list || !visible.length) return;
  const next = Math.max(0, Math.min(visible.length - 1, index));
  if (next === activeIndex) return;
  const oldRow = list.children[activeIndex], row = list.children[next];
  markSelected(oldRow, false);
  activeIndex = next;
  markSelected(row, true);
  if (scroll) row.scrollIntoView({ block: "nearest" });
}

function run(index = activeIndex) {
  const item = visible[index];
  if (!item) return;
  closeCommandPalette();
  try { item.run(); } catch (e) { console.error(e); }
}

function closeCommandPalette() {
  if (!modal) return;
  const closingModal = modal;
  const closingMask = modal._mask;
  stopWatching?.();
  stopWatching = null;
  modal = input = list = null;
  visible = [];
  cachedEntries = null;
  matchingRecords = [];
  previousQuery = "";
  reconcileResults = null;
  closeLayer(closingModal, closingMask);
}

function openCommandPalette(initialQuery = "") {
  if (modal) { input.value = initialQuery; renderResults(true); input.focus(); return; }
  activeIndex = 0;
  const mask = el("div", { class: "cmd-mask", onclick: closeCommandPalette });
  // v0.184.0：框内不再写中文占位词，只留左边那颗放大镜（用户：「删除所有搜索框内的
  // 中文，仅保留搜索图标」）；无障碍与键盘提示仍走 aria-label / title。
  input = el("input", { class: "cmd-input", type: "search", placeholder: "", value: initialQuery, "aria-label": "全局搜索", title: "搜索任务、时间块、插件、设置，或输入命令" });
  // 手机端没有 Esc 键：始终渲染一个 ✕ 关闭按钮（kbd Esc 仅桌面显示，见 CSS）。
  const closeBtn = el("button", { class: "cmd-close", type: "button", "aria-label": "关闭搜索", onclick: closeCommandPalette });
  closeBtn.innerHTML = CLOSE_ICON;
  list = el("div", { class: "cmd-list", role: "listbox" });
  reconcileResults = createKeyedNodes(list);
  modal = el("div", { class: "cmd-palette", role: "dialog", "aria-label": "全局搜索与命令面板" },
    el("div", { class: "cmd-search" }, iconSpan("cmd-search-ico", SEARCH_ICON), input, closeBtn, el("kbd", {}, "Esc")),
    list,
    el("div", { class: "cmd-foot" },
      el("span", { class: "foot-desktop" }, "↑↓ 选择 · Enter 打开 · Ctrl+K 随时呼出"),
      el("span", { class: "foot-mobile" }, "点按条目直接打开 · 点按空白处收起"),
    ),
  );
  modal._mask = mask;
  const refresh = () => { cachedEntries = null; renderResults(); };
  const offStore = S.subscribe(refresh);
  const offNav = onNavChanged(refresh);
  window.addEventListener("tide:ui-preferences-changed", refresh);
  stopWatching = () => {
    offStore();
    offNav();
    window.removeEventListener("tide:ui-preferences-changed", refresh);
  };
  input.addEventListener("input", () => { list.scrollTop = 0; renderResults(true); });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") { e.preventDefault(); selectResult(activeIndex + 1, true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); selectResult(activeIndex - 1, true); }
    else if (e.key === "Enter") { e.preventDefault(); run(); }
    else if (e.key === "Escape") { e.preventDefault(); closeCommandPalette(); }
  });
  document.body.append(mask, modal);
  renderResults();
  const field = input;
  setTimeout(() => { if (input === field) { field.focus(); field.select(); } }, 0);
}

export function initCommandPalette() {
  document.addEventListener("keydown", (e) => {
    const target = e.target;
    const inField = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCommandPalette();
      return;
    }
    if (e.key === "Escape" && modal && !inField) closeCommandPalette();
  });
  window.addEventListener("tide:command-palette", () => openCommandPalette());
}
