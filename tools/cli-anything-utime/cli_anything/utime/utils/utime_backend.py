"""U-Time 可执行文件作为真实后端。

CLI 不重写 U-Time 的任何业务逻辑：读侧一律通过 UTime.exe 自己的命令行
（--info / --tasks / --settings / --status / --json，见 src-tauri/src/cli.rs）
拿数据与校验；写侧直接操作原生 data.json，写完再用 UTime.exe 复核。

找不到 exe 时**不降级、不伪造**：抛 BackendMissing 并给出安装说明。
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

APP_NAMES = ("UTime.exe", "UTime", "letime.exe", "letime")
PROCESS_NAMES = ("letime.exe", "utime.exe")
ENV_VAR = "UTIME_EXE"


class BackendMissing(RuntimeError):
    """找不到 U-Time 可执行文件。"""


def _candidates() -> list[Path]:
    out: list[Path] = []
    env = os.environ.get(ENV_VAR)
    if env:
        out.append(Path(env).expanduser())
    here = Path(__file__).resolve()
    # tools/cli-anything-utime/cli_anything/utime/utils/ → 仓库根
    for parent in here.parents:
        for rel in (
            Path("releases") / "UTime-portable.exe",
            Path("le-time-management") / "src-tauri" / "target" / "release" / "letime.exe",
            Path("le-time-management") / "src-tauri" / "target" / "release" / "UTime.exe",
        ):
            out.append(parent / rel)
    for fixed in (
        Path(r"E:\E-Apps\Time Manger\U-Time\UTime.exe"),
        Path.home() / "AppData" / "Local" / "U-Time" / "letime.exe",
    ):
        out.append(fixed)
    return out


def find_exe() -> Path:
    for cand in _candidates():
        if cand.is_file():
            return cand
    for name in APP_NAMES:
        hit = shutil.which(name)
        if hit:
            return Path(hit)
    raise BackendMissing(
        "找不到 U-Time 可执行文件。请任选一种方式指定：\n"
        "  1. 设置环境变量 " + ENV_VAR + "=C:\\path\\to\\UTime.exe\n"
        "  2. 把 UTime.exe 放到 PATH\n"
        "  3. 从 https://github.com/momoqiqi-qwq/U-Time/releases 下载便携版放进 releases/UTime-portable.exe"
    )


def run(*args: str, timeout: int = 30) -> str:
    """调用 UTime.exe 并把 stdout 原样返回（已剥掉控制台附加产生的空白）。"""
    exe = find_exe()
    cmd = [str(exe), *args]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
    except OSError as exc:
        raise BackendMissing("调用 " + str(exe) + " 失败：" + str(exc)) from exc
    if proc.returncode != 0:
        message = (proc.stderr or proc.stdout or b"").decode("utf-8", "replace").strip()
        raise RuntimeError("UTime.exe " + " ".join(args) + " 退出码 " + str(proc.returncode) + "：" + message)
    return proc.stdout.decode("utf-8", "replace")


def run_json(*args: str, timeout: int = 30) -> Any:
    text = run(*args, "--json", timeout=timeout).strip()
    if not text:
        raise RuntimeError("UTime.exe " + " ".join(args) + " 没有输出 JSON")
    # windows_subsystem="windows" 的进程被 AttachConsole 后，stdout 前可能有换行
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start > 0:
        text = text[start:]
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RuntimeError("UTime.exe 输出不是合法 JSON：" + text[:200]) from exc


def info() -> dict[str, Any]:
    return run_json("--info")


def status() -> dict[str, Any]:
    return run_json("--status")


def tasks() -> dict[str, Any]:
    return run_json("--tasks")


def settings() -> dict[str, Any]:
    return run_json("--settings")


def version() -> str:
    return run("--version").strip()


def running_instances() -> int:
    """数运行中的 U-Time 进程。写盘前必须为 0。

    Windows 用 tasklist（不引第三方依赖）；其它平台用 pgrep，失败时返回 0
    并在调用处提示「无法确认」，不假装安全。
    """
    if sys.platform == "win32":
        try:
            proc = subprocess.run(
                ["tasklist", "/FO", "CSV", "/NH"],
                capture_output=True,
                timeout=20,
                check=False,
            )
        except OSError:
            return 0
        text = proc.stdout.decode("utf-8", "replace").lower()
        count = 0
        for line in text.splitlines():
            first = line.split(",")[0].strip('"').strip()
            if first in PROCESS_NAMES:
                count += 1
        return count
    try:
        proc = subprocess.run(
            ["pgrep", "-f", "-i", "utime|letime"],
            capture_output=True,
            timeout=20,
            check=False,
        )
    except OSError:
        return 0
    return len([ln for ln in proc.stdout.decode().splitlines() if ln.strip()])


def verify_after_write(expected_tasks: int) -> dict[str, Any]:
    """写完用真后端复核：任务数必须与本地一致。"""
    got = info()
    actual = got.get("tasks")
    if actual != expected_tasks:
        raise RuntimeError(
            "写入后复核失败：本地任务数 " + str(expected_tasks) + "，UTime.exe 读到 " + str(actual)
        )
    return got
