# v0.305.0

- 新增设置项「警大专用 → 我是 CPPU 学生」，**默认关闭**。关着的时候，警大系插件（目前只有 `cppu-notify` 一个，但它注册了七个视图）不进侧栏、不进命令面板，手机底栏那颗「成绩」直达键也不出；打开后原样回来。
- 关的是**显示**，不是插件：`state.plugins[id].enabled` 一概不动，插件照常加载。所以关掉不会丢登录态、不会丢已同步的通知与课表，重新打开立刻回来，不用再登录一次。
- 过滤收在 `orderedPluginViews()` 一处——侧栏、翻页序、置顶表、插件顺序落库都从那儿取数，漏一处就会出现「侧栏没了但置顶槽还在」。`viewDef()` 另挡一道：藏起来的视图不能被上一次会话存下的 `activeView` 打开。
- 开关变更接 `tide:ui-preferences-changed`（不是直接写在开关回调里），因为偏好还有「导入配置」「恢复默认」两条写入路径，只有监听事件能全部接住。关掉时若正停在警大某一页，自动切回插件中心——不然侧栏入口已经没了、页面还留在那儿，等于关进一个回不去的房间。
- 插件管理里该插件仍照常列出，只在副标题补一句「· 已隐藏（设置 → 警大专用 → 我是 CPPU 学生）」，避免误以为插件坏了。
- 偏好存 `uiPreferences` 而不是插件 storage：这个闸管的是「界面里有没有这一串」，属界面偏好；写进插件 storage 会在插件被删/重装时一起丢，而那正是最需要它还记着的时候。`normalize` 严格判 `=== true`，字符串 `"true"`、数字 `1` 都不算开启。
- 兼容：老库里没有 `cppuStudent` 字段，normalize 补 `false` ⇒ 升级后警大页面默认不显示（与需求一致）。数据、账号、本地库一格没动，想要就回设置里打开。
- 覆盖：新增 `src/cppuStudentMode.js`、`src/views/settings/cppuMode.js`、`scripts/test-cppu-student-mode.mjs`；改 `src/uiPreferences.js`、`src/shell.js`、`src/commandPalette.js`、`src/views/settings/plugins.js`、`src/views/settings.js`。无数据迁移。
