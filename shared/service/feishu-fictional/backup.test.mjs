import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from '../core-runtime/build.mjs';
import {fixtureReply} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';
import {historyDigest} from '../history.mjs';
import {FictionalFeishuQueue,fictionalMessageEvent} from './queue.mjs';
import {fictionalCoreExecutor} from './ingress.mjs';
import {makeFictionalChannelBackup,verifyFictionalChannelBackup,restoreFictionalChannelBackup} from './backup.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-channel-backup-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const actors={'fictional-owner':{client:'phone'}};
const event=(id,text)=>fictionalMessageEvent({schema:'2.0',header:{event_type:'im.message.receive_v1',event_id:id,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:'fictional-owner'}},message:{message_id:'fictional-'+id,chat_id:'fictional-backup-chat',message_type:'text',content:JSON.stringify({text})}}},actors);

for(const checkpoint of ['queued','executing','outbox'])test(`independent channel restore retains ${checkpoint} approval and its canonical card without replaying a task`,async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-channel-backup-'))),services=[],queues=[],delivered=[];let modelRequests=0;
  t.after(async()=>{for(const queue of queues)await queue.close();for(const service of services)await service.close();await rm(root,{recursive:true,force:true});});
  const coreRuntime={bundleDirectory,fixtureResponses:({command})=>{modelRequests++;return command.content.startsWith('虚构灵感')?[fixtureReply('虚构灵感已接上，尚未创建任务。')]:[fixtureReply('',[{id:'fictional-channel-held-create',name:'create_task',arguments:{title:'虚构联合恢复纸盒',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])];}};
  const service=await startFictionalServer({folder:join(root,'original'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});services.push(service);
  const execute=fictionalCoreExecutor(service),queue=await FictionalFeishuQueue.open({folder:join(root,'original-queue'),create:true,fixtureOnly:true,
    execute:async(e,conversation)=>{const result=await execute(e,conversation);if(e.eventId==='approve'&&checkpoint==='executing')throw Error('Fictional queue receipt lost');return result;},
    push:async reply=>{if(reply.event.eventId==='approve'&&checkpoint==='outbox')throw Error('Fictional push acknowledgement lost');}});queues.push(queue);
  await queue.enqueue(event('idea','虚构灵感：整理纸盒索引'));await queue.drain();
  const host=service.store.backend.host,facts=()=>Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path))),before=await facts();
  await queue.enqueue(event('plan','创建虚构联合恢复纸盒，11月26日至12月2日期间完成，另有12月3日17:30必须截止，先给确认卡，等我确认再保存。'));await queue.drain();
  assert.equal(service.store.snapshot().confirmations.length,1);assert.deepEqual(await facts(),before);
  await queue.enqueue(event('approve','确定'));
  if(checkpoint!=='queued')await assert.rejects(queue.drain(),/lost/);
  assert.equal(queue.inspect().events[2].status,checkpoint);
  const original=service.store.snapshot(),backup=await makeFictionalChannelBackup(service,queue);verifyFictionalChannelBackup(backup,host.core);
  const tampered=structuredClone(backup);tampered.queue.events[1].result.text='虚构被篡改的回执';const {payloadSha256,...payload}=tampered;tampered.payloadSha256=historyDigest(payload);
  assert.throws(()=>verifyFictionalChannelBackup(tampered,host.core),/Outbox answer differs/);
  const occupied=join(root,'occupied');await mkdir(occupied);await writeFile(join(occupied,'keep.txt'),'虚构原文件');await assert.rejects(restoreFictionalChannelBackup(occupied,backup,{bundleDirectory}),/empty independent/);assert.equal(await readFile(join(occupied,'keep.txt'),'utf8'),'虚构原文件');
  const destination=join(root,'independent'),proof=await restoreFictionalChannelBackup(destination,backup,{bundleDirectory});assert(proof.verified);assert.equal(proof.events,3);
  const restored=await startFictionalServer({folder:join(destination,'Core'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});services.push(restored);
  const restoredQueue=await FictionalFeishuQueue.open({folder:join(destination,'Queue'),fixtureOnly:true,execute:fictionalCoreExecutor(restored),push:async reply=>delivered.push(reply)});queues.push(restoredQueue);
  await restoredQueue.drain();assert.equal(modelRequests,2,'Restored pending approval must use its original core card, not another model');
  assert.equal(restored.store.snapshot().tasks.length,1);assert.equal(delivered.length,1);assert.match(delivered[0].result.text,/已保存|已创建/u);
  const task=(await restored.store.backend.host.store.readTaskDb({readOnly:true})).tasks[0];assert.equal(task.title,'虚构联合恢复纸盒');assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');
  await restoredQueue.enqueue(event('approve','确定'));await restoredQueue.drain();assert.equal(delivered.length,1);assert.equal(restored.store.snapshot().tasks.length,1);
  assert.deepEqual(service.store.snapshot(),original,'Independent restore must not change the original service');assert.equal(queue.inspect().events[2].status,checkpoint);
});
