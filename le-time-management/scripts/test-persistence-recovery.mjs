import assert from "node:assert/strict";
import { createPersistence } from "../src/persistence.js";
import { api } from "../src/api.js";
import * as S from "../src/store.js";

const memory = new Map();
globalThis.localStorage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
memory.set("tidebalance-data", JSON.stringify({ tasks: [{ id: "legacy" }], blocks: [] }));
await S.initStore({});
assert.equal(S.getState().tasks[0].id, "legacy");
await S.saveNow();
assert.ok(memory.has("letime-data"));
assert.ok(memory.has("tidebalance-data"), "旧数据保留");
memory.set("letime-data", "broken");
await assert.rejects(S.initStore({ tasks: [], blocks: [] }));
assert.equal(S.getState(), null);
await assert.rejects(S.saveNow(), /禁止保存/);
assert.equal(memory.get("letime-data"), "broken", "读取失败不能覆盖原始内容");
memory.set("letime-data", "null");
await assert.rejects(S.initStore({}), /为空或损坏/);
memory.set("letime-data", JSON.stringify({ tasks: [], blocks: [], dataSchemaVersion: 99 }));
await assert.rejects(S.initStore({}), /更新版本/);
await assert.rejects(S.saveNow(), /禁止保存/);
memory.set("letime-data", JSON.stringify({ tasks: "bad", blocks: [] }));
await assert.rejects(S.initStore({}), /格式损坏/);
await api.recoverData({ tasks: [{ id: "restored" }], blocks: [] });
assert.ok([...memory.entries()].some(([key, value]) => key.startsWith("letime-data:recovery:") && value.includes('"bad"')));
await S.initStore({});
assert.equal(S.getState().tasks[0].id, "restored");

let current = { title: "first" }, release, fail = true;
const writes = [], phases = [];
const p = createPersistence({ snapshot: () => current, write: async data => {
  writes.push(data);
  if (fail) throw new Error("disk full");
  await new Promise(resolve => { release = resolve; });
}, delay: 10000 });
p.subscribe(s => phases.push(s.phase));
p.schedule(); await assert.rejects(p.flush(), /disk full/);
assert.equal(p.getStatus().phase, "error");
fail = false;
const pending = p.flush();
while (!release) await new Promise(resolve => setTimeout(resolve, 0));
current.title = "changed during write"; p.schedule();
assert.equal(writes.at(-1).title, "first", "写入中的快照不能被后续变更污染");
release(); await pending;
assert.equal(p.getStatus().phase, "pending", "旧快照回执不能把新变更标成已保存");
release = null;
const latest = p.flush();
while (!release) await new Promise(resolve => setTimeout(resolve, 0));
release(); await latest;
assert.equal(p.getStatus().phase, "saved");
assert.equal(writes.at(-1).title, "changed during write");
assert.ok(phases.includes("error") && phases.includes("saving"));

// 模拟磁盘忙时多次主动保存：写入中的快照保持隔离，后面的请求共享最新一笔。
const started = Promise.withResolvers(), slow = Promise.withResolvers();
const versions = [];
let version = 1;
const serial = createPersistence({
  snapshot: () => ({ version }),
  write: async data => {
    versions.push(data.version);
    if (data.version === 1) { started.resolve(); await slow.promise; }
  },
});
const first = serial.flush();
await started.promise;
const waiting = [];
for (let i = 2; i <= 20; i++) {
  version = i;
  waiting.push(serial.flush());
}
assert.deepEqual(versions, [1]);
slow.resolve();
await Promise.all([first, ...waiting]);
assert.deepEqual(versions, [1, 20], "排队保存只写最后的状态");
assert.equal(serial.getStatus().phase, "saved");
version = 21;
await serial.flush();
assert.deepEqual(versions, [1, 20, 21], "没有 schedule 的主动保存仍生效");
const stale = serial.flush();
serial.reset();
version = 22;
await assert.rejects(stale, /取消/);
assert.equal(serial.getStatus().phase, "saved", "旧请求不能污染重载后的保存状态");
assert.deepEqual(versions, [1, 20, 21], "旧请求不能写入重载后的数据");
const broken = createPersistence({ snapshot: () => ({}), write: () => { throw Error("offline"); } });
const results = await Promise.allSettled([broken.flush(), broken.flush()]);
assert.ok(results.every(r => r.status === "rejected" && r.reason.message === "offline"), "共用回执不吞掉写入失败");
console.log("PASS: 读取失败保护、旧键迁移、原始副本、保存失败重试、串行快照与回执状态");
