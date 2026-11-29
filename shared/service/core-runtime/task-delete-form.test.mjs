import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
import {openFictionalCoreHost} from './host.mjs';
import {projectCoreTasks} from './projection.mjs';
import {proposeTaskDeleteForm} from './task-delete-form.mjs';
import {historyDigest,businessStateDigest} from '../history.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundle,owned;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT)bundle=await realpath(process.env.LIFEOPS_CORE_PREBUILT);else{owned=await realpath(await mkdtemp(join(tmpdir(),'lifeops-delete-form-core-')));bundle=owned;const{buildFictionalCore}=await import('./build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundle});}});
after(async()=>{if(owned)await rm(owned,{recursive:true,force:true});});
async function fixture(t,{afterCanonical}={}){
 const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-delete-form-'))),options={bundleDirectory:bundle,afterCanonical,fixtureResponses:()=>{throw Error('A direct deletion must not call a model');}};
 let service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:options});
 t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});
 const send=async c=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(c)});return{http:r.status,...await r.json()};};
 for(const id of ['delete-form-first','delete-form-other'])assert.equal((await send({id,client:'mac-a',type:'createManualTask',input:{title:'虚构同名周任务',date:'2026-11-23',endDate:'2026-12-01',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}})).http,200);
 const [task,other]=service.store.snapshot().tasks,command={id:'delete-form-preview',client:'mac-a',type:'proposeTaskDelete',taskId:task.id,taskTitle:task.title,expectedVersion:task.version};
 return{folder,send,task,other,command,get service(){return service;},async reopen(){await service.close();service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:options});}};
}
const confirm=(card,id='delete-form-confirm')=>({id,client:'phone',type:'confirm',confirmationId:card.id});
async function facts(f){const h=f.service.store.backend.host;return Promise.all([h.store.taskDbPath(),h.store.taskMirrorPath(),new h.core.OperationLedger(h.store).filePath].map(p=>h.store.readPath(p)));}
test('direct form deletion freezes an exact ID and original core card while same-title tasks and write ledger stay unchanged',async t=>{
 const f=await fixture(t),before=await facts(f),p=await f.send(f.command);assert.equal(p.http,200,p.error);assert.deepEqual(await facts(f),before);assert.equal(p.state.tasks.length,2);
 const card=p.state.confirmations[0];assert.equal(card.kind,'core-task-delete-form');assert.equal(card.action.type,'delete_task');assert.deepEqual(card.action.taskIds,[f.task.id]);assert.equal(card.action.expectedTargetRevisions['task:'+f.task.id],f.task.coreRecordRevision);
 const repeat=await f.send(f.command);assert.equal(repeat.http,200);assert(repeat.receipt.replayed);assert.equal(repeat.state.confirmations.length,1);assert.deepEqual(await facts(f),before);
});
test('a phone confirms a restored form card once and a duplicate Mac approval never deletes its same-title neighbour',async t=>{
 const f=await fixture(t),p=await f.send(f.command),card=p.state.confirmations[0];await f.reopen();const saved=await f.send(confirm(card));assert.equal(saved.http,200,saved.error);assert.deepEqual(saved.state.tasks,[f.other]);assert.equal(saved.receipt.taskId,f.task.id);assert.equal(saved.receipt.coreOperationId,'confirmed:'+card.action.id);
 const before=await facts(f),repeat=await f.send({...confirm(card,'delete-form-repeat'),client:'mac-b'});assert.equal(repeat.http,200,repeat.error);assert(repeat.receipt.replayed);assert.deepEqual(await facts(f),before);
 const ledger=await new f.service.store.backend.host.core.OperationLedger(f.service.store.backend.host.store).readFullHistory();assert.equal(ledger.records.filter(r=>r.operationId===saved.receipt.coreOperationId).length,1);
});
test('explicit cancellation retains both tasks and cannot later be converted into approval',async t=>{
 const f=await fixture(t),p=await f.send(f.command),card=p.state.confirmations[0],before=await facts(f),cancel=await f.send({id:'delete-form-cancel',client:'mac-b',type:'cancelConfirmation',confirmationId:card.id});assert.equal(cancel.http,200,cancel.error);assert.equal(cancel.receipt.confirmationDecision,'cancelled');assert.deepEqual(await facts(f),before);assert.equal((await f.send(confirm(card))).http,409);assert.deepEqual(await facts(f),before);
 assert.equal((await f.send({id:'delete-form-cancel-again',client:'phone',type:'cancelConfirmation',confirmationId:card.id})).http,200);
});
test('wrong titles, stale versions and extra approval fields refuse before an original task or ledger write',async t=>{
 const f=await fixture(t),before=await facts(f);for(const c of [{...f.command,taskTitle:'虚构另一标题'},{...f.command,expectedVersion:2},{...f.command,taskIds:[f.other.id]}]){assert([400,409].includes((await f.send(c)).http));assert.deepEqual(await facts(f),before);}
 const p=await f.send(f.command);const denied=await f.send({...confirm(p.state.confirmations[0]),taskId:f.other.id});assert.equal(denied.http,400,denied.error);assert.deepEqual(await facts(f),before);
});
test('changing the target expires the card and changing only its neighbour does not change the target selected for deletion',async t=>{
 for(const changeTarget of [true,false]){const f=await fixture(t),p=await f.send(f.command),card=p.state.confirmations[0],selected=changeTarget?f.task:f.other;
  assert.equal((await f.send({id:'delete-form-change',client:'mac-b',type:'setTaskCompletion',taskId:selected.id,expectedVersion:selected.version,completed:true})).http,200);const before=await facts(f),saved=await f.send(confirm(card));
  if(changeTarget){assert.equal(saved.http,409);assert.deepEqual(await facts(f),before);}else{assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks.length,1);assert.equal(saved.state.tasks[0].id,f.other.id);assert(saved.state.tasks[0].completed);}
 }
});
test('loss of the shared acknowledgement after canonical deletion reconciles the original without another native dispatch',async t=>{
 let fault=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='delete-form-confirm'&&fault){fault=false;throw Error('fictional form delete receipt lost');}}}),p=await f.send(f.command),command=confirm(p.state.confirmations[0]);assert.equal((await f.send(command)).http,500);
 const h=f.service.store.backend.host;assert.equal((await h.store.readTaskDb({readOnly:true})).tasks.length,1);const before=await facts(f),proto=h.core.OperationLedger.prototype,claim=proto.claim,operationId='confirmed:'+p.state.confirmations[0].action.id;
 proto.claim=function(input,...args){if(input.operationId===operationId)throw Error('A saved deletion must never dispatch again');return claim.call(this,input,...args);};
 try{const saved=await f.send(command);assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks.length,1);assert.deepEqual(await facts(f),before);}finally{proto.claim=claim;}
});
test('an independently restored pending card deletes once, validates its original transaction and supports explicit original undo',async t=>{
 const f=await fixture(t),p=await f.send(f.command),backup=await makeCoreFictionalBackup(f.service.store),independent=await realpath(await mkdtemp(join(tmpdir(),'lifeops-form-independent-'))),folder=join(independent,'restored');await restoreCoreFictionalBackup(folder,backup,{bundleDirectory:bundle});
 const service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory:bundle,fixtureResponses:()=>{throw Error('No model');}}});t.after(async()=>{await service.close();await rm(independent,{recursive:true,force:true});});
 const send=async c=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(c)});return{http:r.status,...await r.json()};},command=confirm(p.state.confirmations[0]),saved=await send(command);assert.equal(saved.http,200,saved.error);
 const final=await makeCoreFictionalBackup(service.store);verifyCoreFictionalBackup(final,service.store.backend.host.core);
 const detail=await service.store.backend.readUndoDetails(service.store.snapshot(),command.id),target=detail.targets.find(r=>r.available);assert(target);
 const undone=await send({id:'delete-form-undo',client:'mac-b',type:'undoOperation',targetOperationId:command.id,targetCoreOperationId:target.coreOperationId,expectedReceiptSha256:detail.receiptSha256,expectedUndoSha256:target.undoSha256});assert.equal(undone.http,200,undone.error);assert.equal(undone.state.tasks.length,2);assert.equal(undone.state.tasks.find(r=>r.id===f.task.id).dueDate,f.task.dueDate);
 const repeat=await send(confirm(p.state.confirmations[0],'delete-form-after-undo'));assert.equal(repeat.http,200,repeat.error);assert.equal(repeat.state.tasks.length,2);verifyCoreFictionalBackup(await makeCoreFictionalBackup(service.store),service.store.backend.host.core);
});
test('backup validation rejects a forged deletion target or a removed original form card even with refreshed outer hashes',async t=>{
 const f=await fixture(t),p=await f.send(f.command),saved=await f.send(confirm(p.state.confirmations[0]));assert.equal(saved.http,200,saved.error);const backup=await makeCoreFictionalBackup(f.service.store),core=f.service.store.backend.host.core;
 for(const change of [state=>{state.confirmations[0].receipt.taskId=f.other.id;},state=>{state.confirmations=[];}]){const forged=structuredClone(backup),state=JSON.parse(forged.stateJson);change(state);Object.values(state.operations).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1).stateDigest=businessStateDigest(state);forged.stateJson=JSON.stringify(state,null,2)+'\n';forged.stateSha256=createHash('sha256').update(forged.stateJson).digest('hex');const{payloadSha256,...payload}=forged;forged.payloadSha256=historyDigest(payload);assert.throws(()=>verifyCoreFictionalBackup(forged,core),/删除|确认/u);}
});
test('a parent with a private child cannot be deleted through the form and neither fact nor ledger is changed',async t=>{
 const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-delete-parent-'))),h=await openFictionalCoreHost({folder,bundleDirectory:bundle,create:true});t.after(async()=>{await h.close();await rm(folder,{recursive:true,force:true});});let parent;
 assert((await h.runtime.executeLocalOperation('fictional-parent-seed',{},async s=>{parent=await s.createTask({title:'虚构父任务'});await s.createTask({title:'FICTIONAL_PRIVATE_CHILD',parentTaskId:parent.id,sourceNotePath:'Private/child.md'});})).success);
 h.store.settings.privacy.excludedVaultPrefixes=['Private'];const state={};projectCoreTasks(state,(await h.store.readTaskDb({readOnly:true})).tasks,h.core.recordRevision,h.core.taskFormUtilities);const row=state.tasks.find(t=>t.id===parent.id),paths=[h.store.taskDbPath(),h.store.taskMirrorPath(),new h.core.OperationLedger(h.store).filePath],before=await Promise.all(paths.map(p=>h.store.readPath(p)));
 await assert.rejects(proposeTaskDeleteForm(state,{id:'delete-private-parent',client:'mac-a',type:'proposeTaskDelete',taskId:row.id,taskTitle:row.title,expectedVersion:row.version},h,()=>new Date('2026-11-29T11:00:00+08:00')),/子任务/u);assert.deepEqual(await Promise.all(paths.map(p=>h.store.readPath(p))),before);assert.equal(state.confirmations,undefined);
});
test('a mirror disk failure rolls back deletion and releases the shared intent so a new reviewed card can succeed',async t=>{
 const f=await fixture(t),p=await f.send(f.command),h=f.service.store.backend.host,before=(await facts(f)).slice(0,2),process=h.files.app.vault.process;let fail=true;
 h.files.app.vault.process=async function(file,update){if(file.path===h.store.taskMirrorPath()&&fail){fail=false;throw Error('fictional delete mirror disk failure');}return process.call(this,file,update);};
 const failed=await f.send(confirm(p.state.confirmations[0]));h.files.app.vault.process=process;assert.equal(failed.http,400,failed.error);assert.deepEqual((await facts(f)).slice(0,2),before);assert.equal(f.service.store.backend.pending,null);
 const next=await f.send({...f.command,id:'delete-form-new-preview'});assert.equal(next.http,200,next.error);const saved=await f.send(confirm(next.state.confirmations.at(-1),'delete-form-new-confirm'));assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks.length,1);
 const ledger=await new h.core.OperationLedger(h.store).readFullHistory();assert(ledger.records.some(r=>r.operationId==='confirmed:'+p.state.confirmations[0].action.id&&r.status==='failed'));
});
