# TEST.md · cli-anything-utime 测试记录

被测对象：`tools/cli-anything-utime/`（PEP 420 命名空间包 `cli_anything.utime`）。
真实后端：`UTime.exe`（U-Time 桌面端自带 CLI，`--info/--tasks/--settings/--version`，`--json` 正交）。

## Part 1 · 测试计划（写测试代码之前先定清单）

### 分层

| 层 | 文件 | 依赖 | 说明 |
|---|---|---|---|
| 单元 | `tests/test_core.py` | 无外部依赖，全部合成数据 | 纯函数语义、原子写、导出格式、拼音打分 |
| E2E | `tests/test_full_e2e.py` | 必须装 `UTime.exe` | 真实后端对账 + 临时数据目录上的完整读写链路 + CLI 子进程 |

### 单元测试计划（`test_core.py`）

| 模块 | 覆盖函数 | 边界情况 | 计划条数 |
|---|---|---|---|
| `core/model.py` 日期 | `uid` `parse_date` `add_days` `mm_of` `hhmm_of` `dur_label` `valid_time` `weekday_cn` | 英文/中文别名、相对天数、越界分钟回绕、非法时间串 | 9 |
| `core/model.py` 归一与迁移 | `normalize_state` `migrate_state` `validate_state` | 缺 `dataSchemaVersion`、`dataSchemaVersion: 9`、`true` 当版本号、`background` 废弃键 | 6 |
| `core/model.py` 偏好 | `task_preferences` | 时长夹 15..1440、非法 `HH:MM` 回落默认、非法分类回落 | 4 |
| `core/model.py` 工厂 | `new_task` `new_block` | patch 里 `None` 不覆盖、默认值集合 | 4 |
| `core/model.py` 排序 | `compare_tasks` `sort_tasks` `blocks_of` | done 优先、order 缺省、due 缺省、同日时间排序 | 5 |
| `core/model.py` 解析标识 | `resolve_task` `resolve_block` | id 命中、唯一同名、重名报错、包含命中、找不到 | 6 |
| `core/model.py` 排程 | `find_free_slot` `overlaps` `place_task` `pool_of` | 起点默认 `autoScheduleStart`、跳过占用、无空档、同任务同日替换、占用冲突 | 8 |
| `core/datastore.py` | `data_dir` `data_path` `load` `save` `create_backup` `restore_backup` `_FileLock` | 环境变量覆盖、文件缺失/坏 JSON/顶层非对象、`cli-backups` 落点、`.tmp` 不留、锁文件清理 | 9 |
| `core/session.py` | `Session` `_locked_save_json` | 撤销/重做栈、50 层上限、push 清空 redo、clear 删文件、落盘可读回 | 5 |
| `core/export.py` | `tasks_csv` `blocks_csv` `import_tasks_csv` `to_ics` `parse_snapshot` | BOM/CRLF、引号转义、中文列名别名、done 真值、VEVENT/VTODO 计数、三格式识别、垃圾输入 | 10 |
| `core/search.py` | `normalize` `segments` `pinyin_initials` `is_subsequence` `score_entry` `search` `task_entries` | 打分档位（1000/800/780/740/600/350/250）、负例 -1、limit、词段不跨段拼接 | 10 |
| `core/project.py` | `Project.stats/edit/undo/redo/history/ensure_writable` | schema 补迁移（回归）、空栈报错、应用运行中禁止写 | 7 |

单元测试合计：**83 条**。

### E2E 计划（`test_full_e2e.py`）

