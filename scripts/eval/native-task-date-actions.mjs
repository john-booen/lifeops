import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout} from 'node:timers/promises';

async function recovery(page,label){return page.evaluate(async label=>{const p=app.plugins.getPlugin('lifeops-assistant'),state=globalThis[Symbol.for('lifeops.fact-operation-state.v1')],path=p.settings.folders.aiReports+'/Operations/write-recovery.json';let raw=null;try{raw=await app.vault.adapter.read(path);}catch(e){if(e.code!=='ENOENT')throw e;}const w=raw===null?null:JSON.parse(raw);return{label,wal:w&&{status:w.status,operationId:w.operationId,auditId:w.auditId,auditStatus:w.auditStatus,purpose:w.purpose,entries:w.entries?.length,ledgerUndoKind:w.ledgerUndo?.kind,rollbackRequired:w.rollbackRequired},rawLength:raw?.length,sourceTimers:[...p.sourceChangeTimers.keys()],activeProviderRequests:p.activeProviderRequests.size,activeWrite:state?.activeWrites?.get(app.vault),locked:!!state?.locks?.has(app.vault)};},label);}

const shift=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const tomorrow=page=>page.evaluate(()=>{const d=new Date();d.setDate(d.getDate()+1);return d.toLocaleDateString('sv-SE');});
async function quiet(page){
 const end=Date.now()+30000;let stable=0;
 while(Date.now()<end){const ready=await page.evaluate(()=>{const p=app.plugins.getPlugin('lifeops-assistant'),s=globalThis[Symbol.for('lifeops.fact-operation-state.v1')];return !p.dataFoundationBootstrap&&!p.sourceChangeTimers?.size&&!s?.activeWrites?.has(app.vault)&&!s?.locks?.has(app.vault);});if(ready&&++stable===2)return;if(!ready)stable=0;await setTimeout(100);}
 throw Error('Native date actions did not settle within30s');
}
async function snapshot(page){return page.evaluate(async()=>{
 const p=app.plugins.getPlugin('lifeops-assistant'),f=globalThis.__nativeDateActions,path=p.store.path(p.settings.folders.aiReports,'Operations','operation-ledger.json'),records=(await p.store.readJson(path,{records:[]})).records;
 return{tasks:(await p.store.readTaskDb({readOnly:true})).tasks,records:records.map(r=>({operationId:r.operationId,toolName:r.toolName,status:r.status,trigger:r.trigger})),targets:await Promise.all(f.ids.map(id=>p.store.getTask(id)))};
});}
async function undo(page,id,expected){
 const undone=await page.evaluate(id=>app.plugins.getPlugin('lifeops-assistant').createAgentRuntime().undoOperation(id),id);assert.equal(undone,true);await quiet(page);const actual=await snapshot(page);assert.deepEqual(actual.tasks,expected.tasks);return actual;
}
function operation(before,after,name){const prior=new Set(before.records.map(r=>r.operationId)),fresh=after.records.filter(r=>!prior.has(r.operationId)&&r.toolName===name);assert.equal(fresh.length,1);assert.equal(fresh[0].status,'verified');assert.equal(fresh[0].trigger,'user');return fresh[0].operationId;}
async function clickDialog(page,locator,accept){
 await locator.click();const modal=page.locator('.modal-container').filter({has:page.locator('.lifeops-task-move-preview')});
 const preview=modal.locator('.lifeops-task-move-preview');await preview.waitFor({state:'visible',timeout:15000});const text=await preview.innerText();
 await modal.getByRole('button',{name:accept?'确认改期':'取消',exact:true}).click();await modal.waitFor({state:'hidden',timeout:15000});return text;
}

