import { readProductSource } from "./lib/read-product-source.mjs";
/* 命令行只读查询回归守卫（v0.310.0）。
 *
 * 需求（用户原话）：「能否让ExE可以使用命令行调用信息？」
 * 用户选定范围：只读信息，不启动窗口、不干扰已运行实例。
 *
 * 这里钉住五件最容易做坏的事：
 *   ① 拦截点必须在 run() 之前 —— 放到后面就等于每次敲 --version 都弹出主界面，
 *      而且会抢单实例锁（脚本里跑一次，用户开着的窗口就被挤掉）；
 *   ② 只读 —— 不许走 storage::load（文件缺失时它会 seed 写盘）、不许任何写文件调用；
 *   ③ 不进 Tauri 运行时 —— cli.rs 里出现 tauri:: 或 AppHandle 就说明拦截点选错了；
 *   ④ 敏感设置必须脱敏 —— lanToken 能让同网段设备直接读数据，打印出去等于泄密；
 *   ⑤ 每个命令都要有 --json 路径，且 Windows 要能挂回父控制台（否则 GUI 子系统下
 *      什么都打印不出来）。
 */
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => readProductSource(path.join(here, "..", "src-tauri", rel), "utf8");

const cli = read("src/cli.rs");
const mainRs = read("src/main.rs");
const libRs = read("src/lib.rs");
const cargo = read("Cargo.toml");

// 注释里会提到被禁的写法（解释为什么不能用），所以"只读/不碰 Tauri"这类断言
// 必须在剥掉注释后的代码上做，否则会把解释文字当成违规。
const stripRustComments = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
const code = stripRustComments(cli);

const indexOf = (haystack, needle) => {
  const at = haystack.indexOf(needle);
  assert.notEqual(at, -1, "源码里找不到：" + needle);
  return at;
};

// ── ① 拦截点顺序 ────────────────────────────────────────────────
const dispatchAt = indexOf(mainRs, "letime_lib::cli::dispatch(&args)");
const runAt = indexOf(mainRs, "letime_lib::run()");
assert.ok(dispatchAt < runAt, "dispatch 必须在 run() 之前：放到后面会让每次命令行调用都弹窗口 + 抢单实例锁");
assert.ok(/std::env::args(_os)?\(\)/.test(mainRs), "必须真的读命令行参数");
// 反例：std::env::args() 碰到非 UTF-8 参数（某些 shell / 批处理传中文路径）会直接 panic，
// 崩在一个谁也看不懂的位置。args_os + lossy 才是能用的写法。
assert.ok(mainRs.includes("std::env::args_os()"), "必须用 args_os()，std::env::args() 遇非 UTF-8 参数会 panic");
assert.ok(mainRs.includes("to_string_lossy"), "非 UTF-8 参数按 lossy 转换，不许 panic");
assert.ok(mainRs.includes("std::process::exit(code)"), "处理完必须带退出码退出，不能落进 GUI");

// ── ② 只读 ──────────────────────────────────────────────────────
const forbidden = [
  ["storage::load", "storage::load 在文件缺失时会 seed 写盘，命令行查询不能产生副作用"],
  ["fs::write", "命令行查询不许写盘"],
  ["File::create", "命令行查询不许写盘"],
  ["create_dir_all", "命令行查询不许建目录"],
  ["fs::remove", "命令行查询不许删文件"],
];
for (const [needle, why] of forbidden) {
  assert.equal(code.includes(needle), false, why + "（命中：" + needle + "）");
}
assert.ok(code.includes("fs::read_to_string"), "数据必须只读打开");

// ── ③ 不进 Tauri 运行时 ─────────────────────────────────────────
for (const needle of ["tauri::", "AppHandle", "app_handle", "Manager"]) {
  assert.equal(code.includes(needle), false, "cli.rs 不许碰 Tauri 运行时：" + needle);
}

// ── ④ 命令集合 ──────────────────────────────────────────────────
const commands = [
  ["--help", "\"-h\"", "\"help\""],
  ["--version", "\"-V\"", "\"version\""],
  ["--info", "\"info\""],
  ["--status", "\"status\""],
  ["--tasks", "\"tasks\""],
  ["--settings", "\"settings\""],
];
for (const group of commands) {
  for (const needle of group) {
    assert.ok(cli.includes(needle), "命令白名单缺一项：" + needle);
  }
}
assert.ok(cli.includes("\"--json\""), "必须有 --json 开关");
assert.ok(
  cli.indexOf("\"--json\"") < cli.indexOf("\"--help\""),
  "--json 是正交开关，判定顺序不该被某个命令抢先",
);
assert.ok(cli.includes("pub fn dispatch("), "对外入口必须是 pub fn dispatch");
assert.ok(cli.includes("-> Option<i32>"), "dispatch 用 None 表示没有命令行参数、交给 GUI");

