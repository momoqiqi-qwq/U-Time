# AGENTS.md · AI 必读铁律

> 本文件是仓库的 **AI 协作规范单一事实源**（中文别名 `AI必读.md` 只是指向这里的短指针）。
> 任何 AI（或人）在本仓库动手之前，先读完这一页。
> 这些规则不是建议，是硬约束 —— 违反了产物版本会错乱、构建会挂。

---

## 🔴 铁律一：每次更新必须升版本号

**只要改动进入了产品代码，就必须同时升版本号。不允许出现「改了代码但版本号没动」。**

### 什么算「更新」

| 目录 / 文件 | 是否必须升版本 |
|---|---|
| `le-time-management/src/` | ✅ 必须 |
| `le-time-management/public/`（含插件清单、图标） | ✅ 必须 |
| `le-time-management/src-tauri/src/` | ✅ 必须 |
| `le-time-management/android/` | ✅ 必须 |
| `miniprogram/` | ✅ 必须 |
| `le-time-management/src-tauri/tauri.conf.json`（窗口 / 打包配置） | ✅ 必须 |
| `docs/`、`README.md`、注释、`.workbuddy/` 日志 | ❌ 可以不升 |

### 怎么升（三步，一步都不能少）

```bash
# ① 改唯一事实源
#    编辑 le-time-management/package.json 的 "version" 字段

# ② 同步三端
cd le-time-management && node ../tools/sync-version.js

# ③ 手工补 package-lock.json（脚本不覆盖它，见下方警告）
#    把 version 与 packages[""].version 两处一并改成新版本号

# ④ 校验必须通过
node ../tools/sync-version.js --check
```

### 版本号怎么选（语义化）

| 改动性质 | 版本变化 | 例子 |
|---|---|---|
| 修 bug、文案微调、样式修正 | patch +1 | `0.12.0` → `0.12.1` |
| 新增功能、界面调整、重构 | minor +1（patch 归零） | `0.12.0` → `0.13.0` |
| 不兼容的数据/接口变更 | major +1（minor、patch 归零） | `0.12.0` → `1.0.0` |

拿不准就选 minor。**不要跳号，不要用 `0.12` 这种两段式** —— 全项目是严格三段式 `X.Y.Z`，
历史从 `v0.3.0` 一路到 `v0.12.0`，两段式会让 `sync-version.js` 的正则失配。

### `sync-version.js` 覆盖与不覆盖的位置

**会自动同步**（改一处即可，其余由脚本写完）：

| 位置 | 内容 |
|---|---|
| `src-tauri/Cargo.toml` | `version` |
| `src-tauri/Cargo.lock` | `letime` 包的 `version` |
| `src-tauri/tauri.conf.json` | `version` |
| `miniprogram/core/appMeta.js` | `version` |
| `src-tauri/gen/android/app/tauri.properties` | `versionName` + `versionCode` |
| `src-tauri/gen/android/app/src/main/res/values/strings.xml` | `app_name`（跟 productName 对齐） |
| `src-tauri/gen/android/app/src/main/assets/tauri.conf.json` | `version`（Android 运行时读它取窗口与 plugins 配置；这份是 `tauri android init` 的一次性拷贝，CLI 之后不再刷新） |
| 仓库根 `README.md` | 若存在「版本：vX.Y.Z」行 |

**不会同步，必须手工处理**：

- ⚠️ **`package-lock.json`** —— 脚本完全不管。漏改会导致 lock 与 `package.json` 长期脱节
  （实测曾停在 `0.11.2` 而 `package.json` 已到 `0.11.6`）。要改
  `version` 与 `packages[""].version` **两处**。

> 📌 关于 `tauri.conf.json`：**它有 `version` 字段，且脚本会同步它**
> （旧版本的本页曾写「这里通常没有 version 字段，不用管」—— 那是错的，
> v0.46.0 发布时实测 0.45.1 → 0.46.0 被脚本改写）。
> Tauri 2 运行时确实以 `Cargo.toml` 为准，但配置文件里这个字段仍然存在、会被写，
> 所以看 `git diff` 时见到它别当异常。

### ⚠️ Android `versionCode` 不要手改

它由 `sync-version.js` 从版本号算出：

```
versionCode = major * 10000 + minor * 100 + patch
```

