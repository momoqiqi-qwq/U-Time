r"""U-Time 数据文件的读写层。

U-Time 把全部数据放在一个 JSON 快照里：
    Windows  %APPDATA%\com.yile.letime\data.json
    macOS    ~/Library/Application Support/com.yile.letime/data.json
    Linux    XDG_DATA_HOME（缺省 ~/.local/share）/com.yile.letime/data.json

前端把这个快照整个放在内存里，改动后 350ms 防抖整份写盘（见
le-time-management/src/persistence.js）。所以应用运行期间由 CLI 写盘，
会被它下一次保存整份覆盖。src-tauri/src/lan.rs:17 那句「Rust 侧不碰 data.json」
是同一个坑。

因此本模块的硬规矩：
  1. 写之前必须确认没有 U-Time 进程在跑（utils/utime_backend.py 负责探测）。
  2. 写必须是原子的：先写 data.json.tmp，fsync，再 os.replace。
  3. 每次写之前留一份带时间戳的备份，最多保留 50 份。
  4. 同一时刻只允许一个 CLI 实例改文件（O_EXCL 锁文件）。
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import time
from pathlib import Path
from typing import Any

APP_DIR_NAME = "com.yile.letime"
DATA_FILE_NAME = "data.json"
BACKUP_DIR_NAME = "cli-backups"
BACKUP_KEEP = 50
LOCK_SUFFIX = ".cli-lock"
LOCK_STALE_SECONDS = 120


class DataError(RuntimeError):
    """数据文件不可读、不可写或结构不合法。"""


def data_dir() -> Path:
    """与 Tauri app_data_dir() 同源的目录（不经过 AppHandle）。"""
    override = os.environ.get("UTIME_DATA_DIR")
    if override:
        return Path(override).expanduser()
    if sys.platform == "win32":
        base = os.environ.get("APPDATA")
        if not base:
            raise DataError("找不到 %APPDATA%，无法定位 U-Time 数据目录")
        return Path(base) / APP_DIR_NAME
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_DIR_NAME
    xdg = os.environ.get("XDG_DATA_HOME")
    root = Path(xdg).expanduser() if xdg else Path.home() / ".local" / "share"
    return root / APP_DIR_NAME


def data_path(explicit: str | None = None) -> Path:
    if explicit:
        return Path(explicit).expanduser()
    return data_dir() / DATA_FILE_NAME


def backup_dir(path: Path) -> Path:
    return path.parent / BACKUP_DIR_NAME


def load(path: Path) -> dict[str, Any]:
    """只读打开。文件不存在时抛 DataError，绝不 seed 写盘。

    U-Time 自己的 storage::load 在文件缺失时会写一份默认数据；命令行查询
    不该有副作用，所以这里刻意不复用它。
    """
    if not path.exists():
        raise DataError(f"读取 {path} 失败：文件不存在（U-Time 还没运行过？）")
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise DataError(f"读取 {path} 失败：{exc}") from exc
    try:
        doc = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise DataError(f"数据文件损坏：{exc}（{path}）") from exc
    if not isinstance(doc, dict):
        raise DataError(f"数据文件顶层不是对象（实际是 {type(doc).__name__}）：{path}")
    return doc


def create_backup(path: Path, tag: str = "") -> Path | None:
    if not path.exists():
        return None
    target_dir = backup_dir(path)
    target_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    suffix = "-" + tag if tag else ""
    target = target_dir / f"data-{stamp}{suffix}.json"
    n = 1
    while target.exists():
        target = target_dir / f"data-{stamp}{suffix}-{n}.json"
        n += 1
    shutil.copy2(path, target)
    _prune_backups(target_dir)
    return target


def _prune_backups(target_dir: Path) -> None:
    items = sorted(target_dir.glob("data-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in items[BACKUP_KEEP:]:
        try:
            stale.unlink()
        except OSError:
            pass


def list_backups(path: Path) -> list[dict[str, Any]]:
    target_dir = backup_dir(path)
    if not target_dir.is_dir():
        return []
    out = []
    for item in sorted(target_dir.glob("data-*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        stat = item.stat()
        out.append(
            {
                "name": item.name,
                "path": str(item),
                "bytes": stat.st_size,
                "modified": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(stat.st_mtime)),
            }
        )
    return out


class _FileLock:
    """跨进程互斥：O_EXCL 建锁文件，超时视为陈锁（上次进程被强杀）。"""

    def __init__(self, path: Path):
        self.path = path
        self.fd: int | None = None
        self.lock = path.with_name(path.name + LOCK_SUFFIX)

    def __enter__(self) -> "_FileLock":
        deadline = time.time() + 10
        while True:
            try:
                self.fd = os.open(self.lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(self.fd, f"{os.getpid()}\n{int(time.time())}\n".encode())
                return self
            except FileExistsError:
                try:
                    age = time.time() - self.lock.stat().st_mtime
                except OSError:
                    age = 0
                if age > LOCK_STALE_SECONDS:
                    try:
                        self.lock.unlink()
                    except OSError:
                        pass
                    continue
                if time.time() > deadline:
                    raise DataError(f"另一个 cli-anything-utime 正在写 {self.path}（锁：{self.lock}）")
                time.sleep(0.15)

    def __exit__(self, *exc: object) -> None:
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None
        try:
            self.lock.unlink()
        except OSError:
            pass


def save(path: Path, doc: dict[str, Any], backup: bool = True) -> Path | None:
    """原子写：tmp → fsync → os.replace。返回本次备份路径（无备份则 None）。"""
    if not isinstance(doc, dict):
        raise DataError("拒绝写入：快照顶层必须是对象")
    path.parent.mkdir(parents=True, exist_ok=True)
    with _FileLock(path):
        saved_backup = create_backup(path) if backup else None
        tmp = path.with_name(path.name + ".tmp")
        payload = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
        with open(tmp, "w", encoding="utf-8", newline="") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
        return saved_backup


def restore_backup(path: Path, name: str) -> Path:
    """把某份备份写回数据文件（写之前先给当前状态再留一份备份）。"""
    source = backup_dir(path) / name
    if not source.exists():
        raise DataError(f"找不到备份 {name}（{backup_dir(path)}）")
    doc = load(source)
    save(path, doc, backup=True)
    return source
