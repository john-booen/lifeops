import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixtureReply,loadFictionalCore} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,verifyCoreFictionalBackup,restoreCoreFictionalBackup} from './backup.mjs';

let bundleDirectory,ownsBundle=false;
before(async()=>{
 if(process.env.LIFEOPS_CORE_PREBUILT){
  bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);
  const {manifest}=await loadFictionalCore(bundleDirectory);assert.equal(manifest.fixtureOnly,true);
  assert.match(manifest.coreCommit,/^[a-f0-9]{40}$/);return;
 }
 bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-reminder-clock-core-')));
 ownsBundle=true;const {buildFictionalCore}=await import('./build.mjs');
 await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(dirname(fileURLToPath(import.meta.url)),'../../../../lifeops'),outdir:bundleDirectory});
});
after(()=>ownsBundle?rm(bundleDirectory,{recursive:true,force:true}):undefined);

async function fixture(t){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-reminder-clock-http-')));let models=0,service;
 const coreRuntime={bundleDirectory,fixtureResponses:()=>{models++;return[
  fixtureReply('',[{id:'fictional-mistyped-clock',name:'create_task',arguments:{title:'虚构叶宁给纸盒贴标签',date:'2026-11-28',endTime:'15:15'}}]),
  fixtureReply('虚构：按实际任务回执核对。')
 ];}};
 const open=async folder=>{service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open(join(root,'service'));
 t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
 const send=async command=>{const response=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});return{http:response.status,...await response.json()};};
 return{send,get service(){return service;},get models(){return models;},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'restored'),backup,{bundleDirectory});await open(join(root,'restored'));}};
}
const request={id:'fictional-phone-reminder',client:'phone',type:'startChat',content:'2026-11-28 15:15，提醒虚构叶宁给纸盒贴标签。'};
const assertClock=row=>{assert.equal(row.date,'2026-11-28');assert.equal(row.time,'15:15');assert.equal(row.endTime??'','');assert.equal(row.startTime??'','');};

test('one phone comma reminder is corrected by the canonical writer, read identically by both Macs and replayed without another task',async t=>{
 const f=await fixture(t),saved=await f.send(request);assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks.length,1);assertClock(saved.state.tasks[0]);assert.equal(f.models,1);
 const original=saved.state.tasks[0];
 for(const client of ['mac-a','mac-b']){const response=await fetch(f.service.origin+'/api/state');assert.equal(response.status,200,client);assert.deepEqual((await response.json()).tasks,[original]);}
 const repeat=await f.send(request);assert.equal(repeat.http,200,repeat.error);assert(repeat.receipt.replayed);assert.deepEqual(repeat.state.tasks,[original]);assert.equal(f.models,1);
 const host=f.service.store.backend.host;assertClock((await host.store.readTaskDb({readOnly:true})).tasks[0]);
 verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),host.core);
});

test('a waiting reminder keeps the corrected clock in its original card through independent restore and one cross-client confirmation',async t=>{
 const f=await fixture(t),host=f.service.store.backend.host,paths=[host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath];
 const before=await Promise.all(paths.map(path=>host.store.readPath(path)));
 const preview=await f.send({...request,id:'fictional-phone-reminder-wait',content:request.content+'先给我确认卡，等我确认后再保存。'});
 assert.equal(preview.http,200,preview.error);assert.equal(preview.state.tasks.length,0);assert.equal(preview.state.confirmations.length,1);
 assert.deepEqual(await Promise.all(paths.map(path=>host.store.readPath(path))),before);
 const card=preview.state.confirmations[0],backup=await makeCoreFictionalBackup(f.service.store);verifyCoreFictionalBackup(backup,host.core);await f.restore(backup);
 const saved=await f.send({id:'fictional-mac-b-reminder-confirm',client:'mac-b',type:'confirm',confirmationId:card.id});
 assert.equal(saved.http,200,saved.error);assert.equal(saved.state.tasks.length,1);assertClock(saved.state.tasks[0]);assert.equal(f.models,1);
 const repeated=await f.send({id:'fictional-mac-a-reminder-repeat',client:'mac-a',type:'confirm',confirmationId:card.id});
 assert.equal(repeated.http,200,repeated.error);assert(repeated.receipt.replayed);assert.deepEqual(repeated.state.tasks,saved.state.tasks);assert.equal(f.models,1);
 verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.service.store.backend.host.core);
});
