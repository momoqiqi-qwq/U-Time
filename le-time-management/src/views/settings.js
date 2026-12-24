import { createLanCard } from "./settings/lan.js";
import { createShortcutCard } from "./settings/shortcuts.js";
import { createDataCard } from "./settings/data.js";
import { createReminderCard } from "./settings/reminders.js";
// 设置视图：数据、插件管理、关于
import { api } from "../api.js";
import * as S from "../store.js";
import { el } from "../ui.js";
import { onNavChanged, getRegistry } from "../pluginHost.js";
import { isAndroidRuntime } from "../androidNotify.js";
import { createAboutCard } from "./aboutCard.js";
import { createInterfaceCard, createPrivacyCard, createThemeCard } from "./settings/appearance.js";
import { createSettingsNavigator } from "./settings/navigator.js";
import { usesSettingsTabs } from "./settings/layout.js";
import { getUiPreferences } from "../uiPreferences.js";
import { createPluginSettingsCard, isPluginBatchBusy } from "./settings/plugins.js";
import { createAiSettingsCard } from "./settings/ai.js";
import { createSyncCard } from "./settings/sync.js";
import { createKeywordHighlightsCard } from "./settings/highlights.js";
import { createTaskSettingsCard } from "./settings/tasks.js";
import { createCppuModeCard } from "./settings/cppuMode.js";
import { createCppuLoginCard } from "./settings/cppuLogin.js";
import { createCppuAwardCard } from "./settings/cppuAward.js";
import { createTestingCard } from "./settings/testing.js";
import { createSupportCard } from "./settings/support.js";

let info = null;
let navUnsub = null;
// expanded 是窄屏（手机 / APK）手风琴里已展开的分区 id。它必须活在这里而不是 navigator 内部：
// 在设置里改任何一项都会重渲染整页，状态存在局部变量里会让刚展开的面板当场塌掉。
// 但每次「打开设置」都清空 —— 一进来先给一张分类目录，不预展开任何分区（v0.49.1）。
const settingsNavState = { query: "", filter: "all", expanded: [] };

// 自带清理钩子（`_dispose`）的卡片壳类。漏一个类名的后果不是「少清理一次」，
// 而是「每重渲染一次就多挂一份永不摘掉的 window 监听」，所以这里是白名单 + 一处登记。
const DISPOSABLE_SELECTORS = [".sync-card", ".ai-settings-card", ".update-panel", ".set-card"];
function disposeContents(root) {
  for (const selector of DISPOSABLE_SELECTORS) {
    if (root.matches?.(selector)) root._dispose?.();
    for (const node of root.querySelectorAll(selector)) node._dispose?.();
  }
  for (const node of root.querySelectorAll(".has-selection-glow")) node._disposeSelectionGlow?.();
}

/* 目标选项定位：从分区节点里挑出**最贴合**的那个元素，滚到眼前并短暂高亮。
 *
 * 旧写法维护了一份手写的候选选择器白名单（.setting-row / .ai-field / .sync-step / …），
 * 漏一个容器就有一条索引「点了没反应」。实测漏过：
 *   .about-meta（运行平台 / 数据策略 / 设备联动）、.shortcut-grid（命令面板 / 快速捕获）、
 *   .plugin-shortcut-block（插件快捷键）、.lan-push-label、内联样式的局域网状态行。
 * 现在改成通用解析：只看元素**自身**的直接文本（不含子孙），取最深的一层；
 * 命中全等就立刻返回，否则退而求其次取第一个包含的。这样新增任何版式都不用回来补白名单。
 */
const TARGET_ANCHORS = [
  ".setting-row", ".pref-presets", ".pref-choice", ".ai-field", ".sync-step", ".sync-field",
  ".data-section-title", ".plugin-title-row", ".about-section-title", ".update-panel",
  ".about-meta", ".shortcut-grid", ".plugin-shortcut-block", ".lan-push-row", ".keyword-rule",
  ".theme-mode", ".theme-grid", ".mobile-preview-tools", ".about-actions", ".data-actions",
].join(",");

const normalizeTargetText = (text) => String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** 元素自身的直接文本（不含子孙）—— 用 textContent 会一路命中到整张卡。 */
function ownText(node) {
  let out = "";
  for (const child of node.childNodes || []) if (child.nodeType === 3) out += child.data;
  return out;
}

