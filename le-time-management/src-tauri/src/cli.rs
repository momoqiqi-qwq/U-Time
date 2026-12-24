//! 命令行只读查询（v0.310.0）
//!
//! 为什么必须在 run() **之前**拦截：只要进了 Tauri 的 build，就会建窗口、抢单实例锁，
//! 脚本里敲 UTime.exe --version 会弹出一个窗口——那就不叫"命令行调用"了。
//! 所以这里只做纯文件读取 + stdout，完全不碰 App / AppHandle / 事件循环。
//!
//! Windows 上 exe 是 windows_subsystem = "windows"，自身没有控制台：必须先
//! AttachConsole(ATTACH_PARENT_PROCESS) 把 stdout 挂回调用方的终端，否则 println!
//! 写进空设备，用户什么都看不到。副作用是输出可能晚于 shell 提示符出现（GUI 程序通病），
//! 重定向到文件时不存在这个问题。

use serde_json::{json, Value};
use std::io::Write;
use std::path::PathBuf;

/// 与 tauri.conf.json 的 identifier 必须是同一个值（AGENTS.md 铁律三：永不改）。
/// 数据目录 = %APPDATA%\{identifier}，与 Tauri 的 app_data_dir() 完全一致。
const APP_IDENTIFIER: &str = "com.yile.letime";
const APP_NAME: &str = "U-Time";
const DATA_FILE: &str = "data.json";

/// 打印前先脱敏的设置键：局域网令牌能让同一网段的设备直接读数据。
const SECRET_SETTING_KEYS: &[&str] = &["lanToken", "lanSecret"];

const VERSION: &str = env!("CARGO_PKG_VERSION");

pub const HELP: &str = "\
U-Time 命令行只读查询

用法： UTime.exe <命令> [--json]

  --version, -V    打印版本号
  --info           版本、标识、可执行文件、数据目录与数据文件概览
  --status         是否已有实例在运行、数据文件大小与最后保存时间、托盘开关
  --tasks          任务列表（id / 状态 / 象限 / 标签 / 标题）
  --settings       设置项（局域网令牌等敏感键已隐去）
  --help, -h       显示本帮助

  --json           以单行 JSON 输出，便于脚本解析

说明：
  - 只读：任何命令都不启动窗口、不写数据文件，也不打扰正在运行的实例。
  - 输出可能出现在提示符之后（GUI 程序挂父控制台的通病）；重定向不受影响：
        UTime.exe --tasks --json > tasks.json

退出码：0 成功，1 出错（错误信息走 stderr）。
";

/// 返回 Some(退出码) 表示这次是命令行调用、已经处理完；
/// 返回 None 表示没有可识别的命令行参数，继续正常启动 GUI。
pub fn dispatch(args: &[String]) -> Option<i32> {
    let (command, json_output) = parse(args)?;
    attach_parent_console();
    let code = match run(&command, json_output) {
        Ok(()) => 0,
        Err(message) => {
            eprintln!("错误: {message}");
            1
        }
    };
    // 挂上父控制台后必须显式 flush：进程立刻 exit 会把缓冲里的输出丢掉。
    let _ = std::io::stdout().flush();
    let _ = std::io::stderr().flush();
    Some(code)
}

/// 只认白名单命令；返回 None 就交给 GUI。
fn parse(args: &[String]) -> Option<(String, bool)> {
    let mut json_output = false;
    let mut command: Option<String> = None;
    let mut unknown_flag: Option<String> = None;
    for arg in args {
        match arg.as_str() {
            "--json" => json_output = true,
            "--help" | "-h" | "help" => command = Some("help".into()),
            "--version" | "-V" | "version" => command = Some("version".into()),
            "--info" | "info" => command = Some("info".into()),
            "--status" | "status" => command = Some("status".into()),
            "--tasks" | "tasks" => command = Some("tasks".into()),
            "--settings" | "settings" => command = Some("settings".into()),
            // 以 - 开头但不认识：必须是错误。静默落进 GUI 会弹出一个没人要的窗口，
            // 脚本里还会以为命令生效了（--versoin 这种拼错最难查）。
            other if other.starts_with('-') => {
                if unknown_flag.is_none() {
                    unknown_flag = Some(other.to_string());
                }
            }
            // 裸参数留给 GUI：将来做文件关联 / 系统传参时不能当成错误。
            _ => {}
        }
    }
    if let Some(name) = command {
        return Some((name, json_output));
    }
    unknown_flag.map(|flag| (flag, json_output))
}

