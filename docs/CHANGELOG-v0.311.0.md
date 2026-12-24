# v0.311.0 · 命令行查询修掉四处「不报错但结果是错的」

## 起因

v0.310.0 的 CLI 只跑过正常路径。用 `/ds-verify-loop` 补测异常路径（损坏数据、空数据、
拼错参数、非 UTF-8 参数）之后，翻出四处**不报错、但结果不对**的地方 —— 这类比崩溃更麻烦，
因为脚本会拿着错结果继续跑。

## 改了什么

### 1. 拼错的参数不再静默弹出窗口

- 旧：`UTime.exe --versoin` → `parse` 认不出来 → `dispatch` 返回 `None` → **启动主窗口**，
  退出码 0，脚本还以为命令成功了。自动化里最难查的就是这种。
- 新：以 `-` 开头的未知项一律报错：

  ```
  错误: 未知参数：--versoin
  用 U-Time.exe --help 查看可用命令。
  ```

  退出码 1，**不建窗口**。
- 裸参数（不以 `-` 开头，例如 `UTime.exe D:\a.txt`）仍然交给 GUI —— 将来做文件关联要用。

> 这条**推翻了 v0.310.0 的设计口径**。当时写的是「未知参数不报错，避免以后加新启动参数时
> 旧逻辑识别不了变哑」。那个理由站不住：静默开窗对用户是立即的干扰，而"以后加参数"
> 只要同步往 `parse` 的白名单里加一行就行。

### 2. `settings` 不是对象时不再打印 `null` 并返回 0

- 旧：数据里写成 `{"settings": null}` 时，`as_object_mut()` 返回 `None`，整段脱敏被跳过，
  原样打印 `null`、退出码 0。脚本无从区分「就是没有设置」和「文件读坏了」。
- 新：先断言 `settings.is_object()`，否则报错并说明实际类型（null / 数组 / 字符串 / 布尔 / 数字）。

### 3. 数据文件解析失败的错误带上路径

- 旧：`数据文件损坏: expected ident at line 1 column 13` —— 不知道是哪个文件。
- 新：尾部附 `（C:\Users\…\AppData\Roaming\com.yile.letime\data.json）`。

### 4. 非 UTF-8 命令行参数不再 panic

- 旧：`std::env::args()` 遇到非 UTF-8 直接 panic，从某些 shell / 批处理传中文路径就会踩到，
  崩在一个谁也看不懂的位置。
- 新：`args_os()` + `to_string_lossy()`，非法字节按替换字符处理，不中断。

### 5. `civil_from_days` 加括号 + 补 1970 年前的回归

```rust
// 旧：读起来像除法只作用于 else 分支
let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
// 新：
let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
```

实测 Rust 的表达式语义本来就对（`-719469` → `0000-02-29`，与 JS `Date` 一致），
加括号只为防"顺手改错"，并补三组负数天断言把这个行为钉住。

### 6. 托盘开关缺失时按应用默认值处理

- 旧：数据里没有 `settings.trayEnabled`（新用户从没动过这个开关）时，`as_bool()` 返回 `None`，
  `--status` 显示「托盘 未知」；而 `lib.rs` 的 `tray_enabled()` 是用 `true` 兜底的 ——
  界面上托盘明明开着，命令行却说不知道。
- 新：键缺失一律按 `true`（与 `tray_enabled(app, "/settings/trayEnabled", true)` 对齐）。
  只有整个数据文件读不出来时才显示「未知」。

### 7. `--info` 在数据损坏时给出原因

- 旧：只打一行「内容 数据文件无法解析」，要知道错在第几行还得再跑一次 `--tasks`。
- 新：括号里直接给原因（路径上一行已经打印过，不再重复）；`--json` 新增 `dataReadError` 字段。

## 验证

- `cargo test --release --lib cli`：**6 passed / 0 failed**，含新增的
  `unknown_flag_is_reported_instead_of_opening_the_gui` 与三组负数天断言。
- `scripts/test-cli.mjs` 新增两组静态守卫：未知参数必须报错、`settings` 必须断言是对象；
  「读参数」那条从 `std::env::args()` 升级为 `args_os()` + `to_string_lossy`。
- 端到端（沙箱 `APPDATA`，不碰真实数据）实测：

  | 命令 | 结果 |
  |---|---|
  | `--version` | `0.311.0`，退出码 0 |
  | `--status` | 托盘「开启」，退出码 0 |
  | `--tasks` | 共 10 条，退出码 0 |
  | `--versoin` | **退出码 1 + 「未知参数」，进程秒退、不建窗口** |
  | `--versoin --tasks` | 命令优先，正常输出 10 条（笔误不废掉正经命令） |
  | `settings: null` 下 `--settings` | 退出码 1「settings 不是对象（实际是 null）」 |
  | 坏 JSON 下 `--tasks` | 退出码 1，错误尾部带完整 `data.json` 路径 |
  | 坏 JSON 下 `--info` | 退出码 0，摘要行给出解析原因 |

## 影响哪端

只有命令行。GUI、数据格式、插件接口、Android 全部不变。

## 数据迁移

无。
