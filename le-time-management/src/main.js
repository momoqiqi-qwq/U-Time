import { initStore, getState, persistSoon } from "./store.js";
import { renderShell } from "./shell.js";
import { initPluginHost } from "./pluginHost.js";
import { initCapture } from "./capture.js";
import { api } from "./api.js";
import { initTheme } from "./theme.js";
import { initUiPreferences, getUiPreferences } from "./uiPreferences.js";
import { initUiScale } from "./uiScale.js";
import { initNepheleBackground } from "./nepheleBackground.js";
import { applyWindowSize } from "./windowSize.js";
import { applyTouchZoomViewport } from "./mobileViewport.js";
import { initTaskReminders } from "./taskReminder.js";
import { initCommandPalette } from "./commandPalette.js";
import { initGlobalShortcuts } from "./globalShortcuts.js";
import { initUiShot } from "./uiShot.js";
import { initAutomation } from "./automation.js";
import { initMotionInteractions, reducedMotion } from "./motion.js";
import { initLanPushGate } from "./lanPushGate.js";
import { initUpdateChecker } from "./updateChecker.js";
import { showStartupDisclaimer } from "./disclaimer.js";
import { isMobilePreview } from "./mobilePreview.js";
import { initAndroidNotifications, isAndroidRuntime } from "./androidNotify.js";
import { initKeyboardInset } from "./keyboardInset.js";
import { renderStartupRecovery } from "./views/startupRecovery.js";
import { mountStorageStatus } from "./views/storageStatus.js";
import { finishRefreshMask, mountRefreshMask, revealRefreshMask } from "./loadingMask.js";
import { initPrivacyMask } from "./privacyMask.js";
import { shrinkStoredIcons } from "./iconShrink.js";

// 首次启动的初始数据 —— 刻意全空，让空状态引导用户自己建第一条（对接 Rust seed_data()）。
// ⚠️ 这里不要再塞示例任务：首启四象限/时间块该是干净的。样例请做成显式入口（如「恢复示例数据」）。
function seed() {
  return {
    version: 1,
    tasks: [],
    blocks: [],
    settings: {},
    plugins: {},
  };
}

