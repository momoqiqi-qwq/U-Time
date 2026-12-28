// 用隔离页面加载 Vite 模块，避免用户数据、网络请求和后台提醒影响前后对照。
// 与 audit-mobile-layout.mjs 一样，从 PLAYWRIGHT_PACKAGE_ROOT 读取独立安装的 Playwright。
import { createRequire } from "node:module";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_ROOT
  ? join(resolve(process.env.PLAYWRIGHT_PACKAGE_ROOT), "package.json") : import.meta.url);
const { chromium } = require("playwright");
const base = process.env.UTIME_URL || "http://127.0.0.1:5179/";
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  const url = new URL("/__interaction_bench", base).href;
  await page.route(url, route => route.fulfill({ contentType: "text/html",
    body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/src/styles.css"><main></main>' }));
  await page.goto(url);
  const metrics = await page.evaluate(async () => {
    const { S, renderQuadrant, renderTimeblock, renderTimeView, initCommandPalette } =
      await import("/scripts/browser/interaction-entry.js");
    const host = document.querySelector("main");
    const tasks = Array.from({ length: 1200 }, (_, i) => ({
      id: "t" + i, title: "数学建模任务 " + i, note: "检查模型参数", quad: i % 4 + 1,
      done: i % 5 === 0, project: "实验 " + i % 9, estMin: 30, tags: ["学习"],
      attachments: i % 100 === 0 ? [{ data: "a".repeat(65536) }] : [],
    }));
    const date = "2026-04-15";
    const blocks = Array.from({ length: 8000 }, (_, i) => ({
      id: "b" + i, title: "工作排程 " + i, taskId: "t" + i % tasks.length,
      date: S.addDays(date, (i * 311) % 1000 - 500), start: S.hhmmOf(480 + 60 * Math.floor(i / 1000)),
      durMin: 30, cat: "work",
    }));
    await S.initStore({ tasks, blocks, settings: { lastDate: date } });
    if (!S.getState()) throw Error("store init failed");
    const samples = {};
    // 只测同步 JavaScript + DOM 更新；不把渲染合成、动画或落盘算入。
    function measure(name, fn, count = 15) {
      for (let i = 0; i < 3; i++) fn(i);
      const times = [];
      for (let i = 0; i < count; i++) {
        const start = performance.now();
        fn(i);
        times.push(performance.now() - start);
      }
      samples[name] = +times.sort((a, b) => a - b)[Math.floor(count / 2)].toFixed(2);
    }
    const unmount = () => { host._unsub?.(); host.replaceChildren(); };
    renderQuadrant(host);
    if (host.querySelectorAll(".tkc").length !== tasks.length) throw Error("任务数量不一致");
    measure("toggleTask", () => S.toggleTask("t17"));
    measure("unrelatedRefresh", () => S.touch());
    unmount();
    renderTimeblock(host);
    const first = host.querySelector(".ptask");
    const block = id => host.querySelector(`[data-block="${id}"]`);
    const neighbor = block("b1500");
    measure("editSchedule", i => S.updateBlock("b500", { durMin: i % 2 ? 45 : 30 }));
    const poolReused = !!first && first === host.querySelector(".ptask");
    if (!poolReused || !neighbor || neighbor !== block("b1500")) throw Error("不相关的卡片被重建");
    const assertAligned = (id, time) => {
      const hour = [...host.querySelectorAll(".hour-row")].find(row => row.textContent === time);
      if (!hour || !block(id) || Math.abs(hour.getBoundingClientRect().top - block(id).getBoundingClientRect().top) > 1)
        throw Error("时间块未对齐小时行：" + time);
    };
    assertAligned("b500", "08:00");
    const before = block("b500").getBoundingClientRect().height;
    S.updateBlock("b500", { durMin: 45 });
    if (block("b500").getBoundingClientRect().height <= before) throw Error("时长变化未刷新高度");
    S.updateBlock("b500", { start: "03:00" });
    assertAligned("b500", "03:00");
    assertAligned("b1500", "09:00");
    host.querySelector(".tv-zoom-btn").click();
    assertAligned("b1500", "09:00");
    host.querySelector(".tv-zoom-default").click();
    S.updateBlock("b500", { date: S.addDays(date, 1) });
    if (block("b500") || !host.querySelector(".tomorrow").textContent.includes("工作排程 500"))
      throw Error("跨日移动未同步明天预告");
    assertAligned("b1500", "09:00");
    S.updateBlock("b500", { date, start: "08:00", durMin: 30 });
    const oldPool = host.querySelector(".ptask"), oldBlock = block("b500");
    S.replaceAll(S.getState());
    if (oldPool === host.querySelector(".ptask") || oldBlock === block("b500")) throw Error("恢复后事件仍绑定旧对象");
    unmount();
    for (const mode of ["wakeup", "gantt", "cards"]) {
      measure(mode, () => renderTimeView(host, mode, date));
      if (!host.querySelector(".tv-panel")) throw Error("视图为空：" + mode);
    }
    host.replaceChildren();
    initCommandPalette();
    window.dispatchEvent(new CustomEvent("tide:command-palette"));
    const input = document.querySelector(".cmd-input");
    const type = q => { input.value = q; input.dispatchEvent(new Event("input")); };
    const start = performance.now();
    type("数");
    const firstInputMs = +(performance.now() - start).toFixed(2);
    measure("paletteInput", i => type(["数", "数学", "sx", "sxj", "sxjm", "工作", "排程 1"][i % 7]), 21);
    const key = (key, isComposing = false) => input.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing }));
    type("数");
    const row = document.querySelector(".cmd-row");
    key("ArrowDown");
    if (!row || row.matches(".on")) throw Error("未能选择下一项");
    type("数学");
    if (document.querySelector(".cmd-row.on") !== document.querySelector(".cmd-row")) throw Error("输入后未重置选中行");
    const taskTitle = [...document.querySelectorAll(".cmd-main b")].find(n => n.textContent.startsWith("数学建模任务 "));
    type("数学建模");
    if (!taskTitle?.isConnected) throw Error("相同任务的搜索结果内容被重建");
    if ([...document.querySelectorAll(".cmd-main b")].some(n => n.textContent === "数学建模任务 1199"))
      throw Error("测试条目应在前 30 条之外");
    type("数学建模任务 1199");
    if (document.querySelector(".cmd-main b")?.textContent !== "数学建模任务 1199") throw Error("搜索排序错误");
    key("Enter", true);
    if (!document.querySelector(".cmd-row.on")) throw Error("输入法选词误触发命令");
    S.updateTask("t1199", { title: "英语口语" });
    if (document.querySelector(".cmd-row") || !document.querySelector(".cmd-empty")) throw Error("任务改名后仍匹配旧标题");
    type("数学建模任务 11999");
    const empty = document.querySelectorAll(".cmd-empty");
    if (empty.length !== 1 || !empty[0].textContent.includes("11999")) throw Error("空结果提示重复或未更新");
    type("yyky");
    if (document.querySelector(".cmd-empty") || document.querySelector(".cmd-main b")?.textContent !== "英语口语")
      throw Error("拼音搜索未刷新");
    type("");
    if (document.querySelector(".cmd-main b")?.textContent !== "快速捕获") throw Error("清空后未恢复命令");
    type("工作排程 501");
    key("Enter");
    if (S.getState().settings.lastDate !== blocks[501].date) throw Error("未打开选中排程");
    await S.saveNow();
    return { tasks: tasks.length, blocks: blocks.length, medianMs: samples, firstInputMs, poolReused };
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify(metrics));
} finally {
  await browser.close();
}
