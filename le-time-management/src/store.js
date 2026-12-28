// 全局状态 + 持久化 + 派生数据
import { api } from "./api.js";
import { migrateState } from "./migrations.js";
import { getTaskPreferences } from "./taskPreferences.js";
import { createPersistence } from "./persistence.js";

let state = null;
const subs = new Set();
const persistence = createPersistence({ write: (data) => api.saveData(data), snapshot: () => state });
let batchDepth = 0;
let batchDirty = false;
let blockIndex = null;
let taskIndex = null;

// 仅为一天内的整数分钟保留格式化结果。非标准输入仍按原有规则转换。
const clockCache = [];

export function uid(p = "id") {
  return `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/* ── 日期工具 ── */
export function fmtDate(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}
export function todayStr() { return fmtDate(new Date()); }
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return fmtDate(dt);
}
export function weekdayCN(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return "日一二三四五六"[new Date(y, m - 1, d).getDay()];
}
export function mmOf(hhmm) {
  // 排序、冲突检查的标准时刻不必拆分字符串或分配数组。
  if (/^\d\d:\d\d$/.test(hhmm)) {
    return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  }
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
export function hhmmOf(min) {
  min = ((min % 1440) + 1440) % 1440;
  if (clockCache[min]) return clockCache[min];
  const value = `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  if (Number.isInteger(min)) clockCache[min] = value;
  return value;
}
export function durLabel(m) {
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h} 小时`;
}
/** 两个 `YYYY-MM-DD` 之间的整天数（后者减前者）。用本地零点构造，躲开夏令时与时刻分量。 */
export function daysBetween(fromStr, toStr) {
  const [fy, fm, fd] = String(fromStr).split("-").map(Number);
  const [ty, tm, td] = String(toStr).split("-").map(Number);
  return Math.round((new Date(ty, tm - 1, td) - new Date(fy, fm - 1, fd)) / 86400000);
}

/* ── 初始化 / 结构归一化 ── */
export function normalizeState(raw = {}) {
  const next = raw && typeof raw === "object" ? raw : {};
  next.tasks = Array.isArray(next.tasks) ? next.tasks : [];
  next.blocks = Array.isArray(next.blocks) ? next.blocks : [];
  next.settings = next.settings && typeof next.settings === "object" && !Array.isArray(next.settings) ? next.settings : {};
  // 自定义背景已移除（v0.55.0）：这个键里可能压着几百 KB 的 base64 图片，留着只会白占备份体积。
  // 删在归一化处而不是写一次性迁移，是因为它同时覆盖「打开本地数据」与「导入旧备份」两条路径，
  // 而且幂等 —— 归一化每次加载都跑，删一个本来就不存在的键没有任何副作用。
  delete next.settings.background;
  next.plugins = next.plugins && typeof next.plugins === "object" && !Array.isArray(next.plugins) ? next.plugins : {};
  next.inbox = Array.isArray(next.inbox) ? next.inbox : [];
  next.automation = next.automation && typeof next.automation === "object" && !Array.isArray(next.automation) ? next.automation : {};
  return next;
}
// 每份排程只分桶一次。保留原数组顺序，避免改开始时间后，同一时刻的块按旧排序落位。
function indexBlock(block) {
  const date = block.date;
  let day = blockIndex.days.get(date);
  if (!day) {
    day = { blocks: [], sorted: null };
    blockIndex.days.set(date, day);
  }
  day.blocks.push(block);
  day.sorted = null;
  blockIndex.count++;
}
export async function initStore(seed) {
  persistence.reset();
  state = null;
  blockIndex = null;
  taskIndex = null;
  const raw = await api.loadData();
  const loaded = raw ?? seed;
  if (raw != null && (typeof raw !== "object" || Array.isArray(raw)
    || !Array.isArray(raw.tasks) || (raw.blocks != null && !Array.isArray(raw.blocks)))) {
    throw new Error("数据格式损坏，请重试读取或导入有效备份");
  }
  // 迁移放在 try 之外：数据来自更新版本时要显式报错，而不是静默换成种子数据
  state = normalizeState(migrateState(loaded));
  // 归一化剥掉 settings.background 只改了内存里的对象；不主动写一次的话，那份 base64 图片
  // 会一直躺在数据文件里，直到用户下次改点什么才顺手落盘。导入路径（replaceAll）自带 changed()，
  // 只有启动这条路径需要补这一下。
  if (loaded && typeof loaded === "object" && loaded.settings && "background" in loaded.settings) {
    queueSave().catch(() => {});
  }
  return state;
}
export function getState() { return state; }
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
function queueSave() { return persistence.flush(); }
function scheduleSave() { persistence.schedule(); }
export const subscribeSaveStatus = persistence.subscribe;
function emitChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("tide:state-changed"));
  subs.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
}
function changed() {
  if (blockIndex && blockIndex.source !== state.blocks) blockIndex = null;
  if (batchDepth > 0) { batchDirty = true; return; }
  emitChanged();
  scheduleSave();
}
// 仅请求持久化，不触发界面刷新/自动化。适合滑块、导航位置等高频设置。
export function persistSoon() { scheduleSave(); }
// 直接编辑 getState() 后的通用通知，允许同一数组中替换记录、换 ID 或调换顺序。
export function touch() {
  taskIndex = blockIndex = null;
  changed();
}
// 批量修改期间合并刷新与写盘，避免循环中每条记录都触发一次全局更新。
export async function batchChanges(fn) {
  batchDepth++;
  try { return await fn(); }
  finally {
    batchDepth--;
    if (batchDepth === 0 && batchDirty) {
      batchDirty = false;
      emitChanged();
      scheduleSave();
    }
  }
}

/* ── 任务 ── */
export function addTask(patch) {
  const defaults = getTaskPreferences(state.settings);
  const t = {
    id: uid("t"), title: "新任务", note: "", quad: defaults.defaultQuad, done: false, estMin: defaults.defaultEstMin,
    tags: [], project: "", due: null, dueTime: defaults.defaultDueTime, reminderEnabled: defaults.defaultReminderEnabled, reminderOffsets: null,
    createdAt: Date.now(), isNew: true, ...patch,
  };
  if (taskIndex?.source === state.tasks && taskIndex.count === state.tasks.length) {
    taskIndex.byId.set(t.id, t); // unshift 后，新记录就是同 ID 的首项
    taskIndex.count++;
  }
  state.tasks.unshift(t);
  changed(); return t;
}
export function updateTask(id, patch) {
  const t = taskById(id);
  if (t) {
    Object.assign(t, patch);
    if (t.id !== id) taskIndex = null;
    if (patch.title !== undefined) {
      for (const b of state.blocks) if (b.taskId === id) b.title = t.title;
    }
    changed();
  }
  return t;
}
export function removeTask(id) {
  const i = state.tasks.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [t] = state.tasks.splice(i, 1);
  state.blocks = state.blocks.filter((b) => b.taskId !== id);
  blockIndex = null;
  taskIndex = null;
  changed(); return t;
}
export function toggleTask(id) {
  const t = taskById(id);
  if (t) { t.done = !t.done; changed(); }
  return t;
}

export function markTaskSeen(id) {
  const t = taskById(id);
  if (t?.isNew) { t.isNew = false; changed(); }
  return t;
}

// 删除与撤销作为一个操作，完整保留关联排程。
export function deleteTaskUndoable(id) {
  const task = taskById(id);
  if (!task) return null;
  const snapshot = structuredClone({ task, blocks: state.blocks.filter((b) => b.taskId === id) });
  removeTask(id);
  return () => {
    if (taskById(id)) return;
    const blockIds = new Set(state.blocks.map((b) => b.id));
    const restored = snapshot.blocks.filter((b) => {
      if (blockIds.has(b.id)) return false;
      blockIds.add(b.id);
      return true;
    });
    state.tasks.unshift(snapshot.task);
    state.blocks = state.blocks.concat(restored);
    blockIndex = null;
    taskIndex = null;
    changed();
  };
}

// 一键清理已完成任务：按 ID 建索引，一次分组、一次删除，避免每个任务扫描全部排程。
// 撤销按「任务 + 它自己的排程」成对放回，且只恢复已经不存在的条目，避免覆盖用户事后重建的任务。
export function deleteDoneTasksUndoable() {
  const done = state.tasks.filter((t) => t.done);
  if (!done.length) return null;
  const blocksByTask = new Map(done.map((t) => [t.id, []]));
  for (const block of state.blocks) {
    const group = blocksByTask.get(block.taskId);
    if (group) group.push(block);
  }
  // 先生成快照，克隆失败时不改变当前数据。
  const snapshot = structuredClone(done.map((t) => ({ task: t, blocks: blocksByTask.get(t.id) })));
  state.tasks = state.tasks.filter((t) => !blocksByTask.has(t.id));
  state.blocks = state.blocks.filter((b) => !blocksByTask.has(b.taskId));
  blockIndex = null;
  taskIndex = null;
  changed();
  return () => {
    const taskIds = new Set(state.tasks.map((t) => t.id));
    const blockIds = new Set(state.blocks.map((b) => b.id));
    const tasks = [], blocks = [];
    for (const entry of snapshot) {
      if (taskIds.has(entry.task.id)) continue;
      taskIds.add(entry.task.id);
      tasks.push(entry.task);
      for (const block of entry.blocks) {
        if (blockIds.has(block.id)) continue;
        blockIds.add(block.id);
        blocks.push(block);
      }
    }
    if (!tasks.length) return;
    state.tasks = tasks.concat(state.tasks);
    state.blocks = state.blocks.concat(blocks);
    blockIndex = null;
    taskIndex = null;
    changed();
  };
}

export function placeTask(t, date, startMin = null, cat = "work") {
  const dur = Math.max(15, Number(t.estMin) || 30);
  const day = blocksOf(date);
  const busy = t.id ? day.filter((b) => b.taskId !== t.id) : day;
  let cursor = startMin ?? mmOf(getTaskPreferences(state.settings).autoScheduleStart);
  if (startMin === null) {
    for (const b of busy) {
      const start = mmOf(b.start), end = start + b.durMin;
      if (end <= cursor) continue;
      if (start - cursor >= dur) break;
      cursor = Math.max(cursor, end);
    }
  }
  if (!Number.isFinite(cursor) || cursor < 0 || cursor + dur > 1440) throw new Error("这一天没有足够的空闲时间");
  if (busy.some((b) => cursor < mmOf(b.start) + b.durMin && cursor + dur > mmOf(b.start))) throw new Error("这个时段已有安排，请选择空闲时段");
  // 验证成功后再替换所选日期的安排，保留其他日期的记录。
  if (day.length !== busy.length) {
    state.blocks = state.blocks.filter((b) => b.taskId !== t.id || b.date !== date);
    blockIndex = null;
  }
  return addBlock({ date, start: hhmmOf(cursor), durMin: dur, title: t.title, taskId: t.id || null, cat });
}

/* ── 时间块 ── */
export function blocksOf(dateStr) {
  // 导入 / 撤销会整体换数组。按引用和长度复核，空日期不占缓存。
  if (blockIndex?.source !== state.blocks || blockIndex.count !== state.blocks.length) {
    blockIndex = { source: state.blocks, count: 0, days: new Map() };
    for (const block of state.blocks) indexBlock(block);
  }
  const day = blockIndex.days.get(dateStr);
  if (!day) return [];
  day.sorted ??= day.blocks.slice().sort((a, b) => mmOf(a.start) - mmOf(b.start));
  return day.sorted.slice();
}
export function addBlock(patch) {
  const b = {
    id: uid("b"), date: todayStr(), start: "09:00", durMin: 30, title: "新时间块",
    taskId: null, cat: "work", createdAt: Date.now(), isNew: true, ...patch,
  };
  if (blockIndex?.source === state.blocks && blockIndex.count === state.blocks.length) indexBlock(b);
  state.blocks.push(b); changed(); return b;
}
export function updateBlock(id, patch) {
  const b = state.blocks.find((x) => x.id === id);
  if (b) {
    const oldDate = b.date;
    const orderChanged = patch.start !== undefined && patch.start !== b.start;
    Object.assign(b, patch);
    if (oldDate !== b.date) blockIndex = null;
    else if (orderChanged) {
      const day = blockIndex?.days.get(b.date);
      if (day) day.sorted = null;
    }
    changed();
  }
  return b;
}
export function removeBlock(id) {
  const i = state.blocks.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const [b] = state.blocks.splice(i, 1);
  const day = blockIndex?.source === state.blocks && blockIndex.days.get(b.date);
  if (day && blockIndex.count === state.blocks.length + 1) {
    const at = day.blocks.indexOf(b);
    if (at >= 0) {
      day.blocks.splice(at, 1);
      day.sorted = null;
      blockIndex.count--;
      if (!day.blocks.length) blockIndex.days.delete(b.date);
    }
  }
  changed(); return b;
}

export function markBlockSeen(id) {
  const b = state.blocks.find((x) => x.id === id);
  if (b?.isNew) { b.isNew = false; changed(); }
  return b;
}

/* ── 派生：某天的任务池（未安排且未完成） ── */
export function poolOf(dateStr, blocks = blocksOf(dateStr)) {
  const scheduled = new Set(blocks.map((b) => b.taskId).filter(Boolean));
  return state.tasks.filter((t) => !t.done && !scheduled.has(t.id));
}
function ensureTaskIndex() {
  if (taskIndex?.source === state.tasks && taskIndex.count === state.tasks.length) return taskIndex.byId;
  const byId = new Map();
  for (const task of state.tasks) {
    const id = task.id;
    if (!byId.has(id)) byId.set(id, task);
  }
  taskIndex = { source: state.tasks, count: state.tasks.length, byId };
  return byId;
}
export function taskById(id) { return ensureTaskIndex().get(id); }

/* ── 象限取任务 ── */
// v0.52.0 拖拽排序：显式 order 优先（无 order 兜底 Infinity → 落回原 due 规则），
// done 仍是最外层分组键（完成的永远沉底），order 只在「同象限 + 同完成态」内生效。
function compareTasks(a, b) {
  return Number(a.done) - Number(b.done) ||
    ((a.order ?? Infinity) - (b.order ?? Infinity)) ||
    (a.due || "9999").localeCompare(b.due || "9999");
}
export function tasksOfQuad(q) {
  return state.tasks
    .filter((t) => t.quad === q)
    .sort(compareTasks);
}
export function tasksByQuadrant() {
  const groups = new Map();
  for (const t of state.tasks) {
    if (!groups.has(t.quad)) groups.set(t.quad, []);
    groups.get(t.quad).push(t);
  }
  for (const group of groups.values()) group.sort(compareTasks);
  return groups;
}

// 拖拽落点：把 dragId 的任务移到 overId 的前/后。
// 懒回填：本象限同完成态首次拖拽时才给整组写 order（0..n-1），老数据无感、无迁移。
// 只允许同象限 + 同完成态之间换位，跨组调用是 no-op（完成沉底语义不破坏）。
export function moveTaskRelative(dragId, overId, before = true) {
  if (!dragId || dragId === overId) return;
  const drag = taskById(dragId);
  const over = overId ? taskById(overId) : null;
  if (!drag || (overId && !over)) return;
  if (over && (over.quad !== drag.quad || over.done !== drag.done)) return;
  const group = state.tasks.filter((t) => t.quad === drag.quad && t.done === drag.done);
  // seq 排序键必须与 tasksOfQuad 完全一致（done→order→due，无尾键、稳定排序保持数组序）：
  // 首次回填 order 的基准 = 渲染序，否则「插到相邻卡前面」在 DOM 序与 store 序里落点不同
  // （实测探针抓到：createdAt 尾键让回填基准与 DOM 错位，拖拽落点跳位）
  const seq = group.sort(compareTasks);
  const rest = seq.filter((t) => t.id !== dragId);
  const at = over ? rest.findIndex((t) => t.id === overId) : rest.length;
  if (at < 0) return;
  rest.splice(before ? at : at + 1, 0, drag);
  rest.forEach((t, i) => { t.order = i; });
  changed();
}

// 跨象限拖放：保留任务的完成态，并按落点插入目标象限的同完成态分组。
// overId 为 null 表示落在该分组末尾；与本象限拖放一样回填 order，不影响另一完成态分组。
export function moveTaskToQuad(dragId, targetQuad, overId = null, before = true) {
  const drag = taskById(dragId);
  const quad = Number(targetQuad);
  if (!drag || !Number.isInteger(quad) || quad < 1 || quad > 4) return drag || null;
  if (quad === drag.quad) {
    if (overId) moveTaskRelative(dragId, overId, before);
    return drag;
  }
  const over = overId ? taskById(overId) : null;
  if (overId && (!over || over.quad !== quad || over.done !== drag.done)) return drag;
  const seq = state.tasks
    .filter((t) => t.quad === quad && t.done === drag.done)
    .sort(compareTasks);
  const at = over ? seq.findIndex((t) => t.id === overId) : seq.length;
  if (at < 0) return drag;
  drag.quad = quad;
  seq.splice(before ? at : at + 1, 0, drag);
  seq.forEach((t, i) => { t.order = i; });
  changed();
  return drag;
}

/* ── 插件状态 ── */
export function pluginState(id) {
  if (!state.plugins[id]) state.plugins[id] = { enabled: true, storage: {} };
  state.plugins[id].storage ??= {};
  return state.plugins[id];
}
export function setPluginEnabled(id, on) {
  pluginState(id).enabled = on; changed();
}
export function removePluginState(id) {
  if (state.plugins[id]) {
    delete state.plugins[id];
    changed();
  }
}
export function replaceAll(next) {
  state = normalizeState(migrateState(next));
  blockIndex = null;
  taskIndex = null;
  changed();
}
export function saveNow() {
  return queueSave();
}

export const CATEGORIES = [
  { id: "work", label: "工作" },
  { id: "study", label: "学习" },
  { id: "sport", label: "运动" },
  { id: "life", label: "生活" },
  { id: "rest", label: "休息" },
];
export function catLabel(c) { return (CATEGORIES.find((x) => x.id === c) || {}).label || c; }
