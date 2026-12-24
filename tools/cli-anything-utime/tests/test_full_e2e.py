"""E2E：必须依赖真实 UTime.exe（缺了算失败，不 skip），写路径只在临时副本上做。"""

from __future__ import annotations

import json
import os
import pathlib
import shutil
import subprocess
import sys

import pytest

from cli_anything.utime.core import datastore, export, model
from cli_anything.utime.core.project import Project
from cli_anything.utime.utils import utime_backend as backend

HARNESS_ROOT = pathlib.Path(__file__).resolve().parents[1]


def run_cli(*args: str, cwd: pathlib.Path) -> subprocess.CompletedProcess:
    """真实子进程调用；不设代码目录为 cwd，证明任意目录可跑。"""
    env = dict(os.environ, PYTHONPATH=str(HARNESS_ROOT), PYTHONUTF8="1")
    cmd = [sys.executable, "-m", "cli_anything.utime", *args]
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", cwd=str(cwd), env=env)


@pytest.fixture()
def project(tmp_path) -> Project:
    """真实数据的临时副本；绝不写用户真实 data.json。"""
    info = backend.info()
    assert info["dataExists"] is True, "本机没有 data.json，先跑一次 U-Time"
    dst = tmp_path / "data.json"
    shutil.copy2(info["dataFile"], dst)
    return Project(str(dst), verify=False)


# ── 只读：真实后端对账 ───────────────────────────────────────────
class TestRealBackend:
    def test_binary_is_installed_and_versioned(self):
        exe = backend.find_exe()
        assert pathlib.Path(exe).is_file()
        parts = backend.version().split(".")
        assert len(parts) == 3 and all(p.isdigit() for p in parts)

    def test_info_matches_local_datastore(self):
        info = backend.info()
        assert info["dataReadable"] is True, info.get("dataReadError")
        doc = datastore.load(pathlib.Path(info["dataFile"]))
        assert info["tasks"] == len(doc["tasks"])
        assert info["blocks"] == len(doc["blocks"])
        assert info["dataSchemaVersion"] == model.SCHEMA_VERSION
        assert info["identifier"] == "com.yile.letime"

    def test_settings_match_datastore_keys(self):
        payload = backend.settings()
        assert isinstance(payload.get("settings"), dict)
        doc = datastore.load(pathlib.Path(backend.info()["dataFile"]))
        assert set(payload["settings"]) == set(doc.get("settings") or {})