function findSettingTarget(root, wanted) {
  let partial = null;
  for (const node of root.querySelectorAll("*")) {
    // 无文字的元素靠 aria-label / placeholder / title 参与匹配（「显示模式」「界面主题」
    // 「搜索插件管理列表」这几个控件界面上只有标签、没有正文）。
    const texts = [ownText(node), node.getAttribute?.("aria-label"), node.getAttribute?.("placeholder"), node.getAttribute?.("title")]
      .filter(Boolean).map(normalizeTargetText).filter(Boolean);
    if (!texts.length) continue;
    if (texts.some((text) => text === wanted)) return node;
    if (!partial && texts.some((text) => text.includes(wanted))) partial = node;
  }
  return partial;
}

export function revealSettingTarget(root, target) {
  const wanted = normalizeTargetText(target);
  if (!wanted || !root) return;
  let matched = findSettingTarget(root, wanted);
  if (!matched) return;
  // <option> 自己没有盒子（getBoundingClientRect 恒为 0），高亮它等于没高亮 —— 落到它的 <select>。
  while (matched && matched.tagName === "OPTION" && matched.parentElement) matched = matched.parentElement;
  const anchor = matched.closest?.(TARGET_ANCHORS) || matched;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    /* 命中的控件可能在当前状态下不渲染：「配好了，以后怎么同步」所在的 .sync-daily
       要配好网盘才展开（sync.js 里按 isConfigured() 切 display），平台专属开关在别的
       平台上根本没有。这时退回**分区本身**，至少让用户看到跳到了哪一块 ——
       否则滚动与高亮落在一个 0×0 的元素上，看起来还是「点了没反应」。 */
    const landing = anchor.getClientRects?.().length ? anchor : (root.closest?.(".settings-section") || root);
    landing.scrollIntoView?.({ block: "center", behavior: "smooth" });
    landing.classList.add("setting-search-target");
    setTimeout(() => landing.classList.remove("setting-search-target"), 1800);
  }));
}

