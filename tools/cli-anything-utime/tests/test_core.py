"""cli-anything-utime 单元测试：合成数据，不依赖 UTime.exe。"""

from __future__ import annotations

import datetime
import json

import pytest

from cli_anything.utime.core import datastore, export, model, search
from cli_anything.utime.core import project as project_mod
from cli_anything.utime.core import session as session_mod
from cli_anything.utime.core.project import Project, ProjectError


def mk(**kw):
    """造一份合法状态（默认全空集合），走 migrate 让 schema 齐。"""
    base = {"tasks": [], "blocks": [], "settings": {}, "plugins": {}, "inbox": [], "automation": {}}
    base.update(kw)
    return model.migrate_state(base)


def write_json(path, payload):
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


class TestModelDates:
    def test_uid_prefix_and_uniqueness(self):
        tid = model.uid("t")
        assert tid.startswith("t_") and len(tid) > 4
        assert len({model.uid("b") for _ in range(200)}) == 200

    @pytest.mark.parametrize("alias", ["", "today", "今天", "TODAY"])
    def test_parse_date_today_aliases(self, alias):
        assert model.parse_date(alias) == datetime.date.today()

    def test_parse_date_relative_and_iso(self):
        today = datetime.date.today()
        assert model.parse_date("明天") == today + datetime.timedelta(days=1)
        assert model.parse_date("yesterday") == today - datetime.timedelta(days=1)
        assert model.parse_date("+3") == today + datetime.timedelta(days=3)
        assert model.parse_date("-3") == today - datetime.timedelta(days=3)
        assert model.parse_date("2026-09-12") == datetime.date(2026, 9, 12)

    def test_parse_date_rejects_garbage(self):
        with pytest.raises(ValueError) as err:
            model.parse_date("下辈子")
        assert "日期格式不对" in str(err.value)

    def test_add_days_returns_iso_string(self):
        assert model.add_days("2026-09-12", 3) == "2026-09-15"
        assert model.add_days("2026-01-01", -1) == "2025-12-31"

    def test_minute_helpers_roundtrip_and_wrap(self):
        assert model.mm_of("09:30") == 570
        assert model.hhmm_of(570) == "09:30"
        assert model.hhmm_of(-30) == "23:30"
        assert model.hhmm_of(1470) == "00:30"

    def test_dur_label_reads_naturally(self):
        assert model.dur_label(30) == "30 分钟"
        assert model.dur_label(90) == "1h 30m"

    def test_valid_time(self):
        assert bool(model.valid_time("09:00")) is True
        assert bool(model.valid_time("9:00")) is False
        assert bool(model.valid_time("24:00")) is False

    def test_weekday_cn_matches_calendar(self):
        for day in ("2026-09-12", "2026-12-06", "2027-02-01"):
            index = (datetime.date.fromisoformat(day).weekday() + 1) % 7
            assert model.weekday_cn(day) == "日一二三四五六"[index]


class TestModelMigration:
    def test_normalize_coerces_wrong_types(self):
        state = model.normalize_state({"tasks": "x", "blocks": 5, "settings": None, "plugins": [], "inbox": {}, "automation": []})
        assert state["tasks"] == [] and state["blocks"] == []
        assert state["settings"] == {} and state["plugins"] == {}
        assert state["inbox"] == [] and state["automation"] == {}

    def test_normalize_drops_legacy_background(self):
        state = model.normalize_state({"settings": {"background": "data:image/png;base64,AAA", "theme": "day"}})
        assert "background" not in state["settings"]
        assert state["settings"]["theme"] == "day"

    def test_migrate_fills_schema_version(self):
        assert model.migrate_state({"tasks": []})["dataSchemaVersion"] == model.SCHEMA_VERSION

    def test_migrate_rejects_newer_document(self):
        with pytest.raises(ValueError) as err:
            model.migrate_state({"dataSchemaVersion": 9})
        assert "数据来自更新版本" in str(err.value)

    def test_migrate_treats_bool_as_zero(self):
        assert model.migrate_state({"dataSchemaVersion": True})["dataSchemaVersion"] == model.SCHEMA_VERSION

    def test_validate_rejects_broken_shapes(self):
        with pytest.raises(ValueError):
            model.validate_state([])
        with pytest.raises(ValueError) as err:
            model.validate_state({"tasks": "nope"})
        assert "tasks" in str(err.value)
        with pytest.raises(ValueError):
            model.validate_state({"blocks": 1})