| 场景 | 模拟什么 | 操作链 | 验证 |
|---|---|---|---|
| R1 后端只读对账 | agent 先看真机数据 | `UTime.exe --info/--tasks/--settings --json` × `datastore.load` | 任务数、时间块数、`dataSchemaVersion`、`settings` 键集合三方一致 |
| R2 版本与安装 | 环境自检 | `backend.find_exe/version` | 版本号是三段式、路径存在 |
| W1 新增任务并排程 | agent 建任务再落时间块 | `Project.edit` 两次 → 落盘 | 文件里任务 1 条、块 1 条、`cat` 与 `start` 正确、`dataSchemaVersion`=1 |
| W2 撤销/重做 | agent 试错回收 | `edit` → `undo()` → `redo()` | 每步文件内容与任务数正确、`history()` 深度对 |
| W3 导出四格式 | 交付给 GUI/日历 | `sync`/`backup`/`tasks-csv`/`blocks-csv`/`ics` 落盘 | 文件存在且 size>0、JSON 能被 `parse_snapshot` 读回、CSV 带 BOM 与表头、ICS 首行 `BEGIN:VCALENDAR` |
| W4 导入往返 | 备份恢复 | `tasks_csv` → `import_tasks_csv` → `edit` 追加 | 标题/象限/时长/标签逐字段一致 |
| C1 CLI 子进程 | agent 真实调用 | `python -m cli_anything.utime info --json --data <tmp>`、`task list --json`、`--version` | 退出码 0、stdout 是合法 JSON、任意 cwd 可跑 |
| C2 失败要响 | 后端缺失诊断 | `UTIME_EXE` 指向不存在路径 → `backend.find_exe()` | 抛 `BackendMissing` 且带安装说明，不静默返回空 |

E2E 合计：**8 条**。硬约束：真后端必须在，缺了算失败不算跳过；写路径只在 `tmp_path` 副本上做，绝不碰真实 `data.json`。

### 真实工作流场景

| 名称 | 操作链 | Verified |
|---|---|---|
| 早八点建任务并自动排程 | `task add` → `task schedule today` | 待补 |
| 一日回顾 | `day --date <今天>` → `task list --all` | 待补 |
| 备份交给 GUI | `export backup` → 人工用 U-Time「导入备份」 | 待补（需人工） |


## Part 2 · 实测输出

### 实测（2026-12-06 11:59，python 3.12.14，UTime.exe 0.313.0）

