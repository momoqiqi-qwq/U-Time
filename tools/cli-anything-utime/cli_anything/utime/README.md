# cli_anything.utime

U-Time（时间管理软件）的 agent-native 命令行。数据源是应用自己的 \`data.json\`
整份快照，真实后端是 \`UTime.exe\` 的只读命令行（\`--info / --tasks / --settings\`）。

## 为什么写操作要求先退出应用

前端把整份快照放在内存里，改动后 350ms 防抖整份写盘（\`src/persistence.js\`）。
应用运行期间 CLI 写盘会被它下一次保存整份覆盖 —— 和 \`src-tauri/src/lan.rs:17\`
那句「Rust 侧不碰 data.json」是同一个坑。所以所有写命令先探进程，有就拒绝。

## 命令组

| 组 | 命令 |
|---|---|
| 诊断 | \`info\` \`status\` \`doctor\` |
| 任务 | \`task list/show/add/done/undone/edit/rm/search/schedule\` |
| 时间块 | \`block list/add/rm/edit\` |
| 日视图 | \`day\` |
| 导出 | \`export sync/backup/tasks-csv/blocks-csv/ics\` |
| 导入 | \`import tasks-csv/snapshot\` |
| 备份 | \`backup list/restore\` |
| 撤销 | \`history\` \`undo\` \`redo\` |

不带子命令进 REPL。每条命令都支持 \`--json\`。

## 环境变量

| 变量 | 作用 |
|---|---|
| \`UTIME_DATA_DIR\` | 覆盖数据目录 |
| \`UTIME_EXE\` | 指定 UTime.exe 路径 |
| \`UTIME_NO_VERIFY\` | 写后跳过后端复核 |
