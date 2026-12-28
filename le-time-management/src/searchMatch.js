// 搜索打分：中文标题 / 关键词的**拼音首字母缩写**匹配。
//
// 为什么单开一个模块：设置页左栏搜索与全局命令面板（Ctrl+K）必须同一套口径 ——
// 两处各写一份「先标题、再拼音、最后关键词」的打分，改一处必然飘一处。
//
// 为什么按「词段」而不是整串（v0.172.0 改）：
//   旧写法把 `title + " " + keywords` 拼成一整串再 `includes`，于是「zt」会命中
//   「顶部任务统计居中」（首字母串 dbrwtjjz 里恰好有 zt）、「界面缩放」（关键词
//   「整体缩放」→ ztsf）、「记住密码」（关键词「本机保存」→ bjbcjm 里有 bj）……
//   用户真正要找的「字体模式 / 文字大小」反被挤到第八位。
//   缩写匹配只认**词的开头**才符合直觉：字体 → zt（全等）、字体着色 → ztzs（前缀）。
//
// 分层（分数从高到低，都是「越大越靠前」）：
//   1000 标题全等 → 800 标题前缀 → 780/740 标题词段缩写全等/前缀
//   → 700 标题整串缩写前缀 → 640 关键词词段缩写全等 → 600 标题包含
//   → 350 副标题包含 → 250 关键词包含 → -1 不匹配
// 标题类一律压过关键词类：用户在界面上看到的是标题，命中的也应该是它。
import { pinyinInitialsOf } from "./pinyinInitial.js";

export const normalizeSearchText = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();

