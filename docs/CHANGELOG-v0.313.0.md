# v0.313.0 · 警大门户登录失败 2 次后可手动进入离线缓存

## 改了什么

`public/plugins/cppu-notify/main.js` 的登录卡片新增「离线缓存」按钮。

- 新增模块级计数器 `loginFailCount`：`doLogin` 失败分支累加，登录成功归零。
- `paintLogin()` 内新增 `ensureOfflineCacheButton()`：当 `loginFailCount >= 2` 时，在「登 录」按钮（`[data-go]`）**之前**插入一个 `[data-offline-cache]` 按钮，文案「离线缓存：查看上次同步的内容」。
- 点击后调用既有的 `showNoticeCache(el, ...)`：读 `noticeCache`（要求 `cache.username === state.username`）→ 写 `state.error` 提示条 → `buildMain(el)` 渲染缓存界面。缓存不存在时按钮恢复可点并提示「本机没有可用的离线缓存，请先联网成功登录一次。」

## 为什么需要这个按钮

`doLogin` 的 catch 里已有一条自动回退：

```js
if (username === state.username && (opts.onFailure ? opts.onFailure() : !opts.onDone && await showNoticeCache(el, loginErrorText(e2)))) return;
```

六个子视图（教务 / 一卡通 / 邮箱 / 获奖等）的登录卡带 `opts.onDone`，`!opts.onDone` 为 false，所以它们登录失败时**不会**自动进缓存界面 —— 正是这个缺口需要手动按钮补上。

## 影响哪端

桌面端 + Android 共用同一份插件代码（`public/plugins/` 打进 dist），无平台差异。

## 数据迁移

无。计数器只在内存中，重启插件归零；`noticeCache` 结构与读写逻辑未改动。
