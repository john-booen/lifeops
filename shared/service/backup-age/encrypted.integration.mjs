import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,realpath,rm,readFile,writeFile,readdir,mkdir,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fixtureReply,loadFictionalCore} from '../core-runtime/host.mjs';
import {startFictionalServer} from '../server.mjs';
import {FictionalFeishuQueue,fictionalMessageEvent} from '../feishu-fictional/queue.mjs';
import {fictionalCoreExecutor} from '../feishu-fictional/ingress.mjs';
import {sealFictionalChannelBackup} from './seal.mjs';
import {restoreEncryptedFictionalChannel} from './offline-restore.mjs';
import {sha256} from './age-process.mjs';
import {runFictionalEncryptedBackup} from './retention.mjs';
import {createFictionalEncryptedBackupScheduler} from './scheduler.mjs';
import {startFictionalBackupRuntime} from './runtime.mjs';
import {LAB_MARKER} from '../obsidian-lab/mirror.mjs';
const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory,tool,descriptor,ownsBundle=false;
before(async()=>{
 descriptor=JSON.parse(await readFile(process.env.LIFEOPS_AGE_TOOL,'utf8'));assert(descriptor.githubDigestVerified);tool={path:descriptor.age,version:descriptor.version,sha256:descriptor.binarySha256};
 if(process.env.LIFEOPS_CORE_PREBUILT){bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);await loadFictionalCore(bundleDirectory);return;}
 bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-age-core-')));ownsBundle=true;const {buildFictionalCore}=await import('../core-runtime/build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});
});
after(()=>ownsBundle?rm(bundleDirectory,{recursive:true,force:true}):undefined);
const event=(id,text)=>fictionalMessageEvent({schema:'2.0',header:{event_type:'im.message.receive_v1',event_id:id,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:'fictional-age-owner'}},message:{message_id:'fictional-'+id,chat_id:'fictional-age-chat',message_type:'text',content:JSON.stringify({text})}}},{'fictional-age-owner':{client:'phone'}});
async function fixture(t,{localHttp=false}={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-age-'))),services=[],queues=[];let models=0,provider,localHttpProvider;
 t.after(async()=>{for(const queue of queues)await queue.close();for(const service of services)await service.close();if(provider){provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));}await rm(root,{recursive:true,force:true});});
 const identityPath=join(root,'offline-personal-key.txt');execFileSync(descriptor.keygen,['-o',identityPath],{stdio:'ignore'});const recipient=execFileSync(descriptor.keygen,['-y',identityPath],{encoding:'utf8'}).trim();
 const held={id:'age-held-task',name:'create_task',arguments:{title:'虚构加密恢复紫纸样',date:'2026-11-26',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}};
 if(localHttp){provider=createServer(async(req,res)=>{for await(const _ of req){}models++;res.setHeader('content-type','application/json');res.end(JSON.stringify({model:'fictional-local-http',choices:[{index:0,message:{role:'assistant',content:'',tool_calls:[{id:held.id,type:'function',function:{name:held.name,arguments:JSON.stringify(held.arguments)}}]},finish_reason:'tool_calls'}]}));});await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));localHttpProvider={fixtureOnly:true,endpoint:'http://127.0.0.1:'+provider.address().port+'/v1/chat/completions'};}
 const coreRuntime={bundleDirectory,...(localHttp?{localHttpProvider}:{fixtureResponses:()=>{models++;return[fixtureReply('',[held])];}})};
 const open=async(folder,{accessMode='fixture-open'}={})=>{const service=await startFictionalServer({folder:join(folder,'Core'),accessMode,morningIntervalMs:0,coreRuntime});services.push(service);const queue=await FictionalFeishuQueue.open({folder:join(folder,'Queue'),create:folder===join(root,'server'),fixtureOnly:true,execute:fictionalCoreExecutor(service),push:async()=>{}});queues.push(queue);return{service,queue};};
 const {service,queue}=await open(join(root,'server'));await queue.enqueue(event('age-prepare','新建虚构加密恢复紫纸样，先给确认卡，等我确认再保存。'));await queue.drain();assert.equal(service.store.snapshot().tasks.length,0);await queue.enqueue(event('age-confirm','确定'));
 return{root,service,queue,identityPath,recipient,open,get models(){return models;},seal:directory=>sealFictionalChannelBackup(service,queue,{directory,recipient,ageTool:tool}),restore:(archiveDirectory,destination,overrides={})=>restoreEncryptedFictionalChannel({archiveDirectory,destination,identityPath,bundleDirectory,localHttpProvider,ageTool:tool,fixtureOnly:true,...overrides})};
}
test('new habit and idea originals survive real public-key encryption together with the pending task approval',async t=>{
 const f=await fixture(t),{randomUUID}=await import('node:crypto'),habitId=randomUUID(),ideaId=randomUUID(),habit={id:habitId,creationId:habitId,client:'phone',type:'createHabit',input:{name:'虚构加密周阅读',frequencyUnit:'week',frequencyInterval:1,targetCount:1,target:{kind:'number',unit:'页',perWeek:20},startDate:'2026-11-23',color:'#27ae60'}},idea={id:ideaId,creationId:ideaId,client:'phone',type:'createIdea',title:'虚构加密完整想法',body:'虚构完整原文\n末尾不截断。',nextAction:'保留原始依据',created:'2026-11-28'};
 const a=await f.service.store.submit(habit),b=await f.service.store.submit(idea),directory=join(f.root,'entities-encrypted');await f.seal(directory);assert(!(await readFile(join(directory,'business-backup.age'))).includes(Buffer.from(idea.body)));const target=join(f.root,'entities-independent');await f.restore(directory,target);const restored=await f.open(target),host=restored.service.store.backend.host;assert.equal((await host.store.readHabitDb()).habits[0].id,a.activity.id);const actual=await host.core.findIdea(host.store,b.activity.id);assert((await host.store.readPath(actual.path)).endsWith(idea.body+'\n'));assert.equal(restored.service.store.snapshot().tasks.length,0);await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);for(const command of[habit,idea])assert((await restored.service.store.submit(command)).replayed);assert.equal((await host.store.readHabitDb()).habits.length,1);assert.equal((await host.core.listIdeas(host.store)).length,1);assert.equal(f.models,1);assert.equal(f.service.store.snapshot().tasks.length,0);
});

