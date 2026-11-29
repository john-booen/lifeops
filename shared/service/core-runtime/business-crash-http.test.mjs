import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadFictionalCore} from './host.mjs';
import {restoreCoreFictionalBackup} from './backup.mjs';

let bundleDirectory,ownsBundle=false;
before(async()=>{
 if(process.env.LIFEOPS_CORE_PREBUILT){bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);await loadFictionalCore(bundleDirectory);return;}
 bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-crash-business-core-')));ownsBundle=true;
 const {buildFictionalCore}=await import('./build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(dirname(fileURLToPath(import.meta.url)),'../../../../lifeops'),outdir:bundleDirectory});
});
after(()=>ownsBundle?rm(bundleDirectory,{recursive:true,force:true}):undefined);

function child(folder,phase){
 const worker=fork(fileURLToPath(new URL('./business-crash-child.mjs',import.meta.url)),[folder,bundleDirectory,phase],{execArgv:[],stdio:['ignore','ignore','pipe','ipc']});
 const messages=[];let errors='';worker.stderr.on('data',bytes=>{errors+=bytes.toString();});worker.on('message',row=>messages.push(row));
 const wait=event=>new Promise((resolve,reject)=>{
  const seen=messages.find(row=>row.event===event);if(seen)return resolve(seen);
  const timeout=setTimeout(()=>done(Error('Fictional child missing '+event+': '+errors)),10000);
  const onMessage=row=>{if(row.event===event)done(null,row);else if(['error','startup-error'].includes(row.event))done(Error(row.error));};
  const onExit=(code,signal)=>done(Error('Fictional child exited '+code+'/'+signal+': '+errors));
  function done(error,row){clearTimeout(timeout);worker.off('message',onMessage);worker.off('exit',onExit);error?reject(error):resolve(row);}
  worker.on('message',onMessage);worker.once('exit',onExit);
 });
 return{worker,wait,messages};
}
const exited=worker=>new Promise(resolve=>{if(worker.exitCode!==null||worker.signalCode!==null)return resolve({code:worker.exitCode,signal:worker.signalCode});worker.once('exit',(code,signal)=>resolve({code,signal}));});
const send=async(origin,command)=>{const response=await fetch(origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});return{http:response.status,...await response.json()};};
const clock=task=>{assert.equal(task.time,'15:15');assert.equal(task.endTime??'','');assert.equal(task.date,'2026-11-28');};

test('SIGKILL after canonical save recovers one original confirmation, rejects a second writer and restores independently',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-crash-business-'))),folder=join(root,'service'),children=[];
 t.after(async()=>{for(const row of children)if(row.worker.exitCode===null&&row.worker.signalCode===null){row.worker.kill('SIGKILL');await exited(row.worker);}await rm(root,{recursive:true,force:true});});
 let active=child(folder,'before-crash');children.push(active);let ready=await active.wait('ready');
 const preview=await send(ready.origin,{id:'fictional-crash-preview',client:'phone',type:'startChat',content:'2026-11-28 15:15，提醒虚构青纸恢复提醒。先给我确认卡，等我确认后再保存。'});
 assert.equal(preview.http,200,preview.error);assert.equal(preview.state.tasks.length,0);assert.equal(preview.state.confirmations.length,1);
 const command={id:'fictional-crash-confirm',client:'mac-b',type:'confirm',confirmationId:preview.state.confirmations[0].id};
 const pending=send(ready.origin,command).catch(error=>({networkError:error.message}));
 const committed=await active.wait('canonical-saved-before-shared-receipt');assert.equal(committed.facts.tasks.length,1);clock(committed.facts.tasks[0]);
 const oldId=committed.facts.tasks[0].id,oldLedger=committed.facts.verifiedCreations;assert(oldLedger.length>0);
 const killed=exited(active.worker);active.worker.kill('SIGKILL');assert.equal((await killed).signal,'SIGKILL');assert((await pending).networkError);
 active=child(folder,'after-crash');children.push(active);ready=await active.wait('ready');
 const saved=await send(ready.origin,command);assert.equal(saved.http,200,saved.error);assert(saved.receipt.replayed);assert.equal(saved.state.tasks.length,1);clock(saved.state.tasks[0]);assert.equal(saved.state.tasks[0].id,oldId);
 active.worker.send({type:'facts'});const recovered=(await active.wait('facts')).facts;assert.equal(recovered.models,0);assert.equal(recovered.taskDbSha256,committed.facts.taskDbSha256);assert.deepEqual(recovered.verifiedCreations,oldLedger);
 const second=child(folder,'second-writer');children.push(second);const denied=await second.wait('startup-error');assert.equal(denied.error,'已有共享服务处理此虚构库');assert.equal((await exited(second.worker)).code,2);
 const repeat=await send(ready.origin,{...command,id:'fictional-crash-other-confirm',client:'mac-a'});assert.equal(repeat.http,200,repeat.error);assert(repeat.receipt.replayed);assert.deepEqual(repeat.state.tasks,saved.state.tasks);
 active.worker.send({type:'backup'});const backup=(await active.wait('backup')).backup;
 const stopped=exited(active.worker);active.worker.kill('SIGTERM');assert.equal((await stopped).code,0);
 const restoredFolder=join(root,'independent');await restoreCoreFictionalBackup(restoredFolder,backup,{bundleDirectory});active=child(restoredFolder,'independent');children.push(active);ready=await active.wait('ready');
 const restored=await send(ready.origin,command);assert.equal(restored.http,200,restored.error);assert(restored.receipt.replayed);assert.deepEqual(restored.state.tasks,saved.state.tasks);
 active.worker.send({type:'facts'});assert.equal((await active.wait('facts')).facts.models,0);
});
