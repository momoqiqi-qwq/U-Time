import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/plugins/cppu-notify/main.js', import.meta.url), 'utf8');
const store = {};
const context = vm.createContext({
  URL, Date, Set, Map, console, setTimeout, clearTimeout, setInterval, clearInterval,
  tide: { ui: { registerView() {} }, storage: {
    async get(key, fallback) { return store[key] ?? fallback; },
    async set(key, value) { store[key] = structuredClone(value); },
  } },
});
vm.runInContext(source.replace('  tide.ui.registerView({',
  '  globalThis.api = { state, jwState, loadDetail, loadPage, saveNoticeCache, restoreNoticeCache, jwSaveCache, jwRestoreCache, loadPrefs, clearSavedLogin, broadcastNew, setSeen, awDetailFetch, jwEnsureKeys, mockGradeQuery(fn) { jwSid = state.sid; jeLoad = fn; } };\n  tide.ui.registerView({'), context);
const { state, jwState, saveNoticeCache, restoreNoticeCache, jwSaveCache, jwRestoreCache } = context.api;
state.username = 'account-a';
state.notices = [{ RESOURCE_ID: 'n1', PIM_TITLE: 'cached notice' }];
state.details = { n1: { content: 'cached body' }, n2: { error: 'network error' } };
state.fetchedAt = 12345;
state.savedPassword = 'must-not-be-cached';
await saveNoticeCache();
assert.ok(!JSON.stringify(store.noticeCache).includes('must-not-be-cached'));
state.notices = []; state.details = {}; state.fetchedAt = 0;
assert.equal(await restoreNoticeCache(), true);
assert.equal(state.notices[0].PIM_TITLE, 'cached notice');
assert.equal(state.details.n1.content, 'cached body');
assert.equal(state.fetchedAt, 12345);
// 生产环境的 tide.cache 在同一会话会直接返回内存对象。加载中和失败不能覆盖旧快照。
const saved = store.noticeCache;
state.details.n1.loading = true;
assert.equal(saved.details.n1.loading, undefined);
await saveNoticeCache();
assert.equal(store.noticeCache.details.n1.content, 'cached body');
assert.equal(store.noticeCache.details.n1.loading, undefined);
assert.equal(await restoreNoticeCache(), true);
assert.equal(state.fromCache, true);
assert.match(state.error, /离线缓存/);
context.navigator = { onLine: false };
let requests = 0;
context.tide.http = { async fetch() { requests++; throw new Error('offline'); } };
await context.api.loadDetail('n1', true);
await context.api.loadDetail('never-opened');
assert.equal(requests, 0);
assert.equal(state.details.n1.content, 'cached body');
assert.match(state.details['never-opened'].error, /尚未缓存/);
context.navigator.onLine = true;
state.token = 'fixture';
await context.api.loadDetail('n1', true);
assert.ok(requests > 0);
assert.equal(state.details.n1.content, 'cached body', 'failed retry keeps the readable copy');
assert.equal(store.noticeCache.details.n1.content, 'cached body');
let finishDetail;
context.tide.http.fetch = async (_, __, url) => url.endsWith('getPimAffixList')
  ? { status: 200, body: '[]' } : new Promise(resolve => { finishDetail = resolve; });
const pending = context.api.loadDetail('n1', true);
state.username = 'account-b'; state.details = {};
finishDetail({ status: 200, body: JSON.stringify([{ PIM_CONTENT: 'late body' }]) });
await pending;
assert.deepEqual(state.details, {}, 'late detail must not reach the new account');
state.username = '';
store.noticeCache = { username: '', notices: saved.notices };
assert.equal(await restoreNoticeCache(), false, 'an empty account cannot claim anonymous snapshots');
store.noticeCache = saved;
state.username = 'account-a';
assert.equal(await restoreNoticeCache(), true);
const fresh = Array.from({ length: 50 }, (_, i) => ({ RESOURCE_ID: 'new-' + i, PIM_TITLE: 'fresh' }));
context.tide.http.fetch = async () => ({ status: 200, body: JSON.stringify({ list: fresh }) });
assert.equal(await context.api.loadPage(1), true);
assert.equal(state.fromCache, false);
assert.equal(store.noticeCache.notices.at(-1).RESOURCE_ID, 'n1');
assert.equal(store.noticeCache.details.n1.content, 'cached body', 'a first-page refresh must preserve previously read older pages');
state.username = 'account-b'; state.notices = [];
assert.equal(await restoreNoticeCache(), false, 'another account must not see cached notices');
assert.equal(state.notices.length, 0);
store.noticeCache = { username: 'account-b', notices: [], at: 456 };
assert.equal(await restoreNoticeCache(), true, 'a successful empty result is also cached');
store.noticeCache = { username: 'account-b', notices: null };
assert.equal(await restoreNoticeCache(), false);
jwState.data.grade = [{ KCMC: 'cached course', ZPCJ: 90 }];
jwState.at.grade = 678;
await jwSaveCache();
jwState.data.grade = null; jwState.at = {};
await jwRestoreCache();
assert.equal(jwState.data.grade[0].ZPCJ, 90);
assert.equal(jwState.at.grade, 678);
state.username = 'account-c'; jwState.data.grade = null;
await jwRestoreCache();
assert.equal(jwState.data.grade, null);
delete store.jwCache.username;
await jwRestoreCache();
assert.equal(jwState.data.grade, null, 'unowned legacy grades must not appear for another account');
store.jwCache.username = '';
state.username = '';
await jwRestoreCache();
assert.equal(jwState.data.grade, null, 'an empty username is not proof of ownership');

