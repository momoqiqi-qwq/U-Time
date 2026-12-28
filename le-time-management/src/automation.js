import * as S from './store.js';
import { createAutoBackup } from './dataCenter.js';
import { runDueAiAutomations } from './aiAutomation.js';
import { LOG_UNDO_KEEP, pruneLogSnapshots, snapshotWithinLimit } from './automationLogs.js';
import { maybeRunGitHubAutoBackup } from './githubBackup.js';

const clone=x=>structuredClone(x);
let running=false, timer=null, minuteTimer=null, hourTimer=null, listenerBound=false, currentAppVersion="";
const DEFAULT_RULES=[
  {id:'deadline-auto-schedule',name:'截止任务自动排程',enabled:true,trigger:'change',action:'schedule-due'},
  {id:'exam-reminders',name:'考试报名 / 打印 / 考试自动提醒',enabled:true,trigger:'hourly',action:'exam-remind'},
  {id:'course-sync',name:'课程自动同步时间块',enabled:false,trigger:'daily',action:'course-sync'},
  {id:'daily-tidy',name:'每日自动整理',enabled:true,trigger:'daily',action:'daily-tidy'},
];
// 接手旧数据（v0.248.0 之前、导入的备份）时，日志里可能留着几百 KB 一份的撤销快照：每个日志数组首次经过这里时
// 按条数 + 体积裁一遍，有改动就安排保存。log() 产出的新数组已经裁过，直接记为已检查。
const checkedLogs=new WeakSet();
function cfg(){ const s=S.getState(); s.automation??={}; s.automation.rules??=clone(DEFAULT_RULES); s.automation.logs??=[];
  const logs=s.automation.logs;
  if(Array.isArray(logs)&&!checkedLogs.has(logs)){checkedLogs.add(logs);const had=logs.filter(x=>x?.before).length;pruneLogSnapshots(logs,{checkSize:true});if(logs.filter(x=>x?.before).length!==had)S.persistSoon();}
  return s.automation; }
