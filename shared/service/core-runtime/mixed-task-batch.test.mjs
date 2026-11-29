import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-mixed-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t,options={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-mixed-')));let service,models=0;
 const coreRuntime={bundleDirectory,...options,fixtureResponses:({state,command})=>{models++;if(command.id==='mixed-undo')return[fixtureReply('',[{id:'undo-mixed',name:'undo_latest_operation',arguments:{}}]),fixtureReply('已撤销虚构整批。')];
  return[fixtureReply('',[{id:'mixed-update',name:'update_tasks',arguments:{updates:state.tasks.map((task,index)=>({taskIdOrTitle:task.id,title:'虚构改后纸样'+index,date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}))}},
   {id:'mixed-create',name:'create_task',arguments:{title:'虚构新纸样',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])];}};
 const open=async folder=>{service=await startFictionalServer({folder:folder??join(root,'service'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open();t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
 const capture=await service.store.submit({id:'mixed-capture',client:'phone',type:'capture',content:'虚构纸样灵感'});
 for(let i=0;i<2;i++)await service.store.submit({id:'mixed-old-'+i,client:'mac-a',type:'createTask',captureId:capture.captureId,title:'虚构原纸样'+i,date:'2026-11-25',time:'12:00'});
 const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath()].map(path=>host.store.readPath(path)));},before=await facts(),host=service.store.backend.host,ledgerBefore=await host.store.readPath(new host.core.OperationLedger(host.store).filePath);
 await service.store.submit({id:'mixed-preview',client:'mac-b',type:'chat',conversationId:capture.conversationId,content:'修改原来的两项虚构纸样，再新建一项虚构新纸样，11月26日至12月2日期间完成，另有12月3日17:30必须截止；先统一给确认卡，等我确认再保存。'});
 const card=service.store.snapshot().confirmations.at(-1);assert.equal(card.support,'task-mixed-batch');assert.equal(card.status,'pending');assert.deepEqual(await facts(),before);assert.equal(await host.store.readPath(new host.core.OperationLedger(host.store).filePath),ledgerBefore);
 return{root,card,before,facts,conversationId:capture.conversationId,get models(){return models;},get service(){return service;},async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'restored'),backup,{bundleDirectory});await open(join(root,'restored'));}};
}
const approve=f=>({id:'mixed-approve',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});
test('one phone confirmation after independent restore atomically edits old identities and creates the new task',async t=>{
 const f=await fixture(t),old=f.service.store.snapshot().tasks;await f.restore(await makeCoreFictionalBackup(f.service.store));const receipt=await f.service.store.submit(approve(f)),tasks=f.service.store.snapshot().tasks;
 assert.equal(f.models,1);assert.equal(receipt.updatedTaskIds.length,2);assert.equal(receipt.createdTaskIds.length,1);assert.equal(tasks.length,3);
 for(const [index,task]of tasks.entries()){assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');assert.equal(task.endDate,'2026-12-02');if(index<2){assert.equal(task.id,old[index].id);assert.equal(task.title,'虚构改后纸样'+index);}}
 const again=await f.service.store.submit({id:'mixed-repeat',client:'mac-a',type:'confirm',confirmationId:f.card.id});assert(again.replayed);assert.deepEqual(f.service.store.snapshot().tasks,tasks);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.service.store.backend.host.core);
});
test('a failing new creation rolls back prior updates and explicit retry saves the whole original batch',async t=>{
 const f=await fixture(t),tool=f.service.store.backend.host.core.getLifeOpsTool('create_task'),original=tool.execute;
 tool.execute=async(...args)=>{await original(...args);throw Error('Fictional mixed creation failed');};try{await assert.rejects(f.service.store.submit(approve(f)),/mixed creation failed/);}finally{tool.execute=original;}
 assert.deepEqual(await f.facts(),f.before);assert.equal(f.service.store.snapshot().confirmations.at(-1).status,'pending');const receipt=await f.service.store.submit(approve(f));assert.equal(receipt.taskIds.length,3);assert.equal(f.models,1);
});
test('a lost shared receipt reopens the original committed mixed transaction without repeating any handler',async t=>{
 let lose=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='mixed-approve'&&lose){lose=false;throw Error('Fictional mixed receipt lost');}}});
 await assert.rejects(f.service.store.submit(approve(f)),/mixed receipt lost/);await f.reopen();const receipt=await f.service.store.submit(approve(f));assert(receipt.replayed);assert.equal(receipt.taskIds.length,3);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('one original undo restores all old bytes and removes the mixed creation, with a valid restored history',async t=>{
 const f=await fixture(t);await f.service.store.submit(approve(f));await f.service.store.submit({id:'mixed-undo',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'撤销上一步'});assert.deepEqual(await f.facts(),f.before);await f.restore(await makeCoreFictionalBackup(f.service.store));assert.deepEqual(await f.facts(),f.before);
});
test('changed old-task revisions reject every update and creation, and cancellation does not change task bytes',async t=>{
 const f=await fixture(t),task=f.service.store.snapshot().tasks[0];await f.service.store.submit({id:'mixed-other-completion',client:'mac-a',type:'setTaskCompletion',taskId:task.id,expectedVersion:task.version,completed:true});const before=await f.facts();
 await assert.rejects(f.service.store.submit(approve(f)),/过期/);assert.deepEqual(await f.facts(),before);await f.service.store.submit({id:'mixed-cancel',client:'phone',type:'cancelConfirmation',confirmationId:f.card.id});assert.deepEqual(await f.facts(),before);await f.restore(await makeCoreFictionalBackup(f.service.store));await assert.rejects(f.service.store.submit({id:'mixed-after-cancel',client:'phone',type:'confirm',confirmationId:f.card.id}),/已经取消/);
});