class TestModelPreferences:
    def test_defaults_without_settings(self):
        prefs = model.task_preferences({})
        assert prefs["defaultQuad"] == 1 and prefs["defaultEstMin"] == 30
        assert prefs["autoScheduleStart"] == "07:00"
        assert prefs["blankBlockCategory"] in model.CATEGORIES

    def test_duration_is_clamped(self):
        assert model.task_preferences({"taskDefaults": {"defaultEstMin": 5}})["defaultEstMin"] == 15
        assert model.task_preferences({"taskDefaults": {"defaultEstMin": 5000}})["defaultEstMin"] == 1440

    def test_invalid_time_falls_back_to_default(self):
        prefs = model.task_preferences({"taskDefaults": {"defaultDueTime": "9:00", "autoScheduleStart": "7:00"}})
        assert prefs["defaultDueTime"] == "23:59"
        assert prefs["autoScheduleStart"] == "07:00"

    def test_invalid_category_falls_back(self):
        assert model.task_preferences({"taskDefaults": {"blankBlockCategory": "tour"}})["blankBlockCategory"] == "rest"


class TestModelFactories:
    def test_new_task_defaults(self):
        task = model.new_task({})
        for key in ("id", "title", "note", "quad", "done", "estMin", "tags", "project", "due", "dueTime", "createdAt"):
            assert key in task
        assert task["done"] is False and task["tags"] == [] and task["title"] == "新任务"

    def test_new_task_patch_and_none_skip(self):
        task = model.new_task({}, {"title": "写周报", "estMin": 45, "note": None})
        assert task["title"] == "写周报" and task["estMin"] == 45
        assert task["note"] == ""

    def test_new_block_defaults_and_none_skip(self):
        block = model.new_block({"date": "2026-09-12"})
        assert block["date"] == "2026-09-12"
        assert block["start"] == "09:00" and block["durMin"] == 30
        assert block["cat"] == "work" and block["taskId"] is None
        kept = model.new_block({"title": None, "cat": "study"})
        assert kept["title"] == "新时间块" and kept["cat"] == "study"


class TestModelOrdering:
    def test_done_order_and_due(self):
        assert model.compare_tasks({"done": False}, {"done": True}) < 0
        assert model.compare_tasks({"order": 0, "due": "2030-01-01"}, {"order": 1, "due": "2026-01-01"}) < 0
        assert model.compare_tasks({"due": "2026-01-01"}, {"due": "2026-06-01"}) < 0
        assert model.compare_tasks({"title": "c"}, {"title": "d", "due": "2026-01-01"}) > 0

    def test_sort_tasks_total_order(self):
        tasks = [{"title": "b", "done": True}, {"title": "a", "order": 5}, {"title": "c", "order": 1}]
        assert [t["title"] for t in model.sort_tasks(tasks)] == ["c", "a", "b"]

    def test_blocks_of_filters_and_sorts(self):
        day = "2026-09-12"
        state = mk(blocks=[{"id": "b2", "date": day, "start": "14:00", "durMin": 30},
                           {"id": "b1", "date": day, "start": "09:00", "durMin": 30},
                           {"id": "b3", "date": "2026-09-13", "start": "10:00", "durMin": 30}])
        assert [b["id"] for b in model.blocks_of(state, day)] == ["b1", "b2"]