export function getRules(){return cfg().rules;}
export function setRuleEnabled(id,on){const r=getRules().find(x=>x.id===id);if(r){r.enabled=on;S.touch();}}
export function getLogs(){return cfg().logs;}
function snapshot(){return {tasks:clone(S.getState().tasks),blocks:clone(S.getState().blocks),inbox:clone(S.getState().inbox||[])};}
// 撤销快照的条数 / 单条体积上限见 automationLogs.js（与 aiAutomation.js 共用）；这里转出，老调用方不用改。
export { LOG_UNDO_KEEP, pruneLogSnapshots };
function log(rule,message,before=null){const a=cfg(); a.logs.unshift({id:S.uid('log'),at:Date.now(),rule,message,before:snapshotWithinLimit(before)});a.logs=pruneLogSnapshots(a.logs.slice(0,120));checkedLogs.add(a.logs);S.touch();}
export async function undoLog(id){
  const row=getLogs().find(x=>x.id===id);
  if(!row?.before)throw new Error('这条记录不可撤销');
  // 撤销后继续编辑不能改写历史快照。
  const st=S.getState(), before=clone(row.before);
  st.tasks=before.tasks; st.blocks=before.blocks; st.inbox=before.inbox;
  log('undo',`撤销：${row.message}`);
  await S.saveNow();
}
async function scheduleDue(){
  const st=S.getState(), today=S.todayStr();
  const scheduled=new Set(st.blocks.map(b=>b.taskId).filter(Boolean));
  const candidates=st.tasks.filter(t=>!t.done&&t.due&&!scheduled.has(t.id)).sort((a,b)=>String(a.due).localeCompare(String(b.due)));
  for(const t of candidates.slice(0,6)){
    const d=S.daysBetween(today,t.due); if(d<0||d>14)continue;
    // 这条规则每次数据变化都会跑：原先对每个候选任务都先整份深拷贝，排不进去的任务也照拷不误。
    // placeTask 只替换 blocks 数组、追加新块，不改已有对象 —— 先留一份浅拷贝，真排进去了才深拷贝成撤销快照。
    const blocksBefore=S.getState().blocks.slice();
    let placed=null;
    for(let i=Math.max(0,d-3);i<=d;i++){const date=S.addDays(today,i);try{placed=S.placeTask(t,date,null,t.tags?.includes('学习')?'study':'work');break;}catch{}}
    if(placed){scheduled.add(t.id);const cur=S.getState();log('deadline-auto-schedule',`已自动安排「${t.title}」到 ${placed.date} ${placed.start}`,{tasks:clone(cur.tasks),blocks:clone(blocksBefore),inbox:clone(cur.inbox||[])});}
  }
}
function addInbox(item){const s=S.getState();s.inbox??=[];const key=item.sourceKey||`${item.source}:${item.title}:${item.when||''}`;if(s.inbox.some(x=>x.sourceKey===key))return null;const row={id:S.uid('in'),status:'new',createdAt:Date.now(),...item,sourceKey:key};s.inbox.unshift(row);S.touch();return row;}
export function pushInbox(item){return addInbox(item);}
async function dailyTidy(){
  const today=S.todayStr(), key=`daily:${today}`; if(cfg().lastDaily===key)return;
  let before=null, moved=0;
  for(const t of S.getState().tasks){
    if(!t.done&&t.due&&t.due<today){
      before??=snapshot();
      t.due=today; moved++;
    }
  }
  cfg().lastDaily=key; if(moved)log('daily-tidy',`已把 ${moved} 个逾期任务调整到今天`,before); else S.persistSoon();
}
function examReminderFromStorage(){
  const st=S.getState().plugins?.['exam-calendar']?.storage||{}; const source=st.events||st.data?.events||[]; let n=0;
  for(const ev of Array.isArray(source)?source:[]){const date=ev.date||ev.startDate; if(!date)continue; const d=S.daysBetween(S.todayStr(),date); if(d<0||d>7)continue; const title=ev.title||ev.name||'考试节点'; if(addInbox({source:'考试日历',sourceKey:`exam:${ev.id||ev.examId||title}:${date}`,title,when:date,note:d===0?'今天':`${d} 天后`,suggestion:'create-task'}))n++;}
  if(n)log('exam-reminders',`发现 ${n} 个未来 7 天考试节点，已放入收件箱`);
}
// 日期算术统一走 store.js（fmtDate/addDays 只有一份实现，各视图各抄一版早晚口径漂移）。
function monday(date){const [y,m,d]=date.split('-').map(Number),dt=new Date(y,m-1,d);return S.addDays(date,-((dt.getDay()+6)%7));}
// 时段表按学期配置、整张课程表共用：按「节次 → 时段」建表一次传进来，
// 不再每门课都 new Map + 全量 map() 重建一遍（原实现就是每门课重建一次）。
function courseTimes(slotMap,c){if(c.isCustomTime)return[c.customStartTime,c.customEndTime];return[slotMap.get(Number(c.startSection))?.startTime,slotMap.get(Number(c.endSection))?.endTime];}
function currentCourseWeek(table){const a=new Date(monday(table.config.semesterStartDate)+'T12:00:00'),b=new Date(monday(S.todayStr())+'T12:00:00');return Math.floor((b-a)/604800000)+1;}
async function courseSync(){
  const table=S.getState().plugins?.['shiguang-schedule']?.storage?.table; if(!table?.courses?.length||!table?.config?.semesterStartDate)return;
  const week=currentCourseWeek(table); if(week<1||week>Number(table.config.semesterTotalWeeks||20))return;
  const start=S.addDays(monday(table.config.semesterStartDate),(week-1)*7); let added=0, conflicts=0; const before=snapshot();
  // 整张课程表共用一份「节次 → 时段」映射，放进循环外。
  const slotMap=new Map((table.timeSlots||[]).map(x=>[Number(x.number),x]));
  for(const c of table.courses){if(!(c.weeks||[]).map(Number).includes(week))continue; const [st,en]=courseTimes(slotMap,c);if(!st||!en)continue;const date=S.addDays(start,Number(c.day||1)-1);const dur=Math.max(15,S.mmOf(en)-S.mmOf(st));
    if(S.getState().blocks.some(b=>b.date===date&&b.start===st&&b.title===c.name))continue;
    const busy=S.blocksOf(date).filter(b=>S.mmOf(st)<S.mmOf(b.start)+b.durMin&&S.mmOf(st)+dur>S.mmOf(b.start));
    // 智能冲突重排：只移动由任务产生的可移动时间块，课程/手工时间块视为固定。
    if(busy.length&&busy.every(b=>b.taskId)){
      for(const b of busy){const task=S.taskById(b.taskId); if(!task)continue;S.removeBlock(b.id);let moved=false;for(let offset=S.mmOf(st)+dur;offset<1320;offset+=15){try{S.placeTask(task,date,offset,b.cat);moved=true;break;}catch{}}if(!moved){S.addBlock(b);conflicts++;}}
    }
    const remains=S.blocksOf(date).some(b=>S.mmOf(st)<S.mmOf(b.start)+b.durMin&&S.mmOf(st)+dur>S.mmOf(b.start));
    if(remains){conflicts++;addInbox({source:'课程表',sourceKey:`course-conflict:${c.id}:${date}`,title:`课程冲突：${c.name}`,when:date,note:`${st}-${en} 与固定日程冲突，请手动处理。`,suggestion:'open-course'});continue;}
    S.addBlock({date,start:st,durMin:dur,title:c.name,taskId:null,cat:'study'});added++;
  }
  if(added||conflicts)log('course-sync',`课程自动同步：新增 ${added} 个时间块${conflicts?`，${conflicts} 个冲突待处理`:''}`,before);
}
async function githubAutoBackup(appVersion) {
  try {
    const result = await maybeRunGitHubAutoBackup({
      config: S.getState().settings?.sync?.github,
      data: S.getState(),
      appVersion,
    });
    if (!result.skipped) S.persistSoon();
  } catch (error) {
    // 自动备份失败不能中断本地自动化；设置页会在下次手动操作时显示具体错误。
    console.warn('GitHub 自动备份失败：', error);
  }
}
export async function runAutomation(reason='manual'){
  if(running)return; running=true;
  try {
    const rules=getRules().filter(r=>r.enabled);
    const has=(action)=>rules.some(r=>r.action===action);
    // change 只跑真正需要实时响应的截止任务排程；避免每次编辑都扫描考试/课程。
    if(has('schedule-due')&&(reason==='change'||reason==='startup'||reason==='manual')) await S.batchChanges(scheduleDue);
    if(reason==='startup'||reason==='manual') {
      if(has('daily-tidy')) await S.batchChanges(dailyTidy);
      if(has('exam-remind')) await S.batchChanges(async()=>examReminderFromStorage());
      if(has('course-sync')) await S.batchChanges(courseSync);
      cfg().lastDailyCycle=S.todayStr(); S.persistSoon();
      if (reason === 'startup') await githubAutoBackup(currentAppVersion);
    } else if(reason==='hourly') {
      if(has('exam-remind')) await S.batchChanges(async()=>examReminderFromStorage());
      // 每小时定时器只在跨日后执行 daily 规则，避免一天重复扫描 24 次。
      if(cfg().lastDailyCycle!==S.todayStr()) {
        if(has('daily-tidy')) await S.batchChanges(dailyTidy);
        if(has('course-sync')) await S.batchChanges(courseSync);
        cfg().lastDailyCycle=S.todayStr(); S.persistSoon();
      }
      await githubAutoBackup(currentAppVersion);
    }
    // AI 自动任务按分钟检查；startup/manual 也会补跑已经到点但尚未执行的规则。
    if(reason==='startup'||reason==='minute'||reason==='manual') await runDueAiAutomations();
  } finally { running=false; }
}
export function initAutomation(appVersion=''){
  currentAppVersion=String(appVersion || "");
  cfg(); const s=S.getState(); s.settings.autoBackup??={enabled:true,frequency:'daily',keep:7};
  const ab=s.settings.autoBackup; const last=Number(localStorage.getItem('le-time:auto-backup:last')||0); const gap=ab.frequency==='weekly'?7*86400000:86400000;
  // 自动备份会把整份 state 序列化进 localStorage，配额满时直接抛 QuotaExceeded。
  // 一次备份失败不该把启动流程带崩：吞掉异常、留个警告，下次到点再试。
  if(ab.enabled!==false&&Date.now()-last>gap){
    try{createAutoBackup('定时自动备份',appVersion);localStorage.setItem('le-time:auto-backup:last',String(Date.now()));}
    catch(e){console.warn('自动备份未写入（可能是本地存储空间不足）:',e);}
  }
  // 幂等：main.js 用 then(f,f) 保证只调一次，但即便被重复调用也不该再挂一份监听、
  // 再开一对定时器 —— 那样「每分钟后台任务」会在同一个会话里跑 N 遍。
  if(!listenerBound){
    listenerBound=true;
    window.addEventListener('tide:state-changed',()=>{if(running)return;clearTimeout(timer);timer=setTimeout(()=>runAutomation('change'),800);});
  }
  clearInterval(minuteTimer); clearInterval(hourTimer);
  runAutomation('startup');
  minuteTimer=setInterval(()=>runAutomation('minute'),60*1000);
  hourTimer=setInterval(()=>runAutomation('hourly'),60*60*1000);
}