test('a local HTTP model card and queued approval survive real public-key encryption and independent offline restore',async t=>{
 const f=await fixture(t,{localHttp:true}),directory=join(f.root,'http-encrypted');await f.seal(directory);assert.equal(f.models,1);
 const refused=join(f.root,'http-wrong-mode');await assert.rejects(f.restore(directory,refused,{localHttpProvider:undefined}),/对应的模型模式/u);await assert.rejects(lstat(refused),{code:'ENOENT'});
 const destination=join(f.root,'http-independent');const proof=await f.restore(directory,destination);assert(proof.encryptedArchiveVerified);const restored=await f.open(destination);await restored.queue.drain();assert.equal(f.models,1);assert.equal(restored.service.store.snapshot().tasks.length,1);const task=restored.service.store.snapshot().tasks[0];assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');await restored.queue.enqueue(event('age-confirm','确定'));await restored.queue.drain();assert.equal(f.models,1);assert.equal(restored.service.store.snapshot().tasks.length,1);assert.equal(f.service.store.snapshot().tasks.length,0);
});
test('public-only encryption restores the original pending card and queued approval independently, then saves once',async t=>{
 const f=await fixture(t),original=f.service.store.snapshot(),queueBefore=f.queue.inspect(),directory=join(f.root,'ciphertext-only');const receipt=await f.seal(directory);
 assert.equal(receipt.plaintextWritten,false);assert.equal(receipt.privateIdentityProvided,false);assert.equal(receipt.cloudUploaded,false);assert.deepEqual((await readdir(directory)).sort(),['business-backup.age','manifest.json']);
 const bytes=await readFile(join(directory,'business-backup.age'));assert(!bytes.includes(Buffer.from('虚构加密恢复紫纸样')));assert(!(await readFile(join(directory,'manifest.json'),'utf8')).includes('AGE-SECRET-KEY'));
 const destination=join(f.root,'independent'),proof=await f.restore(directory,destination);assert(proof.encryptedArchiveVerified&&proof.temporaryPlaintextWritten===false);const restored=await f.open(destination);await restored.queue.drain();
 assert.equal(f.models,1);assert.equal(restored.service.store.snapshot().tasks.length,1);const task=restored.service.store.snapshot().tasks[0];assert.equal(task.title,'虚构加密恢复紫纸样');assert.equal(task.endDate,'2026-12-02');assert.equal(task.dueDate,'2026-12-03');assert.equal(task.dueTime,'17:30');await restored.queue.enqueue(event('age-confirm','确定'));await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);
 assert.deepEqual(f.service.store.snapshot(),original);assert.deepEqual(f.queue.inspect(),queueBefore);
});
test('wrong offline key or authenticated-ciphertext tampering publishes no restored business directory',async t=>{
 const f=await fixture(t),directory=join(f.root,'encrypted');await f.seal(directory);const wrong=join(f.root,'wrong-key.txt');execFileSync(descriptor.keygen,['-o',wrong],{stdio:'ignore'});
 const destination=join(f.root,'must-not-exist');await assert.rejects(f.restore(directory,destination,{identityPath:wrong}),/age operation failed/);await assert.rejects(lstat(destination),{code:'ENOENT'});
 const path=join(directory,'business-backup.age'),bytes=await readFile(path);bytes[bytes.length-1]^=1;await writeFile(path,bytes);const manifest=JSON.parse(await readFile(join(directory,'manifest.json')));manifest.sha256=sha256(bytes);await writeFile(join(directory,'manifest.json'),JSON.stringify(manifest));
 await assert.rejects(f.restore(directory,destination),/age operation failed/);await assert.rejects(lstat(destination),{code:'ENOENT'});
});
test('private-key options and a changed encryption executable are rejected without creating an archive',async t=>{
 const f=await fixture(t),directory=join(f.root,'rejected');await assert.rejects(sealFictionalChannelBackup(f.service,f.queue,{directory,recipient:f.recipient,ageTool:tool,identityPath:f.identityPath}),/accepts no private identity/);
 await assert.rejects(sealFictionalChannelBackup(f.service,f.queue,{directory,recipient:f.recipient,ageTool:{...tool,sha256:'0'.repeat(64)}}),/pinned digest/);await assert.rejects(lstat(directory),{code:'ENOENT'});assert.equal(f.service.store.snapshot().tasks.length,0);
});
test('encryption refuses to overwrite an old archive and offline restore preserves an occupied destination',async t=>{
 const f=await fixture(t),directory=join(f.root,'archive');await f.seal(directory);const original=await readFile(join(directory,'business-backup.age'));await assert.rejects(f.seal(directory),{code:'EEXIST'});assert.deepEqual(await readFile(join(directory,'business-backup.age')),original);
 const destination=join(f.root,'occupied');await mkdir(destination);await writeFile(join(destination,'keep.txt'),'虚构原资料');await assert.rejects(f.restore(directory,destination),/empty independent/);assert.equal(await readFile(join(destination,'keep.txt'),'utf8'),'虚构原资料');
});
test('actual scheduled encryption catches up once, survives a scheduler restart and restores the pending approval independently',async t=>{
 const f=await fixture(t),root=join(f.root,'scheduled'),controllers=[];let clock=new Date('2026-11-28T04:00:00+08:00');
 t.after(async()=>{for(const c of controllers)await c.stop();});
 const make=(ageTool=tool)=>{const c=createFictionalEncryptedBackupScheduler(f.service,f.queue,{fixtureOnly:true,root,recipient:f.recipient,ageTool,create:true,now:()=>clock});controllers.push(c);return c;};
 let c=make();c.start();assert.equal((await c.tick()).phase,'completed');const first=JSON.parse(await readFile(join(root,'LAST_RESULT.json'))),old=await readFile(join(root,first.archive,'business-backup.age'));
 await c.stop();c=make();assert.equal((await c.tick()).phase,'up-to-date');assert.equal((await readdir(root)).filter(name=>name.startsWith('backup-')).length,1);
 await c.stop();clock=new Date('2026-11-29T04:00:00+08:00');c=make({...tool,sha256:'0'.repeat(64)});await assert.rejects(c.tick(),/pinned digest/);assert.equal(c.status().phase,'failed');assert.deepEqual(await readFile(join(root,first.archive,'business-backup.age')),old);await c.stop();
 c=make();clock=new Date('2026-11-29T04:14:59+08:00');assert.equal((await c.tick()).phase,'retry-wait');clock=new Date('2026-11-29T04:15:00+08:00');assert.equal((await c.tick()).phase,'completed');
 const latest=JSON.parse(await readFile(join(root,'LAST_RESULT.json')));assert.equal(latest.date,'2026-11-29');assert.equal((await readdir(root)).filter(name=>name.startsWith('backup-')).length,2);
 const destination=join(f.root,'schedule-independent');await f.restore(join(root,latest.archive),destination);const restored=await f.open(destination);await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);await restored.queue.enqueue(event('age-confirm','确定'));await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);assert.equal(f.models,1);
 await writeFile(join(root,latest.archive,'business-backup.age'),Buffer.from('fictional-corrupt-archive'));await assert.rejects(c.tick(),/does not match/);assert.equal(c.status().phase,'failed');
});