class TestModelResolve:
    def test_resolve_by_id_and_title(self):
        state = mk(tasks=[{"id": "t_a", "title": "甲"}, {"id": "t_b", "title": "乙"}])
        assert model.resolve_task(state, "t_b")["title"] == "乙"
        assert model.resolve_task(state, "甲")["id"] == "t_a"

    def test_resolve_ambiguous_and_contains(self):
        state = mk(tasks=[{"id": "t_a", "title": "复盘"}, {"id": "t_b", "title": "复盘"}])
        with pytest.raises(ValueError) as err:
            model.resolve_task(state, "复盘")
        assert "同名任务" in str(err.value)
        state2 = mk(tasks=[{"id": "t_a", "title": "数学建模第三章"}, {"id": "t_b", "title": "买菜"}])
        assert model.resolve_task(state2, "建模")["id"] == "t_a"

    def test_resolve_missing_raises(self):
        with pytest.raises(ValueError) as err:
            model.resolve_task(mk(), "不存在")
        assert "找不到任务" in str(err.value)

    def test_resolve_block_errors(self):
        state = mk(blocks=[{"id": "b1", "date": "2026-09-12", "start": "09:00", "title": "甲"},
                           {"id": "b2", "date": "2026-09-12", "start": "10:00", "title": "甲"}])
        assert model.resolve_block(state, "b1")["start"] == "09:00"
        with pytest.raises(ValueError) as err:
            model.resolve_block(state, "甲")
        assert "同名时间块" in str(err.value)
        with pytest.raises(ValueError):
            model.resolve_block(state, "丙")


class TestModelSchedule:
    day = "2026-09-12"

    def test_free_slot_defaults_and_skips_busy(self):
        assert model.find_free_slot(mk(), self.day, 30) == model.mm_of("07:00")
        busy = mk(blocks=[{"id": "b1", "date": self.day, "start": "07:00", "durMin": 60}])
        assert model.find_free_slot(busy, self.day, 30) == model.mm_of("08:00")

    def test_free_slot_reports_full_day(self):
        state = mk(blocks=[{"id": "b1", "date": self.day, "start": "00:00", "durMin": 1440}])
        with pytest.raises(ValueError) as err:
            model.find_free_slot(state, self.day, 30)
        assert "没有足够的空闲时间" in str(err.value)

    def test_overlaps_detects_conflict_and_ignores_task(self):
        state = mk(blocks=[{"id": "b1", "date": self.day, "start": "09:00", "durMin": 60, "taskId": "t_a"}])
        assert model.overlaps(state, self.day, model.mm_of("09:30"), 30)["id"] == "b1"
        assert model.overlaps(state, self.day, model.mm_of("10:00"), 30) is None
        assert model.overlaps(state, self.day, model.mm_of("09:30"), 30, ignore_task_id="t_a") is None

    def test_place_task_min_duration_and_fields(self):
        state = mk()
        block = model.place_task(state, {"id": "t_a", "title": "论文", "estMin": 5}, self.day)
        assert block["start"] == "07:00" and block["durMin"] == 15
        assert block["cat"] == "work" and block["taskId"] == "t_a"
        assert len(state["blocks"]) == 1

    def test_place_task_replaces_same_task_same_day(self):
        state = mk()
        task = {"id": "t_a", "title": "论文", "estMin": 45}
        model.place_task(state, task, self.day)
        model.place_task(state, task, self.day, start_min=model.mm_of("13:00"))
        assert len(state["blocks"]) == 1 and state["blocks"][0]["start"] == "13:00"

    def test_place_task_slides_past_busy_slot(self):
        """与 src/store.js placeTask 一致：起点被占用时顺延到下一个空档，不报错。"""
        state = mk(blocks=[{"id": "b1", "date": self.day, "start": "07:00", "durMin": 60}])
        block = model.place_task(state, {"id": "t_a", "title": "论文", "estMin": 30}, self.day, start_min=model.mm_of("07:30"))
        assert block["start"] == "08:00"

    def test_pool_excludes_done_and_scheduled(self):
        state = mk(tasks=[{"id": "t_a", "title": "甲", "done": False, "estMin": 30},
                          {"id": "t_b", "title": "乙", "done": True, "estMin": 30},
                          {"id": "t_c", "title": "丙", "done": False, "estMin": 30}],
                   blocks=[{"id": "b1", "date": self.day, "start": "07:00", "durMin": 30, "taskId": "t_c"}])
        assert [t["id"] for t in model.pool_of(state, self.day)] == ["t_a"]


