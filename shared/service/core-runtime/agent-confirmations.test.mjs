import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';
import {turnMailboxFromFiles} from './turn-storage.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-confirm-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t,{taskCount=4,...options}={}){
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-confirm-')));
  let modelRequests=0;
  const coreRuntime={bundleDirectory,fixtureResponses:({state,command})=>{modelRequests++;if(command.id==='after-short-followup')return[fixtureReply('虚构：已核对当前修改回执。')];return [
    fixtureReply('',[{id:'fictional-update-preview',name:'update_tasks',arguments:{updates:state.tasks.map((row,i)=>({taskIdOrTitle:row.id,title:'虚构新标题'+(i+1)}))}}]),fixtureReply('已准备一份虚构修改计划，确认后保存。')
  ];},...options};
  let service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});
  t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});
  const send=async command=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});return{http:r.status,...await r.json()};};
  const first=await send({id:'confirmation-capture',client:'phone',type:'capture',content:'虚构：把几份纸样索引连起来做。'});
  for(let i=0;i<taskCount;i++)await send({id:'confirmation-task-'+i,client:'mac-a',type:'createTask',captureId:first.receipt.captureId,title:'虚构旧标题'+(i+1),date:'2026-11-24',endDate:'2026-12-02',scheduleMode:'window'});
  return{folder,send,taskCount,conversationId:first.receipt.conversationId,get modelRequests(){return modelRequests;},get service(){return service;},async reopen(){await service.close();service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});}};
}
test('chat-generated batch preview is retained as one cross-client card without changing the four original tasks',async t=>{
  const f=await fixture(t),preview=await f.send({id:'batch-preview',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'把这四项虚构旧标题分别改成虚构新标题，先给统一确认卡，等我确认后再保存。'});
  assert.equal(preview.http,200);assert.equal(f.service.store.backend.host.core.DEFAULT_SETTINGS.ai.apiKey,'');
  const mailbox=turnMailboxFromFiles(new Map((await f.service.store.backend.host.files.snapshotFiles()).map(row=>[row.path,row.bytes])));assert.equal(mailbox.jobs.at(-1).result.confirmations.length,1,'The actual AgentLoop must have generated the preview');
  assert.equal(preview.state.confirmations.length,1,'The generated card must survive into shared state');
  assert.ok(preview.state.tasks.every(row=>row.title.startsWith('虚构旧标题')));assert.equal(preview.state.confirmations[0].kind,'core-agent');
});
test('a single reference-only preview stays unchanged until the phone confirms the same frozen card',async t=>{
  const f=await fixture(t,{taskCount:1}),before=f.service.store.snapshot().tasks;
  const p=await f.send({id:'single-reference-preview',client:'mac-b',type:'chat',conversationId:f.conversationId,
    content:'刚才那条，标题改成「虚构新标题1」，先给确认卡。'});
  assert.equal(p.http,200);assert.equal(p.state.confirmations.length,1);
  assert.deepEqual(p.state.tasks,before,'An explicit wait must preserve the only existing task');
  assert.equal(p.state.confirmations[0].kind,'core-agent');
  await f.reopen();
  const saved=await f.send({id:'single-phone-approval',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});
  assert.equal(saved.http,200);assert.equal(f.modelRequests,1);assert.equal(saved.state.tasks[0].title,'虚构新标题1');
  assert.equal(saved.state.tasks[0].version,2);
  for(const key of ['id','date','endDate','scheduleMode','dueDate','dueTime','completed'])assert.deepEqual(saved.state.tasks[0][key],before[0][key]);
  const again=await f.send({id:'single-mac-repeat-approval',client:'mac-a',type:'chat',conversationId:f.conversationId,content:'确定'});
  assert.equal(again.http,200);assert(again.receipt.replayed);assert.equal(f.modelRequests,1);assert.deepEqual(again.state.tasks,saved.state.tasks);
});

const preview=f=>f.send({id:'batch-preview',client:'mac-b',type:'chat',conversationId:f.conversationId,
  content:Array.from({length:f.taskCount},(_,i)=>`把「虚构旧标题${i+1}」改成「虚构新标题${i+1}」`).join('，')+'，先给我确认卡，等我确认后再保存。'});