test('actual startup wiring reuses a caller-owned queue and leaves it open after backup shutdown',async t=>{
 const f=await fixture(t),config={enabled:true,recipient:f.recipient,ageTool:tool},runtime=await startFictionalBackupRuntime(f.service,config,{queue:f.queue,now:()=>new Date('2026-11-28T04:00:00+08:00')});
 try{assert.equal(runtime.ownsQueue,false);assert.equal((await runtime.tick()).phase,'completed');}finally{await runtime.close();}
 assert((await f.queue.enqueue(event('age-confirm','确定'))).replayed);assert.equal(f.service.store.snapshot().tasks.length,0);
 const receipt=JSON.parse(await readFile(join(runtime.root,'LAST_RESULT.json'))),destination=join(f.root,'runtime-independent');await f.restore(join(runtime.root,receipt.archive),destination);const restored=await f.open(destination);await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);assert.equal(f.models,1);
});

test('actual startup wiring in the original CLI creates one scheduled ciphertext, restarts and restores its original pending approval',async t=>{
 const f=await fixture(t);await f.queue.close();await f.service.close();
 const plugin=join(f.root,'OwnerVault/.obsidian/plugins/lifeops-shared-fictional-lab');await mkdir(plugin,{recursive:true});await writeFile(join(f.root,'OwnerVault/FICTIONAL_LAB_ONLY'),LAB_MARKER);
 const settings=join(plugin,'data.json');await writeFile(settings,JSON.stringify({encryptedBackups:{enabled:true,recipient:f.recipient,ageTool:tool}}),{mode:0o600});
 const clock=join(f.root,'fictional-clock.mjs');await writeFile(clock,"const NativeDate=Date;globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:['2026-11-28T04:00:00+08:00']));}static now(){return new NativeDate('2026-11-28T04:00:00+08:00').getTime();}};\n");
 const children=[];t.after(async()=>{for(const child of children)if(child.exitCode===null&&child.signalCode===null){const exit=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGKILL');await exit;}});
 const boot=async()=>{
  const child=spawn(process.execPath,['--import',clock,fileURLToPath(new URL('../server.mjs',import.meta.url)),'--fictional','--data-dir',join(f.root,'server/Core'),'--core-bundle',bundleDirectory,'--backup-settings',settings],{stdio:['ignore','pipe','pipe']});children.push(child);let output='';child.stdout.on('data',bytes=>{output+=bytes;});child.stderr.on('data',bytes=>{output+=bytes;});
  const deadline=Date.now()+10000;let ready;while(Date.now()<deadline){ready=output.split('\n').flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}}).find(row=>row.encryptedBackups?.enabled);if(ready)break;if(child.exitCode!==null)throw Error('CLI startup failed: '+output);await new Promise(resolve=>setTimeout(resolve,25));}assert(ready,'CLI backup startup not observed');return child;
 };
 const stop=async child=>{const exit=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));child.kill('SIGTERM');assert.deepEqual(await exit,{code:0,signal:null});};
 const first=await boot(),root=join(f.root,'server/EncryptedBackups');let receipt;const deadline=Date.now()+10000;
 while(Date.now()<deadline){try{const row=JSON.parse(await readFile(join(root,'LAST_RESULT.json'),'utf8'));if(row.cleanupComplete){receipt=row;break;}}catch(error){if(error.code!=='ENOENT')throw error;}await new Promise(resolve=>setTimeout(resolve,25));}assert(receipt,'CLI did not encrypt a scheduled backup');await stop(first);
 const bytes=await readFile(join(root,receipt.archive,'business-backup.age')),second=await boot();await stop(second);assert.equal((await readdir(root)).filter(name=>name.startsWith('backup-')).length,1);assert.deepEqual(await readFile(join(root,receipt.archive,'business-backup.age')),bytes);
 const destination=join(f.root,'cli-independent');await f.restore(join(root,receipt.archive),destination);const restored=await f.open(destination,{accessMode:'required'});await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);await restored.queue.enqueue(event('age-confirm','确定'));await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);assert.equal(f.models,1);
});

