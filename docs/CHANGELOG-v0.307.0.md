# v0.307.0 · APK 体积优化

## 结果

| | 改前 | 改后 |
|---|---|---|
| 通用包体积 | 39.0 MB | **14.66 MB** |
| 包内 `.so` | 36.44 MB（arm64 17.74 + x86_64 18.71） | 12.78 MB（仅 arm64） |
| `resources.arsc` | 0.99 MB | 0.53 MB |
| `res/` | 0.76 MB | 0.49 MB |
| 内嵌前端 dist | 11.91 MB | 6.90 MB |

## 改了什么

1. **番茄钟卡面 PNG → WebP**（`public/plugins/pomodoro/scenes-a/b.webp`）。
   两张 1942×809 / 1717×916 的 PNG 共 5.46 MB，Tauri 用 brotli 内嵌前端资源，
   **但 brotli 压不动已经压过的 PNG**，这几 MB 会 1:1 进 `.so` 再进 APK。
   转成 1400 宽的 WebP（q85）后合计 449 KB，本体减 5.1 MB。
   引用点：`public/plugins/pomodoro/main.js` 两处 `scenes-${sheet}.webp`。

2. **APK 只带 arm64**（`jniLibs` 里不再有 `x86_64/`）。universal 包打包的是
   `jniLibs` 目录下现存的全部 ABI，所以不需要改 gradle 的 splits —— 不编该 target +
   清掉对应目录即可。x86_64 只服务模拟器，真机不需要。

3. **去掉 `com.google.android.material:material:1.12.0` 依赖**，主题 parent 从
   `Theme.MaterialComponents.DayNight.NoActionBar` 换成
   `Theme.AppCompat.DayNight.NoActionBar`（`appcompat:1.7.1` 本来就在依赖里）。
   全部 Kotlin 代码只用 `androidx.core` / `appcompat` / `activity`，没有一处
   Material 组件 —— 这个 3 MB 级的库只为拿一个主题 parent 而被带进包，附赠几千个
   `res` 与整套 `attr`。

4. **release 开 `isShrinkResources = true`**，与已有的 `isMinifyEnabled = true` 配套。

5. `tools/sync-android-native.js` 的镜像清单新增 `build.gradle.kts`、
   `res/values/themes.xml`、`res/values-night/themes.xml`。
   原先这三份不在清单里，`tauri android init` 重建 gen 后会退回 MaterialComponents
   模板 —— 而依赖已删，那种状态下构建会直接失败。

## 影响哪端

只影响 Android 打包产物与 `gen/android` 的内容；桌面端与小程序无变化。
WebP 卡面同时被桌面端使用（同一份 `public/`），视觉与原来一致，只是文件更小。

## 数据迁移

无。不涉及存储结构与插件数据。

## 仍未做（需要单独决定）

- `.so` 在 APK 里是 **STORED（未压缩）**。改成 `useLegacyPackaging = true` 可再减
  约 7 MB（APK ≈ 7.5 MB），代价是安装时要解压、首次启动略慢、安装后多占一份磁盘。
- `[profile.release]` 没有 `opt-level`：加 `opt-level = "s"` 可再减 1 MB 量级，
  代价是全端 Rust 重编 + 运行时略慢。
