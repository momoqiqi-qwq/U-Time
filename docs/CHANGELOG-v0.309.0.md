# v0.309.0 · 托盘右键菜单（版本号 / 开机自启动 / 重启）

## 菜单现在长这样

```
U-Time v0.309.0        ← 禁用，纯展示
──────────
显示主窗口
开机自启动  ✗ / ✓
重启 U-Time
──────────
退出 U-Time
```

## 改了什么

改动全在 `le-time-management/src-tauri/src/lib.rs` 的 `setup_tray()`，
外加一个新依赖 `tauri-plugin-autostart`（`Cargo.toml` 的桌面平台块）。

1. **版本号**：菜单第一行是 `U-Time v{}`，取自 `app.package_info().version`，
   即编译期写入的 Cargo 版本 —— 不是前端读 data.json 的那种值，装错包也会如实显示。
   该项 `enabled = false`，点不动。

2. **开机自启动 ✓ / ✗**：文字里直接带符号，不用系统的勾选框 ——
   托盘是「扫一眼」的场景，「没打勾」和「明确标了叉」不是一回事。
   状态**每次都是现读操作系统**（Windows 的 `HKCU\...\CurrentVersion\Run`，
   macOS 的 LaunchAgent，Linux 的 `~/.config/autostart`），
   用户在系统设置或第三方工具里清掉启动项之后，菜单会如实显示 ✗。
   点击就地切换并回写文字；写失败时文字保持切换前的状态，不让菜单骗人。

3. **重启 U-Time**：走**和「退出」同一条存盘握手** —— 先 `emit("app-quit")`，
   前端收到后 `saveNow()` 再 `quitAck()`，最多等 2 秒，然后重启进程。
   少了这一步，重启会比退出更容易丢数据。`restart()` 经 `run_on_main_thread`
   在主线程执行（内部要走 `ExitRequested` 清理，子线程直接调会拆掉事件循环正在用的状态）。

4. 菜单加了上下两条分隔线，把「展示信息 / 常规操作 / 危险操作」分组。

## 影响哪端

只影响桌面端托盘（Windows / macOS / Linux）。Android 无托盘，`setup_tray` 整体在
`#[cfg(desktop)]` 下，且新依赖装在 `cfg(any(windows, linux, macos))` 平台块里，
Android 构建不会拉它。

## 数据迁移

无。

## 注意

- 开机自启的启动参数是默认的（无附加参数）⇒ 开机后会**正常显示主窗口**，不是静默驻留托盘。
  想改成静默启动，需要给插件传 `Some(vec!["--autostart"])` 并在 Rust 侧按参数决定是否 `show()`。
- 自启动写的是当前 exe 的路径。便携版换了路径（比如从 `releases/` 换到 `E:\E-Apps\`）之后，
  旧条目指向的 exe 已经不在，需要重新点一次菜单项。