#[cfg(windows)]
fn attach_parent_console() {
    use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
    // 失败无妨（从资源管理器双击、或已被重定向到管道时本来就没有父控制台）。
    unsafe {
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

#[cfg(not(windows))]
fn attach_parent_console() {}

fn run(command: &str, json_output: bool) -> Result<(), String> {
    match command {
        "help" => {
            if json_output {
                println!("{}", json!({ "name": APP_NAME, "version": VERSION, "help": HELP }));
            } else {
                println!("{HELP}");
            }
            Ok(())
        }
        "version" => {
            if json_output {
                println!("{}", json!({ "name": APP_NAME, "version": VERSION }));
            } else {
                println!("{VERSION}");
            }
            Ok(())
        }
        "info" => command_info(json_output),
        "status" => command_status(json_output),
        "tasks" => command_tasks(json_output),
        "settings" => command_settings(json_output),
        other if other.starts_with('-') => Err(format!(
            "未知参数：{other}\n用 {APP_NAME}.exe --help 查看可用命令。"
        )),
        other => Err(format!("未知命令: {other}")),
    }
}

/// 数据目录：与 Tauri app_data_dir() 同源，但不经过 App —— CLI 不能初始化 Tauri。
fn data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("APPDATA").map(|base| PathBuf::from(base).join(APP_IDENTIFIER))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME")
            .map(|home| PathBuf::from(home).join("Library/Application Support").join(APP_IDENTIFIER))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")))
            .map(|base| base.join(APP_IDENTIFIER))
    }
}

fn data_path() -> Result<PathBuf, String> {
    let dir = data_dir().ok_or("找不到应用数据目录（环境变量缺失）")?;
    Ok(dir.join(DATA_FILE))
}

/// 只读打开 data.json。**不能用 storage::load**：它在文件缺失时会 seed 写盘，
/// 而命令行查询不该产生任何副作用。
fn read_data() -> Result<Value, String> {
    let path = data_path()?;
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("读取 {} 失败: {e}（应用还没运行过？）", path.display()))?;
    serde_json::from_str(&raw)
        .map_err(|e| format!("数据文件损坏: {e}（{}）", path.display()))
}

fn command_info(json_output: bool) -> Result<(), String> {
    let path = data_path()?;
    let meta = std::fs::metadata(&path).ok();
    let bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = meta.as_ref().and_then(|m| m.modified().ok());

    // 数据读不出来（首次运行前 / 文件损坏）不算命令失败：路径与文件状态本身就有用。
    let loaded = read_data();
    let read_error = loaded.as_ref().err().cloned();
    let data = loaded.as_ref().ok();
    let tasks = data.as_ref().and_then(|d| d.get("tasks")).and_then(Value::as_array).map(Vec::len);
    let blocks = data.as_ref().and_then(|d| d.get("blocks")).and_then(Value::as_array).map(Vec::len);
    let schema = data.as_ref().and_then(|d| d.get("dataSchemaVersion")).and_then(Value::as_u64);
    let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();

    if json_output {
        println!(
            "{}",
            json!({
                "name": APP_NAME,
                "version": VERSION,
                "identifier": APP_IDENTIFIER,
                "exe": exe,
                "dataDir": data_dir().map(|d| d.display().to_string()),
                "dataFile": path.display().to_string(),
                "dataExists": meta.is_some(),
                "dataBytes": bytes,
                "dataModified": modified.and_then(iso_utc),
                "tasks": tasks,
                "blocks": blocks,
                "dataSchemaVersion": schema,
                "dataReadable": data.is_some(),
                "dataReadError": read_error,
            })
        );
        return Ok(());
    }

    println!("{APP_NAME} v{VERSION}");
    println!("标识       {APP_IDENTIFIER}");
    println!("可执行     {exe}");
    println!("数据目录   {}", data_dir().map(|d| d.display().to_string()).unwrap_or_default());
    if meta.is_some() {
        println!(
            "数据文件   {}（{}，最后保存 {}）",
            path.display(),
            human_bytes(bytes),
            modified.and_then(iso_utc).unwrap_or_else(|| "未知".into())
        );
        match (&tasks, &blocks) {
            (Some(t), Some(b)) => {
                let schema_note = schema.map(|s| format!(" · dataSchemaVersion {s}")).unwrap_or_default();
                println!("内容       tasks {t} · blocks {b}{schema_note}");
            }
            _ => {
                // 错误文本里已经带了绝对路径，而上一行刚打印过 —— 去掉那段，只留原因。
                let reason = read_error.as_deref().unwrap_or("原因未知");
                let reason = reason.split('（').next().unwrap_or(reason);
                // 前面已经写了「无法解析」，错误自带的「数据文件损坏: 」前缀是重复的。
                let reason = reason.strip_prefix("数据文件损坏: ").unwrap_or(reason);
                println!("内容       数据文件无法解析（{reason}）");
            }
        }
    } else {
        println!("数据文件   {}（还不存在，应用尚未运行过）", path.display());
    }
    Ok(())
}