// 词段分隔：空白与中英标点（括号、斜杠、破折号都算边界）。
// 「通知叠成一张（鼠标悬停展开）」切成「通知叠成一张」「鼠标悬停展开」两段，
// 于是缩写 zt 只匹配前一段、sbxtzk 只匹配后一段，不会互相串味。
const SEGMENT_SPLIT = /[\s\u3000·・,，.。、;；:：!！?？/\\|()（）\[\]【】{}<>《》""''‘’“”+＋&＆_~～^*#@$%—–\-]+/;

/** 把一段文本切成词段（空白 / 标点分隔，已去掉空段）。 */
export function searchSegments(text) {
  return String(text ?? "").split(SEGMENT_SPLIT).filter(Boolean);
}

/** 一段文本里每个词段的拼音首字母缩写，去重后返回。 */
export function abbreviationSegments(text) {
  const out = new Set();
  for (const segment of searchSegments(text)) {
    const abbr = pinyinInitialsOf(segment);
    if (abbr) out.add(abbr);
  }
  return [...out];
}

const SCORE = {
  TITLE_EXACT: 1000,
  TITLE_PREFIX: 800,
  TITLE_ABBR_EXACT: 780,
  TITLE_ABBR_PREFIX: 740,
  TITLE_FULL_ABBR_PREFIX: 700,
  KEYWORD_ABBR_EXACT: 640,
  TITLE_CONTAINS: 600,
  SUB_CONTAINS: 350,
  KEYWORD_CONTAINS: 250,
};

// 设置搜索与全局命令面板会在用户连续输入时反复给同一条目做归一化和拼音转换。
// 条目对象在面板生命周期内保持不变，因此按对象缓存索引；原始字段变化时自动重建，
// 这样既避免热路径重复计算，也不把旧索引带到动态注册的外部条目上。
const entryIndexCache = new WeakMap();
function indexedSearchEntry(entry) {
  const { title, sub, keywords } = entry;
  const cached = entryIndexCache.get(entry);
  if (cached && cached.rawTitle === title && cached.rawSub === sub && cached.rawKeys === keywords) return cached;
  const next = {
    rawTitle: title, rawSub: sub, rawKeys: keywords,
    title: normalizeSearchText(title),
    sub: normalizeSearchText(sub),
    keys: normalizeSearchText(keywords),
  };
  entryIndexCache.set(entry, next);
  return next;
}

/**
 * 单个条目对查询词打分；返回负数表示不匹配。
 * entry = { title, sub?, keywords? }，字段缺省都当空串处理。
 */
export function scoreSearchEntry(entry, query) {
  const q = normalizeSearchText(query);
  if (!q) return 0;
  const indexed = indexedSearchEntry(entry);
  const { title, sub, keys } = indexed;
  if (title && title === q) return SCORE.TITLE_EXACT;
  if (title && title.startsWith(q)) return SCORE.TITLE_PREFIX;
  if (/^[a-z0-9]+$/.test(q)) {
    // 中文输入和原文前缀不需要遍历长插件说明，首次缩写查询再按需建立索引。
    indexed.titleAbbrs ??= abbreviationSegments(indexed.rawTitle);
    // 设置关键词只认词段全等，避免「整体缩放」抢走「字体」的 zt。
    if (indexed.titleAbbrs.includes(q)) return SCORE.TITLE_ABBR_EXACT;
    if (indexed.titleAbbrs.some((abbr) => abbr.startsWith(q))) return SCORE.TITLE_ABBR_PREFIX;
    indexed.titleInitials ??= pinyinInitialsOf(indexed.rawTitle);
    if (indexed.titleInitials.startsWith(q)) return SCORE.TITLE_FULL_ABBR_PREFIX;
    indexed.keywordAbbrs ??= abbreviationSegments(indexed.rawKeys);
    if (indexed.keywordAbbrs.includes(q)) return SCORE.KEYWORD_ABBR_EXACT;
  }
  if (title && title.includes(q)) return SCORE.TITLE_CONTAINS;
  if (sub && sub.includes(q)) return SCORE.SUB_CONTAINS;
  if (keys && keys.includes(q)) return SCORE.KEYWORD_CONTAINS;
  return -1;
}

/** 只要「匹配 / 不匹配」时用这个（分类筛选那种不需要排序的场景）。 */
export function matchesSearchEntry(entry, query) {
  return scoreSearchEntry(entry, query) >= 0;
}

// 任务和排程不同于设置项：字段都是用户内容，允许中段、跳字简写，但不能跨字段拼接。
export const normalizeRecordQuery = text => String(text ?? "").replace(/\s+/g, "").toLowerCase();

export function taskSearchFields(t) {
  return [t.title, t.note, t.project, ...(t.tags || [])];
}

// 索引与视图同寿命。多数输入是中文，首次输入字母时才生成首字母串。
export function indexRecord(fields) {
  return fields.map(value => ({ text: normalizeRecordQuery(value), initials: null }));
}

function isSubsequence(text, q) {
  if (q.length < 2 || q.length > text.length) return false;
  let from = 0;
  for (const char of q) {
    const index = text.indexOf(char, from);
    if (index < 0) return false;
    from = index + 1;
  }
  return true;
}

// 接收已归一化的查询。同一条记录按标题、其余字段的顺序判定，逐项降权。
export function scoreRecord(fields, q) {
  if (!q) return 0;
  const initialsQuery = /^[a-z0-9]+$/.test(q);
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    const text = field.text;
    if (!text) continue;
    if (i === 0 && text === q) return SCORE.TITLE_EXACT;
    if (i === 0 && text.startsWith(q)) return SCORE.TITLE_PREFIX;
    if (text.includes(q)) return i === 0 ? SCORE.TITLE_CONTAINS : SCORE.SUB_CONTAINS;
    if (!initialsQuery) continue;
    const letters = field.initials ??= pinyinInitialsOf(text);
    if (i === 0 && letters === q) return SCORE.TITLE_ABBR_EXACT;
    if (i === 0 && letters.startsWith(q)) return SCORE.TITLE_FULL_ABBR_PREFIX;
    if (letters.includes(q)) return i === 0 ? 550 : 300;
    if (isSubsequence(letters, q)) return i === 0 ? 450 : 200;
  }
  return -1;
}