`0.12.0` → `1200`，`0.12.1` → `1201`，`0.13.0` → `1300`。
手改会和 `versionName` 对不上，装到手机上会被系统当成同一个包或直接拒绝升级。

### 配套：版本说明也要写

升版本时顺手补 `docs/CHANGELOG-v<新版本>.md`（历史 `v0.3.0` → `v0.11.6` 每个版本都有一份）。
内容写「改了什么、影响哪端、有没有数据迁移」。

---

## 🔴 铁律二：改完版本必须跑校验

```bash
cd le-time-management
node ../tools/sync-version.js --check   # 必须输出 ✓ 三端版本一致：vX.Y.Z
node ../tools/gen-theme-dark.js --check # 主题深色变体与 styles.css 是否同步
node ../tools/build-schedule-plugin.js --check # 课程表插件 main.js 是否与 model.js + ui.js 同步
node ../tools/sync-android-native.js --check   # Android 原生 Kotlin 与清单声明是否进到 gen/android
npm test                                # 必须全部通过（脚本数会变，看最后一行 PASS: N 个测试脚本全部通过）
```

任何一项失败都**不要**继续构建 —— 拿着一个版本不一致的树去打包，产物会带错版本号。

### 改了「事实源」，必须重跑对应生成器

仓库里有几处是**生成物**，手改了会被下次生成覆盖，而改了事实源不重跑会被测试拦下：

| 事实源 | 生成器 | 产物 |
|---|---|---|
| `public/plugins/<id>/manifest.json` | `node tools/sync-plugins.js` | 桌面 `src/pluginCatalog.js`、小程序 `core/pluginCatalog.js`、插件图标副本 |
| `public/plugins/shiguang-schedule/` 的 `model.js` + `ui.js` | `node tools/build-schedule-plugin.js`（`--check` 只校验） | 插件入口 `main.js`、`adapters/cppu.js`。**课程表插件只认 `main.js`，直接改它等于白改** |
| `public/plugins/exam-calendar/` 的 `src/main.template.js` + `src/exam-data.json` | `node tools/build-exam-calendar-plugin.js`（`--check` 只校验） | 插件入口 `main.js`（80 条考试数据在构建时内嵌）。**改数据只改 `src/exam-data.json`，不要动 `main.js`** |
| `package.json` 的 `version` | `node tools/sync-version.js` | 三端版本号（**不含** `package-lock.json`，要手改两处） |
| `src/styles.css` 的主题令牌 | `node tools/gen-theme-dark.js` | `src/styles/theme-derived.css`、`src/themeDarkPreview.js` |
| 插件图标清单 | `python tools/gen-plugin-icons.py` | 桌面 + 小程序插件 PNG、`ATTRIBUTION.md` |
| `le-time-management/android/gradle/` 的原生 Kotlin + 清单声明 | `node tools/sync-android-native.js`（`--check` 只校验） | `src-tauri/gen/android/` 里的 Kotlin、AndroidManifest 权限、`file_paths.xml`。**该目录 gitignored，`tauri android init` 会整个重建 → 手机端功能静默消失** |
| 汉字 → 拼音首字母表（插件快捷键自动分配用） | `NODE_PATH=<node workspace> node tools/gen-pinyin-initial.js`（`--check` 只校验，**需要 pinyin-pro**） | `le-time-management/src/pinyinInitial.js` 的标记区。**只收 GB2312 常用字（22 KB）；收全表 69 KB 会白占核心 bundle**。解析函数在标记区外，是手写的 |

**主题配色的分层**：`src/styles.css` 手写浅色 → `tools/lib/theme-tokens.js` 按 WCAG 反解派生深色 →
`theme-derived.css`（生成物）。所以**每套主题在深色模式下都有自己的一套色板**，
「深色模式」与「主题」是两个正交属性：`data-theme`（主题）+ `data-theme-mode`（解析后的 light/dark）。
CSS 里凡「深色才生效」的规则一律用 `[data-theme-mode="dark"]`，**不要写 `[data-theme="night"]`**。
详见技能 `letime-theme-tokens`。

---

## 🔴 铁律三：这些标识符永远不许回退

品牌已从「潮衡 / TideBalance」改名为「U-Time / Le」。**外部交付包、历史快照、
旧插件里全是改名前的值，照抄就会砸构建。**

