# v0.304.0

- 手机端（APK）输入法弹出时，底部导航栏不再跟着上移，钉在屏幕原位、被键盘盖住——与 iOS 底部 TabBar、Android 系统 BottomNavigationView 的行为一致。
- 成因：原生侧用「压缩 WebView 视口」做键盘避让（`MainActivity` 把 ime inset 塞给 `bottomMargin`，v0.49.0 取代 adjustPan 黑屏）。视口被压短后 `position: fixed` 的底栏包含块跟着变矮，`bottom` 自然贴到新视口底边（= 键盘上沿），看上去就是「下栏上升」。
- 修法（纯前端，不碰原生）：把视口被压短的高度量成 `--kb`，底栏 `bottom` 在同一个 `calc` 括号里减掉它。视口底上移 k、底栏相对视口偏移也减 k ⇒ 屏幕坐标逐像素不动。
- `--kb` 与 `--sab`/`--nav-float` 同类（物理量），必须一起 `÷ --ui-scale`：`--ui-scale` 是 documentElement 上的 CSS zoom，`fixed` 偏移在屏幕上的尺寸 = 声明值 × 缩放系数（本机实测：zoom 0.9 时 `bottom: 10px` 距底 9px；`innerHeight` 不受 zoom 影响）。写在括号外面，非 100% 档位就会少减。
- 只在 APK 上挂监听（桌面拖窗口改高度与键盘压短不可区分）；门槛 100px 过滤抖动，高度差超过基准 85% 当横竖屏切换，差值稳定 320ms 后才更新基准（否则键盘弹出动画的每一帧都会把基准吃掉，最后只减掉一小截）。
- 键盘收起时 `removeProperty` 而非写 `0px`——写 `0px` 会让 `var(--kb, 0px)` 的兜底永久失效（与铁律四同族）。
- 覆盖：新增 `src/keyboardInset.js`、`scripts/test-keyboard-inset.mjs`（纯函数口径 / 平台门控 / 动画与收起 / 屏幕坐标不变的算术 / CSS 接线与 `:root` 不许兜底）。无数据迁移。