fn command_status(json_output: bool) -> Result<(), String> {
    let path = data_path()?;
    let meta = std::fs::metadata(&path).ok();
    let bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = meta.as_ref().and_then(|m| m.modified().ok());
    let running = running_instances();
    // 键不存在 = 用户从没动过这个开关。应用侧的默认值是 true（lib.rs 的 tray_enabled 用
    // true 兜底），这里必须对齐 —— 否则新用户看到「未知」，界面上托盘却是开着的。
    let tray = read_data().ok().map(|d| {
        d.get("settings")
            .and_then(|s| s.get("trayEnabled"))
            .and_then(Value::as_bool)
            .unwrap_or(true)
    });

    if json_output {
        println!(
            "{}",
            json!({
                "version": VERSION,
                "running": running.map(|n| n > 0),
                "instances": running,
                "dataFile": path.display().to_string(),
                "dataExists": meta.is_some(),
                "dataBytes": bytes,
                "dataModified": modified.and_then(iso_utc),
                "trayEnabled": tray,
            })
        );
        return Ok(());
    }

    let running_text = match running {
        Some(0) => "否".to_string(),
        Some(n) => format!("是（{n} 个进程）"),
        None => "无法判断".to_string(),
    };
    println!("运行中     {running_text}");
    println!("版本       v{VERSION}");
    if meta.is_some() {
        println!(
            "数据文件   {}（{}，最后保存 {}）",
            path.display(),
            human_bytes(bytes),
            modified.and_then(iso_utc).unwrap_or_else(|| "未知".into())
        );
    } else {
        println!("数据文件   {}（不存在）", path.display());
    }
    println!("托盘       {}", match tray { Some(true) => "开启", Some(false) => "关闭", None => "未知" });
    Ok(())
}

fn command_tasks(json_output: bool) -> Result<(), String> {
    let data = read_data()?;
    let tasks = data
        .get("tasks")
        .and_then(Value::as_array)
        .ok_or("数据文件里没有 tasks 数组")?;

    if json_output {
        println!("{}", json!({ "count": tasks.len(), "tasks": tasks }));
        return Ok(());
    }

    let done = tasks.iter().filter(|t| t.get("done").and_then(Value::as_bool).unwrap_or(false)).count();
    println!("共 {} 条（未完成 {} / 已完成 {}）", tasks.len(), tasks.len() - done, done);
    if tasks.is_empty() {
        println!("（还没有任务）");
        return Ok(());
    }
    println!();
    for task in tasks {
        let id = task.get("id").and_then(Value::as_str).unwrap_or("-");
        let title = task.get("title").and_then(Value::as_str).unwrap_or("");
        let completed = task.get("done").and_then(Value::as_bool).unwrap_or(false);
        let quad = task.get("quad").and_then(Value::as_u64).unwrap_or(0);
        let due = task.get("due").and_then(Value::as_str).unwrap_or("");
        let tags: Vec<&str> = task
            .get("tags")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let tag_text = if tags.is_empty() { String::new() } else { format!("[{}] ", tags.join(",")) };
        let due_text = if due.is_empty() { String::new() } else { format!("截止 {due}  ") };
        println!(
            "{id}  {}  Q{quad}  {tag_text}{due_text}{}",
            if completed { "✓" } else { "○" },
            clip(title, 60)
        );
    }
    Ok(())
}

fn command_settings(json_output: bool) -> Result<(), String> {
    let data = read_data()?;
    let mut settings = data.get("settings").cloned().ok_or("数据文件里没有 settings 对象")?;
    // 键存在但值是 null / 数组 / 字符串时，as_object_mut() 会返回 None，
    // 于是脱敏整段被跳过、原样打印出去（实测旧版 --settings 直接输出 null 且 exit 0，
    // 脚本拿到 null 无从判断是"没有设置"还是"读坏了"）。这里要求它必须是对象。
    if !settings.is_object() {
        return Err(format!(
            "数据文件里的 settings 不是对象（实际是 {}），可能已损坏",
            match &settings {
                Value::Null => "null",
                Value::Array(_) => "数组",
                Value::String(_) => "字符串",
                Value::Bool(_) => "布尔值",
                Value::Number(_) => "数字",
                Value::Object(_) => "对象",
            }
        ));
    }
    if let Some(object) = settings.as_object_mut() {
        for key in SECRET_SETTING_KEYS {
            if object.contains_key(*key) {
                object.insert((*key).to_string(), json!("<已隐去>"));
            }
        }
    }

    if json_output {
        println!("{}", json!({ "settings": settings }));
    } else {
        println!("{}", serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?);
    }
    Ok(())
}