| 项 | 必须是 | 不许变成 |
|---|---|---|
| Tauri identifier / Android applicationId | `com.yile.letime` | `com.yile.tidebalance` |
| Cargo 包 / lib 名 | `letime` / `letime_lib` | `tidebalance` / `tidebalance_lib` |
| Android gradle buildSrc 包目录 | `com/yile/letime` | `com/yile/tidebalance` |
| 本地存储键 | `letime-data` | `tidebalance-data` |
| 前端包名 | `le-time-management` | `tidebalance` |

**唯一的例外**：插件 API 的全局名 `tide`（`src/pluginHost.js` 用 `new Function("tide", ...)` 注入，
插件侧现有 **308 处 `tide.*` 调用、分布在 14 个文件**，对外文档也依赖它）。
**刻意保留，不要"顺手改对"** —— 改了就是所有插件全废。

---

## 🔴 铁律四：构建注意

- **Win 与 Android 的构建脚本绝不能并行跑。** 两者开头都会 `vite build` 写 `dist/`，
  而 Rust 侧把 `dist/` 编进二进制 —— 并行会产出半截资产。必须串行。
- **不要用 `npm run tauri android build`**，Windows 中文路径下会坏。用：
  ```bash
  bash build-windows.sh --bundles nsis,msi        # Windows
  bash scripts/build-android-apk.sh all           # Android，all = aarch64 + x86_64
  ```
- **不要用 `cargo clean` 做"保险"**，白等十几分钟，脚本自己已经处理了 linker 与路径问题。
- **`src-tauri/gen/` 是生成目录**（gitignored）。改了 `tauri.conf.json` 的 identifier 或
  productName 后必须重新 `tauri android init`，否则包名目录、Theme 名、`lib*.so` 名全对不上。

### 🔴 安全区：Android WebView 不认 `env(safe-area-inset-*)`

**这条会反复踩，写死在前面。**

`MainActivity` 调了 `enableEdgeToEdge()` ⇒ 状态栏/导航栏变成**透明浮层**盖在 WebView 之上，
按 Android 约定应用必须自己消费 `WindowInsets`。而 **WebView 里
`env(safe-area-inset-*)` 取值恒为 0**，`viewport-fit=cover` 写了也没用。

⇒ 任何「贴顶/贴底」的布局（顶栏、底栏、抽屉、吸底输入框、toast）**不能裸用 `env()`**，
必须走双路：

```css
/* 对 */  padding-top: var(--sat, env(safe-area-inset-top, 0px));
/* 错 */  padding-top: env(safe-area-inset-top, 0px);   /* 手机上 = 0，直接压状态栏 */
```

四个变量 `--sat / --sab / --sal / --sar` 由 `MainActivity` 读真实 `WindowInsets` 后注入
（详见类注释）。改这一块时注意：**四方向都要取**（横屏挖孔在侧边）、
`--sab` **只能代表导航栏，绝不能掺 `ime`**（v0.49.0 黑屏根因，键盘避让走 WebView 的
ime listener 压 `bottomMargin`）、`onPageFinished` 得**补注入一次**（新文档会重置内联样式）。

> ⚠️ **`:root` 里绝不要给 `--sat` 等写"兜底默认值"。** 变量一旦在 `:root` 被定义为有效值，
> `var()` 的**第二个参数永远不会生效** —— iOS / 桌面的原生 `env()` 会被彻底废掉。
> 这条有回归断言守着（`scripts/test-android-layout.mjs`），别绕过它。

### 插件界面的安全区：宿主负责四条边，插件不许再垫

`src/styles.css` 的 `.view` 是**唯一负责人**（上下是 `--sat`/`--sab`，左右是 `--sal`/`--sar`）。
插件页画在 `render(el)` 给的容器里就自动落在安全区内，**新插件零代码**；插件侧再对自己的
容器加一次就是 v0.38.2「安全区被算了两遍」的同族 bug。

**唯一的漏网点是 `position:fixed`**：它的包含块是 `.view` 的 **padding box**（`.view` 上有
`will-change: transform`），padding 划不出它的新边界 —— 所以插件自建遮罩 / 弹层 / 菜单
必须自己让开四边，JS 按视口坐标定位的那种还得读回计算值（`getPropertyValue("--sab")`）。

