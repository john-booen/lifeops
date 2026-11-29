import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,verifyCoreFictionalBackup,restoreCoreFictionalBackup} from './backup.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-initial-core-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t,options={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-initial-conversation-')));let service,models=0;
  const coreRuntime={bundleDirectory,...options,fixtureResponses:input=>{models++;return options.fixtureResponses?.(input)??(input.command.id==='initial-mac-continuation'?[fixtureReply('已核对原安排，没有修改任务。')]:[fixtureReply('',[{id:'fictional-initial-create',name:'create_task',arguments:{title:'给虚构蓝盒贴标签',date:'2026-11-27',time:'15:00'}}]),fixtureReply('已保存给虚构蓝盒贴标签，11月27日15:00。')]);}};
  const open=async folder=>{service=await startFictionalServer({folder:folder??join(root,'service'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open();
  t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  return {root,get service(){return service;},get models(){return models;},async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'independent'),backup,{bundleDirectory});await open(join(root,'independent'));}};
}
test('the first phone utterance goes through the original AgentLoop, creates once and records its original only once',async t=>{
  const f=await fixture(t),command={id:'initial-phone-request',client:'phone',type:'startChat',content:'明天2026年11月27日下午三点给虚构蓝盒贴标签。'},receipt=await f.service.store.submit(command),state=f.service.store.snapshot();
  assert.equal(f.models,1);assert.equal(state.tasks.length,1);assert.equal(state.tasks[0].date,'2026-11-27');assert.equal(state.tasks[0].time,'15:00');assert.equal(state.tasks[0].captureId,receipt.captureId);
  assert.equal(state.captures[0].content,command.content);assert.equal(state.conversations[0].messages.filter(row=>row.role==='user').length,1);assert.equal(state.conversations[0].messages[1].commandId,command.id);assert.equal(receipt.coreReceipts.length,1);
  assert((await f.service.store.submit(command)).replayed);assert.equal(f.models,1);assert.equal(f.service.store.snapshot().tasks.length,1);
  const histories=[],host=f.service.store.backend.host,run=host.runTurn;host.runTurn=input=>{histories.push(input.history);return run.call(host,input);};
  await f.service.store.submit({id:'initial-mac-continuation',client:'mac-b',type:'chat',conversationId:receipt.conversationId,content:'继续核对刚才的虚构标签安排。'});
  assert.equal(histories[0].filter(row=>row.role==='user'&&row.content===command.content).length,1);assert(histories[0].some(row=>row.role==='assistant'&&row.receipts?.length===1));
  assert.equal(f.service.store.snapshot().tasks.length,1);
});
test('a first-message wait keeps tasks and ledger unchanged, then the same original card survives reopen and approval',async t=>{
  const f=await fixture(t),host=f.service.store.backend.host,paths=[host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath],before=await Promise.all(paths.map(path=>host.store.readPath(path)));
  const receipt=await f.service.store.submit({id:'initial-wait-request',client:'phone',type:'startChat',content:'明天给虚构蓝盒贴标签，先给确认卡，等我确认再保存。'});
  assert.deepEqual(await Promise.all(paths.map(path=>host.store.readPath(path))),before);assert.equal(f.service.store.snapshot().confirmations.length,1);assert.equal(f.service.store.snapshot().tasks.length,0);
  const backup=await makeCoreFictionalBackup(f.service.store);verifyCoreFictionalBackup(backup,host.core);await f.restore(backup);
  await f.service.store.submit({id:'initial-phone-confirm',client:'phone',type:'chat',conversationId:receipt.conversationId,content:'确定'});assert.equal(f.models,1);assert.equal(f.service.store.snapshot().tasks.length,1);
  const again=await f.service.store.submit({id:'initial-mac-repeat',client:'mac-a',type:'chat',conversationId:receipt.conversationId,content:'确定'});assert(again.replayed);assert.equal(f.service.store.snapshot().tasks.length,1);
});
test('an initial idea keeps its original and checked answer without manufacturing a task',async t=>{
  const f=await fixture(t,{fixtureResponses:()=>[fixtureReply('虚构灵感已接上，可以继续讨论纸盒索引。')]}),command={id:'initial-pure-idea',client:'phone',type:'startChat',content:'虚构灵感：纸盒索引也许可以分颜色。'};
  await f.service.store.submit(command);const state=f.service.store.snapshot();assert.equal(state.tasks.length,0);assert.equal(state.captures[0].content,command.content);assert.equal(state.conversations[0].messages.length,2);assert.equal(f.models,1);
});
test('a lost first-turn shared receipt recovers the same original and one task without another model call',async t=>{
  let lose=true,clock=new Date('2026-11-26T14:00:00+08:00');const originalAt=clock.toISOString(),f=await fixture(t,{now:()=>clock,afterCanonical:({command})=>{if(command.id==='initial-lost-receipt'&&lose){lose=false;throw Error('Fictional first receipt lost');}}}),command={id:'initial-lost-receipt',client:'phone',type:'startChat',content:'创建给虚构蓝盒贴标签，明天15点做。'};
  await assert.rejects(f.service.store.submit(command),/first receipt lost/);assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,1);
  clock=new Date('2026-11-27T09:00:00+08:00');await f.reopen();const receipt=await f.service.store.submit(command);assert(receipt.replayed);assert.equal(f.models,1);assert.equal(f.service.store.snapshot().captures.length,1);assert.equal(f.service.store.snapshot().tasks.length,1);assert.equal(f.service.store.snapshot().conversations[0].messages.length,2);assert.equal(f.service.store.snapshot().captures[0].at,originalAt);assert.equal(f.service.store.snapshot().conversations[0].messages[0].at,originalAt);
});
test('a first message cannot provide another conversation target or arbitrary extra state',async t=>{
  const f=await fixture(t),before=f.service.store.snapshot();
  for(const extra of [{conversationId:'other-thread'},{captures:[]}])await assert.rejects(f.service.store.submit({id:'initial-invalid-fields',client:'phone',type:'startChat',content:'虚构原话',...extra}),/首次会话请求无效/);
  assert.deepEqual(f.service.store.snapshot(),before);assert.equal(f.models,0);
});