const { loadPrefs, clearSavedLogin, broadcastNew, setSeen, awDetailFetch } = context.api;
const events = [];
context.tide.events = { emit: (name, payload) => events.push([name, payload.total]) };
const common = { RESOURCE_ID: 'common' }, second = { RESOURCE_ID: 'second' };
Object.assign(store, { username: 'alice', seen: ['legacy'], knownIds: ['legacy'] });
await loadPrefs();
assert.equal(state.seen.size, 0);
setSeen('common');
await broadcastNew([common]);
assert.equal(events.length, 0, 'ignore unowned notification history');
await clearSavedLogin();
assert.equal(state.seen.size, 0);
store.username = 'bob';
await loadPrefs();
assert.equal(state.seen.has('common'), false);
await broadcastNew([common, second]);
assert.equal(events.length, 0, 'the first sync for Bob is silent');
await broadcastNew([common, second, { RESOURCE_ID: 'third' }]);
assert.deepEqual(events, [['notice:new', 1]]);
jwState.data.grade = [{ KCMC: 'Bob only' }];
store.username = 'alice';
await loadPrefs();
assert.equal(jwState.data.grade, null, 'switching accounts drops in-memory grades');
assert.equal(state.seen.has('common'), true, 'Alice retains her own read history');
await broadcastNew([common]);
assert.equal(events.length, 1);

context.document = { createElement: () => ({ set innerHTML(text) { this.value = text; } }) };
state.sid = 'mock';
state.token = 'mock';
state.notices = [common];
state.details = { common: { content: 'complete body', attachmentError: 'retry' } };
let status = 503;
context.tide.http.fetch = async (_, method, url) => {
  if (method === 'GET') return { status, body: '{"result":"new complete body"}' };
  return { status: 200, body: url.endsWith('getPimAffixList') ? '[]'
    : JSON.stringify([{ PIM_CONTENT: 'summary', CONTENT_URL: '/mock' }]) };
};
await context.api.loadDetail('common', true);
assert.match(state.details.common.contentError, /503/);
assert.equal(store.noticeCache.details.common.content, 'complete body', 'a summary must not overwrite cached text');
assert.equal((await awDetailFetch('common')).content, 'complete body', 'award and notice views share the same fallback');
await context.api.loadDetail('uncached');
assert.equal(state.details.uncached.content, 'summary', 'use the summary if no previous body exists');
status = 200;
await context.api.loadDetail('common', true);
assert.equal(store.noticeCache.details.common.content, 'new complete body', 'successful retry replaces old text');
// Let Alice's delayed request finish after Bob has already opened the grade page.
jwState.term = { code: 'fixture' };
let finishGrades;
const started = new Promise(resolve => {
  context.api.mockGradeQuery(() => new Promise(done => { finishGrades = done; resolve(); }));
});
const lateGrades = context.api.jwEnsureKeys(['grade']);
await started;
await clearSavedLogin();
store.username = 'bob';
await loadPrefs();
jwState.data.grade = [{ KCMC: 'Bob current' }];
await jwSaveCache();
finishGrades([{ KCMC: 'Alice late' }]);
await lateGrades;
assert.equal(jwState.data.grade[0].KCMC, 'Bob current');
assert.equal(store.jwCache.keep.grade[0].KCMC, 'Bob current');
assert.equal(store.jwCache.username, 'bob');
assert.match(source, /!jwLive\(\) && el\.isConnected && cfg\.keys\.some/);
assert.match(source, /data-jw-login/);
console.log('PASS: CPPU persistent notice and grade caches, account isolation, partial response recovery');