async function boot() {
  // 刷新蒙版（v0.232.0）：盖住整段首屏启动 —— 从这行一直到 revealAppWindow() 交出界面为止。
  // 同步挂载（HTML 里已有空壳），所以弱机上不会先闪一下半成品界面。
  mountRefreshMask();
  // 原生桌面窗体先保持隐藏：恢复用户的默认尺寸、主题与缩放后再显示，避免看到
  // 默认 1360×860 窗口先出现、随后被启动窗口大小设置调整的过程。
  if (api.isTauri) document.documentElement.dataset.appStarting = "true";
  // 手机端放开双指缩放：必须在首屏渲染前改 viewport（原生侧 builtInZoomControls 在
  // MainActivity.onWebViewCreate 里打开，两边缺一不可）。
  applyTouchZoomViewport();
  await initStore(seed());
  initTheme();
  // 主题解析完（data-theme / data-theme-mode 已写）才把字标放进蒙版：那颗字标是渐变裁剪文字，
  // 浅色/深色两套渐变靠 data-theme-mode 二选一，放早了深色用户会看到色标跳一下。
  revealRefreshMask();
  initUiPreferences();
  initNepheleBackground();
  // 界面缩放的 resize 监听必须无条件挂上（即使当前是 100%）：用户随后在设置里调大缩放时，
  // --ui-vw/--ui-vh 需要跟着窗口尺寸重算，不能等到下次启动才生效。
  // 缩放值本身已由 initUiPreferences → applyUiPreferences → applyUiScale 套用，
  // 这里只负责补挂监听（applyUiScale 幂等，重复调用无副作用）。
  initUiScale();
  // 键盘内缩（v0.304.0）：APK 上输入法弹出时，底栏钉在屏幕原位，不跟着被压短的视口上移。
  // 只挂 resize 监听、不碰 DOM，所以位置放在首屏渲染之前之后都一样；门控在 APK 上，
  // 桌面拖动窗口改高度不会被误判成键盘（见 keyboardInset.js 头部）。
  initKeyboardInset({ isAndroid: isAndroidRuntime() });
  // 必须在首屏渲染前完成尺寸设置；原生窗体目前不可见，调整尺寸不会再表现为启动时放大。
  // applyWindowSize 内部已吞掉平台/API 错误，失败时仍按配置初始尺寸继续启动。
  await applyWindowSize(getUiPreferences());
  initMotionInteractions();
  renderShell(document.getElementById("app"));
  // 隐私展示模式（v0.234.0）：必须在 renderShell 之后 —— 它要扫的正是刚挂上去的这棵树
  // （顶栏徽标也在这时候才存在）。开关持久化在 settings.ui.privacyMask，所以开着模式启动时
  // 首屏就已经是模糊 + 9 化的样子，不会先亮出原值再被盖一层。
  initPrivacyMask();
  mountStorageStatus(document.body);
  await revealAppWindow();
  // 刷新完成 → 取消蒙版。必须在 revealAppWindow() **之后**：先摘 data-app-starting 让界面
  // 亮起来，再让蒙版淡出，两段动画交叠才是「交接」；顺序反了会露出空窗。
  finishRefreshMask();
  if (isMobilePreview()) {
    initCommandPalette();
    initPluginHost().catch((e) => console.error("预览插件加载失败:", e));
    return;
  }
  // 首次使用的阅读确认门。弹窗本身是全屏遮罩模态，已经挡住交互，所以不 await：
  // 之前 await 会把通知、采集、提醒、快捷键的初始化一直吊在用户点掉弹窗之后
  // —— 用户把窗晾着，提醒就一直没有注册。
  showStartupDisclaimer().catch((e) => console.warn("免责声明弹窗失败:", e));
  // 即使系统通知权限弹窗还在等待选择，内置插件也应可用。
  initPluginHost().catch((e) => console.error("插件宿主初始化失败:", e));
  initCapture();
  initCommandPalette();
  initUiShot();
  // 系统授权对话框只影响提醒，等待时仍可进行快速捕获和全局搜索。
  await initAndroidNotifications();
  initTaskReminders();
  initGlobalShortcuts().catch((e) => console.warn("全局快捷键不可用:", e));
  // 应用内更新：内部自己延迟 8s 再查，且不 await —— 绝不挡住首屏。
  initUpdateChecker();
  const appInfo = api.appInfo();
  appInfo.then((x) => initAutomation(x?.version || ""), () => initAutomation(""));
  // v0.248.0 之前上传的自定义图标是原图 base64（实测单个 1.3 MB）：补缩一次。放到首屏之后，
  // 图片解码 + canvas 不和启动抢主线程；缩不动（解码失败 / 缩完更大）的原样保留。
  setTimeout(() => {
    shrinkStoredIcons(getState().settings).then((n) => { if (n) persistSoon(); }, () => {});
  }, 4000);
  // 手机端（局域网）指令 → 应用统一数据层
  if (api.isTauri) {
    const { listen } = await import("@tauri-apps/api/event");
    listen("lan-command", (e) => {
      const c = e.payload || {};
      if (c.action === "toggle" && c.id) {
        import("./store.js").then((S) => S.toggleTask(c.id));
      } else if (c.action === "add" && c.title) {
        import("./store.js").then((S) => S.addTask({ title: c.title, quad: 1, estMin: 30, due: S.todayStr(), tags: ["手机"] }));
      }
    });
    // 自动启动局域网联动服务
    const st = getState().settings;
    if (st.lanAuto && st.lanPort && st.lanToken) {
      api.lanStart(Number(st.lanPort), st.lanToken, Boolean(st.lanPush)).catch((e) => console.error("联动服务启动失败:", e));
    }
    // 托盘「退出」：Rust 侧广播 app-quit 后**等这里的存盘回执**再退出（最多 2s 兜底）。
    // 回执必须成功、失败都发 —— 否则写盘报错时 Rust 会白等满 2s 才退出。
    listen("app-quit", () => {
      const ack = () => api.quitAck().catch(() => {});
      import("./store.js")
        .then((S) => S.saveNow())
        .then(ack, ack);
    });
    // 手机推回来的数据要不要接收，由电脑端这个确认门决定（挂在全局：推送来的时候
    // 用户多半没开着设置页）。版本带上是为了恢复点能记住是哪版存的。
    appInfo
      .then((x) => initLanPushGate(x?.version || ""), () => initLanPushGate(""));
  }
}

async function revealAppWindow() {
  const frame = document.querySelector("#app > .app");
  // Android 的原生窗口从创建就是可见的（tauri.conf.json 的 visible 只对桌面生效），
  // 没有「隐藏窗口要等合帧再 show()」这件事 —— 那 32ms 是纯白等，外加一次跨进程 IPC。
  if (api.isTauri && !isAndroidRuntime()) {
    try {
      // 给 WebView 一个短暂的合帧时间；不依赖隐藏窗口里的 requestAnimationFrame，
      // 某些系统会暂停隐藏页的 RAF。
      await new Promise((resolve) => window.setTimeout(resolve, 32));
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().show();
    } catch (error) {
      console.error("显示应用窗口失败:", error);
    }
  }
  document.documentElement.removeAttribute("data-app-starting");
  if (frame && !reducedMotion()) frame.classList.add("app-start-enter");
}

boot().catch(async (error) => {
  console.error("应用启动失败:", error);
  if (!getState()) renderStartupRecovery(document.getElementById("app"), error);
  // 即便初始化某一步抛错，也不要把隐藏的原生窗口留在后台。
  await revealAppWindow();
  // 失败路径同样要撤蒙版，否则「重新读取」按钮会被蒙版压在下面点不到。
  finishRefreshMask();
});
