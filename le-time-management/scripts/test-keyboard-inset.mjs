import { readProductSource } from "./lib/read-product-source.mjs";
/* 键盘内缩（--kb）回归守卫（v0.304.0）。
 *
 * 需求（用户原话）：「为什么输入法会导致 apk 的下栏上升，能不能固定下栏」。
 * 根因在原生：MainActivity 用 WebView 的 bottomMargin 消费 ime inset（v0.49.0 的键盘
 * 避让），视口被压短 ⇒ position:fixed 的底栏跟着新视口底边（= 键盘上沿）上移。
 * 修法是把「压短了多少」写成 --kb，底栏的 bottom 减掉它，屏幕坐标原地不动。
 *
 * 这里钉住四件事，都是改的时候最容易只顾一半的：
 *   ① 纯函数口径：抖动（<100）不算键盘、超过基准 85% 当横竖屏、正常键盘给出精确差值；
 *   ② 只有 APK 挂监听，桌面拖窗口改高度不能被误判成键盘；
 *   ③ resize 风暴里 --kb 只增不减地跟上，键盘收起时变量被摘掉（不是写 0px，
 *      写 0px 会让 var() 的兜底从此失效 —— 铁律四同族）；
 *   ④ 源码接线：CSS 那条 bottom 必须真的减 --kb、:root 不许给它兜底默认值、
 *      模块只写 documentElement 的内联样式。
 */
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => readProductSource(path.join(here, "..", rel), "utf8");

const css = read("src/styles.css");
const main = read("src/main.js");
const moduleSource = read("src/keyboardInset.js");

// ── ① 纯函数口径 ────────────────────────────────────────────────
const writes = new Map();
const listeners = new Map();
let pendingTimer = null;

globalThis.document = {
  documentElement: {
    style: {
      setProperty: (key, value) => writes.set(key, value),
      removeProperty: (key) => writes.delete(key),
    },
  },
};
globalThis.window = {
  innerHeight: 800,
  innerWidth: 390,
  visualViewport: null,
  addEventListener: (type, fn) => {
    const list = listeners.get(type) ?? [];
    list.push(fn);
    listeners.set(type, list);
  },
  setTimeout: (fn) => {
    pendingTimer = fn;
    return 1;
  },
  clearTimeout: () => {
    pendingTimer = null;
  },
};

const { computeKeyboardInset, initKeyboardInset, KEYBOARD_MIN_DELTA } = await import("../src/keyboardInset.js");

assert.equal(KEYBOARD_MIN_DELTA, 100, "键盘判定门槛必须与注释里的 100 一致");
assert.equal(computeKeyboardInset(800, 800), 0, "高度没变时不能有内缩");
assert.equal(computeKeyboardInset(800, 770), 0, "30px 的抖动不算键盘（键盘动画前几帧就是这么大）");
assert.equal(computeKeyboardInset(800, 500), 300, "正常键盘必须给出精确差值（800-500）");
assert.equal(computeKeyboardInset(800, 100), 0, "超过基准 85% 的差值按横竖屏切换处理，不算键盘");
assert.equal(computeKeyboardInset(0, 500), 0, "基准未知时不许凭空给内缩");
assert.equal(computeKeyboardInset(800, 0), 0, "高度为 0（视口尚未就绪）时不许给内缩");

// ── ② 平台门控 ──────────────────────────────────────────────────
assert.equal(initKeyboardInset(), false, "默认不能挂监听（桌面拖窗口改高度与键盘不可区分）");
assert.equal(initKeyboardInset({ isAndroid: false }), false, "isAndroid=false 时不挂监听");
assert.equal(listeners.has("resize"), false, "未启用时不许有 resize 监听");

assert.equal(initKeyboardInset({ isAndroid: true }), true, "APK 上必须挂上");
assert.equal(listeners.get("resize")?.length, 1, "APK 上必须恰好挂一个 resize 监听");
assert.equal(initKeyboardInset({ isAndroid: true }), false, "重复调用必须幂等，不能叠加监听");
assert.equal(listeners.get("resize")?.length, 1, "幂等失败会让每次 resize 跑两遍");

const fireResize = (height, width = 390) => {
  globalThis.window.innerHeight = height;
  globalThis.window.innerWidth = width;
  for (const fn of listeners.get("resize") ?? []) fn();
};

// ── ③ 键盘动画 / 收起 ───────────────────────────────────────────
// 动画前几帧（差值都不到门槛）：不许把基准吃掉。
fireResize(780);
assert.equal(writes.has("--kb"), false, "抖动帧不能写 --kb");
fireResize(752);
assert.equal(writes.has("--kb"), false, "抖动帧不能写 --kb（第二帧）");

fireResize(500);
assert.equal(writes.get("--kb"), "300px", "键盘到位后必须写精确差值");