export function renderSettings(container, opts = {}) {
  settingsNavState.expanded = [];
  settingsNavState.page = "";
  const pages = isAndroidRuntime() || container.closest(".android-settings-modal") !== null;
  let initialTarget = true;
  // 插件是异步加载的：注册表变化（导航变化）时重渲染，避免卡片缺位。
  // 批量启停插件时先跳过 —— 每关一个插件都会 emitNavChanged()，不挡就会整页重建 N 次。
  navUnsub?.();
  navUnsub = onNavChanged(() => { if (container.isConnected && !isPluginBatchBusy()) render(); });

  const wrap = el("div", { class: "set-wrap" });
  container.append(wrap);

  let entries = null, navigatorController = null, disposed = false;
  const render = async () => {
    if (disposed) return;
    if (entries) {
      for (const entry of entries.filter(entry => ["plugins", "about", "shortcuts"].includes(entry.id))) {
        if (entry.node.classList.contains("settings-section-active") || entry.id === settingsNavState.page) { entry.invalidate(); await entry.ensure(); }
        else entry.invalidate();
      }
      return;
    }
    if (!info) info = await api.appInfo().catch(() => null);
    if (disposed || entries) return;


    const settingEntries = [
      { id: "tasks", create: ({ render }) => createTaskSettingsCard(), label: "任务与排程", icon: "sliders", hint: "新建默认值 / 自动排程", keywords: "任务 象限 预估 时长 截止 提醒 自动排程 起始时间 空白时间块 分类 默认" },
      { id: "ui", create: ({ render }) => createInterfaceCard({ rerender: render }), label: "界面与交互", icon: "layout-panel", hint: "密度 / 字号 / 缩放 / 动效 / 窗口", keywords: "密度 文字 字号 缩放 界面大小 整体缩放 放大 缩小 太大 太小 看不清 动效 手势 滑动 启动页 窗口 大小 尺寸 最大化 分辨率 顶部统计 副标题 托盘 关闭 退出 最小化" },
      { id: "theme", create: ({ render }) => createThemeCard(), label: "主题", icon: "palette", hint: "配色与阅读模式", keywords: "颜色 夜间 深海 樱花 松林 暮光 极简" },
      { id: "privacy", create: ({ render }) => createPrivacyCard({ rerender: render }), label: "隐私展示", icon: "user-shield", hint: "人脸模糊 / 数字 9 化 / 三维图全满 / 校名模糊", keywords: "隐私 展示模式 屏摄 截图 分享 投屏 演示 模糊 打码 脱敏 人脸 头像 数字 9 化 遮挡 校名 学校 简称 全称 缩写 警大 警察大学 CPPU 分享屏幕 录屏 直播" },
      { id: "highlights", create: ({ render }) => createKeywordHighlightsCard(), label: "关键词标注", icon: "highlighter", hint: "时间标红 / 字体 / 背景", keywords: "关键词 重点 标注 高亮 时间 日期 红色 字体 背景 颜色" },
      { id: "reminders", create: ({ render }) => createReminderCard({ settings: S.getState().settings, info, render }), label: "任务提醒", icon: "bell", hint: "预警时间与提示音", keywords: "提醒 预警 音量 提示音 音频 截止" },
      { id: "data", create: ({ render }) => createDataCard({ settings: S.getState().settings, info, render }), label: "数据中心", icon: "database", hint: "备份 / 恢复 / 交换", keywords: "备份 恢复 JSON CSV Excel ICS 自动恢复点 导入 导出" },
      { id: "sync", create: ({ render }) => createSyncCard({ appVersion: info?.version || "", os: info?.os || "" }), label: "可选同步", icon: "cloud-arrow-up", hint: "网盘 / GitHub 快照", keywords: "同步 网盘 WebDAV GitHub PAT 私有仓库 上传 下载 备份 恢复 坚果云 Nextcloud 应用密码 换手机 换电脑 一键配置" },
      { id: "ai", create: ({ render }) => createAiSettingsCard(), label: "AI 与自动任务", icon: "wand-magic-sparkles", hint: "Base / API Key / 安全边界", keywords: "AI Base API Key 模型 自动任务 加密 定时" },
      { id: "shortcuts", create: ({ render }) => createShortcutCard({ settings: S.getState().settings, info, render }), label: "全局快捷键", icon: "keyboard", hint: "命令面板 / 快速捕获 / 插件快捷键", keywords: "快捷键 命令面板 快速捕获 Ctrl Alt 插件快捷键 字母" },
      { id: "lan", create: ({ render }) => createLanCard({ settings: S.getState().settings, info, render }), label: "局域网联动", icon: "network-wired", hint: "手机联动与二维码", keywords: "手机 WiFi 二维码 端口 配对" },
      { id: "plugins", create: ({ render }) => createPluginSettingsCard({ rerender: render }).card, label: "插件管理", icon: "puzzle-piece", hint: "启用 / 导入 / 导出", keywords: "插件 权限 导入 ZIP 启用 停用 开发文档" },
      { id: "cppu-mode", create: ({ render }) => createCppuModeCard(), label: "警大专用", icon: "building-columns", hint: "我是 CPPU 学生 / 显示开关", keywords: "警大 CPPU 学生 警察大学 门户 通知 教务 一卡通 隐藏 显示 关掉 不显示 开关 非警大" },
      { id: "cppu-login", create: ({ render }) => createCppuLoginCard(), label: "警大登录设置", icon: "gear", hint: "登录重试 / 自动登录", keywords: "警大 门户 账号 登录 自动登录 密码 验证码 重试" },
      { id: "cppu-award", create: ({ render }) => createCppuAwardCard(), label: "警大获奖名单", icon: "trophy", hint: "人名榜开关 / 读取并发", keywords: "警大 获奖 名单 人名榜 排名 个人 团体 绿色 黄色 红色 开关 并发 同时读取 加速" },
      { id: "testing", create: ({ render }) => createTestingCard(), label: "测试", icon: "mobile-screen-button", hint: "手机预览 / 尺寸 / 横竖屏", keywords: "测试 手机版 预览 模拟 手机 内置浏览器 横屏 竖屏" },
      { id: "support", create: ({ render }) => createSupportCard(), label: "赞助支持", icon: "mug-hot", hint: "收款码 / 支持作者", keywords: "赞助 打赏 支持 捐赠 收款码 二维码 扫码 微信 支付宝 保存图片 请作者喝咖啡 donate sponsor" },
      // 更新入口在「关于」里（软件更新）：关键词挂这儿，搜「更新 / 升级」也能落到关于。
      { id: "about", create: ({ render }) => createAboutCard(info, getRegistry()), label: "关于", icon: "circle-info", hint: "版本 / 软件更新 / 免责声明 / 开源信息", keywords: "免责声明 使用说明 隐私 数据 官方 权限 版本 更新 更新历史 更新记录 历史版本 升级 检查更新 自动更新 弹窗提示 忽略此版本 卸载 卸载应用 清除数据 删除数据 卸载 U-Time 开源 框架 GitHub 发布 下载 Releases 插件开发 API 文档 项目仓库" },
    ];
    entries = settingEntries;
    for (const entry of settingEntries) {
      entry.node = el("div");
      let generation = 0, ready = false, pending = null;
      entry.invalidate = () => { generation++; ready = false; pending = null; };
      entry.ensure = () => {
        if (ready || disposed) return Promise.resolve();
        if (pending) return pending;
        const request = generation;
        pending = Promise.resolve().then(() => entry.create({ render: () => { entry.invalidate(); return entry.ensure(); } })).then((card) => {
          if (disposed || request !== generation) { disposeContents(card); return; }
          disposeContents(entry.node); entry.node.replaceChildren(card); ready = true;
        }).catch((error) => {
          if (disposed || request !== generation) return;
          entry.node.replaceChildren(el("p", { role: "alert" }, `加载失败：${error.message || error}`),
            el("button", { class: "btn ghost sm", onclick: () => { entry.invalidate(); entry.ensure(); } }, "重试"));
        }).finally(() => { if (request === generation) pending = null; });
        return pending;
      };
      entry.node.classList.add("settings-section");
      entry.node.id = `settings-${entry.id}`;
    }
    const settingsNavigator = createSettingsNavigator(settingEntries, settingsNavState, {
      pages,
      tabs: !pages && usesSettingsTabs(getUiPreferences()),
      onPageChange: opts.onPageChange,
      onPickOption: pickSettingOption,
    });
    navigatorController = settingsNavigator;
    opts.onNavigator?.(settingsNavigator);
    // 窄屏走手风琴：分区由 navigator 包成「标题行 + 可收放内容」，这里按它给的顺序渲染
    const content = el("div", { class: "settings-content" }, ...settingsNavigator.panels);

    /* 左栏搜索点到「具体设置项」（v0.170.0）：先把懒加载的分区渲染出来（否则锚点还不存在），
       再切到该分区，最后把那个控件滚到眼前并高亮一下。
       定位范围收在**目标分区自己的节点**里 —— 用整个 content 找的话，另一个分区里
       先出现的同文控件会抢走匹配，而它在桌面是隐藏的（scrollIntoView 不动、高亮也看不见），
       表现就是「点了没反应」。 */
    async function pickSettingOption(section, target) {
      const entry = entries.find((item) => item.id === section);
      if (entry) await entry.ensure();
      if (disposed) return;
      // force：点具体设置项是「用户明确点名」，不受左栏那次文字筛选的约束 ——
      // 搜「zt」时分类名一个都不含 zt，不 force 的话 select 会直接返回，表现就是「点了没反应」。
      settingsNavigator.select(section, { force: true });
      revealSettingTarget(entry?.node || content, target);
    }

    const layout = el("div", { class: `settings-layout${pages ? " settings-pages" : ""}` }, settingsNavigator.node, content);
    // 设置中心头卡已移除：纯展示内容占掉首屏空间，左侧分类导航本身已承担引导职责。
    wrap.replaceChildren(layout);
    settingsNavigator.apply();
    // 外部（如更新提示条的「立即更新」）可以点名要停在哪一节。
    // 放在 apply() 之后：select() 会校验 visibleIds，而那正是 apply() 填的。
    if (initialTarget && opts.section) settingsNavigator.select(opts.section, { animate: false });
    if (initialTarget && opts.target) {
      const targetEntry = entries.find(entry => entry.id === opts.section);
      if (targetEntry) await targetEntry.ensure();
      if (!disposed) revealSettingTarget(targetEntry?.node || content, opts.target);
    }
    initialTarget = false;
  };
  let settingsIdentity = S.getState().settings;
  const onUiPreferences = () => navigatorController?.setTabs(!pages && usesSettingsTabs(getUiPreferences()));
  window.addEventListener("tide:ui-preferences-changed", onUiPreferences);
  const storeUnsub = S.subscribe(() => {
    if (settingsIdentity === S.getState().settings || !entries) return;
    settingsIdentity = S.getState().settings;
    for (const entry of entries) {
      entry.invalidate();
      if (entry.node.classList.contains("settings-section-active") || entry.id === settingsNavState.page) entry.ensure();
    }
  });
  container._unsub = () => { disposed = true; window.removeEventListener("tide:ui-preferences-changed", onUiPreferences); storeUnsub(); disposeContents(wrap); navUnsub?.(); navUnsub = null; navigatorController?.dispose(); };
  render();
}