test('a real creation card holds task/ledger bytes and survives reopen, phone approval, replay and independent restore',async t=>{
  let modelRequests=0;
  const f=await fixture(t,{taskCount:0,fixtureResponses:()=>{modelRequests++;return[fixtureReply('',[{id:'fictional-shared-held-create',name:'create_task',arguments:{title:'虚构手机确认新期间',date:'2026-11-25',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])];}});
  const facts=async()=>{const host=f.service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};
  const before=await facts(),p=await f.send({id:'held-create-preview',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'新建虚构手机确认新期间，11月25日至12月2日期间完成，另有12月3日17:30必须截止，先给确认卡，等我确认再保存。'});
  assert.equal(p.http,200);assert.deepEqual(await facts(),before);assert.equal(p.state.tasks.length,0);assert.equal(p.state.confirmations.length,1);const card=p.state.confirmations[0];assert.equal(card.support,'task-create');assert.equal(card.status,'pending');assert(card.action.content.includes('2026-12-03 17:30'));
  const tamper=await f.send({id:'held-override',client:'phone',type:'confirm',confirmationId:card.id,title:'虚构偷偷替换'});assert.equal(tamper.http,400);assert.deepEqual(await facts(),before);
  await f.reopen();const saved=await f.send({id:'held-phone-confirm',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});assert.equal(saved.http,200);assert.equal(modelRequests,1);assert.equal(saved.state.tasks.length,1);
  const task=(await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks[0];assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');assert.equal(saved.state.tasks[0].captureId,p.state.captures[0].id);
  const replay=await f.send({id:'held-mac-repeat',client:'mac-a',type:'confirm',confirmationId:card.id});assert.equal(replay.http,200);assert(replay.receipt.replayed);assert.equal(modelRequests,1);assert.deepEqual(replay.state.tasks,saved.state.tasks);
  const backup=await makeCoreFictionalBackup(f.service.store),destination=join(f.folder,'..','restored-held-'+randomUUID());verifyCoreFictionalBackup(backup,f.service.store.backend.host.core);
  await restoreCoreFictionalBackup(destination,backup,{bundleDirectory});const restored=await startFictionalServer({folder:destination,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}});
  try{assert.deepEqual(restored.store.snapshot().tasks,saved.state.tasks);assert.equal(restored.store.snapshot().confirmations[0].status,'saved');assert.deepEqual((await restored.store.backend.host.store.readTaskDb({readOnly:true})).tasks,[task]);}finally{await restored.close();await rm(destination,{recursive:true,force:true});}
});
test('a phone confirms all four frozen edits after server reopen, without an extra model call or duplicate writes',async t=>{
  const f=await fixture(t),p=await preview(f),before=p.state.tasks;
  await f.reopen();const saved=await f.send({id:'phone-batch-approve',client:'phone',type:'confirm',confirmationId:p.state.confirmations[0].id});
  assert.equal(saved.http,200);assert.equal(saved.receipt.taskIds.length,4);assert.equal(f.modelRequests,1);
  const messages=saved.state.conversations.find(thread=>thread.id===f.conversationId).messages;
  assert.equal(messages.at(-2).content,'确认整批修改');assert(messages.at(-1).content.includes('已保存4项修改'));
  assert.equal(messages.at(-1).coreReceipts[0].operationId,saved.receipt.coreOperationId);
  for(const task of saved.state.tasks){assert(messages.at(-1).content.includes(task.title));assert(!messages.at(-1).content.includes(task.id));}
  for(const [i,task]of saved.state.tasks.entries()){
    assert.equal(task.title,'虚构新标题'+(i+1));assert.equal(task.version,2);
    for(const key of ['id','date','endDate','scheduleMode','dueDate','dueTime','completed'])assert.deepEqual(task[key],before[i][key]);
  }
  const twice=await f.send({id:'mac-repeat-approve',client:'mac-a',type:'confirm',confirmationId:p.state.confirmations[0].id});
  assert.equal(twice.http,200);assert(twice.receipt.replayed);assert.deepEqual(twice.state.tasks,saved.state.tasks);
});
test('a neighboring two-edit proposal accepts a bare confirmation across clients and retains that turn in later core history',async t=>{
  const f=await fixture(t,{taskCount:2}),p=await preview(f);assert.equal(p.http,200);
  assert.equal(p.state.confirmations.length,1);assert(p.state.tasks.every(task=>task.title.startsWith('虚构旧标题')));
  const confirmed=await f.send({id:'short-phone-confirm',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'});
  assert.equal(confirmed.http,200);assert.equal(f.modelRequests,1);assert(confirmed.state.tasks.every(task=>task.version===2));
  const reply=confirmed.state.conversations.find(thread=>thread.id===f.conversationId).messages.at(-1).content;
  assert(reply.includes('已保存2项修改'));for(const task of confirmed.state.tasks){assert(reply.includes(task.title));assert(!reply.includes(task.id));}
  const twice=await f.send({id:'short-mac-repeat',client:'mac-a',type:'chat',conversationId:f.conversationId,content:'确认'});
  assert.equal(twice.http,200);assert(twice.receipt.replayed);assert.equal(f.modelRequests,1);
  assert.deepEqual(twice.state.tasks,confirmed.state.tasks);
  const histories=[],host=f.service.store.backend.host,run=host.runTurn;
  host.runTurn=input=>{histories.push(input.history);return run.call(host,input);};
  await f.send({id:'after-short-followup',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'接着核对当前修改结果。'});
  assert(histories[0].some(row=>row.role==='user'&&row.content==='确定'));
  assert(histories[0].some(row=>row.role==='assistant'&&row.receipts?.some(receipt=>receipt.operationId===confirmed.receipt.coreOperationId)));
  assert(!histories[0].some(row=>row.actions?.some(action=>action.id===p.state.confirmations[0].sourceActionId)));
});
test('one changed target makes the whole old batch expire and preserves every other task',async t=>{
  const f=await fixture(t),p=await preview(f),id=p.state.tasks[2].id;
  const changed=await f.send({id:'independent-completion',client:'mac-a',type:'setTaskCompletion',taskId:id,expectedVersion:1,completed:true});
  assert.equal(changed.http,200);
  const refused=await f.send({id:'expired-phone-confirm',client:'phone',type:'confirm',confirmationId:p.state.confirmations[0].id});
  assert.equal(refused.http,409);assert.deepEqual(f.service.store.snapshot().tasks,changed.state.tasks);assert.equal(f.modelRequests,1);
});

test('a complete backup retains a pending core card and its original action across independent restore',async t=>{
  const f=await fixture(t),p=await preview(f),backup=await makeCoreFictionalBackup(f.service.store);
  assert.equal(backup.format,'lifeops-fictional-core-service-backup-v1');
  const parent=await realpath(await mkdtemp(join(tmpdir(),'lifeops-card-restore-'))),destination=join(parent,'restored');
  let restored;
  t.after(async()=>{await restored?.close();await rm(parent,{recursive:true,force:true});});
  await restoreCoreFictionalBackup(destination,backup,{bundleDirectory});
  restored=await startFictionalServer({folder:destination,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}});
  const response=await fetch(restored.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'restored-card-confirm',client:'phone',type:'confirm',confirmationId:p.state.confirmations[0].id})});
  const saved=await response.json();assert.equal(response.status,200);assert(saved.state.tasks.every(task=>task.version===2&&task.title.startsWith('虚构新标题')));
  verifyCoreFictionalBackup(await makeCoreFictionalBackup(restored.store),restored.store.backend.host.core);
});

