"""cli-anything-utime 的命令行入口。

设计要点（cli-anything 方法论 HARNESS.md 的硬约束）：

* 不带子命令 = 进 REPL（repl_skin 统一皮肤），不是打印帮助。
* 每条命令都支持 --json，机器可读输出是契约的一部分。
* 读侧走真实后端（UTime.exe --info/--tasks/--settings），
  写侧直接原子写 data.json，但必须先确认应用没在跑。
* 失败要响：退出码非 0 + stderr 说明，不静默降级。
"""

from __future__ import annotations

import json
import sys
from typing import Any

import click

from .core import datastore, export, model, search
from .core.project import Project, ProjectError
from .utils import utime_backend as backend
from .utils.repl_skin import ReplSkin

VERSION = "1.0.0"
SOFTWARE = "utime"

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"], "max_content_width": 100}

skin = ReplSkin(SOFTWARE, version=VERSION)


# ── 上下文 ────────────────────────────────────────────────────────
class Ctx:
    def __init__(self, as_json: bool, data_path: str | None, no_verify: bool):
        self.as_json = as_json
        self.data_path = data_path
        self.no_verify = no_verify
        self._project: Project | None = None

    def project(self) -> Project:
        if self._project is None:
            self._project = Project(self.data_path, verify=not self.no_verify)
        return self._project


def _fail(message: str, code: int = 1) -> None:
    skin.error(message)
    raise SystemExit(code)


def _emit(ctx: Ctx, payload: Any, human: str) -> None:
    if ctx.as_json:
        click.echo(json.dumps(payload, ensure_ascii=False, indent=2))
    elif human:
        click.echo(human)


def _quad_label(quad: Any) -> str:
    return model.QUAD_LABELS.get(int(quad or 1), "Q?")


def _task_line(task: dict[str, Any]) -> list[str]:
    mark = "✓" if task.get("done") else "○"
    tags = ",".join(str(t) for t in (task.get("tags") or []))
    return [
        str(task.get("id", "")),
        mark,
        _quad_label(task.get("quad")),
        str(task.get("due") or "-"),
        model.dur_label(int(task.get("estMin") or 30)),
        (tags + " " if tags else "") + str(task.get("title") or ""),
    ]


TASK_HEADERS = ["ID", "完成", "象限", "截止", "预计", "标题"]
BLOCK_HEADERS = ["ID", "日期", "开始", "时长", "类别", "标题"]


def _block_line(block: dict[str, Any]) -> list[str]:
    return [
        str(block.get("id", "")),
        str(block.get("date", "")),
        str(block.get("start", "")),
        model.dur_label(int(block.get("durMin") or 30)),
        str(block.get("cat") or "work"),
        str(block.get("title") or ""),
    ]


# ── 根命令 ────────────────────────────────────────────────────────
@click.group(invoke_without_command=True, context_settings=CONTEXT_SETTINGS)
@click.option("--json", "as_json", is_flag=True, help="机器可读 JSON 输出（每条命令都支持）")
@click.option("--data", "data_path", default=None, help="指定 data.json 路径（默认取应用数据目录）")
@click.option("--no-verify", "no_verify", is_flag=True, help="写后跳过 UTime.exe 复核")
@click.version_option(VERSION, "--version", "-V", prog_name="cli-anything-utime")
@click.pass_context
def cli(ctx: click.Context, as_json: bool, data_path: str | None, no_verify: bool) -> None:
    """U-Time 的 agent-native 命令行：任务、时间块、导出、备份、撤销。"""
    ctx.obj = Ctx(as_json, data_path, no_verify)
    if ctx.invoked_subcommand is None:
        ctx.invoke(repl)


# ── 只读诊断 ──────────────────────────────────────────────────────
@cli.command()
@click.pass_obj
def info(ctx: Ctx) -> None:
    """数据文件与后端概况。"""
    proj = ctx.project()
    payload: dict[str, Any] = {"dataFile": str(proj.path), "dataExists": proj.path.exists()}
    if proj.path.exists():
        payload.update(proj.stats())
        payload["bytes"] = proj.path.stat().st_size
    try:
        payload["backend"] = backend.info()
    except Exception as exc:  # noqa: BLE001 - 后端缺失只是信息，不是致命错误
        payload["backend"] = None
        payload["backendError"] = str(exc)
    human = [
        "数据文件  %s" % proj.path,
        "存在      %s" % ("是" if payload["dataExists"] else "否"),
    ]
    if "tasks" in payload:
        human += [
            "任务      %d 条（未完成 %d / 已完成 %d）" % (payload["tasks"], payload["tasksOpen"], payload["tasksDone"]),
            "时间块    %d 条（今天 %d 条）" % (payload["blocks"], payload["blocksToday"]),
            "收件箱    %d 条 · 插件 %d 个 · schema %s" % (payload["inbox"], payload["plugins"], payload["dataSchemaVersion"]),
        ]
    if payload.get("backend"):
        human.append("后端      U-Time %s" % payload["backend"].get("version", "?"))
    elif payload.get("backendError"):
        human.append("后端      不可用：%s" % payload["backendError"])
    _emit(ctx, payload, "\n".join(human))


