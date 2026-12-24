"""导出 / 导入：与 U-Time 自己的格式逐字对齐。

两种快照格式不能混用（实测于 le-time-management/src）：

* le-time-management-sync / schema 1 —— WebDAV、GitHub 远端备份用的格式，
  由 src/syncLayer.js:25-33 的 makeSnapshot() 产出。
* le-time-backup / schema 2 —— GUI「导出备份 / 导入备份」用的格式，
  由 src/dataCenter.js:20-25 的 fullBackup() 产出。

CSV 与 ICS 的表头、字段顺序、换行符照抄 dataCenter.js，否则导回 GUI 会错列。
"""

from __future__ import annotations

import csv
import io
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from . import model

SYNC_FORMAT = "le-time-management-sync"
SYNC_SCHEMA = 1
BACKUP_FORMAT = "le-time-backup"
BACKUP_SCHEMA = 2

BOM = "\ufeff"
CRLF = "\r\n"

TASK_CSV_HEADER = [
    "id",
    "title",
    "note",
    "quadrant",
    "done",
    "estimate_min",
    "tags",
    "project",
    "due",
    "due_time",
    "created_at",
]
BLOCK_CSV_HEADER = ["id", "date", "start", "duration_min", "title", "task_id", "category"]


def now_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="milliseconds")


def now_ms() -> int:
    return int(time.time() * 1000)


# ── 快照 ──────────────────────────────────────────────────────────
def sync_snapshot(doc: dict[str, Any], app_version: str = "") -> dict[str, Any]:
    """src/syncLayer.js makeSnapshot() 的等价物。"""
    return {
        "format": SYNC_FORMAT,
        "schema": SYNC_SCHEMA,
        "appVersion": str(app_version or ""),
        "exportedAt": now_iso(),
        "data": json.loads(json.dumps(doc)),
    }


def backup_snapshot(doc: dict[str, Any], app_version: str = "") -> dict[str, Any]:
    """src/dataCenter.js fullBackup() 的等价物。"""
    return {
        "format": BACKUP_FORMAT,
        "schema": BACKUP_SCHEMA,
        "appVersion": str(app_version or ""),
        "exportedAt": now_iso(),
        "data": json.loads(json.dumps(doc)),
    }


def parse_snapshot(raw_text: str) -> tuple[str, dict[str, Any]]:
    """认三种输入：sync 快照、backup 快照、裸 data.json。返回 (格式名, 数据)。"""
    try:
        obj = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise ValueError("不是有效 JSON：%s" % exc) from exc
    if not isinstance(obj, dict):
        raise ValueError("快照顶层不是对象（实际是 %s）" % type(obj).__name__)
    if obj.get("format") == SYNC_FORMAT and isinstance(obj.get("data"), dict):
        return SYNC_FORMAT, obj["data"]
    if obj.get("format") == BACKUP_FORMAT and isinstance(obj.get("data"), dict):
        return BACKUP_FORMAT, obj["data"]
    if isinstance(obj.get("tasks"), list) and isinstance(obj.get("blocks"), list):
        return "data.json", obj
    raise ValueError("不是 U-Time 可识别的快照（既没有 format 也没有 tasks/blocks）")


# ── CSV ───────────────────────────────────────────────────────────
def _esc_csv(value: Any) -> str:
    text = "" if value is None else str(value)
    if '"' in text or "," in text or "\n" in text or "\r" in text:
        return '"' + text.replace('"', '""') + '"'
    return text


def _csv_line(values: list[Any]) -> str:
    return ",".join(_esc_csv(v) for v in values)


def tasks_csv(doc: dict[str, Any]) -> str:
    state = model.normalize_state(doc)
    lines = [_csv_line(TASK_CSV_HEADER)]
    for task in model.sort_tasks(state["tasks"]):
        tags = task.get("tags")
        lines.append(
            _csv_line(
                [
                    task.get("id", ""),
                    task.get("title", ""),
                    task.get("note", ""),
                    task.get("quad", 1),
                    1 if task.get("done") else 0,
                    task.get("estMin", 30),
                    "|".join(str(t) for t in tags) if isinstance(tags, list) else "",
                    task.get("project", ""),
                    task.get("due") or "",
                    task.get("dueTime") or "",
                    task.get("createdAt") or "",
                ]
            )
        )
    return BOM + CRLF.join(lines) + CRLF


def blocks_csv(doc: dict[str, Any], day: str | None = None) -> str:
    state = model.normalize_state(doc)
    rows = state["blocks"]
    if day:
        rows = [b for b in rows if b.get("date") == day]
    rows = sorted(rows, key=lambda b: (str(b.get("date") or ""), model.mm_of(b.get("start") or "00:00")))
    lines = [_csv_line(BLOCK_CSV_HEADER)]
    for block in rows:
        lines.append(
            _csv_line(
                [
                    block.get("id", ""),
                    block.get("date", ""),
                    block.get("start", ""),
                    block.get("durMin", 30),
                    block.get("title", ""),
                    block.get("taskId") or "",
                    block.get("cat") or "work",
                ]
            )
        )
    return BOM + CRLF.join(lines) + CRLF


