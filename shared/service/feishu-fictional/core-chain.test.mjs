import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from '../core-runtime/build.mjs';
import {fixtureReply} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';
import {FictionalFeishuQueue,fictionalMessageEvent} from './queue.mjs';
import {fictionalCoreExecutor,startFictionalIngress} from './ingress.mjs';
import {randomBytes} from 'node:crypto';
import {makeFictionalChannelBackup,restoreFictionalChannelBackup,verifyFictionalChannelBackup} from './backup.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-core-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const actors={'fictional-phone-owner':{client:'phone'}};
const event=(id,text)=>fictionalMessageEvent({schema:'2.0',header:{event_type:'im.message.receive_v1',event_id:id,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:'fictional-phone-owner'}},message:{message_id:'fictional-'+id,chat_id:'fictional-shared-chat',message_type:'text',content:JSON.stringify({text})}}},actors);

test('a phone literal cancels the adjacent Mac card and recovers its own reply after losing the worker receipt',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-literal-cancel-'))),delivered=[];let service,queue,folder=join(root,'original'),models=0,lose=true;
 const coreRuntime={bundleDirectory,fixtureResponses:({command})=>{models++;return command.id==='mac-preview-cancel'?[fixtureReply('',[{id:'fictional-literal-card',name:'create_task',arguments:{title:'虚构手机取消纸盒'}}])]:[fixtureReply('继续保留这段虚构原话。')];}};
 const open=async create=>{service=await startFictionalServer({folder:join(folder,'Core'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});const execute=fictionalCoreExecutor(service);queue=await FictionalFeishuQueue.open({folder:join(folder,'Queue'),create,fixtureOnly:true,execute:async(e,conversation)=>{const receipt=await execute(e,conversation);if(e.eventId==='phone-literal-cancel'&&lose){lose=false;throw Error('Fictional cancellation receipt lost');}return receipt;},push:async message=>delivered.push(message)});};
 t.after(async()=>{await queue?.close();await service?.close();await rm(root,{recursive:true,force:true});});await open(true);
 await queue.enqueue(event('phone-before-cancel','虚构灵感：纸盒归档。'));await queue.drain();const conversationId=delivered[0].result.conversationId;
 const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};const before=await facts();
 await service.store.submit({id:'mac-preview-cancel',client:'mac-b',type:'chat',conversationId,content:'给我一张虚构纸盒新建确认卡，等我确认再保存。'});const card=service.store.snapshot().confirmations[0];assert.equal(card.status,'pending');assert.equal(models,2);
 const original=event('phone-literal-cancel','  取消。 ');await queue.enqueue(original);await assert.rejects(queue.drain(),/cancellation receipt lost/);assert.equal(queue.inspect().events[1].status,'executing');assert.equal(service.store.snapshot().confirmations[0].status,'cancelled');assert.deepEqual(await facts(),before);assert.equal(models,2);
 const backup=await makeFictionalChannelBackup(service,queue);await queue.close();await service.close();await rm(folder,{recursive:true});folder=join(root,'independent');await restoreFictionalChannelBackup(folder,backup,{bundleDirectory});await open(false);await queue.drain();assert.equal(models,2);assert.equal(queue.inspect().events[1].status,'delivered');assert.match(delivered.at(-1).result.text,/已取消/u);assert.equal(delivered.at(-1).event.text,original.text);assert(delivered.at(-1).result.receipt.replayed);assert.deepEqual(await facts(),before);
 await queue.enqueue(original);await queue.drain();assert.equal(delivered.length,2);await queue.enqueue(event('phone-literal-cancel-again','不用了'));await queue.drain();assert.equal(queue.inspect().events.at(-1).status,'delivered');assert.equal(models,2);assert.deepEqual(await facts(),before);
 await queue.enqueue(event('phone-next-after-cancel','接着聊一个新的虚构话题。'));await queue.drain();assert.equal(queue.inspect().events.at(-1).status,'delivered');assert.equal(models,3);assert.equal(service.store.snapshot().tasks.length,0);assert.equal(service.store.snapshot().confirmations[0].status,'cancelled');verifyFictionalChannelBackup(await makeFictionalChannelBackup(service,queue),service.store.backend.host.core);
});

