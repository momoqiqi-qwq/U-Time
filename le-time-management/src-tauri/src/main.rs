#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // v0.310.0：命令行只读查询。
    // 必须在 run() 之前拦截 —— 一旦进了 Tauri 的 build 就会建窗口、抢单实例锁，
    // 脚本里敲 UTime.exe --version 会弹出主界面。dispatch 返回 None 表示没有
    // 可识别的命令行参数（例如用户从资源管理器双击），照常启动 GUI。
    // 用 args_os + lossy：std::env::args() 遇到非 UTF-8 参数会直接 panic，
    // 从某些 shell / 批处理里传中文路径过来就会崩在一个谁也看不懂的地方。
    let args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    if let Some(code) = letime_lib::cli::dispatch(&args) {
        std::process::exit(code);
    }
    letime_lib::run()
}
