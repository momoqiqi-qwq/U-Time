# v0.308.0 · APK 第二轮减重（14.66 → 12.45 MB）与启动微调

承接 v0.307.0 的 39.0 MB → 14.66 MB。本轮全部改在**构建配置**上，产品代码只动了一处启动等待。

| | v0.307.0 | v0.308.0 |
|---|---|---|
| APK | 14.66 MB | **12.45 MB** |
| `lib/arm64-v8a/libletime_lib.so` | 12.78 MB | 10.56 MB |
| `.text` | 6.77 MB | 5.31 MB |
| `.rela.dyn` | 545 KB | 69 KB |

累计：39.0 MB → 12.45 MB（**-68.1%**）。

## 改了什么

1. **Android 构建改用 `LTO=fat` + `codegen-units=1`**
   （`le-time-management/scripts/build-android-apk.sh` 的 cargo 调用前注入
   `CARGO_PROFILE_RELEASE_LTO=fat`、`CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1`）。
   `Cargo.toml` 的 `lto = "thin"` 没有动 —— 那是 Windows 侧的取舍（v0.58.1 为了链接提速改成 thin），
   Android 构建用环境变量单独覆盖，两端各拿各的。fat LTO 让跨 crate 的内联与死代码消除做完，
   `.text` 从 6.77 MB 降到 5.31 MB。
   **代价只有构建时间**，运行性能不受损（LTO 方向是更快不是更慢）。

2. **`-Wl,--pack-dyn-relocs=android`**
   （同一处 `CARGO_TARGET_*_RUSTFLAGS`）。把 `.rela.dyn` 从标准 RELA 表换成安卓专用的
   差分编码格式，545 KB → 69 KB。minSdk 24 起原生支持，不需要改 `AndroidManifest`。

3. **APK 默认只打 arm64**
   （`build-android-apk.sh:11` 的 `TARGETS=${1:-aarch64}`，`tools/build-and-archive.sh:95` 从
   `all` 改成 `aarch64`）。v0.307.0 是靠「手动把 x86_64 的 .so 移出 jniLibs」实现的，
   流水线本身还写着 `all` —— 下次发版会静静地把 18.7 MB 塞回来。这轮把默认值和归档脚本一起改掉，
   `all` 保留为显式选项（模拟器包才需要）。

4. **Android 跳过启动时的 32 ms 等待与 `show()`**
   （`le-time-management/src/main.js` 的 `revealAppWindow()`）。
   `tauri.conf.json` 的 `visible` 只对桌面生效，Android 的原生窗口从创建就是可见的，
   那段「等 WebView 合帧再 show」的等待是白等，还多一次跨进程 IPC。

## 影响哪端

只影响 Android 打包产物与脚本默认值。`main.js` 的改动对桌面无行为变化（桌面仍走原路径）。
Windows 构建的编译时间、产物体积、运行性能均不变。

## 数据迁移

无。

## 没做，以及为什么

- **`panic = "abort"`**：能再省约 1.16 MB（`.eh_frame` 607 KB + `.gcc_except_table` 496 KB +
  `.eh_frame_hdr` 83 KB），但 panic 会直接终止进程、失去 unwind，Tauri 侧仍有 `catch_unwind` 依赖。
- **`useLegacyPackaging = true`**：`.so` 10.56 → 约 5.6 MB，APK 可到 ~7.4 MB；代价是安装时解压、
  失去从 APK 直接 mmap 的优势（安装后多占一份磁盘）。
- **`opt-level = "s"/"z"`**：可能再减一点，但会拖慢计算与解压路径，收益不确定，需单独实测归因。
- **`resourceConfigurations`、`qrcode` 关默认 features**：收益在几十 KB 量级，
  且前者会让原生组件在其他系统语言下回退，不值得。
