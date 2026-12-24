"""U-Time 领域模型：归一化、默认值、日期与时长工具。

口径全部照抄前端，任何一处不同都会让 CLI 写出来的数据被 GUI 当成脏数据：

  src/store.js:54-67    normalizeState
  src/store.js:14-16    uid(prefix) = prefix + "_" + Date.now().toString(36) + 5 位随机
  src/store.js:124-132  addTask 默认值
  src/store.js:262-268  addBlock 默认值
  src/store.js:305-309  compareTasks（done → order → due）
  src/store.js:386-392  CATEGORIES = work/study/sport/life/rest
  src/taskPreferences.js  DEFAULT_TASK_PREFERENCES
  src/migrations.js     CURRENT_SCHEMA_VERSION = 1
"""

from __future__ import annotations

import functools
import random
import re
import time
from datetime import date, timedelta
from typing import Any

SCHEMA_VERSION = 1

CATEGORIES: dict[str, str] = {
    "work": "工作",
    "study": "学习",
    "sport": "运动",
    "life": "生活",
    "rest": "休息",
}

QUAD_LABELS: dict[int, str] = {
    1: "重要且紧急",
    2: "重要不紧急",
    3: "紧急不重要",
    4: "不重要不紧急",
}

DEFAULT_TASK_PREFERENCES: dict[str, Any] = {
    "defaultQuad": 1,
    "defaultEstMin": 30,
    "defaultDueTime": "23:59",
    "defaultReminderEnabled": True,
    "autoScheduleStart": "07:00",
    "blankBlockMin": 30,
    "blankBlockCategory": "rest",
}

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"


# ── 标识 ──────────────────────────────────────────────────────────────────


def uid(prefix: str = "id") -> str:
    """与 store.js:14-16 同构：前缀 + base36 毫秒时间戳 + 5 位随机。"""
    stamp = format(int(time.time() * 1000), "x")
    tail = "".join(random.choice(_ALPHABET) for _ in range(5))
    return prefix + "_" + stamp + tail


# ── 日期 / 时间 ───────────────────────────────────────────────────────────


def today_str() -> str:
    return date.today().isoformat()


def parse_date(text: str) -> date:
    """接受 YYYY-MM-DD，也接受 today / tomorrow / yesterday / +N / -N / 今天 / 明天 / 昨天。"""
    raw = (text or "").strip().lower()
    if raw in ("", "today", "今天"):
        return date.today()
    if raw in ("tomorrow", "明天"):
        return date.today() + timedelta(days=1)
    if raw in ("yesterday", "昨天"):
        return date.today() - timedelta(days=1)
    if len(raw) > 1 and raw[0] in "+-" and raw[1:].isdigit():
        delta = int(raw[1:]) * (1 if raw[0] == "+" else -1)
        return date.today() + timedelta(days=delta)
    try:
        return date.fromisoformat(raw)
    except ValueError as exc:
        raise ValueError("日期格式不对：" + text + "（要 YYYY-MM-DD，或 today/tomorrow/+N）") from exc


def date_str(text: str) -> str:
    return parse_date(text).isoformat()


def add_days(day: str, n: int) -> str:
    return (date.fromisoformat(day) + timedelta(days=n)).isoformat()


def weekday_cn(day: str) -> str:
    """与 store.js 的 weekdayCN 一致：周日返回「日」，周一「一」。"""
    return "日一二三四五六"[(date.fromisoformat(day).weekday() + 1) % 7]


def mm_of(hhmm: str) -> int:
    parts = str(hhmm).split(":")
    if len(parts) != 2:
        raise ValueError("时间格式不对：" + str(hhmm) + "（要 HH:MM）")
    try:
        return int(parts[0]) * 60 + int(parts[1])
    except ValueError as exc:
        raise ValueError("时间格式不对：" + str(hhmm) + "（要 HH:MM）") from exc


