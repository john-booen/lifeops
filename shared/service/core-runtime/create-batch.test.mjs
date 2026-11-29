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
import {makeCoreFictionalBackup,verifyCoreFictionalBackup,restoreCoreFictionalBackup} from './backup.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-create-batch-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const titles=['虚构整份银纸','虚构整份蓝纸','虚构整份紫纸'];
async function fixture(t,options={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-create-batch-')));let service,models=0;
  const coreRuntime={bundleDirectory,...options,fixtureResponses:({command})=>{models++;return command.id==='batch-undo'
    ?[fixtureReply('',[{id:'fictional-undo-whole-creation',name:'undo_latest_operation',arguments:{}}]),fixtureReply('已撤销整份虚构新建。')]
    :[fixtureReply('',titles.map((title,index)=>({id:'fictional-create-child-'+index,name:'create_task',arguments:{title,date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}})))];}};
  const open=async folder=>{service=await startFictionalServer({folder:folder??join(root,'service'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open();
  t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath()].map(path=>host.store.readPath(path)));};
  const before=await facts(),host=service.store.backend.host,ledgerBefore=await host.store.readPath(new host.core.OperationLedger(host.store).filePath);
  const created=await service.store.submit({id:'batch-creation-preview',client:'phone',type:'startChat',content:'新建虚构整份银纸、虚构整份蓝纸和虚构整份紫纸，都在11月26日至12月2日期间完成，另有12月3日17:30必须截止；先给一张确认卡，等我确认再保存。'}),card=service.store.snapshot().confirmations[0];
  assert.equal(card.support,'task-create-batch');assert.equal(card.status,'pending');assert.equal(card.action.toolBatch.length,3);assert.deepEqual(await facts(),before);assert.equal(await host.store.readPath(new host.core.OperationLedger(host.store).filePath),ledgerBefore);
  return {root,before,facts,card,conversationId:created.conversationId,get models(){return models;},get service(){return service;},async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'independent'),backup,{bundleDirectory});await open(join(root,'independent'));}};
}
const approval=f=>({id:'batch-phone-confirm',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});
test('one phone approval saves all frozen creations in one original core transaction, retaining independent deadlines',async t=>{
  const f=await fixture(t),pending=await makeCoreFictionalBackup(f.service.store);await f.restore(pending);
  const receipt=await f.service.store.submit(approval(f)),state=f.service.store.snapshot();assert.equal(receipt.taskIds.length,3);assert.equal(state.tasks.length,3);assert.equal(f.models,1);
  assert.deepEqual(state.tasks.map(row=>row.title),titles);for(const task of state.tasks){assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');assert.equal(task.captureId,state.captures[0].id);}
  const host=f.service.store.backend.host,ledger=await host.store.readJson(new host.core.OperationLedger(host.store).filePath,{records:[]}),records=ledger.records.filter(row=>row.toolName==='shared_confirm_create_batch');assert.equal(records.length,1);assert.equal(records[0].status,'verified');assert.equal(records[0].result.undo.kind,'restore_guarded_files');
  const duplicate=await f.service.store.submit({id:'batch-mac-repeat',client:'mac-a',type:'confirm',confirmationId:f.card.id});assert(duplicate.replayed);assert.deepEqual(f.service.store.snapshot().tasks,state.tasks);assert.equal(f.models,1);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),host.core);
});
test('failure during the second original create handler commits no partial batch and the original approval can safely retry',async t=>{
  const f=await fixture(t),tool=f.service.store.backend.host.core.getLifeOpsTool('create_task'),execute=tool.execute;let reached=0;
  tool.execute=async(...args)=>{const result=await execute(...args);reached++;if(reached===2)throw Error('Fictional second creation failed before commit');return result;};
  try{await assert.rejects(f.service.store.submit(approval(f)),/second creation failed/);}finally{tool.execute=execute;}
  assert.equal(reached,2);assert.deepEqual(await f.facts(),f.before);assert.equal(f.service.store.snapshot().tasks.length,0);assert.equal(f.service.store.snapshot().confirmations[0].status,'pending');
  const saved=await f.service.store.submit(approval(f));assert.equal(saved.taskIds.length,3);assert.equal(f.service.store.snapshot().tasks.length,3);assert.equal(f.models,1);
});
test('a lost shared receipt reopens the already committed whole batch without invoking any creation again',async t=>{
  let lose=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='batch-phone-confirm'&&lose){lose=false;throw Error('Fictional bulk shared receipt lost');}}});
  await assert.rejects(f.service.store.submit(approval(f)),/bulk shared receipt lost/);assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,3);
  await f.reopen();const saved=await f.service.store.submit(approval(f));assert(saved.replayed);assert.equal(saved.taskIds.length,3);assert.equal(f.service.store.snapshot().tasks.length,3);assert.equal(f.models,1);
});
test('undo reverses the whole confirmed creation and the saved historical card still verifies and restores',async t=>{
  const f=await fixture(t);await f.service.store.submit(approval(f));await f.service.store.submit({id:'batch-undo',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'撤销上一步'});
  assert.deepEqual(await f.facts(),f.before);assert.equal(f.service.store.snapshot().tasks.length,0);const backup=await makeCoreFictionalBackup(f.service.store);verifyCoreFictionalBackup(backup,f.service.store.backend.host.core);await f.restore(backup);assert.equal(f.service.store.snapshot().tasks.length,0);
  const again=await f.service.store.submit({id:'batch-confirm-after-undo',client:'mac-a',type:'confirm',confirmationId:f.card.id});assert(again.replayed);assert.equal(f.service.store.snapshot().tasks.length,0);
});
test('rewriting displayed saved task IDs cannot override the original creation transaction in a recomputed backup',async t=>{
  const f=await fixture(t);await f.service.store.submit(approval(f));const backup=await makeCoreFictionalBackup(f.service.store),state=JSON.parse(backup.stateJson),card=state.confirmations[0];
  card.receipt.taskIds=[...card.receipt.taskIds].reverse();state.operations['batch-phone-confirm'].receipt.taskIds=[...card.receipt.taskIds];
  const last=Object.values(state.operations).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1);last.stateDigest=businessStateDigest(state);backup.stateJson=JSON.stringify(state,null,2)+'\n';backup.stateSha256=createHash('sha256').update(backup.stateJson).digest('hex');const {payloadSha256,...payload}=backup;backup.payloadSha256=historyDigest(payload);
  assert.throws(()=>verifyCoreFictionalBackup(backup,f.service.store.backend.host.core),/回执任务与核心事务不同/);
});