这三条由 `scripts/test-plugin-safe-area.mjs` 拦（裸 `env()` / 非浮层规则重复垫 / 浮层完全不
知道安全区存在，都会红），对外写法在 `public/plugins/plugin-guide/plugin-development.md` §4.2
与 `docs/index.html`「安全区（APK 必读）」。新增插件若踩到，改插件而不是放宽测试。

---

## 🔴 铁律五：合并外部交付包要分层，不要整体覆盖

外部交付包是「三端分目录快照」（`01-windows/app` + `02-android` + `03-miniprogram` + `tools`），
**本仓库永远是 `le-time-management/` + `miniprogram/` + 根 `tools/`，不是这个结构。**

- 应用层（`src` / `public` / `miniprogram` / 测试）可以取包。
- 配置与构建基建层**一律保留仓库版**，只吸收内容增量（否则铁律三全线崩）。
- 包**还缺** `src/migrations.js`、`src/themeProfiles.js`、`src/pluginMarket.js` ——
  取包时会连人带测试一起消失，必须从备份补回。
- 包里的测试脚本用交付包布局路径（`../app/src/...`），落到仓库里必报 `ENOENT`，
  要改回 `../src/`、`../public/`、`../src-tauri/`。

详见技能 `letime-overlay-merge`（含源码包 ↔ 工作区的逐目录映射表，
以及「哪些文件必须保留仓库版、只合并新增内容」的清单）。

---

## 🔴 铁律六：单选切换使用滑动选中光

同一组选项只能选中一项时，选中高亮要像侧栏插件和设置分类一样，随选择滑动到新选项。
适用范围包括设置分类、标签栏、分段按钮、显示模式和主题选择等同类控件；新增或修改这类控件时，
复用 `le-time-management/src/selectionGlow.js` 的 `attachSelectionGlow()` 及现有样式，
不要只给新选项瞬间添加静态背景。多选、独立开关和普通操作按钮不使用这一效果。

连续切换必须从光块当前显示位置接续；选项尺寸变化、横向滚动、界面缩放和控件重建后要正确落位。
遵循应用的减少动效设置：开启减少动效时立即切换，不播放位移动画。

---

## 🔴 铁律七：下拉栏必须有展开和收起动画

**每次新增或改造下拉栏，都必须同时实现展开动画与收起动画。** 网盘选择、选项列表、说明折叠和手风琴等可展开控件均适用。

- 动画必须覆盖中间过程：容器高度、内容显隐和方向箭头连续变化，下方内容随布局平滑让位。
- 不允许打开只淡入、关闭直接 `display:none` / `hidden` / 删除 DOM；收起时保留内容直到过渡结束，或用可连续插值的折叠容器。
- 快速重复点击应从当前画面接续，不能回到初始位置、叠加动画或残留临时样式。
- 收起后内部选项不能继续被点击或获得键盘焦点；维护 `aria-expanded`、`aria-controls` 等状态，选择器支持键盘操作与 Escape 收起。
- 尊重应用和系统的减少动效设置；适配浅色、深色与窄屏。系统原生下拉菜单若无法控制双向动画，使用可控的应用内下拉栏。
- 验证时实际检查展开中间帧、收起中间帧、快速连点与最终布局，不能只验起点和终点。

---

## 🔴 铁律八：回复少描述

**交付时的回复只给结果，不给过程。** 用户要的是「改好了没有 / 怎么用 / 边界在哪」，
不是设计论证，也不是探索流水账。

- 结论 + 证据 + 边界，三条以内说完；一次交付回复不超过 5 行。
- 不写「我做了什么」的过程叙述、不复述需求原文、不解释「为什么这么设计」。
  设计理由与踩坑写进**代码注释**或 `docs/CHANGELOG-v<版本>.md`，不写进聊天。
- 不贴大段代码/日志；只贴关键一行（出错的那行、要跑的那条命令、产物路径）。
- 并列要点用列表 / 表格 / UI 组件，不用段落铺陈。
- 只有用户明确问「为什么」「怎么实现的」时，才展开论证。

---

## 🔴 铁律九：每次发版上传 GitHub 后，把最新便捷版钉到任务栏

**构建 → 生成本机便携版 → 上传 GitHub Release → 把本机任务栏上的便捷版换成新版本。** 一步都不能省。

任务栏上那个 U-Time 图标必须始终是**最新便捷版**，否则用户点开的是旧版本，
会拿着新版本号的截图去对旧界面。

