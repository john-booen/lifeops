import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundle,owned;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT)bundle=await realpath(process.env.LIFEOPS_CORE_PREBUILT);else{owned=await realpath(await mkdtemp(join(tmpdir(),'lifeops-move-form-core-')));bundle=owned;const{buildFictionalCore}=await import('./build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundle});}});
after(async()=>{if(owned)await rm(owned,{recursive:true,force:true});});
async function fixture(t,{afterCanonical}={}){
 const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-move-form-'))),options={bundleDirectory:bundle,afterCanonical,fixtureResponses:()=>{throw Error('Direct batch moves must not call a model');}};
 let service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:options});
 t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});
 const send=async c=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(c)});return{http:r.status,...await r.json()};};
 for(const [i,input]of [
  {title:'虚构同名跨月任务',date:'2026-11-28',endDate:'2026-12-04',scheduleMode:'window',dueDate:'2026-12-05',dueTime:'17:30'},
  {title:'虚构同名跨月任务',date:'2026-11-29',startTime:'15:00',endTime:'15:30',dueDate:'2026-12-02',dueTime:'18:00'},
  {title:'虚构未选择邻项',date:'2026-11-29'}].entries())assert.equal((await send({id:'move-seed-'+i,client:'mac-a',type:'createManualTask',input})).http,200);
 const tasks=service.store.snapshot().tasks,command={id:'move-preview',client:'mac-a',type:'proposeTaskMove',targetDate:'2026-12-01',targets:tasks.slice(0,2).map(r=>({taskId:r.id,taskTitle:r.title,expectedVersion:r.version}))};
 return{folder,send,tasks,command,get service(){return service;},async reopen(){await service.close();service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:options});}};
}
const approve=(card,id='move-confirm')=>({id,client:'phone',type:'confirm',confirmationId:card.id});
async function facts(f){const h=f.service.store.backend.host;return Promise.all([h.store.taskDbPath(),h.store.taskMirrorPath(),new h.core.OperationLedger(h.store).filePath].map(p=>h.store.readPath(p)));}
test('one direct card freezes all exact targets and dates without changing task, mirror or write ledger',async t=>{
 const f=await fixture(t),before=await facts(f),p=await f.send(f.command);assert.equal(p.http,200,p.error);assert.deepEqual(await facts(f),before);assert.equal(p.state.confirmations.length,1);
 const card=p.state.confirmations[0];assert.equal(card.kind,'core-task-move-form');assert.equal(card.changes.length,2);assert.deepEqual(card.changes.map(r=>r.taskId),f.command.targets.map(r=>r.taskId));assert.equal(card.changes[0].after.endDate,'2026-12-07');assert.equal(card.changes[0].after.dueDate,'2026-12-05');assert.equal(card.deadlineWarnings.length,1);
 const repeat=await f.send(f.command);assert.equal(repeat.http,200,repeat.error);assert(repeat.receipt.replayed);assert.equal(repeat.state.confirmations.length,1);assert.deepEqual(await facts(f),before);
});
test('cross-client confirmation saves the complete batch once and preserves each duration, hard deadline and same-title neighbour',async t=>{
 const f=await fixture(t),p=await f.send(f.command);assert.equal(p.http,200,p.error);const card=p.state.confirmations[0];await f.reopen();const saved=await f.send(approve(card));assert.equal(saved.http,200,saved.error);
 assert.deepEqual(saved.state.tasks.map(r=>r.id),f.tasks.map(r=>r.id));assert.equal(saved.state.tasks[0].date,'2026-12-01');assert.equal(saved.state.tasks[0].endDate,'2026-12-07');assert.equal(saved.state.tasks[0].dueDate,'2026-12-05');assert.equal(saved.state.tasks[1].date,'2026-12-01');assert.equal(saved.state.tasks[1].startTime,'15:00');assert.equal(saved.state.tasks[1].dueTime,'18:00');assert.deepEqual(saved.state.tasks[2],f.tasks[2]);assert.deepEqual(saved.receipt.taskIds,f.tasks.slice(0,2).map(r=>r.id));
 const before=await facts(f),repeat=await f.send({...approve(card,'move-repeat'),client:'mac-b'});assert.equal(repeat.http,200,repeat.error);assert(repeat.receipt.replayed);assert.deepEqual(await facts(f),before);
 const h=f.service.store.backend.host,ledger=await new h.core.OperationLedger(h.store).readFullHistory();assert.equal(ledger.records.filter(r=>r.operationId===saved.receipt.coreOperationId&&r.toolName==='update_tasks').length,1);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),h.core);
});
test('cancelling the whole batch writes neither original facts nor ledger and never turns into approval',async t=>{
 const f=await fixture(t),p=await f.send(f.command);assert.equal(p.http,200,p.error);const card=p.state.confirmations[0],before=await facts(f);const cancelled=await f.send({id:'move-cancel',client:'mac-b',type:'cancelConfirmation',confirmationId:card.id});assert.equal(cancelled.http,200,cancelled.error);assert.deepEqual(await facts(f),before);assert.equal((await f.send(approve(card))).http,409);assert.deepEqual(await facts(f),before);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.service.store.backend.host.core);
});
test('one stale member refuses the entire batch before dispatch and an unrelated change remains independent',async t=>{
 for(const targetChanged of [true,false]){const f=await fixture(t),p=await f.send(f.command);assert.equal(p.http,200,p.error);const card=p.state.confirmations[0],r=f.tasks[targetChanged?1:2];assert.equal((await f.send({id:'move-concurrent',client:'mac-b',type:'setTaskCompletion',taskId:r.id,expectedVersion:r.version,completed:true})).http,200);const before=await facts(f),saved=await f.send(approve(card));if(targetChanged){assert.equal(saved.http,409,saved.error);assert.deepEqual(await facts(f),before);}else{assert.equal(saved.http,200,saved.error);assert(saved.state.tasks[2].completed);}}
});
test('bad dates, missing or duplicate targets, wrong titles, stale versions and extra fields refuse without original writes',async t=>{
 const f=await fixture(t),before=await facts(f);for(const change of [{targetDate:'2026-02-30'},{targetDate:'明天'},{targets:[]},{targets:[f.command.targets[0],f.command.targets[0]]},{targets:[{...f.command.targets[0],taskTitle:'错误标题'}]},{targets:[{...f.command.targets[0],expectedVersion:2}]},{dueDate:'2027-01-01'}]){const r=await f.send({...f.command,...change});assert([400,409].includes(r.http),r.error);assert.deepEqual(await facts(f),before);}
 const p=await f.send(f.command);assert.equal(p.http,200,p.error);assert.equal((await f.send({...approve(p.state.confirmations[0]),targetDate:'2027-01-01'})).http,400);assert.deepEqual(await facts(f),before);
});
test('lost shared acknowledgement reconciles the existing original batch without another native dispatch',async t=>{
 let fault=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='move-confirm'&&fault){fault=false;throw Error('fictional batch receipt lost');}}}),p=await f.send(f.command);assert.equal(p.http,200,p.error);const command=approve(p.state.confirmations[0]);assert.equal((await f.send(command)).http,500);const h=f.service.store.backend.host,before=await facts(f),proto=h.core.AgentRuntime.prototype,original=proto.executeToolCall;proto.executeToolCall=()=>{throw Error('Already saved batch must not dispatch again');};try{const saved=await f.send(command);assert.equal(saved.http,200,saved.error);assert.deepEqual(await facts(f),before);}finally{proto.executeToolCall=original;}
});
test('an independently restored pending card confirms once and its one original Undo restores the whole batch',async t=>{
 const f=await fixture(t),p=await f.send(f.command);assert.equal(p.http,200,p.error);const backup=await makeCoreFictionalBackup(f.service.store),root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-move-restore-'))),folder=join(root,'restored');await restoreCoreFictionalBackup(folder,backup,{bundleDirectory:bundle});const service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory:bundle,fixtureResponses:()=>{throw Error('No model');}}});t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
 const saved=await service.store.submit(approve(p.state.confirmations[0]));assert.equal(saved.taskIds.length,2);const detail=await service.store.backend.readUndoDetails(service.store.snapshot(),'move-confirm'),target=detail.targets.find(r=>r.available);assert(target);await service.store.submit({id:'move-undo',client:'mac-b',type:'undoOperation',targetOperationId:'move-confirm',targetCoreOperationId:target.coreOperationId,expectedReceiptSha256:detail.receiptSha256,expectedUndoSha256:target.undoSha256});const restored=service.store.snapshot().tasks;for(const [i,row]of restored.entries()){const {updatedAt:_,version,coreRecordRevision,...actual}=row,{updatedAt:__,version:___,coreRecordRevision:____,...original}=f.tasks[i];assert.deepEqual(actual,original);}verifyCoreFictionalBackup(await makeCoreFictionalBackup(service.store),service.store.backend.host.core);
});
test('recomputed outer hashes cannot change saved date targets or discard the original batch card',async t=>{
 const f=await fixture(t),p=await f.send(f.command);assert.equal(p.http,200,p.error);assert.equal((await f.send(approve(p.state.confirmations[0]))).http,200);const original=await makeCoreFictionalBackup(f.service.store),core=f.service.store.backend.host.core;
 for(const edit of [s=>{s.confirmations[0].sourceCommand.targetDate='2027-01-01';},s=>{s.confirmations[0].receipt.taskIds=[f.tasks[2].id];},s=>{s.confirmations=[];}]){const b=structuredClone(original),s=JSON.parse(b.stateJson);edit(s);Object.values(s.operations).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1).stateDigest=businessStateDigest(s);b.stateJson=JSON.stringify(s,null,2)+'\n';b.stateSha256=createHash('sha256').update(b.stateJson).digest('hex');const{payloadSha256,...payload}=b;b.payloadSha256=historyDigest(payload);assert.throws(()=>verifyCoreFictionalBackup(b,core),/改期|确认/u);}
});
test('a mirror failure rolls the entire batch back and a newly reviewed card can save after the failed original is retained',async t=>{
 const f=await fixture(t),p=await f.send(f.command);assert.equal(p.http,200,p.error);const h=f.service.store.backend.host,before=(await facts(f)).slice(0,2),original=h.files.app.vault.process;let fault=true;
 h.files.app.vault.process=async function(file,update){if(file.path===h.store.taskMirrorPath()&&fault){fault=false;throw Error('fictional batch mirror disk failure');}return original.call(this,file,update);};
 const failed=await f.send(approve(p.state.confirmations[0]));h.files.app.vault.process=original;assert.equal(failed.http,400,failed.error);assert.deepEqual((await facts(f)).slice(0,2),before);assert.equal(f.service.store.backend.pending,null);
 const next=await f.send({...f.command,id:'move-new-preview'});assert.equal(next.http,200,next.error);const saved=await f.send(approve(next.state.confirmations.at(-1),'move-new-confirm'));assert.equal(saved.http,200,saved.error);const ledger=await new h.core.OperationLedger(h.store).readFullHistory();assert(ledger.records.some(r=>r.operationId==='shared-date:'+p.state.confirmations[0].id&&r.status==='failed'));verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),h.core);
});
test('a complete twenty-task form produces one card and one original transaction without dropping later items',async t=>{
 const f=await fixture(t);for(let i=3;i<21;i++)assert.equal((await f.send({id:'move-extra-'+i,client:'mac-a',type:'createManualTask',input:{title:'虚构整批第'+i+'项',date:'2026-11-29',dueDate:'2026-12-06'}})).http,200);
 const selected=f.service.store.snapshot().tasks.filter(r=>r.id!==f.tasks[2].id),c={...f.command,targets:selected.map(r=>({taskId:r.id,taskTitle:r.title,expectedVersion:r.version}))};assert.equal(c.targets.length,20);const before=await facts(f),p=await f.send(c);assert.equal(p.http,200,p.error);assert.equal(p.state.confirmations[0].changes.length,20);assert.deepEqual(await facts(f),before);const saved=await f.send(approve(p.state.confirmations[0]));assert.equal(saved.http,200,saved.error);assert.equal(saved.receipt.taskIds.length,20);assert(saved.state.tasks.filter(r=>r.id!==f.tasks[2].id).every(r=>r.date==='2026-12-01'));assert.deepEqual(saved.state.tasks.find(r=>r.id===f.tasks[2].id),f.tasks[2]);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.service.store.backend.host.core);
});
test('leap-month and year boundaries preserve the exact period span while already-matching batches do not write',async t=>{
 for(const [date,end]of [['2028-02-27','2028-03-04'],['2026-12-29','2027-01-04']]){const f=await fixture(t),c={...f.command,targetDate:date,targets:[f.command.targets[0]]},p=await f.send(c);assert.equal(p.http,200,p.error);assert.equal(p.state.confirmations[0].changes[0].after.endDate,end);const saved=await f.send(approve(p.state.confirmations[0]));assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks[0].endDate,end);assert.equal(saved.state.tasks[0].dueDate,f.tasks[0].dueDate);const before=await facts(f),r=saved.state.tasks[0],noop=await f.send({...c,id:'move-noop',targets:[{taskId:r.id,taskTitle:r.title,expectedVersion:r.version}]});assert.equal(noop.http,400,noop.error);assert.match(noop.error,/无需重复/u);assert.deepEqual(await facts(f),before);}
});
test('a mixed batch keeps an already-matching member at its original version while moving every other selected member',async t=>{
 const f=await fixture(t),p=await f.send({...f.command,targetDate:'2026-11-29'});assert.equal(p.http,200,p.error);const saved=await f.send(approve(p.state.confirmations[0]));assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks[0].date,'2026-11-29');assert.equal(saved.state.tasks[0].version,2);assert.deepEqual(saved.state.tasks[1],f.tasks[1]);assert.equal(saved.receipt.taskVersions[f.tasks[1].id],1);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.service.store.backend.host.core);
});
