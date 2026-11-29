import{localFormatHistory}from'./helpers/local-format-history.mjs';const oldFormats=await localFormatHistory();
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {canonicalCoreFixture} from './helpers/core-fixture.mjs';import{CORE_BACKUP_FORMAT}from'./core-runtime/backup.mjs';import{CORE_TLS_MARKER}from'./core-markers.mjs';import{historyDigest}from'./history.mjs';const core=canonicalCoreFixture();

import {startFictionalServer} from './server.mjs';
import {makeClientBackup,verifyClientBackup} from './client-backup.mjs';
import {createTlsFixture,tlsCall} from './helpers/tls-fixture.mjs';
async function fixture(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-task-completion-'))),store=await core.open(join(root,'service')),stores=[store];
  t.after(async()=>{for(const item of stores)await item.close();await rm(root,{recursive:true,force:true});});
  await store.submit({id:'source',client:'phone',type:'capture',content:'虚构本周逐步归档灵感'});
  const result=await store.submit({id:'create',client:'mac-b',type:'createTask',captureId:'capture-source',title:'虚构本周逐步归档',date:'2026-11-21',endDate:'2026-11-27',scheduleMode:'window'});
  return {root,store,stores,taskId:result.taskId};
}
const command=(s,id,completed,expectedVersion=1)=>({id,client:'phone',type:'setTaskCompletion',taskId:s.taskId,completed,expectedVersion});
test('phone completes a period task and reopening preserves its original dates, time and once-only receipt',async t=>{
  const s=await fixture(t),original=s.store.snapshot().tasks[0],c=command(s,'phone-done',true),first=await s.store.submit(c),done=s.store.snapshot().tasks[0];
  assert.equal(done.completed,true);assert.equal(done.version,2);assert.equal(done.date,original.date);assert.equal(done.endDate,original.endDate);assert.equal(done.scheduleMode,'window');assert(Number.isFinite(Date.parse(done.completedAt)));assert.equal(first.completedAt,done.completedAt);assert(first.persisted);assert.equal(first.status,'saved');const host=s.store.backend.host,ledger=new host.core.OperationLedger(host.store);assert.equal((await ledger.readSettledOperations([first.coreOperationId])).verified.size,1);
  const unchanged=await s.store.submit(command(s,'phone-done-again',true,2));assert.equal(unchanged.changed,false);assert.equal(s.store.snapshot().tasks[0].version,2);assert.equal(s.store.snapshot().tasks[0].completedAt,done.completedAt);
  await s.store.close();const reopened=await core.open(s.store.folder);s.stores.push(reopened);assert.deepEqual(reopened.snapshot().tasks[0],done);
  await reopened.submit(command(s,'mac-undo',false,2));assert.equal(reopened.snapshot().tasks[0].completed,false);assert.equal(reopened.snapshot().tasks[0].completedAt,null);assert.equal(reopened.snapshot().tasks[0].version,3);
  const replay=await reopened.submit(c);assert(replay.replayed);assert.equal(replay.revision,first.revision);assert.equal(reopened.snapshot().tasks[0].completed,false);assert.equal(reopened.snapshot().tasks[0].version,3);
});
test('a completion invalidates old edits and stale completion never overwrites a newer task',async t=>{
  const s=await fixture(t),prepared=await s.store.submit({id:'old-edit',client:'mac-b',type:'proposeTaskEdit',taskId:s.taskId,expectedVersion:1,patch:{title:'虚构旧窗口改名'}});
  await s.store.submit(command(s,'done-before-confirm',true));await assert.rejects(s.store.submit({id:'stale-confirm',client:'mac-b',type:'confirm',confirmationId:prepared.confirmationId}),error=>error.status===409);
  await assert.rejects(s.store.submit(command(s,'old-open',false)),error=>error.status===409);const current=s.store.snapshot();assert.equal(current.tasks[0].completed,true);assert.equal(current.tasks[0].title,'虚构本周逐步归档');
  const edit=await s.store.submit({id:'new-edit',client:'mac-a',type:'proposeTaskEdit',taskId:s.taskId,expectedVersion:2,patch:{title:'虚构完成后补充名称'}});await s.store.submit({id:'save-new-edit',client:'phone',type:'confirm',confirmationId:edit.confirmationId});assert.equal(s.store.snapshot().tasks[0].completed,true);assert.equal(s.store.snapshot().tasks[0].version,3);core.verify(await core.backup(s.store),s.store);
});
test('malformed completion requests and reused IDs cannot mutate the current record',async t=>{
  const s=await fixture(t),before=s.store.snapshot();for(const completed of ['true',1,null,undefined])await assert.rejects(s.store.submit(command(s,'bad-'+String(completed),completed)),error=>error.status===400);await assert.rejects(s.store.submit({...command(s,'extra-field',true),title:'虚构不能夹带改名'}),error=>error.status===400);assert.deepEqual(s.store.snapshot(),before);
  const c=command(s,'stable-done',true);await s.store.submit(c);const done=s.store.snapshot();await assert.rejects(s.store.submit({...c,completed:false}),error=>error.status===409);assert.deepEqual(s.store.snapshot(),done);
});
test('new mornings omit completed period tasks while earlier reports keep their original dated snapshot',async t=>{
  const s=await fixture(t);await s.store.submit({id:'morning-on',client:'mac-a',type:'configureMorning',expectedVersion:0,enabled:true,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00'});await s.store.publishMorning(new Date('2026-11-24T07:00:00+08:00'));const original=structuredClone(s.store.snapshot().morningBriefings[0]);assert.equal(original.counts.periodCurrent,1);
  await s.store.submit(command(s,'done-after-morning',true));await s.store.publishMorning(new Date('2026-11-25T07:00:00+08:00'));const later=s.store.snapshot().morningBriefings[1];assert.equal(later.counts.periodCurrent,0);assert.equal(later.priorities.length,0);assert.deepEqual(s.store.snapshot().morningBriefings[0],original);
  await s.store.submit(command(s,'reopen-before-next-day',false,2));await s.store.publishMorning(new Date('2026-11-26T07:00:00+08:00'));assert.equal(s.store.snapshot().morningBriefings[2].counts.periodCurrent,1);core.verify(await core.backup(s.store),s.store);
});
test('complete backup restores the finished task, frozen old edits and exact receipt without losing task history',async t=>{
  const s=await fixture(t),prepared=await s.store.submit({id:'not-yet-confirmed',client:'mac-b',type:'proposeTaskEdit',taskId:s.taskId,expectedVersion:1,patch:{endDate:'2026-12-04'}}),c=command(s,'backup-done',true),saved=await s.store.submit(c),backup=await core.backup(s.store);assert.equal(backup.format,CORE_BACKUP_FORMAT);
  const target=join(s.root,'restored');await core.restore(target,backup);const restored=await core.open(target);s.stores.push(restored);assert.deepEqual(restored.snapshot(),s.store.snapshot());assert.equal((await restored.submit(c)).revision,saved.revision);await assert.rejects(restored.submit({id:'still-stale',client:'mac-b',type:'confirm',confirmationId:prepared.confirmationId}),error=>error.status===409);assert.equal(restored.snapshot().tasks[0].completed,true);assert((await readFile(join(restored.exportDirectory,'Tasks.md'),'utf8')).includes('已完成'));
  const repack=change=>{const state=JSON.parse(backup.stateJson);change(state);const stateJson=JSON.stringify(state,null,2)+'\n',value={...backup,stateJson,stateSha256:createHash('sha256').update(stateJson).digest('hex')};delete value.payloadSha256;return{...value,payloadSha256:historyDigest(value)};};assert.throws(()=>core.verify({...backup,format:'lifeops-fictional-service-backup-v4'},s.store),/不支持/);assert.throws(()=>core.verify(repack(state=>{delete state.coreProtocolVersion;}),s.store),/同核协议/);assert.throws(()=>core.verify(repack(state=>{state.tasks[0].completed=false;state.tasks[0].completedAt=null;}),s.store));assert.throws(()=>core.verify(repack(state=>{state.operations[c.id].receipt.changed=false;}),s.store));
});
test('a no-op completion remains recoverable after a later edit but forged completion receipts are refused',async t=>{
  const s=await fixture(t);await s.store.submit(command(s,'first-completion',true));
  const receipt=await s.store.submit(command(s,'already-completed',true,2));assert.equal(receipt.changed,false);
  const proposal=await s.store.submit({id:'later-title',client:'mac-b',type:'proposeTaskEdit',taskId:s.taskId,expectedVersion:2,patch:{title:'虚构完成后保留的名称'}});
  await s.store.submit({id:'later-title-confirm',client:'phone',type:'confirm',confirmationId:proposal.confirmationId});
  const backup=await core.backup(s.store);core.verify(backup,s.store);
  for(const patch of[{changed:true},{completed:false},{completedAt:'2026-01-01T00:00:00Z'},{taskId:'fictional-wrong-task'},{coreOperationId:'shared:source'},{taskAction:'create'},{taskVersion:0}]){
    const state=JSON.parse(backup.stateJson);Object.assign(state.operations['already-completed'].receipt,patch);
    const stateJson=JSON.stringify(state),value={...backup,stateJson,stateSha256:createHash('sha256').update(stateJson).digest('hex')};delete value.payloadSha256;
    assert.throws(()=>core.verify({...value,payloadSha256:historyDigest(value)},s.store),/完成回执|已确认核心操作缺少真实账本回执/);
  }
});

test('the real preceding service and backup reader refuse completion records before rewriting the retained source',async t=>{
  const s=await fixture(t);await s.store.submit(command(s,'legacy-guard',true));const backup=await core.backup(s.store),folder=join(s.root,'old');await mkdir(folder);for(const name of ['store.mjs','backup.mjs','notes.mjs','morning.mjs','history.mjs'])await writeFile(join(folder,name),execFileSync('git',['show','73a694e:prototypes/shared-lifeops/'+name],{maxBuffer:300000}));const oldBackup=await import(pathToFileURL(join(folder,'backup.mjs')).href);assert.throws(()=>oldBackup.verifyFictionalBackup(backup),/备份格式不支持/);await s.store.close();const pointer=await readFile(join(s.store.folder,'CURRENT')),old=await import(pathToFileURL(join(folder,'store.mjs')).href);await assert.rejects(old.FictionalSharedStore.open(s.store.folder),/虚构标记无效/);assert((await readFile(join(s.store.folder,'CURRENT'))).equals(pointer));const reopened=await core.open(s.store.folder);s.stores.push(reopened);assert.equal(reopened.snapshot().tasks[0].completed,true);
});
test('a pending offline completion stays in the independent browser backup with the same boolean and operation ID',async t=>{
  const s=await fixture(t),c=command(s,'offline-done',true),snapshot={fixtureOnly:true,client:'phone',serviceRealm:null,queue:[{id:c.id,command:c,status:'pending',at:new Date().toISOString(),sequence:1}],drafts:[]},backup=await makeClientBackup(snapshot),restored=(await verifyClientBackup(backup)).snapshot;assert.deepEqual(restored.queue[0].command,c);assert.equal(s.store.snapshot().tasks[0].completed,false);
  const folder=join(s.root,'old-client');await mkdir(folder);for(const name of ['client-backup.mjs','recovery-proof.mjs'])await writeFile(join(folder,name),execFileSync('git',['show','73a694e:prototypes/shared-lifeops/'+name],{maxBuffer:300000}));const old=await import(pathToFileURL(join(folder,'client-backup.mjs')).href);await assert.rejects(old.verifyClientBackup(await oldFormats.clientBackup.makeClientBackup(snapshot)),/本机备份格式不支持/);await assert.rejects(old.verifyClientBackup({...backup,format:'lifeops-fictional-client-backup-v2'}),/本机待发操作或入口无效/);
});
test('all three authenticated entrances share completion and undo, and access control survives a service restart',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-task-http-'))),services=[];t.after(async()=>{for(const service of services)await service.close();await rm(root,{recursive:true,force:true});});const service=await startFictionalServer({...core.options(),folder:join(root,'service')});services.push(service);const owner=await service.access.createOwner({client:'mac-a',label:'虚构任务管理Mac'}),tokens={'mac-a':owner.token};for(const client of ['phone','mac-b']){const grant=await service.access.invite(service.access.authenticate(owner.token),{client,label:'虚构任务 '+client}),enrolled=await service.access.enroll({code:grant.code,nonce:randomUUID(),client});tokens[client]=enrolled.token;}
  const call=async(client,body,current=service)=>{const reply=await fetch(current.origin+(body?'/api/commands':'/api/state'),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+tokens[client],'X-LifeOps-Client':client,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify({...body,client})}:{})});return {status:reply.status,value:await reply.json()};};
  await call('phone',{id:'source',type:'capture',content:'虚构跨端完成的灵感'});const created=await call('mac-b',{id:'task',type:'createTask',captureId:'capture-source',title:'虚构跨端期间任务',date:'2026-11-24',endDate:'2026-12-02',scheduleMode:'window'}),c={id:'phone-done',type:'setTaskCompletion',taskId:created.value.receipt.taskId,expectedVersion:1,completed:true};assert.equal((await call('phone',c)).status,200);
  for(const client of ['mac-a','mac-b','phone'])assert.equal((await call(client)).value.tasks[0].completed,true);await call('mac-b',{...c,id:'b-reopen',expectedVersion:2,completed:false});assert.equal((await call('phone',c)).value.receipt.replayed,true);assert.equal((await call('mac-a')).value.tasks[0].completed,false);await service.close();await assert.rejects(startFictionalServer({...core.options(),folder:service.folder,accessMode:'fixture-open'}),/不能关闭设备接入/);const reopened=await startFictionalServer({...core.options(),folder:service.folder});services.push(reopened);assert.equal((await call('phone',null,reopened)).value.tasks[0].version,3);assert.equal((await fetch(reopened.origin+'/api/state')).status,401);
});
test('completion keeps HTTPS mandatory even if its separate policy file is lost, and TLS restart preserves the upgraded marker',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-task-tls-'))),material=await createTlsFixture(root),services=[];t.after(async()=>{for(const service of services)await service.close();await rm(root,{recursive:true,force:true});});const service=await startFictionalServer({...core.options(),folder:join(root,'service'),tls:material.tls});services.push(service);const owner=await service.access.createOwner({client:'mac-a',label:'虚构加密完成'}),send=body=>tlsCall(service.origin,'/api/commands',{ca:material.tls.cert,token:owner.token,method:'POST',body:{...body,client:'mac-a'}});await send({id:'source',type:'capture',content:'虚构加密期间任务'});const created=JSON.parse((await send({id:'task',type:'createTask',captureId:'capture-source',title:'虚构加密归档',date:'2026-11-24',endDate:'2026-12-02',scheduleMode:'window'})).text);const saved=await send({id:'done',type:'setTaskCompletion',taskId:created.receipt.taskId,expectedVersion:1,completed:true});assert.equal(saved.status,200);assert(saved.authorized);await service.close();await rm(join(service.folder,'TRANSPORT.json'));await assert.rejects(startFictionalServer({...core.options(),folder:service.folder}),/拒绝退回明文/);const secure=await startFictionalServer({...core.options(),folder:service.folder,tls:material.tls});services.push(secure);assert.equal(secure.store.snapshot().tasks[0].completed,true);assert.equal(await readFile(join(service.folder,'FICTIONAL_ONLY'),'utf8'),CORE_TLS_MARKER);
});