/** Actual buttons and original Runtime, only inside the existing remote fictional native runner. */
async function runDateActions({page,root,result}){
 assert(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_OS==='macOS','Native date QA is remote macOS only');
 result.nativeDateActionPhase='seed';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 await quiet(page);
 const seed=await page.evaluate(async()=>{
  const p=app.plugins.getPlugin('lifeops-assistant'),v=app.workspace.getLeavesOfType('lifeops-assistant-view')[0].view,day=n=>{const d=new Date();d.setDate(d.getDate()+n);return d.toLocaleDateString('sv-SE');};
  const held=globalThis.__nativeDateActions={before:(await p.store.readTaskDb({readOnly:true})).tasks,view:Object.fromEntries(['mode','taskFilter','taskSearch','calendarDate','selectedCalendarDate','calendarMode'].map(k=>[k,v[k]])),ids:[]};
  const a=await p.store.createTask({title:'虚构批量明天样本',date:day(-9),endDate:day(-3),scheduleMode:'window',dueDate:day(-1),dueTime:'17:30',note:'虚构周原备注'});
  const b=await p.store.createTask({title:'虚构批量明天样本',date:day(9),endDate:day(10),scheduleMode:'fixed',startTime:'22:00',endTime:'09:00',dueDate:day(30),dueTime:'18:00'});
  const c=await p.store.createTask({title:'虚构日期未选原件',date:day(0),note:'虚构未选原备注'});held.ids=[a.id,b.id,c.id];return{a,b,c};
 });
 await quiet(page);const baseline=await snapshot(page),evidence={seed};result.dateActionRecovery=[await recovery(page,'seed')];
 result.nativeDateActionPhase='single-postpone';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 // These are the same first-party entries used by the task-action day offset.
 await page.evaluate(id=>app.plugins.getPlugin('lifeops-assistant').postponeTask(id,3),seed.a.id);await quiet(page);let after=await snapshot(page);
 assert.equal(after.targets[0].date,shift(seed.a.date,3));assert.equal(after.targets[0].endDate,shift(seed.a.endDate,3));assert.equal(after.targets[0].dueDate,seed.a.dueDate);assert.equal(after.targets[0].dueTime,seed.a.dueTime);assert.deepEqual(after.tasks.filter(r=>r.id!==seed.a.id),baseline.tasks.filter(r=>r.id!==seed.a.id));
 await undo(page,operation(baseline,after,'local_postponeTask'),baseline);result.dateActionRecovery.push(await recovery(page,'singleUndo'));result.checks.nativeSinglePostponeKeepsIndependentDeadline=true;
 result.nativeDateActionPhase='batch-postpone';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 let before=await snapshot(page);await page.evaluate(ids=>app.plugins.getPlugin('lifeops-assistant').postponeTasks(ids,2),[seed.a.id,seed.b.id]);await quiet(page);after=await snapshot(page);
 for(const original of[seed.a,seed.b]){const row=after.tasks.find(r=>r.id===original.id);assert.equal(row.date,shift(original.date,2));assert.equal(row.endDate,shift(original.endDate,2));assert.equal(row.dueDate,original.dueDate);assert.equal(row.dueTime,original.dueTime);}
 await undo(page,operation(before,after,'local_postponeTasks'),before);result.dateActionRecovery.push(await recovery(page,'batchUndo'));result.checks.nativeBatchPostponeKeepsIndependentDeadline=true;
 await page.evaluate(async()=>{const p=app.plugins.getPlugin('lifeops-assistant'),v=app.workspace.getLeavesOfType('lifeops-assistant-view')[0].view;await v.navigateSteward('affairs');v.mode='tasks';v.taskFilter='all';v.taskSearch='虚构批量明天样本';await v.render();});await quiet(page);
 result.nativeDateActionPhase='tomorrow-cancel';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 const button=page.getByRole('button',{name:'批量明天',exact:true});await button.waitFor();
 await page.evaluate(async()=>{const p=app.plugins.getPlugin('lifeops-assistant'),path=p.store.path(p.settings.folders.aiReports,'Operations','operation-ledger.json');globalThis.__nativeDateActions.beforeCancel=await Promise.all([p.store.taskDbPath(),p.store.taskMirrorPath(),path].map(x=>p.store.readPath(x)));});
 const cancelledText=await clickDialog(page,button,false);await quiet(page);
 assert(await page.evaluate(async()=>{const p=app.plugins.getPlugin('lifeops-assistant'),path=p.store.path(p.settings.folders.aiReports,'Operations','operation-ledger.json'),now=await Promise.all([p.store.taskDbPath(),p.store.taskMirrorPath(),path].map(x=>p.store.readPath(x)));return JSON.stringify(now)===JSON.stringify(globalThis.__nativeDateActions.beforeCancel);}));
 result.checks.nativeTomorrowCancelLeavesTasksMirrorAndLedgerUntouched=true;
 await button.click();const escapeModal=page.locator('.modal-container').filter({has:page.locator('.lifeops-task-move-preview')});await escapeModal.waitFor({state:'visible',timeout:15000});
 await page.keyboard.press('Escape');await escapeModal.waitFor({state:'hidden',timeout:15000});await quiet(page);
 assert(await page.evaluate(async()=>{const p=app.plugins.getPlugin('lifeops-assistant'),path=p.store.path(p.settings.folders.aiReports,'Operations','operation-ledger.json'),now=await Promise.all([p.store.taskDbPath(),p.store.taskMirrorPath(),path].map(x=>p.store.readPath(x)));return JSON.stringify(now)===JSON.stringify(globalThis.__nativeDateActions.beforeCancel);}));
 result.checks.nativeTomorrowEscapeLeavesTasksMirrorAndLedgerUntouched=true;
 result.nativeDateActionPhase='tomorrow-save';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 before=await snapshot(page);const priorTomorrow=await tomorrow(page),message=await clickDialog(page,button,true),target=message.match(/明天（(\d{4}-\d{2}-\d{2})）/u)?.[1];assert(target);assert([priorTomorrow,await tomorrow(page)].includes(target));assert(message.includes(seed.a.dueDate)&&message.includes('必须截止'));
 await quiet(page);after=await snapshot(page);const id=operation(before,after,'local_moveTasksToDate');
 for(const original of[seed.a,seed.b]){const row=after.tasks.find(r=>r.id===original.id),span=original.id===seed.a.id?6:1;assert.equal(row.date,target);assert.equal(row.endDate,shift(target,span));assert.equal(row.dueDate,original.dueDate);assert.equal(row.dueTime,original.dueTime);assert.equal(row.startTime,original.startTime);assert.equal(row.endTime,original.endTime);}
 assert.deepEqual(after.tasks.filter(r=>![seed.a.id,seed.b.id].includes(r.id)),before.tasks.filter(r=>![seed.a.id,seed.b.id].includes(r.id)));
 await page.screenshot({path:join(root,'native-tomorrow-batch-result.png')});result.checks.nativeTomorrowBatchPreservesSpansDeadlineAndOneOperation=true;
 evidence.batch={message,target,operationId:id,tasks:after.targets};await undo(page,id,before);result.dateActionRecovery.push(await recovery(page,'tomorrowUndo'));result.checks.nativeTomorrowBatchUndoRestoresEverySelectedTask=true;
 result.nativeDateActionPhase='calendar';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 await page.evaluate(async date=>{const p=app.plugins.getPlugin('lifeops-assistant'),v=app.workspace.getLeavesOfType('lifeops-assistant-view')[0].view;v.mode='calendar';v.calendarMode='month';v.calendarDate=date;v.selectedCalendarDate=date;v.taskSearch='';await v.render();},seed.a.date);await quiet(page);
 const calendar=page.locator('.lifeops-calendar-detail');assert((await calendar.innerText()).includes(seed.a.title));before=await snapshot(page);
 const priorCalendarTomorrow=await tomorrow(page),calendarMessage=await clickDialog(page,calendar.locator('.lifeops-calendar-detail-task').filter({has:page.getByText(seed.a.title,{exact:true})}).getByRole('button',{name:'明天',exact:true}),true),calendarTarget=calendarMessage.match(/明天（(\d{4}-\d{2}-\d{2})）/u)?.[1];assert(calendarTarget);assert([priorCalendarTomorrow,await tomorrow(page)].includes(calendarTarget));await quiet(page);after=await snapshot(page);
 assert.equal(after.targets[0].date,calendarTarget);assert.equal(after.targets[0].endDate,shift(calendarTarget,6));assert.equal(after.targets[0].dueDate,seed.a.dueDate);assert.deepEqual(after.tasks.filter(r=>r.id!==seed.a.id),before.tasks.filter(r=>r.id!==seed.a.id));
 await undo(page,operation(before,after,'local_moveTasksToDate'),before);result.dateActionRecovery.push(await recovery(page,'calendarUndo'));result.checks.nativeCalendarTomorrowUsesCurrentDayAndOriginalUndo=true;
 evidence.calendar={message:calendarMessage,target:calendarTarget};evidence.cancelledText=cancelledText;
 result.nativeDateActionPhase='cleanup';console.log(JSON.stringify({nativeDateActionPhase:result.nativeDateActionPhase}));
 const cleaned=await page.evaluate(async()=>{const p=app.plugins.getPlugin('lifeops-assistant'),v=app.workspace.getLeavesOfType('lifeops-assistant-view')[0].view,f=globalThis.__nativeDateActions,db=await p.store.readTaskDb(),tasks=db.tasks.filter(r=>!f.ids.includes(r.id));await p.store.writeTaskDb({...db,tasks});await p.store.writeTaskMirror(tasks);Object.assign(v,f.view);await v.render();const before=f.before;delete globalThis.__nativeDateActions;return{before,after:(await p.store.readTaskDb({readOnly:true})).tasks};});
 assert.deepEqual(cleaned.after,cleaned.before);result.checks.nativeDateActionsCleanupPreservesAllOriginalTasks=true;result.dateActionRecovery.push(await recovery(page,'cleanup'));
 await writeFile(join(root,'native-task-date-actions.json'),JSON.stringify(evidence,null,2));
}

export async function nativeTaskDateActions(args){
 let timer;try{return await Promise.race([runDateActions(args),new Promise((_,reject)=>{timer=globalThis.setTimeout(()=>reject(Error('Native date actions exceeded120s at '+args.result.nativeDateActionPhase)),120000);})]);}finally{globalThis.clearTimeout(timer);}
}