class TestDatastore:
    def test_data_dir_honours_env_override(self, tmp_path, monkeypatch):
        monkeypatch.setenv("UTIME_DATA_DIR", str(tmp_path))
        assert datastore.data_dir() == tmp_path

    def test_data_path_explicit_and_default(self, tmp_path):
        target = tmp_path / "custom.json"
        assert datastore.data_path(str(target)) == target
        default = datastore.data_path()
        assert default.name == "data.json"
        assert datastore.APP_DIR_NAME in str(default)

    def test_load_reports_missing_file(self, tmp_path):
        with pytest.raises(datastore.DataError) as err:
            datastore.load(tmp_path / "nope.json")
        assert "文件不存在" in str(err.value)

    def test_load_reports_corrupt_json(self, tmp_path):
        bad = tmp_path / "data.json"
        bad.write_text("{not json", encoding="utf-8")
        with pytest.raises(datastore.DataError) as err:
            datastore.load(bad)
        assert "数据文件损坏" in str(err.value)

    def test_load_rejects_non_object_top_level(self, tmp_path):
        bad = write_json(tmp_path / "data.json", [1, 2, 3])
        with pytest.raises(datastore.DataError) as err:
            datastore.load(bad)
        assert "顶层不是对象" in str(err.value)

    def test_save_is_atomic_and_cleans_tmp_and_lock(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": []})
        datastore.save(path, {"tasks": [{"id": "t_1"}]})
        assert json.loads(path.read_text(encoding="utf-8"))["tasks"][0]["id"] == "t_1"
        assert not (tmp_path / "data.json.tmp").exists()
        assert not list(tmp_path.glob("*" + datastore.LOCK_SUFFIX))

    def test_save_creates_backup_entry(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": []})
        datastore.save(path, {"tasks": []})
        backups = datastore.list_backups(path)
        assert len(backups) >= 1
        assert backups[0]["name"].startswith("data-")
        assert backups[0]["bytes"] > 0

    def test_save_refuses_non_object_snapshot(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": []})
        with pytest.raises(datastore.DataError):
            datastore.save(path, ["not", "a", "dict"])

    def test_restore_backup_round_trip(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": [{"id": "old"}]})
        datastore.save(path, {"tasks": [{"id": "new"}]})
        name = datastore.list_backups(path)[0]["name"]
        datastore.restore_backup(path, name)
        assert json.loads(path.read_text(encoding="utf-8"))["tasks"][0]["id"] == "old"

    def test_restore_unknown_backup_raises(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": []})
        with pytest.raises(datastore.DataError) as err:
            datastore.restore_backup(path, "data-19700101-000000.json")
        assert "找不到备份" in str(err.value)


class TestSession:
    def test_push_and_pop_undo(self, tmp_path):
        sess = session_mod.Session(tmp_path)
        sess.push({"tasks": []}, "第一次")
        assert sess.depth() == (1, 0)
        entry = sess.pop_undo()
        assert entry["label"] == "第一次" and entry["data"] == {"tasks": []}
        assert sess.depth() == (0, 0)
        assert sess.pop_undo() is None

    def test_undo_stack_caps_at_max(self, tmp_path):
        sess = session_mod.Session(tmp_path)
        for i in range(session_mod.MAX_UNDO + 5):
            sess.push({"n": i}, "第 %d 次" % i)
        undo, _ = sess.depth()
        assert undo == session_mod.MAX_UNDO
        assert sess.pop_undo()["data"] == {"n": session_mod.MAX_UNDO + 4}

    def test_push_clears_redo(self, tmp_path):
        sess = session_mod.Session(tmp_path)
        sess.push({"a": 1}, "一")
        sess.push_redo({"label": "回退", "data": {}})
        assert sess.depth()[1] == 1
        sess.push({"a": 2}, "二")
        assert sess.depth()[1] == 0

    def test_state_survives_reopen(self, tmp_path):
        sess = session_mod.Session(tmp_path)
        sess.push({"a": 1}, "一")
        again = session_mod.Session(tmp_path)
        assert again.depth() == (1, 0)
        assert again.labels() == ["一"]

    def test_clear_removes_session_file(self, tmp_path):
        sess = session_mod.Session(tmp_path)
        sess.push({"a": 1}, "一")
        assert sess.path.exists()
        sess.clear()
        assert not sess.path.exists() and sess.depth() == (0, 0)

    def test_locked_save_json_roundtrip(self, tmp_path):
        target = tmp_path / "sub" / "store.json"
        session_mod._locked_save_json(target, {"k": [1, 2]})
        assert json.loads(target.read_text(encoding="utf-8")) == {"k": [1, 2]}
        session_mod._locked_save_json(target, {"k": [3]})
        assert json.loads(target.read_text(encoding="utf-8")) == {"k": [3]}


class TestExport:
    def test_tasks_csv_bom_header_crlf(self):
        doc = mk(tasks=[{"id": "t_1", "title": "写周报", "quad": 2, "done": False, "estMin": 45,
                        "tags": ["工作"], "project": "日常", "due": "2026-09-12", "dueTime": "21:00",
                        "createdAt": 1700000000000}])
        text = export.tasks_csv(doc)
        assert text.startswith(export.BOM + "id,title,note,quadrant")
        assert text.endswith(export.CRLF)
        assert "写周报" in text and "工作" in text

    def test_tasks_csv_quotes_dangerous_cells(self):
        doc = mk(tasks=[{"id": "t_1", "title": 'a,b"c', "quad": 1, "done": True, "estMin": 30}])
        line = export.tasks_csv(doc).split(export.CRLF)[1]
        assert '"a,b""c"' in line

    def test_blocks_csv_filters_by_day(self):
        doc = mk(blocks=[
            {"id": "b1", "date": "2026-09-12", "start": "09:00", "durMin": 30, "title": "甲", "cat": "work"},
            {"id": "b2", "date": "2026-09-13", "start": "09:00", "durMin": 30, "title": "乙", "cat": "study"},
        ])
        text = export.blocks_csv(doc, "2026-09-12")
        assert text.startswith(export.BOM + "id,date,start,duration_min")
        assert "甲" in text and "乙" not in text

    def test_import_tasks_csv_accepts_chinese_headers(self):
        csv_text = (export.BOM + "标题,备注,象限,完成,预计分钟,标签,项目,截止日期,截止时间\r\n"
                    + "写周报,细节,3,是,25,工作|日常,生活组,2026-09-12,21:30\r\n")
        drafts = export.import_tasks_csv(csv_text)
        assert len(drafts) == 1
        draft = drafts[0]
        assert draft["title"] == "写周报" and draft["note"] == "细节"
        assert draft["quad"] == 3 and draft["done"] is True and draft["estMin"] == 25
        assert draft["tags"] == ["工作", "日常"]
        assert draft["due"] == "2026-09-12" and draft["dueTime"] == "21:30"

    def test_import_tasks_csv_clamps_and_skips_blank_rows(self):
        csv_text = "title,estimate_min,quadrant\r\n,,,\r\n非常短的活,1,9\r\n"
        drafts = export.import_tasks_csv(csv_text)
        assert len(drafts) == 1
        assert drafts[0]["estMin"] == 15 and drafts[0]["quad"] == 4

    def test_to_ics_emits_events_and_todos(self):
        day = "2026-09-12"
        doc = mk(
            tasks=[{"id": "t_1", "title": "写周报", "done": False, "due": "2026-09-12",
                    "dueTime": "21:00", "note": "带,逗号"},
                   {"id": "t_2", "title": "无截止", "done": False, "due": None}],
            blocks=[{"id": "b1", "date": day, "start": "09:00", "durMin": 90, "title": "论文", "cat": "work"}])
        text = export.to_ics(doc)
        assert text.startswith("BEGIN:VCALENDAR")
        assert text.endswith("END:VCALENDAR" + export.CRLF)
        assert text.count("BEGIN:VEVENT") == 1
        assert text.count("BEGIN:VTODO") == 1
        assert "DTSTART:20260912T090000" in text
        assert "DTEND:20260912T103000" in text
        assert "DUE:20260912T210000" in text
        assert "STATUS:NEEDS-ACTION" in text
        assert "带\\,逗号" in text

    def test_parse_snapshot_recognises_three_shapes(self):
        data = mk(tasks=[{"id": "t_1", "title": "甲"}])
        fmt, parsed = export.parse_snapshot(json.dumps(export.sync_snapshot(data, "0.313.0")))
        assert fmt == export.SYNC_FORMAT
        assert parsed["tasks"][0]["title"] == "甲"
        assert export.parse_snapshot(json.dumps(export.backup_snapshot(data, "0.313.0")))[0] == export.BACKUP_FORMAT
        assert export.parse_snapshot(json.dumps({"tasks": [], "blocks": []}))[0] == "data.json"

    def test_parse_snapshot_rejects_garbage(self):
        with pytest.raises(ValueError):
            export.parse_snapshot("不是 JSON")
        with pytest.raises(ValueError):
            export.parse_snapshot(json.dumps([1, 2]))
        with pytest.raises(ValueError):
            export.parse_snapshot(json.dumps({"foo": "bar"}))

    def test_snapshot_shapes_carry_expected_keys(self):
        data = mk()
        sync = export.sync_snapshot(data, "0.313.0")
        backup = export.backup_snapshot(data, "0.313.0")
        assert sync["format"] == export.SYNC_FORMAT and sync["schema"] == export.SYNC_SCHEMA
        assert backup["format"] == export.BACKUP_FORMAT and backup["schema"] == export.BACKUP_SCHEMA
        for payload in (sync, backup):
            assert payload["appVersion"] == "0.313.0"
            assert isinstance(payload["exportedAt"], str)
            assert "tasks" in payload["data"]

    def test_write_text_and_json_create_parents(self, tmp_path):
        target = tmp_path / "deep" / "out.json"
        assert export.write_json(target, {"a": 1}) == target
        assert json.loads(target.read_text(encoding="utf-8")) == {"a": 1}


class TestSearch:
    def test_normalize(self):
        assert search.normalize("  数学   建模  ") == "数学 建模"
        assert search.normalize("MATH 建模") == "math 建模"
        assert search.normalize(None) == ""

    def test_segments(self):
        assert search.segments("数学建模 · 作业") == ["数学建模", "作业"]
        assert search.segments("甲,乙、丙") == ["甲", "乙", "丙"]

    def test_pinyin_initials(self):
        assert search.pinyin_initials("王晨听") == "wct"
        assert search.pinyin_initials("数学建模") == "sxjm"
        assert search.pinyin_initials("abc123") == "abc123"

    def test_is_subsequence(self):
        assert search.is_subsequence("wt", "wct") is True
        assert search.is_subsequence("wzt", "wct") is False
        assert search.is_subsequence("", "anything") is True

    def test_score_exact_prefix_abbr(self):
        entry = {"title": "数学建模作业"}
        assert search.score_entry(entry, "数学建模作业") == search.TITLE_EXACT
        assert search.score_entry(entry, "数学建模") == search.TITLE_PREFIX
        # 整标题缩写是 sxjmzy，sxjm 只是它的前缀
        assert search.score_entry(entry, "sxjm") == search.TITLE_ABBR_PREFIX
        assert search.score_entry(entry, "sxjmzy") == search.TITLE_ABBR_EXACT
        assert search.score_entry(entry, "sx") == search.TITLE_ABBR_PREFIX

    def test_score_contains_sub_keyword(self):
        assert search.score_entry({"title": "数学建模作业"}, "建模") == search.TITLE_CONTAINS
        assert search.score_entry({"title": "会议", "sub": "讨论王晨听"}, "王晨听") == search.SUB_CONTAINS
        assert search.score_entry({"title": "会议", "keywords": ["答辩"]}, "答辩") == search.KEYWORD_CONTAINS

    def test_score_negative_and_empty_query(self):
        assert search.score_entry({"title": "数学建模作业"}, "gqzr") == -1
        assert search.score_entry({"title": "数学建模作业"}, "买菜") == -1
        assert search.score_entry({"title": "甲"}, "   ") == 0

    def test_search_sorts_and_limits(self):
        items = [{"title": "数学建模作业"}, {"title": "买菜"}, {"title": "数学建模"}]
        hits = search.search(items, "数学建模")
        assert [h["title"] for h in hits] == ["数学建模", "数学建模作业"]
        assert hits[0]["_score"] > hits[1]["_score"]
        assert len(search.search(items, "数学建模", limit=1)) == 1

    def test_task_entries_expose_tags_and_project(self):
        entries = search.task_entries([
            {"id": "t_1", "title": "甲", "note": "备注", "tags": ["标签"], "project": "项目"},
            {"id": "t_2", "title": "乙", "tags": "不是数组"},
        ])
        assert entries[0]["keywords"] == ["标签", "项目"]
        assert entries[0]["sub"] == "备注"
        assert entries[1]["keywords"] == [""]


class TestProject:
    def _make(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": [], "blocks": []})
        return Project(str(path), verify=False), path

    def test_stats_exposes_expected_keys(self, tmp_path):
        proj, _ = self._make(tmp_path)
        stats = proj.stats()
        for key in ("path", "tasks", "tasksOpen", "tasksDone", "blocks", "blocksToday",
                    "inbox", "plugins", "dataSchemaVersion", "today"):
            assert key in stats

    def test_load_backfills_schema_version(self, tmp_path):
        """回归：load 只 normalize 不 migrate 时 stats 会给出 None。"""
        proj, _ = self._make(tmp_path)
        assert proj.stats()["dataSchemaVersion"] == model.SCHEMA_VERSION

    def test_load_refuses_newer_schema_as_project_error(self, tmp_path):
        path = write_json(tmp_path / "data.json", {"tasks": [], "dataSchemaVersion": 7})
        with pytest.raises(ProjectError) as err:
            Project(str(path), verify=False).stats()
        assert "数据来自更新版本" in str(err.value)

    def test_edit_writes_atomically_with_schema(self, tmp_path):
        proj, path = self._make(tmp_path)
        with proj.edit("加任务") as doc:
            doc["tasks"].append({"id": "t_1", "title": "写周报", "quad": 2, "done": False, "estMin": 45})
        saved = json.loads(path.read_text(encoding="utf-8"))
        assert saved["dataSchemaVersion"] == model.SCHEMA_VERSION
        assert saved["tasks"][0]["title"] == "写周报"

    def test_undo_and_redo_round_trip(self, tmp_path):
        proj, path = self._make(tmp_path)
        with proj.edit("加任务") as doc:
            doc["tasks"].append({"id": "t_1", "title": "甲", "quad": 1, "done": False, "estMin": 30})
        assert proj.undo() == "加任务"
        assert json.loads(path.read_text(encoding="utf-8"))["tasks"] == []
        assert proj.redo() == "加任务"
        assert len(json.loads(path.read_text(encoding="utf-8"))["tasks"]) == 1

    def test_undo_on_empty_stack_raises(self, tmp_path):
        proj, _ = self._make(tmp_path)
        with pytest.raises(ProjectError) as err:
            proj.undo()
        assert "没有可撤销的操作" in str(err.value)

    def test_redo_on_empty_stack_raises(self, tmp_path):
        proj, _ = self._make(tmp_path)
        with pytest.raises(ProjectError) as err:
            proj.redo()
        assert "没有可重做的操作" in str(err.value)

    def test_history_reports_depth_and_session_file(self, tmp_path):
        proj, _ = self._make(tmp_path)
        with proj.edit("一次") as doc:
            doc["tasks"].append({"id": "t_1", "title": "甲", "quad": 1, "done": False, "estMin": 30})
        history = proj.history()
        assert history["undoDepth"] == 1 and history["redoDepth"] == 0
        assert history["undoLabels"] == ["一次"]
        assert history["sessionFile"].endswith(session_mod.SESSION_FILE)

    def test_ensure_writable_blocks_when_app_running(self, tmp_path, monkeypatch):
        proj, _ = self._make(tmp_path)
        monkeypatch.setattr(project_mod.backend, "running_instances", lambda: 2)
        with pytest.raises(ProjectError) as err:
            proj.ensure_writable()
        assert "正在运行" in str(err.value)