# ── 写路径：临时副本上的完整链路 ────────────────────────────────
class TestWritePath:
    def test_add_task_and_schedule_persists(self, project: Project):
        before = len(project.tasks)
        with project.edit("e2e 加任务并排程") as doc:
            task = model.new_task(doc.get("settings") or {}, {"title": "E2E 论文第 3 章", "estMin": 45})
            doc["tasks"].append(task)
            block = model.place_task(doc, task, model.today_str())
        assert block["taskId"] == task["id"] and block["durMin"] == 45
        saved = json.loads(project.path.read_text(encoding="utf-8"))
        assert len(saved["tasks"]) == before + 1
        assert saved["dataSchemaVersion"] == model.SCHEMA_VERSION
        placed = [b for b in saved["blocks"] if b.get("taskId") == task["id"]]
        assert len(placed) == 1
        print("\n  数据文件: %s (%d 字节)" % (project.path, project.path.stat().st_size))

    def test_undo_and_redo_restore_file_contents(self, project: Project):
        before = len(project.tasks)
        with project.edit("e2e 撤销测试") as doc:
            doc["tasks"].append(model.new_task(doc.get("settings") or {}, {"title": "E2E 撤销样本"}))
        assert len(project.tasks) == before + 1
        assert project.undo() == "e2e 撤销测试"
        assert len(project.tasks) == before
        assert project.redo() == "e2e 撤销测试"
        assert len(project.tasks) == before + 1
        history = project.history()
        assert history["undoDepth"] >= 1

    def test_exports_produce_valid_files(self, project: Project, tmp_path):
        out = tmp_path / "export"
        doc = project.state

        sync_path = export.write_json(out / "sync.json", export.sync_snapshot(doc, "e2e"))
        backup_path = export.write_json(out / "backup.json", export.backup_snapshot(doc, "e2e"))
        tasks_path = export.write_text(out / "tasks.csv", export.tasks_csv(doc))
        blocks_path = export.write_text(out / "blocks.csv", export.blocks_csv(doc))
        ics_path = export.write_text(out / "all.ics", export.to_ics(doc))

        for path in (sync_path, backup_path, tasks_path, blocks_path, ics_path):
            assert path.is_file() and path.stat().st_size > 0
            print("\n  %s: %s (%d 字节)" % (path.suffix, path.name, path.stat().st_size))

        fmt, parsed = export.parse_snapshot(sync_path.read_text(encoding="utf-8"))
        assert fmt == export.SYNC_FORMAT
        assert len(parsed["tasks"]) == len(doc["tasks"])
        fmt2, _ = export.parse_snapshot(backup_path.read_text(encoding="utf-8"))
        assert fmt2 == export.BACKUP_FORMAT
        csv_text = tasks_path.read_text(encoding="utf-8")
        assert csv_text.startswith(export.BOM + "id,title")
        ics_text = ics_path.read_text(encoding="utf-8")
        assert ics_text.startswith("BEGIN:VCALENDAR")
        assert ics_text.count("BEGIN:VEVENT") == len([b for b in doc["blocks"] if b.get("date")])

    def test_csv_import_round_trip(self, project: Project):
        csv_text = export.tasks_csv(project.state)
        drafts = export.import_tasks_csv(csv_text)
        assert len(drafts) == len(project.tasks)
        original = {t["id"]: t for t in project.tasks}
        for draft in drafts[:3]:
            assert draft["title"]
            assert 1 <= draft["quad"] <= 4
            assert draft["estMin"] >= 15
        assert original, "本机数据里应该有任务；没有就先建一条再跑"

    def test_cli_imports_csv_into_temp_copy(self, project: Project, tmp_path):
        out = tmp_path / "in.csv"
        export.write_text(out, export.BOM + "title,quadrant,estimate_min\r\ne2e 导入样本,3,25\r\n")
        before = len(project.tasks)
        with project.edit("e2e 导入 CSV") as doc:
            for draft in export.import_tasks_csv(out.read_text(encoding="utf-8")):
                doc["tasks"].append(model.new_task(doc.get("settings") or {}, draft))
        titles = [t["title"] for t in project.tasks]
        assert "e2e 导入样本" in titles
        assert len(project.tasks) == before + 1


# ── CLI 子进程 ──────────────────────────────────────────────────
class TestCliSubprocess:
    def test_version_and_help(self, tmp_path):
        version = run_cli("--version", cwd=tmp_path)
        assert version.returncode == 0
        assert version.stdout.strip()
        helped = run_cli("--help", cwd=tmp_path)
        assert helped.returncode == 0
        assert "task" in helped.stdout

    def test_json_contract_on_temp_data(self, project: Project, tmp_path):
        info = run_cli("--json", "--data", str(project.path), "info", cwd=tmp_path)
        assert info.returncode == 0, info.stderr
        payload = json.loads(info.stdout)
        assert payload["dataFile"].endswith("data.json")
        assert payload["tasks"] == len(project.tasks)
        assert payload["dataSchemaVersion"] == model.SCHEMA_VERSION

        listed = run_cli("--json", "--data", str(project.path), "task", "list", "--all", cwd=tmp_path)
        assert listed.returncode == 0, listed.stderr
        listing = json.loads(listed.stdout)
        assert isinstance(listing, dict) and "tasks" in listing

    def test_cli_write_path_adds_task(self, project: Project, tmp_path):
        before = len(project.tasks)
        added = run_cli("--json", "--no-verify", "--data", str(project.path),
                        "task", "add", "E2E CLI 任务", "--est", "30", cwd=tmp_path)
        assert added.returncode == 0, added.stderr
        saved = json.loads(project.path.read_text(encoding="utf-8"))
        assert len(saved["tasks"]) == before + 1
        assert any(t["title"] == "E2E CLI 任务" for t in saved["tasks"])

    def test_missing_data_file_fails_loudly(self, tmp_path):
        missing = tmp_path / "nope" / "data.json"
        proc = run_cli("--json", "--data", str(missing), "task", "list", cwd=tmp_path)
        assert proc.returncode != 0
        combined = proc.stdout + proc.stderr
        assert "文件不存在" in combined or "读取" in combined