@cli.command()
@click.pass_obj
def status(ctx: Ctx) -> None:
    """进程与写入闸门状态。"""
    proj = ctx.project()
    running = proj.running_instances()
    payload = {
        "dataFile": str(proj.path),
        "dataExists": proj.path.exists(),
        "runningInstances": running,
        "writable": running == 0,
    }
    human = "运行中实例  %d\n可写          %s" % (running, "是" if running == 0 else "否（先退出 U-Time）")
    _emit(ctx, payload, human)


@cli.command()
@click.pass_obj
def doctor(ctx: Ctx) -> None:
    """环境自检：后端、数据文件、拼音表、撤销栈。"""
    proj = ctx.project()
    checks: list[dict[str, Any]] = []

    def add(name: str, ok: bool, detail: str) -> None:
        checks.append({"check": name, "ok": ok, "detail": detail})

    try:
        exe = backend.find_exe()
        add("后端可执行文件", True, str(exe))
    except Exception as exc:  # noqa: BLE001
        add("后端可执行文件", False, str(exc))

    add("数据文件", proj.path.exists(), str(proj.path))
    if proj.path.exists():
        try:
            state = proj.state
            add("数据可解析", True, "tasks %d · blocks %d" % (len(state["tasks"]), len(state["blocks"])))
        except Exception as exc:  # noqa: BLE001
            add("数据可解析", False, str(exc))

    source = search.find_pinyin_source()
    index = search.load_pinyin_index(source) if source else {}
    add("拼音表", bool(index), "%s（%d 字）" % (source, len(index)) if source else "未找到 pinyinInitial.js")

    undo, redo = proj.session.depth()
    add("撤销栈", True, "undo %d · redo %d" % (undo, redo))

    payload = {"ok": all(c["ok"] for c in checks), "checks": checks}
    if ctx.as_json:
        click.echo(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        skin.table(["检查项", "结果", "详情"], [[c["check"], "✓" if c["ok"] else "✗", c["detail"]] for c in checks])
    if not payload["ok"]:
        raise SystemExit(1)


# ── task ─────────────────────────────────────────────────────────
@cli.group()
def task() -> None:
    """任务：增删改查、完成、排进时间块。"""


@task.command("list")
@click.option("--quad", type=int, default=None, help="只看某个象限 1-4")
@click.option("--all", "show_all", is_flag=True, help="包含已完成")
@click.option("--due", "due_day", default=None, help="只看某个截止日期（today/tomorrow/+3）")
@click.option("--limit", type=int, default=0, help="最多几条")
@click.pass_obj
def task_list(ctx: Ctx, quad: int | None, show_all: bool, due_day: str | None, limit: int) -> None:
    """列出任务。"""
    proj = ctx.project()
    tasks = proj.tasks
    if not show_all:
        tasks = [t for t in tasks if not t.get("done")]
    if quad:
        tasks = [t for t in tasks if int(t.get("quad") or 1) == quad]
    if due_day:
        day = model.date_str(due_day)
        tasks = [t for t in tasks if t.get("due") == day]
    tasks = model.sort_tasks(tasks)
    if limit:
        tasks = tasks[:limit]
    payload = {"count": len(tasks), "tasks": tasks}
    human = "\n".join("  ".join(_task_line(t)) for t in tasks) if tasks else "（没有符合条件的任务）"
    _emit(ctx, payload, human)


@task.command("show")
@click.argument("needle")
@click.pass_obj
def task_show(ctx: Ctx, needle: str) -> None:
    """按 id / 标题查看一条任务。"""
    proj = ctx.project()
    found = model.resolve_task(proj.state, needle)
    _emit(ctx, found, json.dumps(found, ensure_ascii=False, indent=2))


@task.command("add")
@click.argument("title")
@click.option("--quad", type=int, default=None, help="象限 1-4（默认取任务偏好）")
@click.option("--est", "est_min", type=int, default=None, help="预计分钟（默认取任务偏好）")
@click.option("--due", default=None, help="截止日期（today/tomorrow/+3/YYYY-MM-DD）")
@click.option("--due-time", default=None, help="截止时间 HH:MM")
@click.option("--tags", default="", help="标签，逗号分隔")
@click.option("--project", default="", help="所属项目")
@click.option("--note", default="", help="备注")
@click.option("--schedule", "schedule_day", default=None, help="同时排进这一天的日程")
@click.option("--start", default=None, help="排程开始时间 HH:MM（不给则自动找空档）")
@click.pass_obj
def task_add(
    ctx: Ctx,
    title: str,
    quad: int | None,
    est_min: int | None,
    due: str | None,
    due_time: str | None,
    tags: str,
    project: str,
    note: str,
    schedule_day: str | None,
    start: str | None,
) -> None:
    """新建任务。"""
    proj = ctx.project()
    patch: dict[str, Any] = {"title": title, "note": note, "project": project}
    if quad is not None:
        patch["quad"] = min(4, max(1, quad))
    if est_min is not None:
        patch["estMin"] = max(15, min(1440, est_min))
    if due:
        patch["due"] = model.date_str(due)
    if due_time:
        if not model.valid_time(due_time):
            _fail("截止时间格式不对：%s（应为 HH:MM）" % due_time)
        patch["dueTime"] = due_time
    if tags:
        patch["tags"] = [t.strip() for t in tags.replace("，", ",").split(",") if t.strip()]

    created: dict[str, Any] = {}
    with proj.edit("新建任务：%s" % title) as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        task_obj = model.new_task(doc.get("settings") or {}, patch)
        doc["tasks"].append(task_obj)
        created = task_obj
        if schedule_day:
            day = model.date_str(schedule_day)
            start_min = model.mm_of(start) if start else None
            block = model.place_task(model.normalize_state(doc), task_obj, day, start_min)
            doc["blocks"].append(block)
            created = dict(task_obj)
            created["scheduled"] = {"date": day, "start": block["start"], "durMin": block["durMin"]}

    payload = {"task": created, "verified": proj.last_verify}
    human = "✓ 已新建 %s  %s" % (created.get("id"), created.get("title"))
    if created.get("scheduled"):
        sch = created["scheduled"]
        human += "\n  已排进 %s %s（%s）" % (sch["date"], sch["start"], model.dur_label(sch["durMin"]))
    if proj.last_verify:
        human += "\n  " + proj.last_verify
    _emit(ctx, payload, human)


@task.command("done")
@click.argument("needle", nargs=-1, required=True)
@click.pass_obj
def task_done(ctx: Ctx, needle: tuple[str, ...]) -> None:
    """标记完成（可给多个 id / 标题）。"""
    proj = ctx.project()
    changed = []
    with proj.edit("完成任务") as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        for item in needle:
            target = model.resolve_task(doc, item)
            target["done"] = True
            target["isNew"] = False
            changed.append(target.get("id"))
    _emit(ctx, {"done": changed}, "✓ 已完成 %d 条：%s" % (len(changed), ", ".join(str(c) for c in changed)))


@task.command("undone")
@click.argument("needle", nargs=-1, required=True)
@click.pass_obj
def task_undone(ctx: Ctx, needle: tuple[str, ...]) -> None:
    """取消完成标记。"""
    proj = ctx.project()
    changed = []
    with proj.edit("取消完成任务") as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        for item in needle:
            target = model.resolve_task(doc, item)
            target["done"] = False
            changed.append(target.get("id"))
    _emit(ctx, {"undone": changed}, "✓ 已恢复 %d 条：%s" % (len(changed), ", ".join(str(c) for c in changed)))


@task.command("edit")
@click.argument("needle")
@click.option("--title", default=None)
@click.option("--note", default=None)
@click.option("--quad", type=int, default=None)
@click.option("--est", "est_min", type=int, default=None)
@click.option("--due", default=None)
@click.option("--due-time", default=None)
@click.option("--project", default=None)
@click.option("--tags", default=None, help="标签，逗号分隔（整组替换）")
@click.pass_obj
def task_edit(
    ctx: Ctx,
    needle: str,
    title: str | None,
    note: str | None,
    quad: int | None,
    est_min: int | None,
    due: str | None,
    due_time: str | None,
    project: str | None,
    tags: str | None,
) -> None:
    """改一条任务的字段。"""
    patch: dict[str, Any] = {}
    if title is not None:
        patch["title"] = title
    if note is not None:
        patch["note"] = note
    if quad is not None:
        patch["quad"] = min(4, max(1, quad))
    if est_min is not None:
        patch["estMin"] = max(15, min(1440, est_min))
    if due is not None:
        patch["due"] = model.date_str(due) if due else None
    if due_time is not None:
        if due_time and not model.valid_time(due_time):
            _fail("截止时间格式不对：%s（应为 HH:MM）" % due_time)
        patch["dueTime"] = due_time or "23:59"
    if project is not None:
        patch["project"] = project
    if tags is not None:
        patch["tags"] = [t.strip() for t in tags.replace("，", ",").split(",") if t.strip()]
    if not patch:
        _fail("没有给任何要改的字段")

    proj = ctx.project()
    with proj.edit("修改任务：%s" % needle) as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        target = model.resolve_task(doc, needle)
        target.update(patch)
        target["isNew"] = False
        updated = dict(target)
    _emit(ctx, {"task": updated}, "✓ 已更新 %s：%s" % (updated.get("id"), ", ".join(patch)))


@task.command("rm")
@click.argument("needle", nargs=-1, required=True)
@click.pass_obj
def task_rm(ctx: Ctx, needle: tuple[str, ...]) -> None:
    """删除任务（连带删掉它关联的时间块）。"""
    proj = ctx.project()
    removed = []
    with proj.edit("删除任务") as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        ids = []
        for item in needle:
            ids.append(model.resolve_task(doc, item).get("id"))
        doc["tasks"] = [t for t in doc["tasks"] if t.get("id") not in ids]
        before_blocks = len(doc["blocks"])
        doc["blocks"] = [b for b in doc["blocks"] if b.get("taskId") not in ids]
        removed = ids
        dropped = before_blocks - len(doc["blocks"])
    human = "✓ 已删除 %d 条任务（连带 %d 个时间块）" % (len(removed), dropped)
    _emit(ctx, {"removed": removed, "blocksRemoved": dropped}, human)


@task.command("search")
@click.argument("query")
@click.option("--limit", type=int, default=20)
@click.option("--blocks", "with_blocks", is_flag=True, help="同时搜时间块")
@click.pass_obj
def task_search(ctx: Ctx, query: str, limit: int, with_blocks: bool) -> None:
    """搜索任务（原文 / 拼音首字母 / 跳字简写）。"""
    proj = ctx.project()
    state = proj.state
    items = search.task_entries(state["tasks"])
    if with_blocks:
        items += search.block_entries(state["blocks"])
    hits = search.search(items, query, limit=limit)
    payload = {"query": query, "count": len(hits), "hits": [{k: v for k, v in h.items() if k != "raw"} for h in hits]}
    if not hits:
        human = "没有命中「%s」。搜索认原文、拼音首字母（如 wct）和跳字简写（如 wt）。" % query
    else:
        human = "\n".join(
            "%4d  %-5s %s  %s" % (h["_score"], h["kind"], h["id"], h["title"]) for h in hits
        )
    _emit(ctx, payload, human)


@task.command("schedule")
@click.argument("needle")
@click.option("--date", "day_text", default="today", show_default=True, help="排进哪天")
@click.option("--start", default=None, help="开始时间 HH:MM（不给则自动找空档）")
@click.option("--cat", default="work", type=click.Choice(list(model.CATEGORIES)), help="时间块类别")
@click.pass_obj
def task_schedule(ctx: Ctx, needle: str, day_text: str, start: str | None, cat: str) -> None:
    """把任务排进某天的时间块。"""
    proj = ctx.project()
    day = model.date_str(day_text)
    start_min = model.mm_of(start) if start else None
    with proj.edit("排程：%s" % needle) as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        target = model.resolve_task(doc, needle)
        block = model.place_task(model.normalize_state(doc), target, day, start_min, cat)
        doc["blocks"].append(block)
    human = "✓ %s → %s %s（%s）" % (target.get("title"), day, block["start"], model.dur_label(block["durMin"]))
    _emit(ctx, {"taskId": target.get("id"), "block": block}, human)


# ── block ────────────────────────────────────────────────────────
@cli.group()
def block() -> None:
    """时间块：某天的日程安排。"""


@block.command("list")
@click.option("--date", "day_text", default="today", show_default=True, help="哪天")
@click.option("--limit", type=int, default=0)
@click.pass_obj
def block_list(ctx: Ctx, day_text: str, limit: int) -> None:
    """列出某天的时间块。"""
    proj = ctx.project()
    day = model.date_str(day_text)
    rows = model.blocks_of(proj.state, day)
    if limit:
        rows = rows[:limit]
    payload = {"date": day, "weekday": model.weekday_cn(day), "count": len(rows), "blocks": rows}
    if not rows:
        human = "%s 没有时间块。" % day
    else:
        total = sum(int(b.get("durMin") or 0) for b in rows)
        human = "\n".join("  ".join(_block_line(b)) for b in rows)
        human += "\n共 %d 个块，%s" % (len(rows), model.dur_label(total))
    _emit(ctx, payload, human)


@block.command("add")
@click.argument("title")
@click.option("--date", "day_text", default="today", show_default=True)
@click.option("--start", default="09:00", show_default=True)
@click.option("--dur", "dur_min", type=int, default=30, show_default=True)
@click.option("--cat", default="work", type=click.Choice(list(model.CATEGORIES)), show_default=True)
@click.option("--task", "task_needle", default=None, help="关联任务 id / 标题")
@click.pass_obj
def block_add(
    ctx: Ctx, title: str, day_text: str, start: str, dur_min: int, cat: str, task_needle: str | None
) -> None:
    """新建时间块。"""
    if not model.valid_time(start):
        _fail("开始时间格式不对：%s（应为 HH:MM）" % start)
    if model.mm_of(start) + max(15, dur_min) > 1440:
        _fail("这个块会跨过当天结束（%s + %d 分钟）" % (start, dur_min))
    proj = ctx.project()
    day = model.date_str(day_text)
    with proj.edit("新建时间块：%s" % title) as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        task_id = None
        if task_needle:
            task_id = model.resolve_task(doc, task_needle).get("id")
        if model.overlaps(doc, day, model.mm_of(start), max(15, dur_min)):
            _fail("这个时段已有安排，请选择空闲时段")
        block_obj = model.new_block(
            {
                "title": title,
                "date": day,
                "start": start,
                "durMin": max(15, dur_min),
                "cat": cat,
                "taskId": task_id,
            }
        )
        doc["blocks"].append(block_obj)
    human = "✓ 已新建 %s  %s %s（%s）" % (
        block_obj.get("id"),
        day,
        block_obj["start"],
        model.dur_label(block_obj["durMin"]),
    )
    _emit(ctx, {"block": block_obj}, human)


@block.command("rm")
@click.argument("needle", nargs=-1, required=True)
@click.pass_obj
def block_rm(ctx: Ctx, needle: tuple[str, ...]) -> None:
    """删除时间块。"""
    proj = ctx.project()
    with proj.edit("删除时间块") as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        ids = [model.resolve_block(doc, item).get("id") for item in needle]
        doc["blocks"] = [b for b in doc["blocks"] if b.get("id") not in ids]
    _emit(ctx, {"removed": ids}, "✓ 已删除 %d 个时间块" % len(ids))


@block.command("edit")
@click.argument("needle")
@click.option("--title", default=None)
@click.option("--date", "day_text", default=None)
@click.option("--start", default=None)
@click.option("--dur", "dur_min", type=int, default=None)
@click.option("--cat", default=None, type=click.Choice(list(model.CATEGORIES)))
@click.pass_obj
def block_edit(
    ctx: Ctx, needle: str, title: str | None, day_text: str | None, start: str | None, dur_min: int | None, cat: str | None
) -> None:
    """改时间块。"""
    if start is not None and not model.valid_time(start):
        _fail("开始时间格式不对：%s（应为 HH:MM）" % start)
    patch: dict[str, Any] = {}
    if title is not None:
        patch["title"] = title
    if day_text is not None:
        patch["date"] = model.date_str(day_text)
    if start is not None:
        patch["start"] = start
    if dur_min is not None:
        patch["durMin"] = max(15, dur_min)
    if cat is not None:
        patch["cat"] = cat
    if not patch:
        _fail("没有给任何要改的字段")
    proj = ctx.project()
    with proj.edit("修改时间块：%s" % needle) as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        target = model.resolve_block(doc, needle)
        target.update(patch)
        updated = dict(target)
    _emit(ctx, {"block": updated}, "✓ 已更新 %s" % updated.get("id"))


# ── day ──────────────────────────────────────────────────────────
@cli.command()
@click.option("--date", "day_text", default="today", show_default=True)
@click.pass_obj
def day(ctx: Ctx, day_text: str) -> None:
    """某天的完整视图：时间块 + 空闲时段 + 待排任务。"""
    proj = ctx.project()
    target_day = model.date_str(day_text)
    state = proj.state
    blocks = model.blocks_of(state, target_day)
    pool = model.pool_of(state, target_day)

    cursor = 0
    free: list[dict[str, Any]] = []
    for block in blocks:
        start_min = model.mm_of(block.get("start") or "00:00")
        if start_min - cursor >= 15:
            free.append({"start": model.hhmm_of(cursor), "durMin": start_min - cursor})
        cursor = max(cursor, start_min + int(block.get("durMin") or 0))
    if 1440 - cursor >= 15:
        free.append({"start": model.hhmm_of(cursor), "durMin": 1440 - cursor})

    payload = {
        "date": target_day,
        "weekday": model.weekday_cn(target_day),
        "blocks": blocks,
        "free": free,
        "pool": pool,
    }
    if ctx.as_json:
        click.echo(json.dumps(payload, ensure_ascii=False, indent=2))
        return
    skin.section("%s  周%s" % (target_day, model.weekday_cn(target_day)))
    if blocks:
        skin.table(BLOCK_HEADERS, [_block_line(b) for b in blocks])
    else:
        click.echo("  今天还没有时间块。")
    if free:
        click.echo("\n空闲：" + "  ".join("%s(%s)" % (f["start"], model.dur_label(f["durMin"])) for f in free))
    if pool:
        click.echo("\n待排任务 %d 条：" % len(pool))
        for item in pool[:10]:
            click.echo("  " + "  ".join(_task_line(item)))


# ── export ───────────────────────────────────────────────────────
@cli.group()
def export() -> None:
    """导出：同步快照、GUI 备份、CSV、ICS。"""


@export.command("sync")
@click.option("-o", "--output", "out", default=None, help="输出路径（默认 ./le-time-data.json）")
@click.pass_obj
def export_sync(ctx: Ctx, out: str | None) -> None:
    """导出 WebDAV / GitHub 远端用的同步快照（schema 1）。"""
    proj = ctx.project()
    version = ""
    try:
        version = str(backend.version())
    except Exception:  # noqa: BLE001 - 拿不到版本不影响导出
        version = ""
    snapshot = export.sync_snapshot(proj.state, version)
    target = export.write_json(out or "le-time-data.json", snapshot)
    payload = {"path": str(target), "format": snapshot["format"], "schema": snapshot["schema"], "bytes": target.stat().st_size}
    _emit(ctx, payload, "✓ 已导出同步快照 %s（%d 字节）" % (target, payload["bytes"]))


@export.command("backup")
@click.option("-o", "--output", "out", default=None, help="输出路径（默认 ./U-Time-backup.json）")
@click.pass_obj
def export_backup(ctx: Ctx, out: str | None) -> None:
    """导出 GUI「导入备份」认的格式（schema 2）。"""
    proj = ctx.project()
    try:
        version = str(backend.version())
    except Exception:  # noqa: BLE001
        version = ""
    snapshot = export.backup_snapshot(proj.state, version)
    target = export.write_json(out or "U-Time-backup.json", snapshot)
    payload = {"path": str(target), "format": snapshot["format"], "schema": snapshot["schema"], "bytes": target.stat().st_size}
    _emit(ctx, payload, "✓ 已导出 GUI 备份 %s（%d 字节）" % (target, payload["bytes"]))


@export.command("tasks-csv")
@click.option("-o", "--output", "out", default=None)
@click.pass_obj
def export_tasks_csv(ctx: Ctx, out: str | None) -> None:
    """导出任务 CSV（表头与 GUI 一致）。"""
    proj = ctx.project()
    text = export.tasks_csv(proj.state)
    target = export.write_text(out or "U-Time-tasks.csv", text)
    rows = text.count("\r\n") - 1
    payload = {"path": str(target), "rows": rows, "bytes": target.stat().st_size}
    _emit(ctx, payload, "✓ 已导出任务 CSV %s（%d 行）" % (target, rows))


@export.command("blocks-csv")
@click.option("-o", "--output", "out", default=None)
@click.option("--date", "day_text", default=None, help="只导某一天")
@click.pass_obj
def export_blocks_csv(ctx: Ctx, out: str | None, day_text: str | None) -> None:
    """导出时间块 CSV。"""
    proj = ctx.project()
    day = model.date_str(day_text) if day_text else None
    text = export.blocks_csv(proj.state, day)
    target = export.write_text(out or ("U-Time-blocks-%s.csv" % day if day else "U-Time-blocks.csv"), text)
    rows = text.count("\r\n") - 1
    payload = {"path": str(target), "date": day, "rows": rows, "bytes": target.stat().st_size}
    _emit(ctx, payload, "✓ 已导出时间块 CSV %s（%d 行）" % (target, rows))


@export.command("ics")
@click.option("-o", "--output", "out", default=None)
@click.pass_obj
def export_ics(ctx: Ctx, out: str | None) -> None:
    """导出 ICS 日历（时间块出事件，有截止的任务出待办）。"""
    proj = ctx.project()
    text = export.to_ics(proj.state)
    target = export.write_text(out or "U-Time.ics", text)
    payload = {
        "path": str(target),
        "events": text.count("BEGIN:VEVENT"),
        "todos": text.count("BEGIN:VTODO"),
        "bytes": target.stat().st_size,
    }
    _emit(ctx, payload, "✓ 已导出 %s（%d 事件 / %d 待办）" % (target, payload["events"], payload["todos"]))


# ── import ───────────────────────────────────────────────────────
@cli.group("import")
def import_group() -> None:
    """导入：CSV 任务、快照文件。"""


@import_group.command("tasks-csv")
@click.argument("csv_path", type=click.Path(exists=True, dir_okay=False))
@click.pass_obj
def import_tasks_csv(ctx: Ctx, csv_path: str) -> None:
    """从 CSV 追加任务（不覆盖已有）。"""
    from pathlib import Path

    text = Path(csv_path).read_text(encoding="utf-8-sig")
    drafts = export.import_tasks_csv(text)
    if not drafts:
        _fail("这个 CSV 里没有可导入的任务行（需要有 title/任务/标题 列）")
    proj = ctx.project()
    with proj.edit("导入任务 CSV：%d 条" % len(drafts)) as doc:
        state = model.normalize_state(doc)
        doc.clear()
        doc.update(state)
        settings = doc.get("settings") or {}
        for draft in drafts:
            doc["tasks"].append(model.new_task(settings, draft))
    payload = {"imported": len(drafts), "total": len(proj.state["tasks"]), "verified": proj.last_verify}
    _emit(ctx, payload, "✓ 已导入 %d 条任务，现有 %d 条" % (len(drafts), payload["total"]))


@import_group.command("snapshot")
@click.argument("snapshot_path", type=click.Path(exists=True, dir_okay=False))
@click.option("--force", is_flag=True, help="跳过条数确认")
@click.pass_obj
def import_snapshot(ctx: Ctx, snapshot_path: str, force: bool) -> None:
    """用快照文件整份替换当前数据（先自动留备份）。"""
    from pathlib import Path

    raw_text = Path(snapshot_path).read_text(encoding="utf-8-sig")
    fmt, data = export.parse_snapshot(raw_text)
    incoming = model.normalize_state(data)
    proj = ctx.project()
    current = proj.state
    if not force and len(incoming["tasks"]) == 0 and len(current["tasks"]) > 0:
        _fail("这个快照里 0 条任务，而当前有 %d 条。确认要覆盖请加 --force" % len(current["tasks"]))
    proj.ensure_writable()
    backup_path = datastore.create_backup(proj.path, tag="before-import")
    datastore.save(proj.path, incoming, backup=True)
    proj.reload()
    payload = {
        "format": fmt,
        "tasks": len(incoming["tasks"]),
        "blocks": len(incoming["blocks"]),
        "backup": str(backup_path) if backup_path else None,
    }
    _emit(ctx, payload, "✓ 已导入 %s：%d 任务 / %d 时间块（原文件已备份）" % (fmt, payload["tasks"], payload["blocks"]))


# ── backup ───────────────────────────────────────────────────────
@cli.group()
def backup() -> None:
    """数据文件备份：列出、恢复。"""


@backup.command("list")
@click.option("--limit", type=int, default=20, show_default=True)
@click.pass_obj
def backup_list(ctx: Ctx, limit: int) -> None:
    """列出备份。"""
    proj = ctx.project()
    rows = datastore.list_backups(proj.path)[:limit]
    payload = {"dir": str(datastore.backup_dir(proj.path)), "count": len(rows), "backups": rows}
    human = "\n".join("%s  %8d  %s" % (r["name"], r["bytes"], r["modified"]) for r in rows) or "（还没有备份）"
    _emit(ctx, payload, human)


@backup.command("restore")
@click.argument("name")
@click.pass_obj
def backup_restore(ctx: Ctx, name: str) -> None:
    """用某份备份恢复数据文件。"""
    proj = ctx.project()
    proj.ensure_writable()
    source = datastore.restore_backup(proj.path, name)
    proj.reload()
    payload = {"restored": name, "source": str(source), "tasks": len(proj.tasks)}
    _emit(ctx, payload, "✓ 已从 %s 恢复（现有 %d 条任务）" % (name, payload["tasks"]))


# ── session ──────────────────────────────────────────────────────
@cli.command()
@click.pass_obj
def history(ctx: Ctx) -> None:
    """撤销 / 重做栈状态。"""
    proj = ctx.project()
    payload = proj.history()
    lines = ["撤销栈 %d 层 · 重做栈 %d 层" % (payload["undoDepth"], payload["redoDepth"])]
    for label in reversed(payload["undoLabels"][-10:]):
        lines.append("  " + label)
    _emit(ctx, payload, "\n".join(lines))


@cli.command()
@click.pass_obj
def undo(ctx: Ctx) -> None:
    """撤销上一次写操作。"""
    proj = ctx.project()
    label = proj.undo()
    _emit(ctx, {"undone": label}, "✓ 已撤销：%s" % label)


@cli.command()
@click.pass_obj
def redo(ctx: Ctx) -> None:
    """重做上一次撤销。"""
    proj = ctx.project()
    label = proj.redo()
    _emit(ctx, {"redone": label}, "✓ 已重做：%s" % label)


# ── REPL ─────────────────────────────────────────────────────────
REPL_HELP: dict[str, str] = {
    "info": "数据文件与后端概况",
    "status": "进程与写入闸门状态",
    "doctor": "环境自检",
    "task list": "列出任务（--all 含已完成）",
    "task add <标题>": "新建任务",
    "task done <id>": "标记完成",
    "task undone <id>": "取消完成",
    "task edit <id>": "改字段",
    "task rm <id>": "删除任务",
    "task search <词>": "搜索（原文 / 拼音首字母 / 简写）",
    "task schedule <id>": "排进某天时间块",
    "block list": "看某天的时间块",
    "block add <标题>": "新建时间块",
    "block rm <id>": "删除时间块",
    "day": "某天完整视图（块 + 空闲 + 待排）",
    "export sync": "导出同步快照",
    "export backup": "导出 GUI 备份",
    "export tasks-csv": "导出任务 CSV",
    "export ics": "导出 ICS 日历",
    "import tasks-csv <文件>": "从 CSV 追加任务",
    "backup list": "列出备份",
    "backup restore <名>": "用备份恢复",
    "history": "撤销栈状态",
    "undo": "撤销上一次写操作",
    "redo": "重做",
    "help": "这份帮助",
    "exit / quit": "退出",
}


@cli.command()
@click.pass_obj
def repl(ctx: Ctx) -> None:
    """交互式 REPL（不带子命令时的默认行为）。"""
    skin.print_banner()
    proj: Project | None = None
    try:
        proj = ctx.project()
        stats = proj.stats()
        skin.status_block(
            {
                "数据": str(proj.path),
                "任务": "%d 条（未完成 %d）" % (stats["tasks"], stats["tasksOpen"]),
                "时间块": "%d 条（今天 %d）" % (stats["blocks"], stats["blocksToday"]),
                "运行中": "%d 个 U-Time 进程" % proj.running_instances(),
            },
            title="当前状态",
        )
    except Exception as exc:  # noqa: BLE001 - REPL 要能开起来，问题在命令里再报
        skin.warning("读取数据失败：%s" % exc)
    skin.hint("输入 help 看命令，exit 退出。所有命令都支持 --json。")

    pt_session = skin.create_prompt_session()
    while True:
        try:
            line = skin.get_input(pt_session, project_name="U-Time")
        except (EOFError, KeyboardInterrupt):
            break
        text = (line or "").strip()
        if not text:
            continue
        if text in {"exit", "quit", ":q"}:
            break
        if text in {"help", "?", ":h"}:
            skin.help(REPL_HELP)
            continue
        argv = text.split()
        if argv and argv[0] == "cli-anything-utime":
            argv = argv[1:]
        try:
            cli.main(args=argv + (["--json"] if ctx.as_json else []), standalone_mode=False, obj=ctx)
        except SystemExit:
            pass
        except (ProjectError, datastore.DataError, ValueError) as exc:
            skin.error(str(exc))
        except click.ClickException as exc:
            exc.show()
        except Exception as exc:  # noqa: BLE001 - REPL 不因单条命令崩掉
            skin.error("%s: %s" % (type(exc).__name__, exc))
    skin.print_goodbye()


def main(argv: list[str] | None = None) -> int:
    try:
        cli.main(args=argv, standalone_mode=False)
        return 0
    except SystemExit as exc:
        return int(exc.code or 0)
    except (ProjectError, datastore.DataError, ValueError) as exc:
        skin.error(str(exc))
        return 1
    except click.ClickException as exc:
        exc.show()
        return 1


if __name__ == "__main__":
    sys.exit(main())