// ── ⑤ 每个命令都有 --json 路径 ──────────────────────────────────
const jsonBranches = cli.match(/if json_output \{/g) ?? [];
assert.ok(jsonBranches.length >= 6, "6 个命令（help/version/info/status/tasks/settings）都要有 --json 分支，实际 " + jsonBranches.length);
for (const fn of ["command_info", "command_status", "command_tasks", "command_settings"]) {
  assert.ok(cli.includes("fn " + fn + "("), "缺命令实现：" + fn);
}

// ── ⑥ 敏感设置脱敏 ──────────────────────────────────────────────
assert.ok(
  cli.includes("SECRET_SETTING_KEYS: &[&str] = &[\"lanToken\", \"lanSecret\"]"),
  "脱敏清单必须显式列出 lanToken（局域网令牌能让同网段设备直接读数据）",
);
assert.ok(cli.includes("<已隐去>"), "敏感值必须替换成占位文本，不能原样打印");
assert.ok(
  cli.includes("for key in SECRET_SETTING_KEYS"),
  "脱敏必须遍历清单，而不是只处理某一个键",
);

// ── ⑦ Windows 控制台挂载 ────────────────────────────────────────
assert.ok(cli.includes("AttachConsole"), "GUI 子系统下必须挂回父控制台，否则 println 进空设备");
assert.ok(cli.includes("ATTACH_PARENT_PROCESS"), "只挂父进程的控制台，不许自己新建");
assert.ok(cli.includes("#[cfg(windows)]"), "控制台挂载只在 Windows 上做");
assert.ok(cli.includes("std::io::stdout().flush()"), "进程立刻 exit 前必须 flush，否则输出会丢");

// ── ⑦b 进程计数必须排除自身 ─────────────────────────────────────
// 反例：不排除就用 ToolHelp 数同名进程，--status 永远至少 1 个（它自己），
// "有没有实例在跑" 这个字段从此恒为真 —— 自检最容易被写成"永远通过"。
assert.ok(code.includes("std::process::id()"), "数进程必须排除当前进程自身");
assert.ok(code.includes("th32ProcessID != self_pid"), "排除自身要按 pid 比，不能靠别的");
assert.ok(
  code.includes('"letime.exe"') && code.includes('"utime.exe"'),
  "build 产物叫 letime.exe、发布后改名 UTime.exe，两个名字都要认",
);

// ── ⑧ Cargo feature 与模块挂载 ──────────────────────────────────
for (const feature of ["Win32_System_Console", "Win32_System_Diagnostics_ToolHelp", "Win32_Foundation"]) {
  assert.ok(cargo.includes(feature), "windows-sys 缺 feature：" + feature);
}
assert.ok(libRs.includes("pub mod cli;"), "lib.rs 必须导出 cli 模块，否则 main.rs 调不到");

// ── ⑨ 拼错参数不许静默落进 GUI ──────────────────────────────────
// 反例（v0.310.0 实测踩到）：--versoin 判不出来 -> parse 返回 None -> dispatch 返回 None
// -> 弹出一个没人要的主窗口，而脚本里还以为命令生效了。自动化里这类错误最难查。
assert.ok(code.includes("starts_with('-')"), "以 - 开头的未知参数必须被识别出来，不能当成「没有命令」放行");
assert.ok(code.includes("未知参数"), "未知参数必须报错并提示 --help");
assert.ok(
  code.includes("unknown_flag"),
  "未知参数要单独记下来（第一个即可），不能只判断「有没有命令」就放行",
);

// ── ⑩ settings 不是对象时必须报错 ───────────────────────────────
// 反例（v0.310.0 实测踩到）：settings 为 null 时 as_object_mut() 返回 None，
// 脱敏整段被跳过，--settings 直接打印 null 且 exit 0 —— 脚本无从判断是"没有设置"还是"读坏了"。
assert.ok(code.includes("settings.is_object()"), "settings 必须是对象，否则脱敏会被整段跳过");

// ── ⑪ 托盘开关缺失时按应用默认值处理 ───────────────────────────
// 反例：数据里没有 trayEnabled 键（新用户从没动过开关）时 as_bool() 返回 None，
// --status 显示「未知」，而 lib.rs 的 tray_enabled 用 true 兜底 —— 界面上托盘明明开着。
assert.ok(
  /get\("trayEnabled"\)[\s\S]{0,160}unwrap_or\(true\)/.test(code),
  "数据里没有 trayEnabled 键时，应用的默认值是 true（lib.rs 的 tray_enabled），CLI 必须对齐",
);

// ── ⑫ 单元测试存在（cargo test 才跑得到，这里只防被删） ──────────
const unitTests = cli.match(/#\[test\]/g) ?? [];
assert.ok(unitTests.length >= 6, "纯函数（parse / 日期 / 截断 / 字节换算）必须有单元测试，实际 " + unitTests.length);

console.log("PASS: 命令行只读查询接线与约束全部命中");
