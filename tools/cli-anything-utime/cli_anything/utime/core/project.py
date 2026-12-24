"""data.json 的高层读写：事务、撤销栈、真实后端复核。

数据是一个整份 JSON 快照（前端的 letime-data），没有逐条写入的概念，
所以每次改动都是「读整份 -> 改内存 -> 原子写回」。

应用运行期间前端内存里有一份副本，350ms 防抖整份写盘（src/persistence.js），
此时 CLI 写盘会被下一次保存整份覆盖 —— 所以写之前必须确认没有 U-Time 进程在跑。
src-tauri/src/lan.rs:17 那句「Rust 侧不碰 data.json」是同一个坑。

写完用真实后端（UTime.exe --info --json）复核任务条数：
「写成功」必须是 U-Time 说的，不能只是文件系统说的。
"""

from __future__ import annotations

import copy
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from . import datastore, model
from .session import Session
from ..utils import utime_backend as backend


class ProjectError(datastore.DataError):
    """写操作被拒绝（应用在运行、数据损坏等）。"""


def _env_flag(name: str) -> bool:
    return str(os.environ.get(name, "")).strip().lower() in {"1", "true", "yes", "on"}


class Project:
    """一份 data.json 的读写句柄。path 不给就用标准数据目录。"""

    def __init__(self, path: str | None = None, verify: bool = True):
        self.path: Path = datastore.data_path(path)
        self.session = Session(self.path.parent)
        self.verify = verify and not _env_flag("UTIME_NO_VERIFY")
        self._doc: dict[str, Any] | None = None
        self.last_verify: str | None = None

    # ── 读 ────────────────────────────────────────────────────────
    def load(self, fresh: bool = False) -> dict[str, Any]:
        if fresh or self._doc is None:
            raw = datastore.load(self.path)
            try:
                # 对齐 src/migrations.js：老文档补 dataSchemaVersion，更新版本的文档直接拒绝。
                self._doc = model.migrate_state(raw)
            except ValueError as exc:
                raise ProjectError(str(exc)) from exc
        return self._doc

    def reload(self) -> dict[str, Any]:
        return self.load(fresh=True)

    @property
    def state(self) -> dict[str, Any]:
        return model.normalize_state(self.load())

    @property
    def settings(self) -> dict[str, Any]:
        raw = self.state.get("settings")
        return raw if isinstance(raw, dict) else {}

    @property
    def tasks(self) -> list[dict[str, Any]]:
        return self.state["tasks"]

    @property
    def blocks(self) -> list[dict[str, Any]]:
        return self.state["blocks"]

    def stats(self) -> dict[str, Any]:
        state = self.state
        tasks = state["tasks"]
        done = sum(1 for t in tasks if t.get("done"))
        today = model.today_str()
        return {
            "path": str(self.path),
            "tasks": len(tasks),
            "tasksOpen": len(tasks) - done,
            "tasksDone": done,
            "blocks": len(state["blocks"]),
            "blocksToday": len(model.blocks_of(state, today)),
            "inbox": len(state.get("inbox") or []),
            "plugins": len(state.get("plugins") or {}),
            "dataSchemaVersion": state.get("dataSchemaVersion"),
            "today": today,
        }

    # ── 写闸门 ────────────────────────────────────────────────────
    def running_instances(self) -> int:
        return backend.running_instances()

    def ensure_writable(self) -> None:
        count = self.running_instances()
        if count:
            raise ProjectError(
                "U-Time 正在运行（%d 个进程），现在写 data.json 会被它下一次保存覆盖。"
                "请先完全退出 U-Time（含托盘图标）再执行写操作。" % count
            )

    def _verify_or_warn(self, expected_tasks: int) -> str | None:
        """用真实后端复核。后端不在时只警告，不把「没装 exe」当成数据错误。"""
        if not self.verify:
            return None
        try:
            return backend.verify_after_write(expected_tasks)
        except backend.BackendMissing as exc:
            return "未复核：%s" % exc
        except Exception as exc:  # noqa: BLE001 - 复核失败要原样告诉调用方
            raise ProjectError("写入后复核失败：%s" % exc) from exc

    @contextmanager
    def edit(self, label: str, verify: bool | None = None) -> Iterator[dict[str, Any]]:
        """读-改-写的唯一入口：进出都带备份、撤销快照与后端复核。"""
        doc = copy.deepcopy(self.load(fresh=True))
        before = copy.deepcopy(doc)
        self.ensure_writable()
        yield doc
        doc = model.migrate_state(doc)
        datastore.save(self.path, doc, backup=True)
        self.session.push(before, label)
        self._doc = doc
        self.last_verify = self._verify_or_warn(len(doc.get("tasks") or [])) if verify is not False else None

    # ── 撤销 / 重做 ───────────────────────────────────────────────
    def undo(self) -> str:
        entry = self.session.pop_undo()
        if not entry:
            self.session.save()
            raise ProjectError("没有可撤销的操作（撤销栈是空的）")
        current = copy.deepcopy(self.load(fresh=True))
        self.session.push_redo({"label": entry.get("label") or "", "data": current})
        self.session.save()
        self.ensure_writable()
        datastore.save(self.path, model.migrate_state(entry["data"]), backup=True)
        self._doc = None
        return str(entry.get("label") or "未命名操作")

    def redo(self) -> str:
        entry = self.session.pop_redo()
        if not entry:
            self.session.save()
            raise ProjectError("没有可重做的操作（重做栈是空的）")
        current = copy.deepcopy(self.load(fresh=True))
        self.session.push_undo_raw({"label": entry.get("label") or "", "data": current})
        self.session.save()
        self.ensure_writable()
        datastore.save(self.path, model.migrate_state(entry["data"]), backup=True)
        self._doc = None
        return str(entry.get("label") or "未命名操作")

    def history(self) -> dict[str, Any]:
        undo, redo = self.session.depth()
        return {
            "undoDepth": undo,
            "redoDepth": redo,
            "undoLabels": self.session.labels(),
            "sessionFile": str(self.session.path),
        }