发布资产**不再从 `releases/v<版本>/` 取**：构建脚本把按版本命名的 portable / setup / msi / apk /
`SHA256SUMS.txt` 全部写到 `.workbuddy-ai/tmp/release-v<版本>/`，上传成功后该目录可整删；
本地 `releases/` 里只留一个固定名 `UTime-portable.exe`（见铁律十一）。收尾按下面两条命令做完：

```powershell
# ① 把最新便捷版换到「固定运行路径」——pin 指向的是这个稳定路径，换版本不失效
#    关进程 / 备份 / 解 MOTW / 校验 / 回滚都在脚本里（见铁律十一），不要再手写 Copy-Item
powershell -NoProfile -ExecutionPolicy Bypass -File tools/update-local-app.ps1

# ② 幂等钉住（已固定时只报告，不会误取消）
powershell -NoProfile -ExecutionPolicy Bypass -File tools/pin-taskbar.ps1 `
    -AppName 'U-Time' -AppPath "E:\E-Apps\Time Manger\U-Time\UTime.exe"
```

### 为什么是脚本而不是「手点一下」

Win11 **没有**可用的代码接口来固定任务栏，三条直觉路都走不通：

| 想法 | 实测结果 |
|---|---|
| 往 `User Pinned\TaskBar\` 放 .lnk | 只成为候选，**不产生任务栏按钮** |
| 改 `HKCU\...\Explorer\Taskband\Favorites` | 未公开的 shell 序列化 BLOB（lnk 名 + 目标路径 + AUMID + PIDL），构造极易**打坏既有固定项** |
| 调 Shell verb | Win11 已移除标准「固定到任务栏」verb，`Verbs()` 里找不到 |

而 `tools/pin-taskbar.ps1` 走的是**纯键盘**通道，已验证可用：`Win+T` 聚焦任务栏 →
UIA 找到目标按钮 → `SetFocus()` → 应用菜单键弹**跳转列表** → 按 `AutomationId`
（`TaskbarPin` / `TaskbarUnpin`）精确命中并 `Invoke()`。用 ID 而不是中文名，
免疫系统语言与编码差异；**全程不移动鼠标、不打开开始菜单**。

- 脚本是**幂等**的：已经是固定状态时只打印「✓ 已经是固定状态」，不会误取消。
- 任务栏上没有按钮说明应用没在跑，传 `-AppPath` 让脚本自己启动便携版再固定。
- 该脚本必须保存为 **UTF-8 with BOM**；`write` / `edit` 工具会剥掉 BOM，
  每次改完要重新写回 BOM，否则 PowerShell 5.1 按 GBK 解码中文会直接语法报错。

> ⚠️ **不要**为了「重装 pin」去重建 `Taskband\Favorites`。
> 用户的机器上通常有几十个固定项，改写这个二进制是纯风险零收益。

---

## 🔴 铁律十：搜索必须支持简写与拼音首字母

**任何搜索框（应用壳、插件、小程序）都必须同时认三种输入，少一种就是没做完。**

| 输入 | 例（王晨听 / 数学建模） | 匹配方式 |
|---|---|---|
| 原文 | 王晨听、晨听 | 归一（小写 + 去全角/半角空白）后 `includes` |
| 拼音首字母 | `wct`、`ct` | 首字母串包含 |
| 跳字简写 | `wt`、`sjm` | 首字母串的**子序列**（长度 ≥ 2；单字母只认包含，否则一个 `a` 捞走整页） |

- **逐字段匹配，禁止 `join(" ")` 后整串比**：`"张三 李四" → zsls` 会让 `sl` 假命中跨人名组合。
- 页面上刻意不显示的字段（如获奖页的队名）**也不参与搜索**，否则搜到了却在页面上找不到。
- 空结果必须写人话并说明支持哪些输入，不能只写「暂无数据」。
- 拼音表的事实源是 `le-time-management/src/pinyinInitial.js` 的 `PY_INITIAL_DATA`；
  插件不能 import `src/`，副本由 `node tools/gen-cppu-pinyin.js` 生成，`--check` 守护。
- 负例断言是验收重点：**拼音最容易写成"永远有结果"**，必须有「对不上时仍给空结果」的测试。

> 完整版（代码骨架 / UI 三件套 / 反例清单 / 断言模板）：[`docs/search-conventions.md`](docs/search-conventions.md)

---

## 🔴 铁律十一：每次构建完 exe，立刻把本机运行版换成新版本

**便携版一出来，就把本机在用的那份换掉 —— 不等发版、不等上传 GitHub。**

运行路径固定为 `E:\E-Apps\Time Manger\U-Time\UTime.exe`（任务栏 pin 指向它，换版本不失效）。
本机落后一版，就会出现「拿新代码的界面去对旧界面」的错乱。

**本地产物只有一个固定文件：`releases\UTime-portable.exe`。** 构建脚本直接覆盖它，
不再建 `releases\v<版本>\` 目录；上传 GitHub 用的按版本命名资产落在
`.workbuddy-ai/tmp/release-v<版本>/`，上传成功后整目录删掉。这个固定文件不会被任何进程运行
（跑的是 `E:\E-Apps` 下那份），所以覆盖它不会撞文件锁 —— 关进程只发生在运行路径那一步。

```powershell
# 构建完立刻执行；版本默认取 le-time-management/package.json
powershell -NoProfile -ExecutionPolicy Bypass -File tools/update-local-app.ps1 -Restart
```

`bash tools/build-and-archive.sh` 已在产物校验之后内置这一步（失败只告警不中断构建），
所以走完整构建时不用再手动跑；**只有单独跑 `build-windows.sh --no-bundle` 时才需要补一次**。

脚本按序做六件事，任何一步不过就停：

| 步骤 | 行为 | 不做会怎样 |
|---|---|---|
| 1 | 读源 exe 的版本资源，必须 == 目标版本 | 把上一版产物当新版放进运行路径 |
| 2 | 目标已是最新（SHA256 相同）→ 跳过 | 重复拷贝、白改时间戳 |
| 3 | 先 `CloseMainWindow`，退不掉再 `Stop-Process` | `Copy-Item` 撞文件锁直接失败 |
| 4 | 备份 → 覆盖 → `Unblock-File` | 双击弹「无法验证发布者」 |
| 5 | 校验 SHA256 + 版本资源，不符从备份回滚 | 运行路径上留一个坏 exe |
| 6 | `-Restart` 拉起新版 | 用户点开的还是被换掉的旧进程 |

硬约束：

- **不要手写 `Copy-Item` 了事** —— 少了关进程、解 MOTW、回滚三件事，失败时没人知道。
- **不要改这个固定路径**，也不要为了「干净」另建目录：pin 绑的就是它。
- 目标版本必须与 `package.json` 一致，且先过 `node tools/sync-version.js --check`。
- 源文件默认就是 `releases\UTime-portable.exe`；只有单独跑 `build-windows.sh`、产物还在
  `src-tauri/target/release/` 时才传 `-Source`。
- **`releases/` 里只放 `UTime-portable.exe`**：不要再按版本建目录，也不要手工往里拷按版本命名的文件；
  历史 `v*` 目录是旧归档，不动。
- 交付时只报一行：`✓ 运行版已更新 v旧 → v新`。构建失败或没有产物就到不了这一步，**不许凭空宣布已更新**。
- 与铁律九的关系：**这里是「构建完 → 本机运行版」，铁律九是「发版 → 钉任务栏」。先跑这里，发版收尾再跑铁律九，顺序不能倒。**

---

## 🔴 铁律十二：出完 exe 必须紧接着出 APK，两件同版一起进 Release

**Windows 产物一出来，Android APK 必须跟上 —— 只发 exe 等于没发完。**
exe 与 apk 是同一个版本号的两副皮，缺一端就会出现「电脑上是新版、手机上是旧版」的错位。

### 顺序（不能反、不能并行，见铁律四）

```bash
cd le-time-management