test('rewriting a card and recomputing ordinary backup hashes cannot change the core-generated action',async t=>{
  const f=await fixture(t);await preview(f);const backup=await makeCoreFictionalBackup(f.service.store),state=JSON.parse(backup.stateJson);
  state.confirmations[0].action.toolBatch[0].arguments.updates[0].title='虚构伪造标题';
  state.confirmations[0].actionSha256=historyDigest(state.confirmations[0].action);
  const last=Object.values(state.operations).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1);last.stateDigest=businessStateDigest(state);
  backup.stateJson=JSON.stringify(state,null,2)+'\n';backup.stateSha256=createHash('sha256').update(backup.stateJson).digest('hex');
  const{payloadSha256,...payload}=backup;backup.payloadSha256=historyDigest(payload);
  assert.throws(()=>verifyCoreFictionalBackup(backup,f.service.store.backend.host.core),/核心原始提案/);
});

test('restart settles a committed bulk approval after a lost shared receipt without executing it twice',async t=>{
  let fail=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='lost-confirmation-receipt'&&fail){fail=false;throw Error('Fictional receipt lost');}}}),p=await preview(f);
  const command={id:'lost-confirmation-receipt',client:'phone',type:'confirm',confirmationId:p.state.confirmations[0].id};
  const lost=await f.send(command);assert.equal(lost.http,500);
  assert((await f.service.store.backend.host.store.readTaskDb()).tasks.every(task=>task.title.startsWith('虚构新标题')));
  assert.equal((await fetch(f.service.origin+'/api/state?client=mac-a')).status,503);
  await f.reopen();const again=await f.send(command);assert.equal(again.http,200);assert(again.receipt.replayed);
  assert(again.state.tasks.every(task=>task.version===2));assert.equal(f.modelRequests,1);
  assert.equal(again.state.confirmations[0].status,'saved');
});

test('unsupported core confirmations remain visible and cannot execute through the bulk task endpoint',async t=>{
  const f=await fixture(t,{fixtureResponses:({state})=>[fixtureReply('',[0,2].map((start,i)=>({id:'fiction-two-tool-card-'+i,name:'update_tasks',arguments:{updates:state.tasks.slice(start,start+2).map(row=>({taskIdOrTitle:row.id,title:'虚构分组新标题'+row.title.at(-1)}))}}))),fixtureReply('虚构两工具提案待核对。')]});
  const p=await f.send({id:'unsupported-preview',client:'mac-b',type:'chat',conversationId:f.conversationId,content:'把四项虚构旧标题分别改成虚构分组新标题1到4，分两组，先让我确认。'});
  assert.equal(p.http,200);assert.equal(p.state.confirmations.length,1);assert.equal(p.state.confirmations[0].status,'blocked');
  const denied=await f.send({id:'unsupported-approval',client:'phone',type:'confirm',confirmationId:p.state.confirmations[0].id});
  assert.equal(denied.http,400);assert.deepEqual(f.service.store.snapshot().tasks,p.state.tasks);
});