test('phone capture, Mac continuation and phone approval retain the exact reply across a lost worker receipt and intervening chat',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-core-chain-'))),folder=join(root,'core'),queueFolder=join(root,'queue'),delivered=[];
  let service,queue,modelRequests=0,loseReceipt=true;
  const coreRuntime={bundleDirectory,fixtureResponses:({command})=>{modelRequests++;return command.id==='mac-prepare-card'
    ?[fixtureReply('',[{id:'fictional-feishu-create',name:'create_task',arguments:{title:'虚构跨端纸盒归档',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])]
    :[fixtureReply('虚构插入后的新回复，仅供继续讨论。')];}};
  t.after(async()=>{await queue?.close();await service?.close();await rm(root,{recursive:true,force:true});});
  const openService=async()=>{service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};
  const openQueue=async create=>{const execute=fictionalCoreExecutor(service);queue=await FictionalFeishuQueue.open({folder:queueFolder,create,fixtureOnly:true,
    execute:async(e,conversation)=>{const result=await execute(e,conversation);if(e.eventId==='phone-approve'&&loseReceipt){loseReceipt=false;throw Error('Fictional worker receipt lost after core commit');}return result;},push:async reply=>delivered.push(reply)});};
  await openService();await openQueue(true);
  await queue.enqueue(event('phone-inspiration','虚构灵感：把纸盒索引整理成一份清单。'));await queue.drain();
  const conversationId=delivered[0].result.conversationId;
  assert.equal(service.store.snapshot().captures.length,1);assert.equal(service.store.snapshot().tasks.length,0);
  const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};
  const before=await facts();
  await service.store.submit({id:'mac-prepare-card',client:'mac-b',type:'chat',conversationId,content:'根据刚才的虚构纸盒灵感创建归档任务，11月26日至12月2日期间完成，另有12月3日17:30必须截止。先给确认卡，等我确认再保存。'});
  assert.equal(service.store.snapshot().confirmations.length,1);assert.deepEqual(await facts(),before);
  await queue.enqueue(event('phone-approve','确定'));await assert.rejects(queue.drain(),/worker receipt lost/);
  const saved=service.store.snapshot().tasks;assert.equal(saved.length,1);assert.equal(saved[0].title,'虚构跨端纸盒归档');
  assert.equal(queue.inspect().events[1].status,'executing');assert.equal(modelRequests,2);
  await queue.close();queue=undefined;
  await service.store.submit({id:'mac-intervening-reply',client:'mac-a',type:'chat',conversationId,content:'接着讨论虚构纸盒，不修改任何任务。'});
  assert.equal(modelRequests,3);
  await service.close();await openService();await openQueue(false);await queue.drain();
  assert.equal(modelRequests,3,'The committed approval must replay without invoking a model');assert.deepEqual(service.store.snapshot().tasks,saved);
  const confirmationReply=delivered.at(-1);assert.equal(confirmationReply.event.eventId,'phone-approve');
  assert.match(confirmationReply.result.text,/已保存|已创建/u);assert(confirmationReply.result.text.includes('虚构跨端纸盒归档'));
  assert(!confirmationReply.result.text.includes('虚构插入后的新回复'),'The queued event must return its own receipt, not the latest unrelated reply');
  assert(confirmationReply.result.receipt.replayed);assert.equal(queue.inspect().events[1].status,'delivered');
  await queue.enqueue(event('phone-approve','确定'));await queue.drain();assert.equal(delivered.length,2);assert.deepEqual(service.store.snapshot().tasks,saved);
  const canonical=(await service.store.backend.host.store.readTaskDb({readOnly:true})).tasks[0];
  assert.equal(canonical.endDate,'2026-12-02');assert.equal(canonical.dueDate,'2026-12-03');assert.equal(canonical.dueTime,'17:30');
});

test('one first-message event creates the timed task through the same core and returns a checked reply visible on Mac',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-first-event-'))),delivered=[];let models=0,service,queue,ingress;
  t.after(async()=>{await ingress?.close();await queue?.close();await service?.close();await rm(root,{recursive:true,force:true});});
  service=await startFictionalServer({folder:join(root,'core'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory,fixtureResponses:()=>{models++;return[fixtureReply('',[{id:'fictional-first-feishu-task',name:'create_task',arguments:{title:'给虚构蓝盒贴标签',date:'2026-11-27',time:'15:00'}}]),fixtureReply('已保存给虚构蓝盒贴标签，11月27日15:00。')];}}});
  queue=await FictionalFeishuQueue.open({folder:join(root,'queue'),create:true,fixtureOnly:true,execute:fictionalCoreExecutor(service),push:async reply=>delivered.push(reply)});
  const token=randomBytes(32).toString('base64url');ingress=await startFictionalIngress({queue,actors,fixtureToken:token});
  const send=body=>fetch(ingress.origin+'/fictional-events',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)}),body={schema:'2.0',header:{event_type:'im.message.receive_v1',event_id:'first-timed-envelope',app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:'fictional-phone-owner'}},message:{message_id:'fictional-first-timed-message',chat_id:'fictional-first-timed-chat',message_type:'text',content:JSON.stringify({text:'明天下午三点给虚构蓝盒贴标签'})}}};
  assert.equal((await send(body)).status,200);await queue.drain();assert.equal(models,1);assert.equal(delivered.length,1);assert(delivered[0].result.text.includes('15:00'));assert.equal(delivered[0].result.receipt.coreReceipts.length,1);
  const state=await (await fetch(service.origin+'/api/state?client=mac-a')).json();assert.equal(state.tasks.length,1);assert.equal(state.tasks[0].date,'2026-11-27');assert.equal(state.tasks[0].time,'15:00');assert.equal(state.conversations[0].messages.filter(row=>row.role==='user').length,1);
  body.header.event_id='duplicate-timed-envelope';assert.equal((await send(body)).status,200);await queue.drain();assert.equal(models,1);assert.equal(delivered.length,1);assert.equal(service.store.snapshot().tasks.length,1);
});