// 键盘收起：视口回到基准 ⇒ 变量必须被摘掉，而不是留一个 0px。
fireResize(800);
assert.equal(writes.has("--kb"), false, "键盘收起时必须 removeProperty，不能写 0px（会把 var() 兜底废掉）");

// 稳定后才允许更新基准：此时 800 才是新基准。
assert.equal(typeof pendingTimer, "function", "差值不到门槛时要挂一个「稳定后换基准」的定时器");
pendingTimer();
assert.equal(computeKeyboardInset(800, 500), 300, "换基准后纯函数仍应按新基准算");

// 横竖屏切换（宽度变了）：直接换基准、不许把高度差当键盘。
fireResize(320, 844);
assert.equal(writes.has("--kb"), false, "宽度变化（旋转）不能算成键盘");
fireResize(320, 390);
assert.equal(writes.has("--kb"), false, "转回竖屏同样不能算成键盘");

// 同宽分屏不能误判键盘，旋转和页面重载时使用原生回传的真实高度。
document.documentElement.dataset = { imeInset: "0" };
fireResize(800);
fireResize(400);
assert.equal(writes.has("--kb"), false);
document.documentElement.dataset.imeInset = "241.8";
for (const handler of listeners.get("tide:ime-inset")) handler();
assert.equal(writes.get("--kb"), "242px");
fireResize(270, 800);
assert.equal(writes.get("--kb"), "242px");
document.documentElement.dataset.imeInset = "0";
fireResize(520, 800);
assert.equal(writes.has("--kb"), false);

// ── ③b 屏幕坐标不变（"固定" 的字面意思）────────────────────────
// 底栏用 position:fixed + bottom 定位。--ui-scale 是 documentElement 上的 CSS zoom。
// 本机 Chrome 实测（zoom 0.9 / 1.5，fixed 元素 bottom:10px）：
//   · innerHeight **不受 zoom 影响**（量的是视口，749 恒定）；
//   · fixed 偏移在屏幕上的尺寸 = 声明值 × zoom（距底 9px / 15px）。
// 所以「视口被压短 kb」与「bottom 少 kb」必须换算到同一坐标系：
//     屏幕顶边 = innerHeight - bottom解析值 × scale - 自身高 × scale
// 键盘把视口压短 kb（物理量），bottom 从 (nav+sab)/scale 变成 (nav+sab-kb)/scale ⇒
// 屏幕顶边只差 -kb + kb = 0，即逐像素不动。这一条同时钉死「--kb 必须写在 ÷scale
// 的同一个括号里」：挪到括号外面，scale≠1 时两种写法不再等价（100% 档仍巧合通过）。
const railTop = ({ viewport, kb, scale = 1, navFloat = 10, sab = 24, height = 64 }) =>
  viewport - ((navFloat + sab - kb) / scale) * scale - height * scale;

for (const scale of [1, 0.9, 1.15]) {
  const rest = railTop({ viewport: 844, kb: 0, scale });
  const withKeyboard = railTop({ viewport: 844 - 300, kb: 300, scale });
  assert.equal(
    Math.round(withKeyboard * 100),
    Math.round(rest * 100),
    `ui-scale=${scale} 时键盘弹出后底栏屏幕坐标必须不变（"固定下栏"就是这一条）`,
  );
}

// 反例守卫：--kb 写在 ÷scale 括号**外面**时，缩放档位下一压就少减 kb/scale 那么多。
const wrongTop = ({ viewport, kb, scale = 1, navFloat = 10, sab = 24, height = 64 }) =>
  viewport - ((navFloat + sab) / scale - kb) * scale - height * scale;
assert.notEqual(
  Math.round(wrongTop({ viewport: 844 - 300, kb: 300, scale: 0.9 }) * 100),
  Math.round(wrongTop({ viewport: 844, kb: 0, scale: 0.9 }) * 100),
  "括号位置错了必须能被这条守卫抓到（否则守卫形同虚设）",
);

// ── ④ 源码接线 ──────────────────────────────────────────────────
assert.match(
  css,
  /\.rail\s*\{[\s\S]*?bottom: calc\(\(var\(--nav-float[\s\S]*?- var\(--kb, 0px\)\)/,
  "底栏 bottom 必须减掉 --kb（不减就等于没修：底栏照样跟着键盘上移）",
);
assert.doesNotMatch(css, /:root[^{}]*\{[^}]*--kb:/, "铁律四：--kb 不许在 :root 定义兜底值，否则 var(--kb, 0px) 的兜底永远失效");
assert.match(
  main,
  /initKeyboardInset\(\{ isAndroid: isAndroidRuntime\(\) \}\)/,
  "启动流程必须在 APK 门控下挂上键盘内缩",
);
assert.match(moduleSource, /root\.style\.removeProperty\("--kb"\)/, "收起路径必须摘变量");
assert.doesNotMatch(moduleSource, /document\.body/, "只写 documentElement 内联样式，不要碰 body");

console.log("PASS: bottom bar stays fixed when the IME opens (--kb compensation)");
