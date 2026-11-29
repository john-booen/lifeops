import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {buildFictionalCore} from '../core-runtime/build.mjs';
import {fixtureReply} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';
import {fictionalCoreExecutor} from '../feishu-fictional/ingress.mjs';
import {makeFictionalChannelBackup,verifyFictionalChannelBackup,restoreFictionalChannelBackup} from '../feishu-fictional/backup.mjs';
import {CARD_NOT_EXECUTED,CARD_ALREADY_CANCELLED,CARD_ALREADY_SAVED} from '../feishu-fictional/card-actions.mjs';
import {createFictionalSdkDispatcher,confirmationCard,authorizeCardEvent} from './trial.mjs';
import {createSandboxSdkClient,sendSandboxSdkReply} from './outbound.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-sdk-core-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const actorId='fictional-phone-owner',chatId='fictional-sdk-chat',actors={[actorId]:{client:'phone'}},target={actorId,chatId,client:'phone'};
const envelope=(id,type,event)=>({schema:'2.0',header:{event_id:id,event_type:type,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event});
const message=id=>envelope(id,'im.message.receive_v1',{sender:{sender_id:{open_id:actorId}},message:{message_id:'fictional-message-'+id,chat_id:chatId,message_type:'text',content:JSON.stringify({text:'新建虚构SDK周整理，11月26日至12月2日期间完成，12月3日17:30必须截止，先给卡等我确认。'})}});
const callback=(id,value)=>envelope(id,'card.action.trigger',{operator:{open_id:actorId},token:'fictional-transient-callback-token',action:{tag:'button',value},context:{open_message_id:'fictional-sent-card-1',open_chat_id:chatId}});
async function fixture(t,{updates=false,sdkPush=false,plan=false,mixed=false}={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-sdk-trial-'))),key=randomBytes(32),delivered=[],scheduled=[],apiRequests=[];

  let folder=join(root,'original'),service,queue,sdk,api,models=0,lose=false,failPush=false;
  const coreRuntime={bundleDirectory,fixtureResponses:({state,command})=>{models++;if(command.id==='sdk-undo-prior-save')return[fixtureReply('',[{id:'sdk-original-undo',name:'undo_latest_operation',arguments:{}}]),fixtureReply('已撤销虚构原操作。')];if(command.content.includes('独立随手记'))return[fixtureReply('独立原话已保留，可以继续。')];return plan
    ?[fixtureReply('',[{id:'sdk-original-plan',name:'propose_task_plan',arguments:{tasks:[{title:'虚构SDK整份银纸',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'},{title:'虚构SDK整份蓝纸',date:'2026-11-27',startTime:'15:00',endTime:'15:30'}]}}])]
    :mixed
    ?[fixtureReply('',[{id:'sdk-mixed-update',name:'update_tasks',arguments:{updates:state.tasks.map((task,index)=>({taskIdOrTitle:task.id,title:'虚构SDK混合新标题'+index}))}},
      {id:'sdk-mixed-create',name:'create_task',arguments:{title:'虚构SDK混合新增',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])]
    :updates
    ?[fixtureReply('',[{id:'sdk-original-update',name:'update_tasks',arguments:{updates:state.tasks.map((task,index)=>({taskIdOrTitle:task.id,title:'虚构SDK新标题'+(index+1)}))}}]),fixtureReply('已准备原始修改卡。')]
    :[fixtureReply('',[{id:'sdk-original-create',name:'create_task',arguments:{title:'虚构SDK周整理',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])];}};
  const open=async create=>{
    service=await startFictionalServer({folder:join(folder,'Core'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});
    const execute=fictionalCoreExecutor(service,{authorizeCard:event=>authorizeCardEvent(event,key)});
    queue=await FictionalFeishuQueue.open({folder:join(folder,'Queue'),create,fixtureOnly:true,push:async row=>{delivered.push(row);if(sdkPush)return sendSandboxSdkReply(api,row,{signingKey:key,now:new Date(row.firstAttemptAt)});},execute:async(...args)=>{
      const result=await execute(...args);if(lose&&args[0].kind==='card-action'){lose=false;throw Error('Fictional SDK worker reply lost');}return result;
    }});
    api=createSandboxSdkClient({request:async request=>{const {paramsSerializer,...stored}=request;apiRequests.push(structuredClone(stored));if(failPush)throw Error('Fictional SDK wire unavailable');return {code:0,data:{message_id:'fictional-sent-card-1'}};}},queue);
    sdk=createFictionalSdkDispatcher({queue,actors,signingKey:key,now:()=>new Date('2026-11-26T08:00:00+08:00'),schedule:fn=>scheduled.push(fn)});
  };
  await open(true);t.after(async()=>{await queue?.close();await service?.close();await rm(root,{recursive:true,force:true});});
  const invoke=raw=>sdk.dispatcher.invoke(raw,{needCheck:false});
  const facts=()=>{const h=service.store.backend.host;return Promise.all([h.store.taskDbPath(),h.store.taskMirrorPath(),new h.core.OperationLedger(h.store).filePath].map(path=>h.store.readPath(path)));};
  return {root,key,delivered,scheduled,apiRequests,get service(){return service;},get queue(){return queue;},get models(){return models;},set lose(value){lose=value;},set failPush(value){failPush=value;},invoke,facts,
    async values(){const descriptor=queue.inspect().events.find(row=>row.result?.confirmations?.length)?.result.confirmations[0];assert(descriptor);const card=confirmationCard(descriptor,target,key,new Date('2026-11-26T08:00:00+08:00'));return {descriptor,card,confirm:card.body.elements[1].columns[0].elements[0].behaviors[0].value,cancel:card.body.elements[1].columns[1].elements[0].behaviors[0].value};},
    async reopen(){await queue.close();await service.close();await open(false);},
    async restore(backup){await queue.close();await service.close();folder=join(root,'restored');await restoreFictionalChannelBackup(folder,backup,{bundleDirectory});await open(false);}};
}
test('an SDK wire failure restores its counted attempt and original reply independently without another model turn',async t=>{
 const f=await fixture(t,{sdkPush:true}),before=await f.facts();f.failPush=true;await f.invoke(message('sdk-meter-loss'));await assert.rejects(f.queue.drain(),/not acknowledged/);assert.equal(f.models,1);assert.equal(f.queue.apiUsage().attempts,1);assert.equal(f.queue.inspect().events[0].status,'outbox');assert.deepEqual(await f.facts(),before);const uuid=f.apiRequests[0].data.uuid;
 const backup=await makeFictionalChannelBackup(f.service,f.queue);await f.restore(backup);assert.equal(f.queue.apiUsage().attempts,1);f.failPush=false;await f.queue.drain();assert.equal(f.queue.apiUsage().attempts,2);assert.equal(f.apiRequests[1].data.uuid,uuid);assert.equal(f.models,1);assert.equal(f.queue.inspect().events[0].status,'delivered');assert.deepEqual(await f.facts(),before);verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('official SDK ACK follows durable enqueue; phone card confirms once after independent pending restore',async t=>{
  const f=await fixture(t),before=await f.facts();assert.deepEqual(await f.invoke(message('sdk-preview')),{});
  const disk=JSON.parse(await readFile(join(f.root,'original/Queue/Queue.json'),'utf8'));assert.equal(disk.events[0].status,'queued');assert.equal(f.models,0);assert.equal(f.scheduled.length,1);
  await f.queue.drain();assert.equal(f.models,1);assert.deepEqual(await f.facts(),before);
  const values=await f.values();assert.equal(values.card.schema,'2.0');assert(values.descriptor.content.includes('2026-12-03 17:30'));
  const ack=await f.invoke(callback('sdk-approve',values.confirm));assert.equal(ack.toast.type,'info');assert.equal(f.service.store.snapshot().tasks.length,0);
  assert(!JSON.stringify(f.queue.inspect()).includes('fictional-transient-callback-token'));
  const backup=await makeFictionalChannelBackup(f.service,f.queue);await f.restore(backup);await f.queue.drain();
  const task=f.service.store.snapshot().tasks[0];assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');assert.equal(f.models,1);
  await f.invoke(callback('sdk-approve',values.confirm));await f.queue.drain();assert.equal(f.service.store.snapshot().tasks.length,1);assert.equal(f.models,1);
  verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('a committed callback with a lost queue receipt reopens without a model or repeated task',async t=>{
  const f=await fixture(t);await f.invoke(message('sdk-loss-preview'));await f.queue.drain();const values=await f.values();
  await f.invoke(callback('sdk-lost-approval',values.confirm));f.lose=true;await assert.rejects(f.queue.drain(),/worker reply lost/);
  const saved=f.service.store.snapshot().tasks;assert.equal(saved.length,1);await f.reopen();await f.queue.drain();
  assert.deepEqual(f.service.store.snapshot().tasks,saved);assert.equal(f.models,1);assert(f.delivered.at(-1).result.receipt.replayed);
});
test('cancel and a later old confirm retain the same request without any task or fact ledger write',async t=>{
  const f=await fixture(t),before=await f.facts();await f.invoke(message('sdk-cancel-preview'));await f.queue.drain();const values=await f.values();
  await f.invoke(callback('sdk-cancel',values.cancel));await f.queue.drain();await f.reopen();
  await f.invoke(callback('sdk-after-cancel-confirm',values.confirm));await f.queue.drain();
  assert.deepEqual(await f.facts(),before);assert.equal(f.delivered.at(-1).result.text,CARD_NOT_EXECUTED);assert.equal(f.delivered.at(-1).result.outcome,'not-executed');
  verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('a second cancel click with a new callback identifier returns the first decision without blocking the queue',async t=>{
  const f=await fixture(t),before=await f.facts();await f.invoke(message('sdk-double-cancel-preview'));await f.queue.drain();const values=await f.values();
  await f.invoke(callback('sdk-first-cancel',values.cancel));await f.queue.drain();const revision=f.service.store.snapshot().revision;
  await f.invoke(callback('sdk-second-cancel',values.cancel));await f.queue.drain();assert.equal(f.delivered.at(-1).result.text,CARD_ALREADY_CANCELLED);
  assert.equal(f.service.store.snapshot().revision,revision);assert.deepEqual(await f.facts(),before);assert.equal(f.models,1);
  const backup=await makeFictionalChannelBackup(f.service,f.queue);await f.restore(backup);await f.queue.drain();
  assert.equal(f.queue.inspect().events.at(-1).status,'delivered');assert.deepEqual(await f.facts(),before);
});
test('cancel after a saved card explains its real status instead of asking the user to retry an impossible cancellation',async t=>{
  const f=await fixture(t);await f.invoke(message('sdk-cancel-saved-preview'));await f.queue.drain();const values=await f.values();
  await f.invoke(callback('sdk-save-before-cancel',values.confirm));await f.queue.drain();const before=await f.facts(),revision=f.service.store.snapshot().revision;
  await f.invoke(callback('sdk-cancel-saved',values.cancel));await f.queue.drain();assert.equal(f.delivered.at(-1).result.text,CARD_ALREADY_SAVED);
  assert.deepEqual(await f.facts(),before);assert.equal(f.service.store.snapshot().revision,revision);assert.equal(f.models,1);
  verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('a historical saved card stays handled after an actual undo; cancel neither recreates the task nor claims it still exists',async t=>{
  const f=await fixture(t);await f.invoke(message('sdk-undone-preview'));await f.queue.drain();const values=await f.values();
  await f.invoke(callback('sdk-save-before-undo',values.confirm));await f.queue.drain();
  await f.service.store.submit({id:'sdk-undo-prior-save',client:'mac-a',type:'chat',conversationId:values.descriptor.conversationId,content:'撤销刚才那项操作。'});
  assert.equal(f.service.store.snapshot().tasks.length,0);const before=await f.facts();await f.invoke(callback('sdk-cancel-after-undo',values.cancel));await f.queue.drain();
  assert.deepEqual(await f.facts(),before);assert.equal(f.delivered.at(-1).result.text,CARD_ALREADY_SAVED);assert(!f.delivered.at(-1).result.text.includes('已经保存'));
  verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('a changed member rejects the entire queued card and permits later independent inbound messages',async t=>{
  const f=await fixture(t,{updates:true});const capture=await f.service.store.submit({id:'sdk-update-capture',client:'phone',type:'capture',content:'虚构四项纸样。'});
  for(let index=0;index<4;index++)await f.service.store.submit({id:'sdk-update-task-'+index,client:'mac-a',type:'createTask',captureId:capture.captureId,title:'虚构SDK旧标题'+index,date:'2026-11-26'});
  const raw=message('sdk-update-preview');raw.event.message.content=JSON.stringify({text:'把四项虚构旧任务统一改名，先给卡，等我确认后保存。'});await f.invoke(raw);await f.queue.drain();const values=await f.values();
  await f.invoke(callback('sdk-stale-confirm',values.confirm));const task=f.service.store.snapshot().tasks[0];await f.service.store.submit({id:'sdk-other-client-complete',client:'mac-b',type:'setTaskCompletion',taskId:task.id,expectedVersion:task.version,completed:true});
  const before=await f.facts();await f.queue.drain();assert.deepEqual(await f.facts(),before);assert.equal(f.delivered.at(-1).result.outcome,'not-executed');
  const later=message('sdk-independent-after-stale');later.event.message.content=JSON.stringify({text:'独立随手记：虚构纸样再观察。'});
  await f.invoke(later);await f.queue.drain();assert.equal(f.delivered.at(-1).result.text,'独立原话已保留，可以继续。');
  assert.deepEqual(await f.facts(),before);assert.equal(f.models,2);assert(f.queue.inspect().events.every(row=>row.status==='delivered'));
  verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('unpaired, wrong app, changed signed versions and expired values are refused before enqueue',async t=>{
  const f=await fixture(t);await f.invoke(message('sdk-invalid-preview'));await f.queue.drain();const values=await f.values(),before=f.queue.inspect().events.length;
  const wrongActor=callback('sdk-wrong-actor',values.confirm);wrongActor.event.operator.open_id='fictional-stranger';await assert.rejects(f.invoke(wrongActor),/Unpaired/);
  const wrongApp=message('sdk-wrong-app');wrongApp.header.app_id='some-real-app';await assert.rejects(f.invoke(wrongApp),/dedicated fictional/);
  await assert.rejects(f.invoke(callback('sdk-changed',{...values.confirm,targetsSha256:'0'.repeat(64)})),/changed or expired/);
  const old=confirmationCard(values.descriptor,target,f.key,new Date('2026-11-24T08:00:00+08:00')).body.elements[1].columns[0].elements[0].behaviors[0].value;
  await assert.rejects(f.invoke(callback('sdk-expired',old)),/changed or expired/);assert.equal(f.queue.inspect().events.length,before);
});
test('phone SDK message sends a v2 card, its actual value confirms one task and the SDK patches the same message',async t=>{
  const f=await fixture(t,{sdkPush:true}),before=await f.facts();await f.invoke(message('sdk-wire-preview'));await f.queue.drain();
  assert.deepEqual(await f.facts(),before);assert.equal(f.apiRequests.length,1);assert.equal(f.apiRequests[0].data.msg_type,'interactive');
  const card=JSON.parse(f.apiRequests[0].data.content),value=card.body.elements[1].columns[0].elements[0].behaviors[0].value;
  await f.invoke(callback('sdk-wire-approval',value));await f.queue.drain();
  assert.equal(f.service.store.snapshot().tasks.length,1);assert.equal(f.apiRequests.length,2);
  assert.equal(f.apiRequests[1].method,'PATCH');assert(f.apiRequests[1].url.endsWith('/messages/fictional-sent-card-1'));
  assert(JSON.parse(f.apiRequests[1].data.content).body.elements[0].content.includes('已保存'));
  await f.invoke(callback('sdk-wire-approval',value));await f.queue.drain();assert.equal(f.apiRequests.length,2);assert.equal(f.models,1);
  verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('an original plan card goes through the real SDK, independent restore and exactly one complete save',async t=>{
 const f=await fixture(t,{plan:true,sdkPush:true}),before=await f.facts();await f.invoke(message('sdk-plan-preview'));await f.queue.drain();assert.deepEqual(await f.facts(),before);
 const card=JSON.parse(f.apiRequests[0].data.content),value=card.body.elements.find(row=>row.tag==='column_set').columns[0].elements[0].behaviors[0].value;
 await f.restore(await makeFictionalChannelBackup(f.service,f.queue));await f.invoke(callback('sdk-plan-approve',value));await f.queue.drain();
 assert.equal(f.service.store.snapshot().tasks.length,2);assert.equal(f.models,1);assert.equal(f.apiRequests.at(-1).method,'PATCH');assert(f.apiRequests.at(-1).url.endsWith('/messages/fictional-sent-card-1'));
 assert.match(JSON.parse(f.apiRequests.at(-1).data.content).body.elements[0].content,/已保存整份2项/);
 const facts=await f.facts();await f.invoke(callback('sdk-plan-again',value));await f.queue.drain();assert.deepEqual(await f.facts(),facts);assert.equal(f.models,1);
 verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('a partial SDK plan updates the same card with real progress and a working remaining-step confirmation',async t=>{
 const f=await fixture(t,{plan:true,sdkPush:true});await f.invoke(message('sdk-partial-plan-preview'));await f.queue.drain();const value=(await f.values()).confirm;
 const tool=f.service.store.backend.host.core.getLifeOpsTool('create_task'),original=tool.execute;let calls=0;tool.execute=async(...args)=>{if(++calls===2)throw Error('Fictional second SDK plan step unavailable');return original(...args);};
 try{await f.invoke(callback('sdk-partial-plan-approve',value));await f.queue.drain();}finally{tool.execute=original;}
 assert.equal(f.service.store.snapshot().tasks.length,1);const partial=JSON.parse(f.apiRequests.at(-1).data.content);assert.match(partial.body.elements[0].content,/已核对保存1\/2项/);
 const nextValue=partial.body.elements.find(row=>row.tag==='column_set').columns[0].elements[0].behaviors[0].value;
 await f.restore(await makeFictionalChannelBackup(f.service,f.queue));await f.invoke(callback('sdk-resume-plan-approve',nextValue));await f.queue.drain();assert.equal(f.service.store.snapshot().tasks.length,2);assert.equal(f.models,1);
 assert.match(JSON.parse(f.apiRequests.at(-1).data.content).body.elements[0].content,/已保存整份2项/);verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('the actual SDK mixed-card value edits two old tasks and creates one in the same transaction after restore',async t=>{
 const f=await fixture(t,{mixed:true,sdkPush:true}),capture=await f.service.store.submit({id:'sdk-mixed-capture',client:'phone',type:'capture',content:'虚构SDK混合灵感'});
 for(let index=0;index<2;index++)await f.service.store.submit({id:'sdk-mixed-old-'+index,client:'mac-a',type:'createTask',captureId:capture.captureId,title:'虚构SDK混合原名'+index,date:'2026-11-25'});
 const before=await f.facts(),request=message('sdk-mixed-preview');request.event.message.content=JSON.stringify({text:'修改两项原有虚构任务标题，再新增一项期间任务；先给整份确认卡，等我确认再保存。'});
 await f.invoke(request);await f.queue.drain();assert.deepEqual(await f.facts(),before);assert.equal(f.service.store.snapshot().confirmations.at(-1).support,'task-mixed-batch');
 const card=JSON.parse(f.apiRequests[0].data.content),value=card.body.elements.find(row=>row.tag==='column_set').columns[0].elements[0].behaviors[0].value;
 await f.restore(await makeFictionalChannelBackup(f.service,f.queue));await f.invoke(callback('sdk-mixed-confirm',value));await f.queue.drain();
 assert.equal(f.models,1);assert.equal(f.service.store.snapshot().tasks.length,3);assert.equal(f.delivered.at(-1).result.receipt.updatedTaskIds.length,2);assert.equal(f.delivered.at(-1).result.receipt.createdTaskIds.length,1);
 assert.equal(f.apiRequests.at(-1).method,'PATCH');assert.match(JSON.parse(f.apiRequests.at(-1).data.content).body.elements[0].content,/已修改2项、新建1项/);
 const saved=await f.facts();await f.invoke(callback('sdk-mixed-repeat',value));await f.queue.drain();assert.deepEqual(await f.facts(),saved);verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.queue),f.service.store.backend.host.core);
});
test('a stale original SDK plan is refused before execution and does not block later messages',async t=>{
 const f=await fixture(t,{plan:true});await f.invoke(message('sdk-stale-plan-preview'));await f.queue.drain();const value=(await f.values()).confirm;
 await f.service.store.submit({id:'sdk-intervening-plan-task',client:'mac-a',type:'createTask',captureId:f.service.store.snapshot().captures[0].id,title:'虚构原卡之后的新任务',date:'2026-11-26'});const before=await f.facts();
 await f.invoke(callback('sdk-stale-plan-approve',value));await f.queue.drain();assert.equal(f.delivered.at(-1).result.outcome,'not-executed');assert.deepEqual(await f.facts(),before);await f.service.store.backend.assertSettled();
 const later=message('sdk-after-stale-plan');later.event.message.content=JSON.stringify({text:'独立随手记：虚构计划再核对。'});await f.invoke(later);await f.queue.drain();assert.equal(f.delivered.at(-1).result.text,'独立原话已保留，可以继续。');assert.deepEqual(await f.facts(),before);
});
