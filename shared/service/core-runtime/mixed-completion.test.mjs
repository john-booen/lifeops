import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup} from './backup.mjs';
const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-completion-mix-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t,{separate=false,...options}={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-completion-mix-')));let service,models=0;
 const coreRuntime={bundleDirectory,...options,fixtureResponses:({state,command})=>{models++;if(command.id==='completion-mix-undo')return[fixtureReply('',[{id:'undo-completion-mix',name:'undo_latest_operation',arguments:{}}]),fixtureReply('已撤销虚构整批。')];
 const old=state.tasks.find(t=>t.title==='虚构已经做完原项'),other=state.tasks.find(t=>t.title==='虚构另外修改原项'),complete={taskIdOrTitle:old.id,note:'  虚构完成原文  '};
 const proposal={id:'completion-mix-plan',name:'propose_task_plan',arguments:{tasks:[{title:'虚构混合新事项',date:'明天',endDate:'2026-12-08',scheduleMode:'window',dueDate:'2026-12-12',dueTime:'17:30'}],...(!separate?{completeTasks:[complete]}:{})}};
 const update={id:'completion-mix-update',name:'update_tasks',arguments:{updates:[{taskIdOrTitle:other.id,title:'虚构修改后的原项',date:'2026-11-30',endDate:'2026-12-06',scheduleMode:'window'}]}};
 return[fixtureReply('',separate?[{id:'completion-mix-old',name:'complete_task',arguments:complete},proposal,update]:[proposal,update])];}};
 const open=async folder=>{service=await startFictionalServer({folder:folder??join(root,'service'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open();
 t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
 const post=async command=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});return{http:r.status,...await r.json()};};
 const send=async command=>{const r=await post(command);assert.equal(r.http,200,r.error);return r.receipt;};
 const captured=await send({id:'completion-mix-capture',client:'phone',type:'capture',content:'虚构手机灵感，之后接着处理'});
 for(const [i,title]of ['虚构已经做完原项','虚构另外修改原项'].entries())await send({id:'completion-mix-old-'+i,client:'mac-a',type:'createTask',captureId:captured.captureId,title,date:'2026-11-29',time:'12:00',...(i===1?{dueDate:'2026-12-15',dueTime:'18:00'}:{})});
 const host=service.store.backend.host,original=(await host.store.readTaskDb({readOnly:true})).tasks;
 const facts=async()=>{const h=service.store.backend.host;return {tasks:await Promise.all([h.store.taskDbPath(),h.store.taskMirrorPath()].map(p=>h.store.readPath(p))),activity:(await h.files.snapshotFiles()).filter(r=>r.path.startsWith(h.store.settings.folders.tasks+'/每日记录/')).map(r=>({path:r.path,bytes:Buffer.from(r.bytes).toString('base64')}))};};
 const before=await facts(),h=service.store.backend.host,ledgerBefore=await h.store.readPath(new h.core.OperationLedger(h.store).filePath);
 await send({id:'completion-mix-preview',client:'mac-b',type:'chat',conversationId:captured.conversationId,content:'把已做完原项登记完成，改另一项期间安排，再新建「虚构混合新事项」，明天起分次做；整份先给确认卡，等我确认再保存。'});
 const card=service.store.snapshot().confirmations.at(-1);assert.equal(card.support,'task-mixed-batch');assert.equal(card.status,'pending');assert.deepEqual(await facts(),before);assert.equal(await h.store.readPath(new h.core.OperationLedger(h.store).filePath),ledgerBefore);
 return{root,card,original,before,facts,post,send,conversationId:captured.conversationId,get models(){return models;},get service(){return service;},async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'restored'),backup,{bundleDirectory});await open(join(root,'restored'));}};
}
const approve=f=>({id:'completion-mix-approve',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});
test('HTTP phone approval after independent restore completes, edits and creates the whole card once',async t=>{
 const f=await fixture(t);await f.restore(await makeCoreFictionalBackup(f.service.store));const receipt=await f.send(approve(f)),state=f.service.store.snapshot();assert.equal(f.models,1);assert.equal(receipt.createdTaskIds.length,1);assert.equal(receipt.updatedTaskIds.length,2);assert.equal(state.tasks.length,3);assert.equal(state.tasks.find(t=>t.id===f.original[0].id).status,'completed');assert.equal(state.tasks.find(t=>t.id===f.original[1].id).title,'虚构修改后的原项');assert.equal(state.tasks.find(t=>t.id===f.original[1].id).dueDate,'2026-12-15');assert.equal(state.tasks.find(t=>t.title==='虚构混合新事项').dueTime,'17:30');
 const saved=await f.facts();assert.equal(saved.activity.length,1);assert.match(Buffer.from(saved.activity[0].bytes,'base64').toString(),/虚构已经做完原项/);const repeat=await f.send({id:'completion-mix-repeat',client:'mac-a',type:'confirm',confirmationId:f.card.id});assert(repeat.replayed);assert.deepEqual(await f.facts(),saved);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('a failed later creation rolls back an earlier native completion and its activity before retry',async t=>{
 const f=await fixture(t,{separate:true}),tool=f.service.store.backend.host.core.getLifeOpsTool('create_task'),original=tool.execute;tool.execute=async(...args)=>{await original(...args);throw Error('Fictional create after completion failed');};try{const r=await f.post(approve(f));assert.equal(r.http,400);assert.match(r.error,/after completion failed/);}finally{tool.execute=original;}assert.deepEqual(await f.facts(),f.before);const receipt=await f.send(approve(f));assert.equal(receipt.taskIds.length,3);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('a lost HTTP receipt resumes the committed original completion batch after restart without redispatch',async t=>{
 let lose=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='completion-mix-approve'&&lose){lose=false;throw Error('Fictional completion mix reply lost');}}});assert.equal((await f.post(approve(f))).http,500);await f.reopen();const host=f.service.store.backend.host;host.runtime.executeLocalOperation=()=>{throw Error('Original mixed transaction was repeated');};const r=await f.send(approve(f));assert(r.replayed);assert.equal(f.models,1);assert.equal(r.taskIds.length,3);await makeCoreFictionalBackup(f.service.store);
});
test('one original undo restores task bytes and activity, and independent restore verifies the reverted proof',async t=>{
 const f=await fixture(t);await f.send(approve(f));await f.send({id:'completion-mix-undo',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'撤销刚才整批'});assert.deepEqual(await f.facts(),f.before);await f.restore(await makeCoreFictionalBackup(f.service.store));assert.deepEqual(await f.facts(),f.before);
});
test('an intervening old completion makes the whole card stale and cancellation never creates its new item',async t=>{
 const f=await fixture(t),old=f.service.store.snapshot().tasks[0];await f.send({id:'completion-mix-intervening',client:'mac-a',type:'setTaskCompletion',taskId:old.id,expectedVersion:old.version,completed:true});const before=await f.facts(),r=await f.post(approve(f));assert.equal(r.http,409);assert.match(r.error,/过期/);assert.deepEqual(await f.facts(),before);await f.send({id:'completion-mix-cancel',client:'phone',type:'cancelConfirmation',confirmationId:f.card.id});assert.deepEqual(await f.facts(),before);await f.restore(await makeCoreFictionalBackup(f.service.store));assert.equal((await f.post({id:'completion-mix-after-cancel',client:'phone',type:'confirm',confirmationId:f.card.id})).http,409);assert.equal(f.service.store.snapshot().tasks.length,2);
});