def import_tasks_csv(text: str) -> list[dict[str, Any]]:
    """按 dataCenter.js importTasksCsv 的列名别名解析，返回待插入的任务草稿。"""
    if text.startswith(BOM):
        text = text[1:]
    reader = csv.DictReader(io.StringIO(text))
    drafts: list[dict[str, Any]] = []
    for row in reader:
        lower = {(k or "").strip().lower(): (v or "") for k, v in row.items()}

        def pick(*names: str, default: str = "") -> str:
            for name in names:
                value = lower.get(name)
                if value:
                    return value.strip()
            return default

        title = pick("title", "任务", "标题")
        if not title:
            continue
        try:
            quad = int(float(pick("quadrant", "quad", "象限", default="1")))
        except ValueError:
            quad = 1
        done_raw = pick("done", "完成", default="0").lower()
        try:
            est = int(float(pick("estimate_min", "estmin", "预计分钟", default="30")))
        except ValueError:
            est = 30
        tags_raw = pick("tags", "标签").replace("，", ",").replace("|", ",")
        tags = [t.strip() for t in tags_raw.split(",") if t.strip()]
        created_raw = pick("created_at")
        try:
            created = int(float(created_raw)) if created_raw else now_ms()
        except ValueError:
            created = now_ms()
        drafts.append(
            {
                "title": title,
                "note": pick("note", "备注"),
                "quad": min(4, max(1, quad)),
                "done": done_raw in {"1", "true", "yes", "是"},
                "estMin": max(15, min(1440, est)),
                "tags": tags,
                "project": pick("project", "项目"),
                "due": pick("due", "截止日期") or None,
                "dueTime": pick("due_time", "截止时间", default="23:59") or "23:59",
                "createdAt": created,
            }
        )
    return drafts


# ── ICS ───────────────────────────────────────────────────────────
def _ics_esc(text: Any) -> str:
    return (
        str(text or "")
        .replace("\\", "\\\\")
        .replace("\n", "\\n")
        .replace(",", "\\,")
        .replace(";", "\\;")
    )


def _ics_stamp(day: str, hhmm: str = "00:00") -> str:
    return day.replace("-", "") + "T" + hhmm.replace(":", "") + "00"


def to_ics(doc: dict[str, Any]) -> str:
    """src/dataCenter.js toIcs() 的等价物：时间块出 VEVENT，有截止的任务出 VTODO。"""
    state = model.normalize_state(doc)
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Le Time Management//CN",
        "CALSCALE:GREGORIAN",
    ]
    ordered_blocks = sorted(
        state["blocks"], key=lambda b: (str(b.get("date") or ""), model.mm_of(b.get("start") or "00:00"))
    )
    for block in ordered_blocks:
        day = str(block.get("date") or "")
        if not day:
            continue
        start = str(block.get("start") or "00:00")
        dur = int(block.get("durMin") or 30)
        lines += [
            "BEGIN:VEVENT",
            "UID:%s@le-time" % block.get("id", ""),
            "DTSTART:%s" % _ics_stamp(day, start),
            "DTEND:%s" % _ics_stamp(day, model.hhmm_of(model.mm_of(start) + dur)),
            "SUMMARY:%s" % _ics_esc(block.get("title")),
            "CATEGORIES:%s" % _ics_esc(block.get("cat") or "work"),
            "END:VEVENT",
        ]
    for task in model.sort_tasks(state["tasks"]):
        due = task.get("due")
        if not due:
            continue
        lines += [
            "BEGIN:VTODO",
            "UID:%s@le-time" % task.get("id", ""),
            "SUMMARY:%s" % _ics_esc(task.get("title")),
            "DUE:%s" % _ics_stamp(str(due), str(task.get("dueTime") or "23:59")),
            "STATUS:" + ("COMPLETED" if task.get("done") else "NEEDS-ACTION"),
            "DESCRIPTION:%s" % _ics_esc(task.get("note")),
            "END:VTODO",
        ]
    lines.append("END:VCALENDAR")
    return CRLF.join(lines) + CRLF


# ── 落盘 ──────────────────────────────────────────────────────────
def write_text(path: str | Path, text: str) -> Path:
    target = Path(path).expanduser()
    target.parent.mkdir(parents=True, exist_ok=True)
    with open(target, "w", encoding="utf-8", newline="") as handle:
        handle.write(text)
        handle.flush()
    return target


def write_json(path: str | Path, payload: Any) -> Path:
    return write_text(path, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
