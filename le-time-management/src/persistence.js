// 串行提交 JSON 快照；状态通知独立于业务刷新，保存回执不会触发自动化。
export function createPersistence({ write, snapshot, delay = 350 }) {
  let timer = null, chain = Promise.resolve(), revision = 0;
  let queued = null, generation = 0;
  let status = { phase: "saved", error: "", savedAt: null };
  const listeners = new Set();
  const publish = (next) => {
    status = { ...status, ...next };
    for (const fn of listeners) { try { fn({ ...status }); } catch (e) { console.error(e); } }
  };
  function flush() {
    clearTimeout(timer); timer = null;
    // 等待上一笔写完时，后续请求共享尚未拍摄的快照和回执。一旦拍过，
    // 再调用 flush 必须另排一笔（直接改设置后 saveNow 不一定经过 schedule）。
    if (queued) return queued;
    const epoch = generation;
    const run = chain.catch(() => {}).then(async () => {
      if (generation !== epoch) throw new Error("数据已重新加载，旧保存请求已取消");
      queued = null;
      clearTimeout(timer); timer = null;
      const current = snapshot();
      if (!current) throw new Error("数据尚未成功读取，已禁止保存以保护原文件");
      const target = revision;
      const data = structuredClone(current);
      publish({ phase: "saving", error: "" });
      await write(data);
      if (generation === epoch) {
        publish({ phase: revision === target && !queued ? "saved" : "pending", error: "", savedAt: Date.now() });
      }
    }).catch((error) => {
      if (generation === epoch) publish({ phase: "error", error: String(error?.message || error) });
      throw error;
    });
    chain = queued = run;
    // 自动保存和旧事件处理器可忽略返回值；显式 await 仍收到拒绝结果。
    run.catch(() => {});
    return run;
  }
  return {
    flush,
    schedule() {
      revision++;
      if (status.phase !== "pending") publish({ phase: "pending" });
      clearTimeout(timer);
      timer = setTimeout(() => { flush(); }, delay);
    },
    reset() {
      clearTimeout(timer); timer = null;
      generation++;
      revision = 0; queued = null;
      publish({ phase: "saved", error: "", savedAt: null });
    },
    getStatus: () => ({ ...status }),
    subscribe(fn) {
      listeners.add(fn); fn({ ...status });
      return () => listeners.delete(fn);
    },
  };
}
