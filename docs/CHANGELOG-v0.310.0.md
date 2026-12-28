# v0.310.0 · 命令行只读查询（--version / --info / --status / --tasks / --settings）

## 为什么要有它

之前 UTime.exe 只能双击开窗口。想在脚本、终端、任务计划里问一句「装的是哪个版本」
「现在有几条任务」「数据存到哪了」，只能去翻文件夹或看界面。
现在同一份 exe 既能开窗口，也能当查询工具用 —— 不新增二进制、不新增依赖。

## 用法

```
UTime.exe --version            版本号（纯文本，适合塞进脚本）
UTime.exe --info               版本 / 标识 / 可执行路径 / 数据目录 / 数据文件概览
UTime.exe --status             是否有实例在跑、数据文件大小与最后保存时间、托盘开关
UTime.exe --tasks              任务列表（id、完成态、象限、标签、截止日期、标题）
UTime.exe --settings           设置项（局域网令牌等敏感键已隐去）
UTime.exe --help               帮助

任意命令加 --json              单行 JSON，便于 jq / PowerShell 解析
```

示例：

```
# 重定向不受「输出跑到提示符后面」的影响
UTime.exe --tasks --json > tasks.json

# PowerShell 里直接取字段
(UTime.exe --status --json | ConvertFrom-Json).running
```

退出码：0 成功，1 出错（错误信息走 stderr）。

## 改了什么

1. 新增 `le-time-management/src-tauri/src/cli.rs`：

   - `pub fn dispatch(args: &[String]) -> Option<i32>` —— 返回 `Some(退出码)` 表示这次是
     命令行调用、已经处理完；返回 `None` 表示没有可识别的参数（例如双击启动），交给 GUI。
   - 命令白名单 + 正交的 `--json`；未知参数**不报错**，直接当「没有命令行参数」处理，
     保证以后加新启动参数（比如 `--autostart`）时不会因为旧逻辑识别不了而变哑。
   - 数据目录与 Tauri 的 `app_data_dir()` 同源：Windows `%APPDATA%\com.yile.letime`，
     macOS `~/Library/Application Support/com.yile.letime`，Linux `$XDG_DATA_HOME/com.yile.letime`。
   - 时间格式化用 Howard Hinnant 的 `civil_from_days`，**不引 chrono** —— 为一个
     「最后保存时间」多一个依赖不划算。

2. `src/main.rs` 改成先试 CLI 再进 GUI：

   ```rust
   let args: Vec<String> = std::env::args().skip(1).collect();
   if let Some(code) = letime_lib::cli::dispatch(&args) {
       std::process::exit(code);
   }
   letime_lib::run()
   ```

   顺序是硬要求：只要进了 `run()` 就会建窗口、抢单实例锁 —— 脚本里跑一次 `--version`，
   用户正开着的窗口会以为是第二个实例。

3. `Cargo.toml` 的 `windows-sys` 补三个 feature：`Win32_System_Console`（挂父控制台）、
   `Win32_System_Diagnostics_ToolHelp`（数进程）、`Win32_Foundation`。都是系统 DLL，不新增编译单元。

4. 新增 `scripts/test-cli.mjs`：静态守卫（拦截点顺序、只读、不碰 Tauri 运行时、
   命令集合、`--json` 覆盖、脱敏、控制台挂载、单元测试存在）。

## 三条设计口径

- **只读到底**：不能用 `storage::load` —— 它在 `data.json` 缺失时会 seed **写盘**。
  命令行查询不该有副作用，所以自己 `fs::read_to_string`。
- **不打扰已运行实例**：不建 App、不发 IPC、不碰单实例锁，`--status` 只是数进程名。
- **敏感值脱敏**：`lanToken`（局域网同步令牌）能让同网段设备直接读你的数据，
  `--settings` 一律打成 `<已隐去>`。

## 影响哪端

桌面端（Windows / macOS / Linux）。Android 的入口是 `mobile_entry_point`，`main.rs` 不参与，
`cli.rs` 仍会编译（cfg 分支齐全）但不产生任何行为。

## 数据迁移

无。

## 注意

- Windows 上 exe 是 GUI 子系统，命令行的输出**可能出现在 shell 提示符之后**——
  这是挂父控制台的通病，不是丢输出。重定向到文件或用 `--json` 都不受影响。
- `--tasks` 打印的是原始标题文本（按 60 字符截断），不做换行折叠；要完整字段用 `--json`。
- `--settings` 会打印 `ui` / `pluginOverrides` 这类结构，纯文本模式是格式化后的 JSON。