# ① Windows：便携版 + NSIS 安装包（MSI 在 0.3xx 出不来，见下方约束）
bash build-windows.sh --bundles nsis

# ② APK 前置：版本化原生镜像必须与 gen/android 一致，不一致先修再打
node ../tools/sync-android-native.js --check

# ③ 把 dist 移走：Android 侧要重编一次前端资产，vite 会 emptyDir(dist)
mv dist ../.workbuddy-ai/tmp/dist-win-v<版本>-$(date +%s)

# ④ Android：aarch64 + x86_64 交叉编译 → gradle 打 universal 包
bash scripts/build-android-apk.sh all
```

`tools/build-and-archive.sh` 已经把 ①–④ 串成一条流水线（附带版本校验、SHA256、本机运行版同步），
**优先用它**；只有单独补某一段时才手跑上面的命令。

### 产物与上传名（三件一起进同一个 Release）

| 平台 | 构建产物 | 上传名 |
|---|---|---|
| Windows 便携版 | `src-tauri/target/release/letime.exe` | `UTime-<版本>-x64-portable.exe` |
| Windows 安装包 | `src-tauri/target/release/bundle/nsis/U-Time_<版本>_x64-setup.exe` | `UTime-<版本>-x64-setup.exe` |
| Android | `src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk` | `UTime-v<版本>-universal.apk` |

```bash
gh release create v<版本> --repo momoqiqi-qwq/U-Time --title "v<版本> · <一句话>" \
  --notes-file .workbuddy-ai/tmp/release-notes-<版本>.md --latest \
  .workbuddy-ai/tmp/release-v<版本>/UTime-<版本>-x64-portable.exe \
  .workbuddy-ai/tmp/release-v<版本>/UTime-<版本>-x64-setup.exe \
  .workbuddy-ai/tmp/release-v<版本>/UTime-v<版本>-universal.apk \
  .workbuddy-ai/tmp/release-v<版本>/SHA256SUMS.txt
