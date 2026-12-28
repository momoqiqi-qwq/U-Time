"""会话状态：撤销/重做栈 + 排他锁保存。

undo/redo 存在 <数据目录>/cli-session.json，跨进程保留；
栈深度 50，与 cli-anything 的 session 规范一致。
锁的实现照 cli-anything-plugin/guides/session-locking.md：
**先加锁再 truncate**，绝不裸 open("w")。
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

MAX_UNDO = 50
SESSION_FILE = "cli-session.json"


def _locked_save_json(path: Path, data: Any, **dump_kwargs: Any) -> None:
    """照抄 guides/session-locking.md 的实现。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        handle = open(path, "r+", encoding="utf-8")
    except FileNotFoundError:
        handle = open(path, "w", encoding="utf-8")
    with handle:
        try:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        except (ImportError, OSError):
            pass  # Windows 没有 fcntl，退化为无锁（单用户桌面场景）
        try:
            handle.seek(0)
            handle.truncate()
            json.dump(data, handle, **dump_kwargs)
            handle.flush()
        finally:
            try:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
            except (ImportError, OSError):
                pass


class Session:
    """撤销栈只存**数据快照**，不存 diff：U-Time 的快照是几百 KB，50 份仍可接受。"""

    def __init__(self, data_dir: Path):
        self.path = data_dir / SESSION_FILE
        self.data = self._load()

    def _load(self) -> dict[str, Any]:
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raw = {}
        if not isinstance(raw, dict):
            raw = {}
        undo = raw.get("undo")
        redo = raw.get("redo")
        return {
            "undo": undo if isinstance(undo, list) else [],
            "redo": redo if isinstance(redo, list) else [],
            "label": raw.get("label") or "",
        }

    def save(self) -> None:
        _locked_save_json(self.path, self.data, ensure_ascii=False, indent=2)

    def push(self, snapshot: dict[str, Any], label: str) -> None:
        self.data["undo"].append({"label": label, "data": snapshot})
        self.data["undo"] = self.data["undo"][-MAX_UNDO:]
        self.data["redo"] = []
        self.data["label"] = label
        self.save()

    def pop_undo(self) -> dict[str, Any] | None:
        if not self.data["undo"]:
            return None
        return self.data["undo"].pop()

    def pop_redo(self) -> dict[str, Any] | None:
        if not self.data["redo"]:
            return None
        return self.data["redo"].pop()

    def push_redo(self, entry: dict[str, Any]) -> None:
        self.data["redo"].append(entry)
        self.data["redo"] = self.data["redo"][-MAX_UNDO:]

    def push_undo_raw(self, entry: dict[str, Any]) -> None:
        self.data["undo"].append(entry)
        self.data["undo"] = self.data["undo"][-MAX_UNDO:]

    def depth(self) -> tuple[int, int]:
        return len(self.data["undo"]), len(self.data["redo"])

    def labels(self) -> list[str]:
        return [str(item.get("label") or "") for item in self.data["undo"]]

    def clear(self) -> None:
        self.data = {"undo": [], "redo": [], "label": ""}
        try:
            self.path.unlink()
        except OSError:
            pass
