import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-plan-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const tasks=[{title:'虚构期间银纸',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'},
  {title:'虚构下午蓝纸',date:'2026-11-27',startTime:'15:00',endTime:'15:30'}];
async function fixture(t,options={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-plan-')));let service,models=0,instant=new Date('2026-11-26T08:00:00+08:00');
 const coreRuntime={bundleDirectory,now:()=>new Date(instant),...options,fixtureResponses:({command})=>{models++;const next=['after-cancel-new-plan','second-plan-preview'].includes(command.id);return[fixtureReply('',[{id:'fictional-original-plan',name:'propose_task_plan',arguments:{tasks:next?tasks.map(task=>({...task,title:'下一份'+task.title})):tasks}}])];}};
 const open=async folder=>{service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open(join(root,'service'));
 t.after(async()=>{await service?.close();await rm(root,{recursive:true,force:true});});
 const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};
 const before=await facts(),created=await service.store.submit({id:'plan-preview',client:'mac-b',type:'startChat',content:'先给我一张完整确认卡：虚构期间银纸11月26日至12月2日期间完成，12月3日17:30必须交付；虚构下午蓝纸11月27日15:00到15:30做，等我确认再保存。'}),state=service.store.snapshot(),card=state.confirmations[0];
 assert.equal(state.confirmations.length,1,'The original propose_task_plan must create a real card');assert.equal(card.support,'task-plan');assert.equal(card.status,'pending');assert.equal(card.action.type,'task_plan');assert.deepEqual(await facts(),before,'Preview must not write task facts or ledger');
 return {root,before,facts,card,conversationId:created.conversationId,get service(){return service;},get models(){return models;},set time(value){instant=new Date(value);},
 async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'restored'),backup,{bundleDirectory});await open(join(root,'restored'));}};
}
const approve=f=>({id:'plan-phone-approve',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});
test('a pending original plan survives independent restore, one phone approval and duplicate Mac confirmation',async t=>{
 const f=await fixture(t);await f.restore(await makeCoreFictionalBackup(f.service.store));const receipt=await f.service.store.submit(approve(f));
 assert.equal(receipt.taskIds.length,2);assert.equal(f.models,1);const state=f.service.store.snapshot();assert.deepEqual(state.tasks.map(row=>row.title),tasks.map(row=>row.title));
 assert.equal(state.tasks[0].scheduleMode,'window');assert.equal(state.tasks[0].dueTime,'17:30');assert.equal(state.tasks[0].endDate,'2026-12-02');
 assert.equal(state.tasks[1].startTime,'15:00');assert.equal(state.tasks[1].endTime,'15:30');assert.equal(state.confirmations[0].status,'saved');
 const host=f.service.store.backend.host,job=await new host.core.ProjectJobRunner(host.store,host.runtime).inspect();assert.equal(job.snapshot.document.job,null,'Finished plans retain the original archive so another plan can be prepared');
 await f.reopen();const repeated=await f.service.store.submit({id:'plan-mac-repeat',client:'mac-a',type:'confirm',confirmationId:f.card.id});assert(repeated.replayed);assert.deepEqual(f.service.store.snapshot().tasks,state.tasks);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('an already committed original plan reopens after losing only the shared receipt',async t=>{
 let lose=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='plan-phone-approve'&&lose){lose=false;throw Error('Fictional plan reply lost');}}});
 await assert.rejects(f.service.store.submit(approve(f)),/plan reply lost/);assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,2);
 await f.reopen();const receipt=await f.service.store.submit(approve(f));assert(receipt.replayed);assert.equal(f.service.store.snapshot().tasks.length,2);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('changed task facts and an expired original plan refuse all new creations',async t=>{
 const changed=await fixture(t);await changed.service.store.submit({id:'intervening-task',client:'mac-a',type:'createTask',captureId:changed.service.store.snapshot().captures[0].id,title:'虚构另一端新任务',date:'2026-11-26'});
 const before=await changed.facts();await assert.rejects(changed.service.store.submit({id:'old-plan-approval',client:'phone',type:'confirm',confirmationId:changed.card.id}),/变化|失效|核对/);assert.deepEqual(await changed.facts(),before);await changed.service.store.backend.assertSettled();
 const expired=await fixture(t);expired.time='2026-11-27T08:00:00+08:00';await assert.rejects(expired.service.store.submit(approve(expired)),/到期|失效/);assert.deepEqual(await expired.facts(),expired.before);
});
async function saveFirstOnly(f){
 const tool=f.service.store.backend.host.core.getLifeOpsTool('create_task'),original=tool.execute;let reached=0;
 tool.execute=async(...args)=>{if(++reached===2)throw Error('Fictional remaining step unavailable');return original(...args);};
 try{return await f.service.store.submit(approve(f));}finally{tool.execute=original;}
}
test('a partial original plan reports actual saved tasks, restores independently and resumes only remaining steps',async t=>{
 const f=await fixture(t),partial=await saveFirstOnly(f);assert.equal(partial.taskPlanComplete,false);assert.equal(partial.taskIds.length,1);assert.equal(f.service.store.snapshot().tasks.length,1);assert.equal(f.service.store.snapshot().confirmations[0].status,'pending');
 const first=f.service.store.snapshot().tasks[0];await f.restore(await makeCoreFictionalBackup(f.service.store));
 const complete=await f.service.store.submit({id:'plan-resume',client:'phone',type:'confirm',confirmationId:f.card.id});assert.equal(complete.taskPlanComplete,true);assert.equal(complete.taskPlanJobId,partial.taskPlanJobId);assert.equal(complete.taskIds.length,2);
 assert.deepEqual(f.service.store.snapshot().tasks[0],first);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('cancelling a partial plan stops remaining work and keeps its already saved task across restore',async t=>{
 for(const viaChat of [false,true]){
 const f=await fixture(t);await saveFirstOnly(f);const tasksBefore=f.service.store.snapshot().tasks,host=f.service.store.backend.host;
 await f.service.store.submit(viaChat?{id:'plan-stop',client:'phone',type:'chat',conversationId:f.conversationId,content:'先不保存'}:{id:'plan-stop',client:'mac-b',type:'cancelConfirmation',confirmationId:f.card.id});assert.deepEqual(f.service.store.snapshot().tasks,tasksBefore);
 assert.equal((await new host.core.ProjectJobRunner(host.store,host.runtime).inspect()).snapshot.document.job,null);
 assert.match(f.service.store.snapshot().conversations[0].messages.at(-1).content,/已经保存的1项任务保留/);
 await f.restore(await makeCoreFictionalBackup(f.service.store));await assert.rejects(f.service.store.submit({id:'plan-after-cancel',client:'phone',type:'confirm',confirmationId:f.card.id}),/已经取消/);assert.deepEqual(f.service.store.snapshot().tasks,tasksBefore);assert.equal(f.models,1);
 const next=await f.service.store.submit({id:'after-cancel-new-plan',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'再准备一份新的虚构安排，先确认。'});assert.equal(next.confirmationIds.length,1);await f.service.store.submit({id:'after-cancel-new-confirm',client:'phone',type:'confirm',confirmationId:next.confirmationIds[0]});assert.equal(f.service.store.snapshot().tasks.length,3);await makeCoreFictionalBackup(f.service.store);
 }
});
test('a crash before the original runner starts settles as not-started and waits for a fresh explicit approval',async t=>{
 const f=await fixture(t),runner=f.service.store.backend.host.core.ProjectJobRunner,original=runner.prototype.startConfirmed;
 runner.prototype.startConfirmed=async()=>{throw Error('Fictional process stopped before job authorization');};
 try{await assert.rejects(f.service.store.submit(approve(f)),/stopped before job authorization/);}finally{runner.prototype.startConfirmed=original;}
 assert.deepEqual(await f.facts(),f.before);await f.reopen();const recovered=await f.service.store.submit(approve(f));assert.equal(recovered.taskPlanOutcome,'not-started');assert.equal(f.service.store.snapshot().tasks.length,0);await f.service.store.backend.assertSettled();
 const saved=await f.service.store.submit({id:'plan-fresh-approval',client:'phone',type:'confirm',confirmationId:f.card.id});assert.equal(saved.taskIds.length,2);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('a completed plan is retained in the original archive and another original plan can be approved',async t=>{
 const f=await fixture(t);await f.service.store.submit(approve(f));const next=await f.service.store.submit({id:'second-plan-preview',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'再生成一份新的虚构完整安排，先确认再保存。'}),id=next.confirmationIds[0];
 assert(id&&id!==f.card.id);await f.service.store.submit({id:'second-plan-approve',client:'phone',type:'confirm',confirmationId:id});assert.equal(f.service.store.snapshot().tasks.length,4);await makeCoreFictionalBackup(f.service.store);
});
test('a clock that advances during asynchronous preparation does not spuriously expire the exact original deadline',async t=>{
 let tick=0;const base=Date.parse('2026-11-26T08:00:00+08:00'),f=await fixture(t,{now:()=>new Date(base+tick++)});
 const receipt=await f.service.store.submit(approve(f));assert.equal(receipt.taskPlanComplete,true);assert.equal(f.service.store.snapshot().tasks.length,2);await makeCoreFictionalBackup(f.service.store);
});
function changedBackup(backup,change){
 backup=structuredClone(backup);const state=JSON.parse(backup.stateJson);change(state);
 Object.values(state.operations).sort((a,b)=>b.receipt.revision-a.receipt.revision)[0].stateDigest=businessStateDigest(state);
 backup.stateJson=JSON.stringify(state,null,2)+'\n';backup.stateSha256=createHash('sha256').update(backup.stateJson).digest('hex');const{payloadSha256,...payload}=backup;backup.payloadSha256=historyDigest(payload);return backup;
}
test('recomputed transport hashes cannot replace the original frozen plan or saved task identifiers',async t=>{
 const f=await fixture(t),pending=await makeCoreFictionalBackup(f.service.store),core=f.service.store.backend.host.core;verifyCoreFictionalBackup(pending,core);
 assert.throws(()=>verifyCoreFictionalBackup(changedBackup(pending,state=>{state.confirmations[0].taskPlanReview.job.steps[0].arguments.title='虚构篡改原计划';}),core),/冻结任务|依据已变化/);
 await f.service.store.submit(approve(f));const saved=await makeCoreFictionalBackup(f.service.store);
 assert.throws(()=>verifyCoreFictionalBackup(changedBackup(saved,state=>{const card=state.confirmations[0];for(const receipt of[card.receipt,...Object.values(state.operations).map(row=>row.receipt).filter(row=>row.taskPlanJobId)]){receipt.taskIds=[...receipt.taskIds].reverse();receipt.taskId=receipt.taskIds[0];}}),core),/回执任务与核心步骤不同/);
});
test('a never-started confirmation recovers after its card expires without locking out later messages',async t=>{
 const f=await fixture(t),runner=f.service.store.backend.host.core.ProjectJobRunner,original=runner.prototype.startConfirmed;runner.prototype.startConfirmed=async()=>{throw Error('Fictional pre-authorization shutdown');};
 try{await assert.rejects(f.service.store.submit(approve(f)),/pre-authorization shutdown/);}finally{runner.prototype.startConfirmed=original;}
 f.time='2026-11-28T08:00:00+08:00';await f.reopen();const recovered=await f.service.store.submit(approve(f));assert.equal(recovered.taskPlanExpired,true);assert.equal(f.service.store.snapshot().tasks.length,0);
 await f.service.store.submit({id:'after-expired-interruption',client:'phone',type:'capture',content:'虚构后续灵感仍能保留。'});await f.service.store.backend.assertSettled();await makeCoreFictionalBackup(f.service.store);
});
test('a process lost immediately after the original metadata claim recovers as not-started without dispatching a task',async t=>{
 const f=await fixture(t),host=f.service.store.backend.host,ledger=host.core.OperationLedger,original=ledger.prototype.claim;
 ledger.prototype.claim=async function(input){const result=await original.call(this,input);if(input.toolName==='project_job_metadata'&&input.arguments.fromRevision===null)throw Error('Fictional crash immediately after original metadata claim');return result;};
 try{await assert.rejects(f.service.store.submit(approve(f)),/crash immediately after original metadata claim/);}finally{ledger.prototype.claim=original;}
 assert.equal((await host.store.readTaskDb({readOnly:true})).tasks.length,0);await f.reopen();const recovered=await f.service.store.submit(approve(f));assert.equal(recovered.taskPlanOutcome,'not-started');assert.equal(f.service.store.snapshot().tasks.length,0);await f.service.store.backend.assertSettled();
 const saved=await f.service.store.submit({id:'plan-after-metadata-claim',client:'phone',type:'confirm',confirmationId:f.card.id});assert.equal(saved.taskIds.length,2);assert.equal(f.models,1);await makeCoreFictionalBackup(f.service.store);
});
test('a partial plan that expires refuses continuation before saving an intent and can still stop its remainder',async t=>{
 const f=await fixture(t);await saveFirstOnly(f);f.time='2026-11-28T08:00:00+08:00';await f.reopen();const before=await f.facts();
 await assert.rejects(f.service.store.submit({id:'expired-partial-resume',client:'phone',type:'confirm',confirmationId:f.card.id}),/到期/);assert.deepEqual(await f.facts(),before);await f.service.store.backend.assertSettled();
 await f.service.store.submit({id:'stop-expired-remainder',client:'mac-b',type:'cancelConfirmation',confirmationId:f.card.id});assert.equal(f.service.store.snapshot().tasks.length,1);await makeCoreFictionalBackup(f.service.store);
});