test('45 simulated daily cycles retain seven daily and four weekly references, replays and failed cycles preserve older ciphertext',async t=>{
 const f=await fixture(t),root=join(f.root,'rotating'),run=(day,overrides={})=>runFictionalEncryptedBackup(f.service,f.queue,{root,recipient:f.recipient,ageTool:tool,now:new Date(Date.UTC(2026,10,1+day)),...overrides});let result;
 for(let day=0;day<45;day++)result=await run(day,{create:day===0});assert.equal(result.policy.daily.length,7);assert.equal(result.policy.weekly.length,4);assert(result.policy.keep.length>7&&result.policy.keep.length<=11);assert(result.cleanupComplete);
 const names=(await readdir(root)).filter(name=>name.startsWith('backup-'));assert.deepEqual(names.sort(),[...result.policy.keep].sort());assert.equal(f.models,1);
 const replay=await run(44);assert.equal(replay.status,'replayed');assert.equal(replay.sha256,result.sha256);
 const retired='.retired-'+names[0];await mkdir(join(root,retired));await writeFile(join(root,retired,'manifest.json'),await readFile(join(root,names[0],'manifest.json')));const resumed=await run(44);assert.equal(resumed.status,'replayed');assert(resumed.cleanupComplete);await assert.rejects(lstat(join(root,retired)),{code:'ENOENT'});
 const snapshots=await Promise.all(names.map(name=>readFile(join(root,name,'business-backup.age'))));await assert.rejects(run(45,{ageTool:{...tool,sha256:'0'.repeat(64)}}),/pinned digest/);assert.equal(JSON.parse(await readFile(join(root,'LAST_RESULT.json'))).status,'failed');
 for(const [index,name]of names.entries())assert.deepEqual(await readFile(join(root,name,'business-backup.age')),snapshots[index]);
 const interrupted='backup-2026-12-16-11111111-1111-4111-8111-111111111111';await mkdir(join(root,interrupted));await writeFile(join(root,'.result-11111111-1111-4111-8111-111111111111'),'partial');const next=await run(45);assert(next.retainedIncompleteArchives.includes(interrupted));assert.equal(next.status,'encrypted');assert.equal(f.service.store.snapshot().tasks.length,0);
 const destination=join(f.root,'retained-restored');await f.restore(join(root,next.archive),destination);const restored=await f.open(destination);await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);assert.equal(f.models,1);
});