```

### 硬约束

- **APK 的 `versionName` 必须等于 `package.json`**：`tauri.properties` 与 `appMeta.js` 由
  `sync-version.js` 写，`--check` 不过不许打包（否则装到手机上会被系统判成同一个包或拒绝升级）。
- **`SHA256SUMS.txt` 必须覆盖 apk**，不能只写两个 exe —— 手机端下载量通常更大。
- **旧版本 apk 也按版本单独进各自 Release**：不许塞进新版资产，也不许覆盖历史 tag 上的资产。
- **APK 拿不到就明说拿不到**（JDK / NDK 缺失、gradle 失败），不许只发 exe 就宣布「已发版」；
  发版回复里逐条列出三件资产的版本与 SHA256 前缀。
- **MSI 出不来是已知限制**（WiX 要求次版本号 ≤ 255，`0.301.x` 的 `301` 超限），
  但 **APK 不受影响，照样得出**；别拿 MSI 失败当跳过 Android 的理由。
- Android 首次构建会全量重编依赖（`--target-dir D:/Environment/android-target`，纯 ASCII 路径），
  耗时十几分钟属正常，不要误判卡死，更不要改用 `npm run tauri android build`（中文路径会坏）。

---

## 🔴 铁律十三：每次出新 exe，必须把机器上所有旧入口一起指过来

**构建只更新「固定运行路径」，管不到 .lnk。** 实测本机曾同时存在 7 个 U-Time 入口，分指 5 个不同 exe：

- `C:\Users\yile\DeskBox\DeskBox\U-Time.lnk` → `AppData\Local\U-Time\letime.exe`（0.169.0，十月的老安装版）
- 开始菜单 `Programs\U-Time.lnk` → `.workbuddy-ai\tmp\nsis-install-test\letime.exe`（0.99.0，NSIS 测试残留）
- 开始菜单 `U-Time\U-Time.lnk` → 老安装版 0.169.0
- 任务栏 `U-Time (3).lnk` → `releases\v0.296.0\UTime-0.296.0-x64-portable.exe`
- 桌面 `Le时间管理.lnk` → `C:\Program Files\Le时间管理\letime.exe`（目标已被删，死图标）

用户从 DeskBox 或开始菜单点开，看到的是两三个月前的界面，而任务栏那个是最新的 ——
「同一个应用两个样子」，比没更新更难排查。

### 落地：脚本，不是手工

```powershell
# 单独跑（-DryRun 只报告不改）
powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-app-shortcuts.ps1 -DryRun
powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-app-shortcuts.ps1
```

**`tools/update-local-app.ps1` 已在两条路径（幂等跳过 / 真正覆盖）末尾自动调用它**，
所以 `build-and-archive.sh` 走完就同步好了，不用额外记一步。只有单独跑 `build-windows.sh` 时
才需要补一次；临时跳过传 `-SkipShortcuts`。

### 脚本行为

| 项 | 规则 |
|---|---|
| 扫哪里 | 桌面、公共桌面、用户与公共开始菜单、快速启动、任务栏固定项、`C:\Users\yile\DeskBox` 全递归（`-ExtraDir` 可追加） |
| 认谁的 | 名字以 U-Time / UTime / letime 开头，或目标命中 `\letime.exe`、`\u?time*.exe`、`UTime-<版本>-x64-portable.exe` |
| 怎么改 | 备份 `.lnk.bak` → TargetPath / WorkingDirectory / IconLocation 三项一起指到固定运行路径 |
| 幂等 | 已指向固定路径就一个字不写，只报「全部指向 vX.Y.Z（N 个，无需改动）」 |
| 不碰 | `uninstall.exe`（老安装版卸载器）只打印一行提示；不新建入口、不删文件 |
| 失效目标 | 原目标已被删掉的（如 Program Files 里卸掉的）照样改写，并标 `[原目标已失效]` |

### 硬约束

- **不许手工改 .lnk 当成规矩** —— 手工只覆盖你想到的那几个，换个位置又漏。
- **不许删用户的 .lnk 了事** —— 改成正确指向，让图标继续可用；删了用户还得自己建。
- 含中文的 `.ps1` 必须 **UTF-8 with BOM**（`write` / `edit` 会剥掉 BOM，改完要补回，见铁律九）。
- 任务栏改的是 `User Pinned\TaskBar\*.lnk`；改完可能要重启 explorer 才刷新图标，
  但**仍然不要动 `Taskband\Favorites`**（铁律九）。
- 交付只报一行：`✓ 快捷方式已同步：N 个入口指向 vX.Y.Z（本次修正 M 个）`。

### 手机端（APK）是同一个问题的另一面

Windows 靠 .lnk，Android 靠「已安装的包」+「下载目录里残留的安装包」。后者的坑：手机上装着 v0.296
而桌面上是 v0.303，照样是「同一个应用两个样子」；更糟的是文件管理器里还躺着旧 apk，卸载重装时
误点一下就回到旧版。

```powershell
# 连着 adb 就同步（版本落后会自动覆盖安装，数据保留）
powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-android-app.ps1
# 只看不装 / 顺手删掉手机上的旧安装包
powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-android-app.ps1 -NoInstall
powershell -NoProfile -ExecutionPolicy Bypass -File tools/sync-android-app.ps1 -CleanOldApk
```

`build-and-archive.sh` 在 APK 打完之后自动调用（没连设备就静默跳过，不阻塞构建）。
`update-local-app.ps1` **不**调它 —— 那一步 apk 还没生成（铁律十二的顺序）。

| 情况 | 脚本行为 |
|---|---|
| 没有 adb / 没有设备 | 打一行「跳过」，退出码 0 |
| 手机上没装 | 直接安装 |
| 手机上更旧 | `adb install -r` 覆盖升级（同签名 ⇒ 数据保留） |
| 手机上更旧且 `-NoInstall` | 只报「仍落后」，不装 |
| 手机上更新（开发中的旧构建） | 不降级，报「已是最新」 |
| 下载目录里有旧 apk | 列出来；`-CleanOldApk` 才删 |

- **签名必须一致**：换 keystore 会 `INSTALL_FAILED_UPDATE_INCOMPATIBLE`，只能先卸载（丢数据）。
- adb 对含中文的路径偶尔失手，脚本会先把 apk 拷到 `%TEMP%` 再装。

---

## 一句话总结

> **改代码 = 改版本号。** 改完 `package.json` → 跑 `sync-version.js` → 补 `package-lock.json`
> → `--check` 通过 → 才能构建。
> **构建完 = 换本机运行版。** 出一条便携版就跑一次 `tools/update-local-app.ps1`，
> 别让本机停在上一个版本。
> **出了 exe = 把所有入口指过来。** `update-local-app.ps1` 会自动跑 `sync-app-shortcuts.ps1`，
> DeskBox / 桌面 / 开始菜单 / 任务栏不许留旧版本入口。
> **出了 APK = 手机也换上。** `build-and-archive.sh` 会自动跑 `sync-android-app.ps1`（连了 adb 才动作）。
> **出了 exe = 接着出 APK。** 一个 Release 里必须同时有 portable、setup、universal.apk
> 和覆盖三者的 `SHA256SUMS.txt`，只发 exe 等于没发版。
