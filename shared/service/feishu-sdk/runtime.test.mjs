import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,mkdir,writeFile,readFile,chmod,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {fixtureReply,loadFictionalCore} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';
import {startFictionalSdkRuntime} from './runtime.mjs';
import {SDK_RUNTIME_MARKER,loadFictionalSdkSettings,fictionalSdkConfiguration} from './runtime-settings.mjs';
import {startLoopbackSdkFixture} from './loopback-fixture.mjs';
import {makeFictionalChannelBackup,restoreFictionalChannelBackup,verifyFictionalChannelBackup} from '../feishu-fictional/backup.mjs';
import {historyDigest} from '../history.mjs';

const here=dirname(fileURLToPath(import.meta.url)),actorId='fictional-runtime-owner',chatId='fictional-runtime-chat',now=()=>new Date('2026-11-28T08:30:00+08:00');let bundleDirectory,ownsBundle=false;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT){bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);await loadFictionalCore(bundleDirectory);return;}ownsBundle=true;bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-runtime-core-')));const{buildFictionalCore}=await import('../core-runtime/build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>ownsBundle&&bundleDirectory?rm(bundleDirectory,{recursive:true,force:true}):undefined);
const configuration=origin=>({fixtureOnly:true,enabled:true,origin,pairs:[{actorId,chatId,client:'phone'}],monthlyApiBudget:10000});
const envelope=(id,type,event)=>({schema:'2.0',header:{event_id:id,event_type:type,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event});
const message=id=>envelope(id,'im.message.receive_v1',{sender:{sender_id:{open_id:actorId}},message:{message_id:'fictional-runtime-'+id,chat_id:chatId,message_type:'text',content:JSON.stringify({text:'新建虚构统一启动任务，11月28日至12月2日期间完成，12月3日17:30必须截止；先给卡，等我确认。'})}});
const callback=(id,value)=>envelope(id,'card.action.trigger',{operator:{open_id:actorId},action:{tag:'button',value},context:{open_message_id:'fictional-sent-1',open_chat_id:chatId}});
async function settingsFixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-settings-')));t.after(()=>rm(root,{recursive:true,force:true}));const path=join(root,'channel.json'),key=randomBytes(32);await writeFile(join(root,'FICTIONAL_ONLY'),SDK_RUNTIME_MARKER,{mode:0o600});await writeFile(join(root,'signing.key'),key,{mode:0o600});await writeFile(path,JSON.stringify(configuration('http://127.0.0.1:12345')),{mode:0o600});return{root,path,key};}
async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-runtime-'))),wire=await startLoopbackSdkFixture(),key=randomBytes(32),scheduled=[];let service,runtime,models=0,activeRoot=root;
 const config=configuration(wire.origin),coreRuntime={bundleDirectory,fixtureResponses:()=>{models++;return[fixtureReply('',[{id:'runtime-create',name:'create_task',arguments:{title:'虚构统一启动任务',date:'2026-11-28',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])];}};
 const open=async(selected,selectedKey=key)=>{service=await startFictionalServer({folder:join(activeRoot,'Core'),coreRuntime,accessMode:'fixture-open',morningIntervalMs:0,morningNow:now});runtime=await startFictionalSdkRuntime(service,selected??config,{signingKey:selectedKey,now,pollMs:0,schedule:fn=>scheduled.push(fn)});};
 t.after(async()=>{await runtime?.close();await service?.close();await wire.close();await rm(root,{recursive:true,force:true});});await open();
 return{root,wire,key,scheduled,config,get models(){return models;},get service(){return service;},get runtime(){return runtime;},
  async facts(){const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));},
  async reopen(selected){await runtime.close();await service.close();await open(selected);},
  async restore(backup,selectedKey=key){await runtime.close();await service.close();activeRoot=join(root,'independent');await restoreFictionalChannelBackup(activeRoot,backup,{bundleDirectory});await open(config,selectedKey);},
  card(){const request=wire.requests.find(row=>row.method==='POST'&&row.path.startsWith('/open-apis/im/'));assert(request);return JSON.parse(request.data.content);},
  async closeRuntime(){await runtime.close();},async restartRuntime(selected=config,selectedKey=key){runtime=await startFictionalSdkRuntime(service,selected,{signingKey:selectedKey,now,pollMs:0,schedule:fn=>scheduled.push(fn)});}
 };
}
test('marked private SDK settings return a separate key and reject live origins or credential fields',async t=>{
 const f=await settingsFixture(t),loaded=await loadFictionalSdkSettings(f.path);assert.deepEqual(loaded.signingKey,f.key);assert(!JSON.stringify(loaded.configuration).includes(f.key.toString('hex')));
 for(const origin of['https://open.feishu.cn','http://localhost:12345','http://127.0.0.1:12345/path','http://127.0.0.1:12345/?secret=x'])assert.throws(()=>fictionalSdkConfiguration(configuration(origin)),/loopback/);
 for(const extra of[{appSecret:'fictional-secret-sentinel'},{token:'fictional-secret-sentinel'}])assert.throws(()=>fictionalSdkConfiguration({...configuration('http://127.0.0.1:12345'),...extra}),error=>!error.message.includes('sentinel'));
});
test('SDK settings reject broad permissions, symlinks and malformed JSON without exposing excerpts',async t=>{
 const f=await settingsFixture(t);await chmod(f.path,0o644);await assert.rejects(loadFictionalSdkSettings(f.path),/not private/);await chmod(f.path,0o600);await writeFile(f.path,'{"appSecret":"fictional-secret-sentinel",broken');await assert.rejects(loadFictionalSdkSettings(f.path),error=>!error.message.includes('sentinel'));
 await rm(f.path);await writeFile(join(f.root,'other.json'),JSON.stringify(configuration('http://127.0.0.1:12345')),{mode:0o600});await symlink(join(f.root,'other.json'),f.path);await assert.rejects(loadFictionalSdkSettings(f.path));
});
test('actual socket discovery, handshake and ACK persist before execution, then create and confirm the original card once',async t=>{
 const f=await fixture(t),before=await f.facts();assert.equal(f.runtime.status().connection,'connected');assert.equal(f.wire.connections.length,1);
 const ack=await f.wire.send(message('runtime-preview'));assert.equal(ack.code,200);assert.equal(f.models,0);const disk=JSON.parse(await readFile(join(f.root,'Queue/Queue.json'),'utf8'));assert.equal(disk.events[0].status,'queued');
 await f.runtime.queue.drain();assert.equal(f.models,1);assert.deepEqual(await f.facts(),before);const card=f.card(),confirm=card.body.elements[1].columns[0].elements[0].behaviors[0].value;
 assert.match(card.body.elements[0].content,/2026-12-03 17:30/);await f.wire.send(callback('runtime-approve',confirm));assert.deepEqual(await f.facts(),before);await f.runtime.queue.drain();
 const saved=await f.facts(),task=f.service.store.snapshot().tasks[0];assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');assert.equal(f.models,1);
 await f.wire.send(callback('runtime-repeat',confirm));await f.runtime.queue.drain();assert.deepEqual(await f.facts(),saved);assert.equal(f.service.store.snapshot().tasks.length,1);
 assert.equal(f.wire.requests.filter(row=>row.method==='PATCH').length,2);
});
test('an unpaired chat is rejected before queue persistence or any model call',async t=>{
 const f=await fixture(t),raw=message('runtime-wrong-chat');raw.event.message.chat_id='fictional-another-chat';const before=await f.facts();assert.equal((await f.wire.send(raw)).code,500);assert.equal(f.runtime.queue.inspect().events.length,0);assert.equal(f.models,0);assert.deepEqual(await f.facts(),before);
 const wrongCard=callback('runtime-wrong-card',{});wrongCard.event.context.open_chat_id='fictional-another-chat';assert.equal((await f.wire.send(wrongCard)).code,500);assert.equal(f.runtime.queue.inspect().events.length,0);
});
test('a saved confirmation with a lost outbound receipt resumes after service restart without saving twice',async t=>{
 const f=await fixture(t);await f.wire.send(message('runtime-loss'));await f.runtime.queue.drain();const value=f.card().body.elements[1].columns[0].elements[0].behaviors[0].value;
 f.wire.failPatches=1;await f.wire.send(callback('runtime-lost-reply',value));await assert.rejects(f.runtime.queue.drain(),/not acknowledged/);assert.equal(f.service.store.snapshot().tasks.length,1);const saved=await f.facts();assert.equal(f.runtime.queue.inspect().events.at(-1).status,'outbox');
 await f.reopen();assert.equal(f.runtime.queue.inspect().events.at(-1).status,'delivered');assert.deepEqual(await f.facts(),saved);assert.equal(f.models,1);assert.equal(f.service.store.snapshot().tasks.length,1);
});
test('retained queue cannot silently rebind its actor/chat or transport signing key',async t=>{
 const f=await fixture(t);await f.wire.send(message('runtime-pair-retain'));const before=await readFile(join(f.root,'Queue/Queue.json'),'utf8');await f.closeRuntime();
 await assert.rejects(f.restartRuntime({...f.config,pairs:[{actorId,chatId:'fictional-different-chat',client:'phone'}]}),/not rebound|outside the configured SDK binding/);assert.equal(await readFile(join(f.root,'Queue/Queue.json'),'utf8'),before);
 await assert.rejects(f.restartRuntime(f.config,randomBytes(32)),/not rebound/);assert.equal(await readFile(join(f.root,'Queue/Queue.json'),'utf8'),before);await f.restartRuntime();assert.equal(f.models,1);assert.equal(f.runtime.queue.inspect().events[0].status,'delivered');
});
test('a dropped real socket reconnects and replayed frames do not duplicate execution; close stops reconnecting',async t=>{
 const f=await fixture(t),raw=message('runtime-reconnect');await f.wire.send(raw);await f.runtime.queue.drain();const calls=f.wire.requests.filter(row=>row.method==='POST'&&row.path.startsWith('/open-apis/im/')).length;
 f.wire.connections.at(-1).terminate();for(let i=0;i<150&&f.wire.connections.length<2;i++)await delay(20);assert.equal(f.wire.connections.length,2);await f.wire.send(raw);await f.runtime.queue.drain();assert.equal(f.models,1);assert.equal(f.wire.requests.filter(row=>row.method==='POST'&&row.path.startsWith('/open-apis/im/')).length,calls);
 await f.closeRuntime();const connections=f.wire.connections.length;await delay(80);assert.equal(f.wire.connections.length,connections);assert.equal(f.runtime.status().connection,'closed');
});
test('independent restore keeps SDK pair and key fingerprints, rejects a replacement key, then confirms the original card once',async t=>{
 const f=await fixture(t);await f.wire.send(message('runtime-independent'));await f.runtime.queue.drain();const value=f.card().body.elements[1].columns[0].elements[0].behaviors[0].value,before=await f.facts();
 const backup=await makeFictionalChannelBackup(f.service,f.runtime.queue);assert.equal(backup.format,'lifeops-fictional-channel-backup-v2');assert.deepEqual(backup.sdkBinding.pairs,f.config.pairs);for(const secret of[f.key.toString('hex'),f.key.toString('base64')])assert(!JSON.stringify(backup).includes(secret));
 await assert.rejects(f.restore(backup,randomBytes(32)),/not rebound/);assert.equal(f.models,1);await f.restartRuntime();assert.deepEqual(await f.facts(),before);
 await f.wire.send(callback('runtime-independent-confirm',value));await f.runtime.queue.drain();const saved=await f.facts();assert.equal(f.service.store.snapshot().tasks.length,1);assert.equal(f.models,1);
 await f.wire.send(callback('runtime-independent-repeat',value));await f.runtime.queue.drain();assert.deepEqual(await f.facts(),saved);verifyFictionalChannelBackup(await makeFictionalChannelBackup(f.service,f.runtime.queue),f.service.store.backend.host.core);
});
test('a rehashed backup with a different paired chat is refused before it can be restored',async t=>{
 const f=await fixture(t);await f.wire.send(message('runtime-backup-pair'));await f.runtime.queue.drain();const original=await makeFictionalChannelBackup(f.service,f.runtime.queue),changed=structuredClone(original);changed.sdkBinding.pairs[0].chatId='fictional-wrong-backup-chat';const{payloadSha256,...payload}=changed;changed.payloadSha256=historyDigest(payload);
 assert.throws(()=>verifyFictionalChannelBackup(changed,f.service.store.backend.host.core),/identity differs/);assert.deepEqual((await makeFictionalChannelBackup(f.service,f.runtime.queue)).sdkBinding,original.sdkBinding);
});
test('SDK identity metadata cannot be attached to legacy format or silently omitted from format v2',async t=>{
 const f=await fixture(t),backup=await makeFictionalChannelBackup(f.service,f.runtime.queue);
 for(const change of['legacy','missing']){const candidate=structuredClone(backup);if(change==='legacy')candidate.format='lifeops-fictional-channel-backup-v1';else delete candidate.sdkBinding;const{payloadSha256,...payload}=candidate;candidate.payloadSha256=historyDigest(payload);assert.throws(()=>verifyFictionalChannelBackup(candidate,f.service.store.backend.host.core),/requires format v2/);}
});
