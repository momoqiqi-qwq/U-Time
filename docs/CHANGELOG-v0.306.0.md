# v0.306.0 · 番茄卡面换成 WebP，安装包瘦身约 5 MB

## 改了什么

- `public/plugins/pomodoro/scenes-a.png`（2.7 MB，1942×809）与 `scenes-b.png`（2.9 MB，1717×916）
  换成同名 `.webp`（1400 宽，质量 85）：197 KB + 252 KB，合计 449 KB，**少 5.1 MB**。
- `public/plugins/pomodoro/main.js` 两处 `scenes-${scene.sheet}.png` 改为 `.webp`
  （番茄卡背景 451 行、卡面选择按钮 462 行）。

## 为什么是这两张图

APK 里 36.4 MB 是 `lib/` 下的 Rust 库，前端 `dist` 会被 brotli 压进 `.so` —— 但 **brotli 压不动已经压过的图片**，
PNG 在 `dist` 里 5.46 MB，进了 `.so` 还是 5.46 MB。换成 WebP 后这部分**直接归零传导**到安装包体积。
其余 `dist` 内容（JS/CSS/JSON）本来就吃得下 brotli，动它们收益远小于动这两张图。

## 影响哪端

- Windows / Linux / Android 全端受益（前端资源是同一份 dist）。
- 视觉：1400 宽在 3x 屏的 460dp 卡片上仍有余量；WebP 在 Android WebView（minSdk 24）与 WebView2 上原生支持。
- 数据：无迁移。已存的 `sceneId` 仍是 `a`/`b`，只是扩展名变了。

## 顺带

- 版本升到 0.306.0（三端一致）。