def hhmm_of(minutes: int) -> str:
    total = ((int(minutes) % 1440) + 1440) % 1440
    return format(total // 60, "02d") + ":" + format(total % 60, "02d")


def dur_label(minutes: int) -> str:
    """与 store.js 的 durLabel 一致：<60 分钟说「N 分钟」，否则「Hh Mm」/「H 小时」。"""
    minutes = int(minutes)
    if minutes < 60:
        return str(minutes) + " 分钟"
    hours, rest = divmod(minutes, 60)
    return str(hours) + " 小时" if rest == 0 else str(hours) + "h " + str(rest) + "m"


def valid_time(text: Any) -> bool:
    return bool(TIME_RE.match(str(text or "")))


# ── 归一化 / 迁移 ─────────────────────────────────────────────────────────


def normalize_state(raw: Any) -> dict[str, Any]:
    """照抄 store.js:54-67。"""
    out: dict[str, Any] = dict(raw) if isinstance(raw, dict) else {}
    out["tasks"] = list(out["tasks"]) if isinstance(out.get("tasks"), list) else []
    out["blocks"] = list(out["blocks"]) if isinstance(out.get("blocks"), list) else []
    settings = out.get("settings")
    out["settings"] = dict(settings) if isinstance(settings, dict) else {}
    out["settings"].pop("background", None)  # v0.55.0 起废弃的自定义背景 base64
    plugins = out.get("plugins")
    out["plugins"] = dict(plugins) if isinstance(plugins, dict) else {}
    out["inbox"] = list(out["inbox"]) if isinstance(out.get("inbox"), list) else []
    automation = out.get("automation")
    out["automation"] = dict(automation) if isinstance(automation, dict) else {}
    return out


def migrate_state(raw: Any) -> dict[str, Any]:
    """照抄 migrations.js：CURRENT_SCHEMA_VERSION = 1，唯一迁移是 0 → 1。"""
    state = normalize_state(raw)
    version = state.get("dataSchemaVersion")
    version = 0 if not isinstance(version, int) or isinstance(version, bool) else version
    if version > SCHEMA_VERSION:
        raise ValueError("数据来自更新版本（schema " + str(version) + "），请升级 U-Time 后再打开")
    if version < SCHEMA_VERSION:
        state["dataSchemaVersion"] = SCHEMA_VERSION
    return state


def validate_state(doc: Any) -> None:
    """与 store.js initStore 的损坏判定一致。"""
    if not isinstance(doc, dict):
        raise ValueError("数据格式损坏，请重试读取或导入有效备份")
    if "tasks" in doc and not isinstance(doc["tasks"], list):
        raise ValueError("数据格式损坏：tasks 不是数组")
    if "blocks" in doc and not isinstance(doc["blocks"], list):
        raise ValueError("数据格式损坏：blocks 不是数组")


def task_preferences(settings: Any) -> dict[str, Any]:
    """照抄 taskPreferences.js 的 normalizeTaskPreferences。"""
    prefs = dict(DEFAULT_TASK_PREFERENCES)
    raw = (settings or {}).get("taskDefaults") if isinstance(settings, dict) else None
    if not isinstance(raw, dict):
        return prefs
    quad = raw.get("defaultQuad")
    if isinstance(quad, (int, float)) and not isinstance(quad, bool) and 1 <= int(quad) <= 4:
        prefs["defaultQuad"] = int(quad)
    est = raw.get("defaultEstMin")
    if isinstance(est, (int, float)) and not isinstance(est, bool):
        prefs["defaultEstMin"] = max(15, min(1440, int(round(est))))
    if valid_time(raw.get("defaultDueTime", "")):
        prefs["defaultDueTime"] = raw["defaultDueTime"]
    if valid_time(raw.get("autoScheduleStart", "")):
        prefs["autoScheduleStart"] = raw["autoScheduleStart"]
    prefs["defaultReminderEnabled"] = raw.get("defaultReminderEnabled") is not False
    cat = raw.get("blankBlockCategory")
    if cat in CATEGORIES:
        prefs["blankBlockCategory"] = cat
    return prefs


# ── 构造 ──────────────────────────────────────────────────────────────────


def new_task(settings: Any, patch: dict[str, Any] | None = None) -> dict[str, Any]:
    prefs = task_preferences(settings)
    task: dict[str, Any] = {
        "id": uid("t"),
        "title": "新任务",
        "note": "",
        "quad": prefs["defaultQuad"],
        "done": False,
        "estMin": prefs["defaultEstMin"],
        "tags": [],
        "project": "",
        "due": None,
        "dueTime": prefs["defaultDueTime"],
        "reminderEnabled": prefs["defaultReminderEnabled"],
        "reminderOffsets": None,
        "createdAt": int(time.time() * 1000),
        "isNew": True,
    }
    for key, value in (patch or {}).items():
        if value is not None:
            task[key] = value
    return task


def new_block(patch: dict[str, Any] | None = None) -> dict[str, Any]:
    block: dict[str, Any] = {
        "id": uid("b"),
        "date": today_str(),
        "start": "09:00",
        "durMin": 30,
        "title": "新时间块",
        "taskId": None,
        "cat": "work",
        "createdAt": int(time.time() * 1000),
        "isNew": True,
    }
    for key, value in (patch or {}).items():
        if value is not None:
            block[key] = value
    return block


# ── 排序 / 查询 ───────────────────────────────────────────────────────────


def compare_tasks(a: dict[str, Any], b: dict[str, Any]) -> int:
    """store.js:305-309：未完成在前 → order → due。"""
    left = int(bool(a.get("done"))) - int(bool(b.get("done")))
    if left:
        return left
    oa = a.get("order")
    ob = b.get("order")
    oa = float("inf") if oa is None else oa
    ob = float("inf") if ob is None else ob
    if oa != ob:
        return -1 if oa < ob else 1
    da = a.get("due") or "9999"
    db = b.get("due") or "9999"
    return (da > db) - (da < db)


def sort_tasks(tasks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(tasks, key=functools.cmp_to_key(compare_tasks))


def blocks_of(state: dict[str, Any], day: str) -> list[dict[str, Any]]:
    picked = [b for b in state.get("blocks", []) if b.get("date") == day]
    return sorted(picked, key=lambda b: mm_of(b.get("start") or "00:00"))


def task_by_id(state: dict[str, Any], task_id: str) -> dict[str, Any] | None:
    for task in state.get("tasks", []):
        if task.get("id") == task_id:
            return task
    return None


def block_by_id(state: dict[str, Any], block_id: str) -> dict[str, Any] | None:
    for block in state.get("blocks", []):
        if block.get("id") == block_id:
            return block
    return None


def resolve_task(state: dict[str, Any], needle: str) -> dict[str, Any]:
    """按 id 或标题唯一匹配一个任务；多个候选时要求收窄。"""
    needle = (needle or "").strip()
    if not needle:
        raise ValueError("任务标识不能为空")
    exact = task_by_id(state, needle)
    if exact is not None:
        return exact
    hits = [t for t in state.get("tasks", []) if (t.get("title") or "").strip() == needle]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        raise ValueError("有 " + str(len(hits)) + " 个同名任务，请用 id：" + ", ".join(str(t.get("id")) for t in hits))
    partial = [t for t in state.get("tasks", []) if needle in (t.get("title") or "")]
    if len(partial) == 1:
        return partial[0]
    if len(partial) > 1:
        raise ValueError("标题包含「" + needle + "」的任务有 " + str(len(partial)) + " 个，请用 id")
    raise ValueError("找不到任务：" + needle)


def resolve_block(state: dict[str, Any], needle: str) -> dict[str, Any]:
    needle = (needle or "").strip()
    exact = block_by_id(state, needle)
    if exact is not None:
        return exact
    hits = [b for b in state.get("blocks", []) if (b.get("title") or "").strip() == needle]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        raise ValueError("有 " + str(len(hits)) + " 个同名时间块，请用 id")
    raise ValueError("找不到时间块：" + needle)


# ── 排程（store.js:232-252 placeTask 的等价实现）─────────────────────────


def find_free_slot(state: dict[str, Any], day: str, dur: int, start_min: int | None = None,
                   ignore_task_id: str | None = None) -> int:
    """从 start_min（缺省取 autoScheduleStart）起找第一个连续 dur 分钟的空档。"""
    busy = []
    for block in blocks_of(state, day):
        if ignore_task_id and block.get("taskId") == ignore_task_id:
            continue
        begin = mm_of(block.get("start") or "00:00")
        busy.append((begin, begin + max(1, int(block.get("durMin") or 0))))
    busy.sort()
    if start_min is None:
        start_min = mm_of(task_preferences(state.get("settings"))["autoScheduleStart"])
    cursor = int(start_min)
    for begin, end in busy:
        if end <= cursor:
            continue
        if begin - cursor >= dur:
            break
        cursor = max(cursor, end)
    if not isinstance(cursor, int) or cursor < 0 or cursor + dur > 1440:
        raise ValueError("这一天没有足够的空闲时间")
    return cursor


def overlaps(state: dict[str, Any], day: str, start_min: int, dur: int,
             ignore_task_id: str | None = None) -> dict[str, Any] | None:
    end_min = start_min + dur
    for block in blocks_of(state, day):
        if ignore_task_id and block.get("taskId") == ignore_task_id:
            continue
        begin = mm_of(block.get("start") or "00:00")
        finish = begin + max(1, int(block.get("durMin") or 0))
        if start_min < finish and begin < end_min:
            return block
    return None


def place_task(state: dict[str, Any], task: dict[str, Any], day: str,
               start_min: int | None = None, cat: str = "work") -> dict[str, Any]:
    """store.js placeTask：算时长 → 找空档 → 查重叠 → 先删同任务同日旧块 → 加新块。"""
    dur = max(15, int(task.get("estMin") or 30))
    cursor = find_free_slot(state, day, dur, start_min, ignore_task_id=task.get("id"))
    clash = overlaps(state, day, cursor, dur, ignore_task_id=task.get("id"))
    if clash is not None:
        raise ValueError("这个时段已有安排（" + str(clash.get("title")) + "），请选择空闲时段")
    task_id = task.get("id")
    state["blocks"] = [
        b for b in state.get("blocks", [])
        if not (b.get("date") == day and task_id and b.get("taskId") == task_id)
    ]
    block = new_block({
        "date": day,
        "start": hhmm_of(cursor),
        "durMin": dur,
        "title": task.get("title") or "新任务",
        "taskId": task_id or None,
        "cat": cat if cat in CATEGORIES else "work",
    })
    state.setdefault("blocks", []).append(block)
    return block


def pool_of(state: dict[str, Any], day: str) -> list[dict[str, Any]]:
    """store.js poolOf：当天未安排且未完成的任务。"""
    taken = {b.get("taskId") for b in blocks_of(state, day) if b.get("taskId")}
    out = [t for t in state.get("tasks", []) if not t.get("done") and t.get("id") not in taken]
    return sort_tasks(out)