```
============================= test session starts =============================
platform win32 -- Python 3.12.14, pytest-9.2.0, pluggy-1.7.0 -- C:\Users\yile\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe
rootdir: E:\E-Develop-Project\时间管理软件\tools\cli-anything-utime
collecting ... collected 95 items

tests/test_core.py::TestModelDates::test_uid_prefix_and_uniqueness PASSED [  1%]
tests/test_core.py::TestModelDates::test_parse_date_today_aliases[] PASSED [  2%]
tests/test_core.py::TestModelDates::test_parse_date_today_aliases[today] PASSED [  3%]
tests/test_core.py::TestModelDates::test_parse_date_today_aliases[\u4eca\u5929] PASSED [  4%]
tests/test_core.py::TestModelDates::test_parse_date_today_aliases[TODAY] PASSED [  5%]
tests/test_core.py::TestModelDates::test_parse_date_relative_and_iso PASSED [  6%]
tests/test_core.py::TestModelDates::test_parse_date_rejects_garbage PASSED [  7%]
tests/test_core.py::TestModelDates::test_add_days_returns_iso_string PASSED [  8%]
tests/test_core.py::TestModelDates::test_minute_helpers_roundtrip_and_wrap PASSED [  9%]
tests/test_core.py::TestModelDates::test_dur_label_reads_naturally PASSED [ 10%]
tests/test_core.py::TestModelDates::test_valid_time PASSED               [ 11%]
tests/test_core.py::TestModelDates::test_weekday_cn_matches_calendar PASSED [ 12%]
tests/test_core.py::TestModelMigration::test_normalize_coerces_wrong_types PASSED [ 13%]
tests/test_core.py::TestModelMigration::test_normalize_drops_legacy_background PASSED [ 14%]
tests/test_core.py::TestModelMigration::test_migrate_fills_schema_version PASSED [ 15%]
tests/test_core.py::TestModelMigration::test_migrate_rejects_newer_document PASSED [ 16%]
tests/test_core.py::TestModelMigration::test_migrate_treats_bool_as_zero PASSED [ 17%]
tests/test_core.py::TestModelMigration::test_validate_rejects_broken_shapes PASSED [ 18%]
tests/test_core.py::TestModelPreferences::test_defaults_without_settings PASSED [ 20%]
tests/test_core.py::TestModelPreferences::test_duration_is_clamped PASSED [ 21%]
tests/test_core.py::TestModelPreferences::test_invalid_time_falls_back_to_default PASSED [ 22%]
tests/test_core.py::TestModelPreferences::test_invalid_category_falls_back PASSED [ 23%]
tests/test_core.py::TestModelFactories::test_new_task_defaults PASSED    [ 24%]
tests/test_core.py::TestModelFactories::test_new_task_patch_and_none_skip PASSED [ 25%]
tests/test_core.py::TestModelFactories::test_new_block_defaults_and_none_skip PASSED [ 26%]
tests/test_core.py::TestModelOrdering::test_done_order_and_due PASSED    [ 27%]
tests/test_core.py::TestModelOrdering::test_sort_tasks_total_order PASSED [ 28%]
tests/test_core.py::TestModelOrdering::test_blocks_of_filters_and_sorts PASSED [ 29%]
tests/test_core.py::TestModelResolve::test_resolve_by_id_and_title PASSED [ 30%]
tests/test_core.py::TestModelResolve::test_resolve_ambiguous_and_contains PASSED [ 31%]
tests/test_core.py::TestModelResolve::test_resolve_missing_raises PASSED [ 32%]
tests/test_core.py::TestModelResolve::test_resolve_block_errors PASSED   [ 33%]
tests/test_core.py::TestModelSchedule::test_free_slot_defaults_and_skips_busy PASSED [ 34%]
tests/test_core.py::TestModelSchedule::test_free_slot_reports_full_day PASSED [ 35%]
tests/test_core.py::TestModelSchedule::test_overlaps_detects_conflict_and_ignores_task PASSED [ 36%]
tests/test_core.py::TestModelSchedule::test_place_task_min_duration_and_fields PASSED [ 37%]
tests/test_core.py::TestModelSchedule::test_place_task_replaces_same_task_same_day PASSED [ 38%]
tests/test_core.py::TestModelSchedule::test_place_task_slides_past_busy_slot PASSED [ 40%]
tests/test_core.py::TestModelSchedule::test_pool_excludes_done_and_scheduled PASSED [ 41%]
tests/test_core.py::TestDatastore::test_data_dir_honours_env_override PASSED [ 42%]
tests/test_core.py::TestDatastore::test_data_path_explicit_and_default PASSED [ 43%]
tests/test_core.py::TestDatastore::test_load_reports_missing_file PASSED [ 44%]
tests/test_core.py::TestDatastore::test_load_reports_corrupt_json PASSED [ 45%]
tests/test_core.py::TestDatastore::test_load_rejects_non_object_top_level PASSED [ 46%]
tests/test_core.py::TestDatastore::test_save_is_atomic_and_cleans_tmp_and_lock PASSED [ 47%]
tests/test_core.py::TestDatastore::test_save_creates_backup_entry PASSED [ 48%]
tests/test_core.py::TestDatastore::test_save_refuses_non_object_snapshot PASSED [ 49%]
tests/test_core.py::TestDatastore::test_restore_backup_round_trip PASSED [ 50%]
tests/test_core.py::TestDatastore::test_restore_unknown_backup_raises PASSED [ 51%]
tests/test_core.py::TestSession::test_push_and_pop_undo PASSED           [ 52%]
tests/test_core.py::TestSession::test_undo_stack_caps_at_max PASSED      [ 53%]
tests/test_core.py::TestSession::test_push_clears_redo PASSED            [ 54%]
tests/test_core.py::TestSession::test_state_survives_reopen PASSED       [ 55%]
tests/test_core.py::TestSession::test_clear_removes_session_file PASSED  [ 56%]
tests/test_core.py::TestSession::test_locked_save_json_roundtrip PASSED  [ 57%]
tests/test_core.py::TestExport::test_tasks_csv_bom_header_crlf PASSED    [ 58%]
tests/test_core.py::TestExport::test_tasks_csv_quotes_dangerous_cells PASSED [ 60%]
tests/test_core.py::TestExport::test_blocks_csv_filters_by_day PASSED    [ 61%]
tests/test_core.py::TestExport::test_import_tasks_csv_accepts_chinese_headers PASSED [ 62%]
tests/test_core.py::TestExport::test_import_tasks_csv_clamps_and_skips_blank_rows PASSED [ 63%]
tests/test_core.py::TestExport::test_to_ics_emits_events_and_todos PASSED [ 64%]
tests/test_core.py::TestExport::test_parse_snapshot_recognises_three_shapes PASSED [ 65%]
tests/test_core.py::TestExport::test_parse_snapshot_rejects_garbage PASSED [ 66%]
tests/test_core.py::TestExport::test_snapshot_shapes_carry_expected_keys PASSED [ 67%]
tests/test_core.py::TestExport::test_write_text_and_json_create_parents PASSED [ 68%]
tests/test_core.py::TestSearch::test_normalize PASSED                    [ 69%]
tests/test_core.py::TestSearch::test_segments PASSED                     [ 70%]
tests/test_core.py::TestSearch::test_pinyin_initials PASSED              [ 71%]
tests/test_core.py::TestSearch::test_is_subsequence PASSED               [ 72%]
tests/test_core.py::TestSearch::test_score_exact_prefix_abbr PASSED      [ 73%]
tests/test_core.py::TestSearch::test_score_contains_sub_keyword PASSED   [ 74%]
tests/test_core.py::TestSearch::test_score_negative_and_empty_query PASSED [ 75%]
tests/test_core.py::TestSearch::test_search_sorts_and_limits PASSED      [ 76%]
tests/test_core.py::TestSearch::test_task_entries_expose_tags_and_project PASSED [ 77%]
tests/test_core.py::TestProject::test_stats_exposes_expected_keys PASSED [ 78%]
tests/test_core.py::TestProject::test_load_backfills_schema_version PASSED [ 80%]
tests/test_core.py::TestProject::test_load_refuses_newer_schema_as_project_error PASSED [ 81%]
tests/test_core.py::TestProject::test_edit_writes_atomically_with_schema PASSED [ 82%]
tests/test_core.py::TestProject::test_undo_and_redo_round_trip PASSED    [ 83%]
tests/test_core.py::TestProject::test_undo_on_empty_stack_raises PASSED  [ 84%]
tests/test_core.py::TestProject::test_redo_on_empty_stack_raises PASSED  [ 85%]
tests/test_core.py::TestProject::test_history_reports_depth_and_session_file PASSED [ 86%]
tests/test_core.py::TestProject::test_ensure_writable_blocks_when_app_running PASSED [ 87%]
tests/test_full_e2e.py::TestRealBackend::test_binary_is_installed_and_versioned PASSED [ 88%]
tests/test_full_e2e.py::TestRealBackend::test_info_matches_local_datastore PASSED [ 89%]
tests/test_full_e2e.py::TestRealBackend::test_settings_match_datastore_keys PASSED [ 90%]
tests/test_full_e2e.py::TestWritePath::test_add_task_and_schedule_persists PASSED [ 91%]
tests/test_full_e2e.py::TestWritePath::test_undo_and_redo_restore_file_contents PASSED [ 92%]
tests/test_full_e2e.py::TestWritePath::test_exports_produce_valid_files PASSED [ 93%]
tests/test_full_e2e.py::TestWritePath::test_csv_import_round_trip PASSED [ 94%]
tests/test_full_e2e.py::TestWritePath::test_cli_imports_csv_into_temp_copy PASSED [ 95%]
tests/test_full_e2e.py::TestCliSubprocess::test_version_and_help PASSED  [ 96%]
tests/test_full_e2e.py::TestCliSubprocess::test_json_contract_on_temp_data PASSED [ 97%]
tests/test_full_e2e.py::TestCliSubprocess::test_cli_write_path_adds_task PASSED [ 98%]
tests/test_full_e2e.py::TestCliSubprocess::test_missing_data_file_fails_loudly PASSED [100%]

============================= 95 passed in 23.13s =============================
```

pytest 全量退出码：0