/// 进程数：只在 Windows 上有实现；其它平台返回 None（显示"无法判断"）。
#[cfg(windows)]
fn running_instances() -> Option<usize> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };

    // 不能拿 current_exe 当唯一判据：build 产物叫 letime.exe，发布后改名 UTime.exe，
    // 在 target 目录里跑 --status 时应该也能看见你正开着的那份。
    // 另外必须排除当前进程自身 —— 否则 --status 永远报「运行中」，自检就废了。
    let self_pid = std::process::id();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut count = 0usize;
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let name = String::from_utf16_lossy(&entry.szExeFile);
                let name = name.trim_end_matches(char::from(0)).to_lowercase();
                if entry.th32ProcessID != self_pid && (name == "letime.exe" || name == "utime.exe") {
                    count += 1;
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
        Some(count)
    }
}

#[cfg(not(windows))]
fn running_instances() -> Option<usize> {
    None
}

/// 按字符截断（中文标题按字节切会切出海豚码）。
fn clip(text: &str, limit: usize) -> String {
    let mut out: String = text.chars().take(limit).collect();
    if text.chars().count() > limit {
        out.push('…');
    }
    out
}

fn human_bytes(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} B")
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

/// UTC 时间戳（不引 chrono：只为这一处格式化不值得多一个依赖）。
fn iso_utc(time: std::time::SystemTime) -> Option<String> {
    let secs = time.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rest = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    Some(format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC",
        rest / 3600,
        (rest % 3600) / 60,
        rest % 60
    ))
}

/// Howard Hinnant 的 civil_from_days（1970-01-01 起的天数 → 年月日）。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    // 括号是刻意的：Rust 的 if-else 是表达式，除法作用于整个表达式（实测负数天也对），
    // 但不加括号读起来像是只除了 else 分支，容易被人"顺手改错"。
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_command_arguments_fall_through_to_gui() {
        assert!(parse(&[]).is_none());
        // 裸参数（不以 - 开头）留给 GUI：将来做文件关联 / 系统传参时不能当成错误。
        assert!(parse(&["file.txt".to_string()]).is_none());
    }

    #[test]
    fn unknown_flag_is_reported_instead_of_opening_the_gui() {
        // 拼错 --version 会静默弹出一个没人要的窗口，是最难查的一类错误。
        assert_eq!(
            parse(&["--versoin".to_string()]).unwrap(),
            ("--versoin".to_string(), false)
        );
        // 认识的和不认识的混着传，命令优先（不能让一个笔误废掉正经命令）。
        assert_eq!(
            parse(&["--tasks".to_string(), "--nope".to_string()]).unwrap(),
            ("tasks".to_string(), false)
        );
    }

    #[test]
    fn json_flag_is_orthogonal_to_command() {
        let (command, json_output) = parse(&["--tasks".to_string(), "--json".to_string()]).unwrap();
        assert_eq!(command, "tasks");
        assert!(json_output);
        let (command, json_output) = parse(&["-V".to_string()]).unwrap();
        assert_eq!(command, "version");
        assert!(!json_output);
    }

    #[test]
    fn civil_from_days_matches_known_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_723), (2024, 1, 1));
        assert_eq!(civil_from_days(20_000), (2024, 10, 4));
        // 1970 年之前：负数天必须也对（era 的向下取整是最容易写错的地方）。
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
        assert_eq!(civil_from_days(-719_469), (0, 2, 29));
        assert_eq!(civil_from_days(-719_500), (0, 1, 29));
    }

    #[test]
    fn clip_counts_characters_not_bytes() {
        assert_eq!(clip("时间管理软件", 3), "时间管…");
        assert_eq!(clip("abc", 5), "abc");
    }

    #[test]
    fn human_bytes_scales() {
        assert_eq!(human_bytes(512), "512 B");
        assert_eq!(human_bytes(2048), "2.0 KB");
        assert_eq!(human_bytes(2_084_802), "2.0 MB");
    }
}
