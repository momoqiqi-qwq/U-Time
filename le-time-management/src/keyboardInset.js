// 键盘内缩（--kb）：APK 输入法弹出时，底栏必须留在屏幕原位，不能跟着视口一起上移。
//
// 现象：一打字，底部导航条（.rail）就从屏幕底跳到键盘上沿。
//
// 根因不在 CSS，在原生。MainActivity.onWebViewCreate 的键盘避让方案是「压缩网页视口」
// —— 监听 ime inset，把 WebView 的 bottomMargin 设成 ime 高度（v0.49.0 定下来的，
// 用来取代 adjustPan 那种整屏上移、随后黑屏的老写法）。视口一变矮，`position: fixed`
// 的包含块跟着变矮，底栏按 `bottom: --nav-float + --sab` 重新贴到**新视口**的底边，
// 而那个底边此刻正好落在键盘上沿 —— 于是「下栏升上去了」。
//
// 而底栏本来就不该参与键盘避让：它是导航，不是正在被编辑的内容。iOS 的 TabBar、
// Android 的 BottomNavigationView 在键盘弹出时都原地不动，内容区自己滚；否则
// 「点一下输入框，整条导航跳到键盘上方、盖住最后两行」。
//
// 修法：把「视口被压短了多少」写成 CSS 变量 --kb，底栏的 bottom 减去它
// （styles.css 里 ≤900px 那条 .rail 的几何规则）。视口底边上移 k，底栏的相对偏移也减 k
// ⇒ 屏幕坐标一动不动，底栏留在原位、被键盘盖住；键盘收起 k 归零，逐像素复原。
//
// 优先使用原生 WebView 实际扣掉的 IME 高度（已换算为 CSS px）。旧壳和没有注入值的
// 环境再按视口高度差估算，避免分屏、旋转或键盘弹出时重新加载导致基准错误。
//
// 只在 APK 挂监听（isAndroid 门控）：桌面端拖窗口改高度同样会让 innerHeight 变小，
// 与键盘无法区分；而桌面底栏是左侧竖栏，压根没有这个几何问题。

/** 高度差小于这个值不算键盘（系统栏、手势条这类抖动都在 100 以下）。 */
export const KEYBOARD_MIN_DELTA = 100;

/** 高度差超过基准的这个比例就当作横竖屏切换 —— 键盘再高也到不了。 */
const KEYBOARD_MAX_RATIO = 0.85;

/** 无 resize 事件这么久之后才认「高度稳定了」，用来决定基准要不要跟着更新。 */
const SETTLE_MS = 320;

/**
 * 由「基准高度」与「当前高度」推键盘内缩量。纯函数，测试直接调。
 * @param {number} baseHeight 键盘未弹出时的视口高（CSS px，含 zoom 前的值）
 * @param {number} height 当前视口高
 * @returns {number} 需要从底栏 bottom 减掉的内缩量，0 = 没有键盘
 */
export function computeKeyboardInset(baseHeight, height) {
  if (!(baseHeight > 0) || !(height > 0)) return 0;
  const delta = baseHeight - height;
  if (delta < KEYBOARD_MIN_DELTA) return 0;
  if (delta > baseHeight * KEYBOARD_MAX_RATIO) return 0;
  return Math.round(delta);
}

let bound = false;
let baseHeight = 0;
let baseWidth = 0;
let lastKb = -1;
let settleTimer = 0;

/** 唯一写 --kb 的出口；值不重复写，避免 resize 风暴里反复跨进程改内联样式。 */
function writeKb(kb) {
  const value = Math.max(0, Math.round(kb));
  if (value === lastKb) return;
  lastKb = value;
  const root = document.documentElement;
  if (value > 0) root.style.setProperty("--kb", `${value}px`);
  else root.style.removeProperty("--kb");
}

function measure() {
  const nativeInset = Number(document.documentElement.dataset?.imeInset);
  if (Number.isFinite(nativeInset) && nativeInset >= 0) {
    clearSettle();
    writeKb(nativeInset);
    return;
  }
  const height = Math.round(window.innerHeight || 0);
  const width = Math.round(window.innerWidth || 0);
  if (!height) return;

  // 宽度变了 = 横竖屏切换；高度比基准还大 = 键盘早已收起。两种都直接换基准。
  if (width !== baseWidth || height > baseHeight) {
    baseWidth = width;
    baseHeight = height;
    clearSettle();
    writeKb(0);
    return;
  }

  const kb = computeKeyboardInset(baseHeight, height);
  if (kb > 0) {
    clearSettle();
    writeKb(kb);
    return;
  }

  // 差值不到键盘门槛：可能只是键盘动画的前几帧。等它稳定再动基准，否则基准会被
  // 逐帧吃掉（800 → 770 → 740 …），最后 --kb 只剩一小截，底栏还是会露在键盘上方。
  writeKb(0);
  scheduleSettle();
}

function clearSettle() {
  if (settleTimer) {
    window.clearTimeout(settleTimer);
    settleTimer = 0;
  }
}

function scheduleSettle() {
  clearSettle();
  settleTimer = window.setTimeout(() => {
    settleTimer = 0;
    const height = Math.round(window.innerHeight || 0);
    if (!height) return;
    const kb = computeKeyboardInset(baseHeight, height);
    if (kb > 0) {
      writeKb(kb);
      return;
    }
    baseHeight = height;
    baseWidth = Math.round(window.innerWidth || 0);
    writeKb(0);
  }, SETTLE_MS);
}

/**
 * 挂上键盘内缩观测。只在 APK 上有意义，其余平台直接返回 false（不挂监听）。
 * @param {{ isAndroid?: boolean }} [options]
 * @returns {boolean} 是否真的挂上了
 */
export function initKeyboardInset(options = {}) {
  if (typeof window === "undefined" || bound) return false;
  if (options.isAndroid !== true) return false;
  bound = true;
  baseHeight = Math.round(window.innerHeight || 0);
  baseWidth = Math.round(window.innerWidth || 0);
  window.addEventListener("resize", measure);
  window.addEventListener("tide:ime-inset", measure);
  measure();
  window.visualViewport?.addEventListener?.("resize", measure);
  return true;
}
