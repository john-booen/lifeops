import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from '../core-runtime/build.mjs';
import {fixtureReply} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';
import {FictionalFeishuQueue} from './queue.mjs';
import {fictionalCoreExecutor} from './ingress.mjs';
import {publishFictionalMorning,fictionalMorningReady,morningPushText} from './morning-push.mjs';
import {makeFictionalChannelBackup,verifyFictionalChannelBackup,restoreFictionalChannelBackup} from './backup.mjs';
import {historyDigest} from '../history.mjs';
import {createSandboxSdkClient,sendSandboxSdkReply} from '../feishu-sdk/outbound.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-morning-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const target={actorId:'fictional-phone-owner',chatId:'fictional-morning-chat',client:'phone'};
async function fixture(t,{monthlyApiBudget=10000}={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-morning-'))),deliveries=new Map();
  let service,queue,folder=join(root,'original'),instant=new Date('2026-11-26T06:59:00+08:00'),models=0,attempts=0,lose=false,quota=false;
  const coreRuntime={bundleDirectory,fixtureResponses:()=>{models++;return [fixtureReply('虚构手机原话已接续。')];}};
  const push=async message=>{attempts++;if(quota)throw Error('Fictional quota reached');
    if(message.notification){const saved=deliveries.get(message.id);if(saved)assert.equal(saved.notification.sourceDigest,message.notification.sourceDigest);else deliveries.set(message.id,structuredClone(message));}
    else deliveries.set(message.id,structuredClone(message));
    if(lose){lose=false;throw Error('Fictional push reply lost after acceptance');}
  };
  const open=async(create=false)=>{
    service=await startFictionalServer({folder:join(folder,'Core'),accessMode:'fixture-open',morningNow:()=>instant,morningIntervalMs:0,coreRuntime});
    queue=await FictionalFeishuQueue.open({folder:join(folder,'Queue'),create,fixtureOnly:true,execute:fictionalCoreExecutor(service),push,notificationReady:fictionalMorningReady(service,()=>instant),notificationPolicy:()=>service.store.snapshot().morningPolicy,now:()=>instant,monthlyApiBudget});
  };
  await open(true);
  await service.store.submit({id:'fictional-morning-enable',client:'mac-a',type:'configureMorning',enabled:true,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00',expectedVersion:0});
  t.after(async()=>{await queue?.close();await service?.close();await rm(root,{recursive:true,force:true});});
  return {root,deliveries,get service(){return service;},get queue(){return queue;},get models(){return models;},get attempts(){return attempts;},set time(value){instant=new Date(value);},set lose(value){lose=value;},set quota(value){quota=value;},
    publish:()=>publishFictionalMorning(service,queue,target),
    async reopen(){await queue.close();await service.close();await open();},
    async restore(backup){await queue.close();await service.close();folder=join(root,'restored');await restoreFictionalChannelBackup(folder,backup,{bundleDirectory});await open();}};
}
test('70 percent of retained SDK attempts adds one frozen morning warning across replay and independent restore',async t=>{
 const f=await fixture(t,{monthlyApiBudget:10});f.time='2026-11-26T07:00:00+08:00';const sdk=createSandboxSdkClient({request:async()=>({code:0,data:{message_id:'fictional-budget-request'}})},f.queue),firstAttemptAt='2026-11-25T23:00:00Z',envelope={id:'fictional-meter-original',firstAttemptAt,event:target,result:{text:'虚构已核对回执'}};
 for(let i=0;i<7;i++)await sendSandboxSdkReply(sdk,envelope,{now:new Date(firstAttemptAt)});assert.equal(f.queue.apiUsage().attempts,7);await f.publish();const notification=f.queue.inspect().notifications[0];assert.equal(notification.apiUsage.attempts,7);assert.match(notification.text,/7\/10/u);assert.match(notification.text,/不是租户总用量/u);
 await sendSandboxSdkReply(sdk,envelope,{now:new Date(firstAttemptAt)});assert.equal(f.queue.apiUsage().attempts,8);assert.equal((await f.publish()).replayed,true);assert.deepEqual(f.queue.inspect().notifications[0],notification);await f.queue.drain();const delivered=f.queue.inspect().notifications[0];assert.equal(f.deliveries.size,1);
 const backup=await makeFictionalChannelBackup(f.service,f.queue);await f.restore(backup);assert.equal(f.queue.apiUsage().attempts,8);assert.equal((await f.publish()).replayed,true);await f.queue.drain();assert.equal(f.deliveries.size,1);assert.deepEqual(f.queue.inspect().notifications[0],delivered);
 const forged=structuredClone(backup),row=forged.queue.notifications[0];row.apiUsage.attempts=9;row.text=morningPushText(row.briefing,row.apiUsage);row.sourceDigest=historyDigest({briefing:row.briefing,receipt:row.receipt,apiUsage:row.apiUsage});const{payloadSha256,...payload}=forged;forged.payloadSha256=historyDigest(payload);assert.throws(()=>verifyFictionalChannelBackup(forged,f.service.store.backend.host.core),/exceeds retained/u);
});
test('the daily canonical report enters one durable outbox and sends once across concurrent ticks and restart',async t=>{
  const f=await fixture(t);assert.equal((await f.publish()).queued,false);assert.equal(f.queue.inspect().notifications.length,0);
  f.time='2026-11-26T07:00:00+08:00';const results=await Promise.all([f.publish(),f.publish(),f.publish()]);
  assert.equal(results.filter(row=>!row.replayed).length,1);assert.equal(f.service.store.snapshot().morningBriefings.length,1);assert.equal(f.queue.inspect().notifications.length,1);
  const disk=JSON.parse(await readFile(join(f.root,'original/Queue/Queue.json'),'utf8'));assert.equal(disk.notifications[0].status,'outbox');assert.equal(f.deliveries.size,0);
  await f.queue.drain();assert.equal(f.deliveries.size,1);assert.equal(f.models,0);assert.equal(f.queue.inspect().notifications[0].status,'delivered');
  const mac=await (await fetch(f.service.origin+'/api/state?client=mac-b')).json();assert.deepEqual(mac.morningBriefings,f.service.store.snapshot().morningBriefings);
  await f.reopen();assert.equal((await f.publish()).replayed,true);await f.queue.drain();assert.equal(f.deliveries.size,1);assert.equal(f.attempts,1);assert.equal(f.models,0);
  await assert.rejects(publishFictionalMorning(f.service,f.queue,{...target,chatId:'fictional-other-chat'}),/different content/);
});
test('a lost transport acknowledgement restores independently and retries the same identifier without regenerating the report',async t=>{
  const f=await fixture(t);f.time='2026-11-26T07:01:00+08:00';await f.publish();f.lose=true;
  await assert.rejects(f.queue.drain(),/reply lost/);assert.equal(f.deliveries.size,1);assert.equal(f.queue.inspect().notifications[0].status,'outbox');
  const original=f.queue.inspect().notifications[0],backup=await makeFictionalChannelBackup(f.service,f.queue);
  await f.restore(backup);await f.publish();await f.queue.drain();assert.equal(f.deliveries.size,1);assert.equal(f.attempts,2);assert.equal(f.models,0);
  assert.equal(f.queue.inspect().notifications[0].sourceDigest,original.sourceDigest);
  f.time='2026-11-27T07:00:00+08:00';await f.publish();await f.queue.drain();assert.equal(f.deliveries.size,2);assert.equal(f.service.store.snapshot().morningBriefings.length,2);
});
test('pending notifications respect current quiet or disabled policy and do not replay an old day',async t=>{
  const f=await fixture(t);f.time='2026-11-26T07:00:00+08:00';await f.publish();
  await f.service.store.submit({id:'fictional-morning-disable',client:'mac-a',type:'configureMorning',enabled:false,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00',expectedVersion:1});
  await f.queue.drain();assert.equal(f.deliveries.size,0);assert.equal(f.queue.inspect().notifications[0].status,'outbox');
  await f.service.store.submit({id:'fictional-morning-reenable',client:'mac-a',type:'configureMorning',enabled:true,timeZone:'Asia/Shanghai',quietStart:'06:00',quietEnd:'09:00',expectedVersion:2});
  f.time='2026-11-26T08:30:00+08:00';await f.queue.drain();assert.equal(f.deliveries.size,0);
  f.time='2026-11-27T09:00:00+08:00';await f.publish();await f.queue.drain();assert.equal(f.deliveries.size,1);assert.equal(f.queue.inspect().notifications[0].status,'outbox');
  assert.equal(f.deliveries.values().next().value.notification.briefing.date,'2026-11-27');
});
test('quota failure preserves the morning outbox while an incoming phone message can commit with its reply retained',async t=>{
  const f=await fixture(t);f.time='2026-11-26T07:00:00+08:00';await f.publish();f.quota=true;
  await assert.rejects(f.queue.drain(),/quota/);assert.equal(f.queue.inspect().notifications[0].status,'outbox');
  await f.queue.enqueue({eventId:'fictional-after-quota',messageId:'fictional-after-quota-message',chatId:'fictional-morning-chat',actorId:target.actorId,client:'phone',text:'虚构灵感，先保留原话。'});
  await assert.rejects(f.queue.drain(),/quota/);assert.equal(f.service.store.snapshot().captures.length,1);assert.equal(f.models,1);
  assert.equal(f.queue.inspect().events[0].status,'outbox');assert.equal(f.deliveries.size,0);
  f.quota=false;await f.queue.drain();assert.equal(f.deliveries.size,2);assert.equal(f.models,1);
});
test('a recomputed backup cannot replace the frozen source, and an obsolete fictional queue is rejected without rewriting it',async t=>{
  const f=await fixture(t);f.time='2026-11-26T07:00:00+08:00';await f.publish();
  const backup=await makeFictionalChannelBackup(f.service,f.queue),row=backup.queue.notifications[0];row.briefing.counts.fixedToday++;
  row.text=morningPushText(row.briefing);row.sourceDigest=historyDigest({briefing:row.briefing,receipt:row.receipt});const {payloadSha256,...payload}=backup;backup.payloadSha256=historyDigest(payload);
  assert.throws(()=>verifyFictionalChannelBackup(backup,f.service.store.backend.host.core),/matching canonical source/);
  const old=join(f.root,'obsolete');await FictionalFeishuQueue.open({folder:old,create:true,fixtureOnly:true,execute:async()=>{},push:async()=>{}}).then(queue=>queue.close());
  const raw=JSON.stringify({fixtureOnly:true,format:8,events:[],bindings:{}});await writeFile(join(old,'Queue.json'),raw);
  await assert.rejects(FictionalFeishuQueue.open({folder:old,fixtureOnly:true,execute:async()=>{},push:async()=>{}}),/Invalid fictional queue/);
  assert.equal(await readFile(join(old,'Queue.json'),'utf8'),raw);
});
