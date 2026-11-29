import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtemp,realpath,rm,readFile,writeFile,readdir,mkdir,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {startFictionalServer} from '../server.mjs';
import {fixtureReply,loadFictionalCore} from '../core-runtime/host.mjs';
import {FictionalFeishuQueue,fictionalMessageEvent} from '../feishu-fictional/queue.mjs';
import {fictionalCoreExecutor} from '../feishu-fictional/ingress.mjs';
import {startFictionalBackupRuntime} from './runtime.mjs';
import {runFictionalEncryptedBackup} from './retention.mjs';
import {restoreEncryptedFictionalChannel} from './offline-restore.mjs';
import {createFictionalRcloneReplica} from './rclone-local.mjs';
import {openFictionalCipherReplica,retrieveFictionalCipherReplica} from './cipher-replica.mjs';
import {sha256} from './age-process.mjs';
import {LAB_MARKER} from '../obsidian-lab/mirror.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory,ownsBundle=false,age,ageDescriptor,rclone,rcloneDescriptor;
before(async()=>{
  ageDescriptor=JSON.parse(await readFile(process.env.LIFEOPS_AGE_TOOL,'utf8'));assert(ageDescriptor.githubDigestVerified);age={path:ageDescriptor.age,version:ageDescriptor.version,sha256:ageDescriptor.binarySha256};
  rcloneDescriptor=JSON.parse(await readFile(process.env.LIFEOPS_RCLONE_TOOL,'utf8'));assert(rcloneDescriptor.officialChecksumVerified);rclone={path:rcloneDescriptor.path,version:rcloneDescriptor.version,sha256:rcloneDescriptor.sha256};
  if(process.env.LIFEOPS_CORE_PREBUILT){bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);await loadFictionalCore(bundleDirectory);return;}
  bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-replica-core-')));ownsBundle=true;const {buildFictionalCore}=await import('../core-runtime/build.mjs');await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});
});
after(()=>ownsBundle?rm(bundleDirectory,{recursive:true,force:true}):undefined);
const event=(id,text)=>fictionalMessageEvent({schema:'2.0',header:{event_type:'im.message.receive_v1',event_id:id,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:'fictional-replica-owner'}},message:{message_id:'fictional-'+id,chat_id:'fictional-replica-chat',message_type:'text',content:JSON.stringify({text})}}},{'fictional-replica-owner':{client:'phone'}});
async function fixture(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-real-cipher-replica-'))),services=[],queues=[],controllers=[];let models=0;
  t.after(async()=>{for(const c of controllers)await c.close();for(const q of queues)await q.close();for(const s of services)await s.close();await rm(root,{recursive:true,force:true});});
  const identityPath=join(root,'offline-key.txt');execFileSync(ageDescriptor.keygen,['-o',identityPath],{stdio:'ignore'});const recipient=execFileSync(ageDescriptor.keygen,['-y',identityPath],{encoding:'utf8'}).trim();
  const coreRuntime={bundleDirectory,fixtureResponses:()=>{models++;return [fixtureReply('',[{id:'fictional-replica-create',name:'create_task',arguments:{title:'虚构远端恢复原任务',date:'2026-11-28',endDate:'2026-12-02',scheduleMode:'window',dueDate:'2026-12-03',dueTime:'17:30'}}])];}};
  const open=async(folder,create=false)=>{const service=await startFictionalServer({folder:join(folder,'Core'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});services.push(service);const queue=await FictionalFeishuQueue.open({folder:join(folder,'Queue'),create,fixtureOnly:true,execute:fictionalCoreExecutor(service),push:async()=>{}});queues.push(queue);return {service,queue};};
  const {service,queue}=await open(join(root,'Server'),true);await queue.enqueue(event('replica-prepare','新建虚构远端恢复原任务，先给确认卡，等我确认再保存。'));await queue.drain();assert.equal(service.store.snapshot().tasks.length,0);await queue.enqueue(event('replica-confirm','确定'));
  const remoteRoot=join(root,'Remote'),transport=await createFictionalRcloneReplica({root:remoteRoot,tool:rclone,create:true});
  return {root,service,queue,identityPath,recipient,remoteRoot,transport,controllers,open,get models(){return models;}};
}
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[join(here,'replica-cli.mjs'),...args],{encoding:'utf8',timeout:30000,maxBuffer:1000000}));

test('actual age and rclone startup, source removal, weekly CLI pull and independent restore preserve original facts and pending approval',async t=>{
  const f=await fixture(t),habitId=randomUUID(),ideaId=randomUUID(),body='虚构独立副本长原文\n末行不能截断。';
  const habit=await f.service.store.submit({id:habitId,creationId:habitId,type:'createHabit',client:'phone',input:{name:'虚构备份周阅读',frequencyUnit:'week',frequencyInterval:1,targetCount:1,target:{kind:'number',unit:'页',perWeek:20},startDate:'2026-11-23',color:'#27ae60'}}),idea=await f.service.store.submit({id:ideaId,creationId:ideaId,type:'createIdea',client:'phone',title:'虚构备份完整想法',body,nextAction:'保留原始依据',created:'2026-11-28'});
  const runtime=await startFictionalBackupRuntime(f.service,{enabled:true,recipient:f.recipient,ageTool:age,replica:{enabled:true,root:f.remoteRoot,tool:rclone}},{queue:f.queue,now:()=>new Date('2026-11-28T04:00:00+08:00')});f.controllers.push(runtime);const tick=await runtime.tick();assert.equal(tick.replication.phase,'verified');assert.equal(tick.replication.verified,1);assert.equal(tick.replication.realCloud,false);const status=JSON.parse(await readFile(runtime.replicaStatusFile,'utf8'));assert.equal(status.phase,'verified');assert.equal(status.lastReceipt.sha256,tick.replication.lastReceipt.sha256);await runtime.close();
  const archiveRoot=join(f.root,'Server/EncryptedBackups'),spoolRoot=join(f.root,'Server/CipherReplica'),receipts=join(f.root,'trusted-source-receipts.json');
  const delivered=cli('deliver','--fictional','--remote-root',f.remoteRoot,'--tool',process.env.LIFEOPS_RCLONE_TOOL,'--archive-root',archiveRoot,'--spool-root',spoolRoot,'--receipts-out',receipts);assert.equal(delivered.verified,1);
  const ciphertext=await readFile(join(f.remoteRoot,status.lastReceipt.cipherKey));assert(!ciphertext.includes(Buffer.from(body)));assert(!ciphertext.includes(Buffer.from('AGE-SECRET-KEY')));const publicCommit=await readFile(join(f.remoteRoot,status.lastReceipt.commitKey),'utf8');assert(!publicCommit.includes(body));assert(!publicCommit.includes('offline-key'));assert.deepEqual((await readdir(f.remoteRoot)).sort(),['FICTIONAL_ONLY','commits','objects']);
  await rm(archiveRoot,{recursive:true});await rm(spoolRoot,{recursive:true});
  const weeklyRoot=join(f.root,'MacWeekly'),args=['weekly-pull','--fictional','--remote-root',f.remoteRoot,'--tool',process.env.LIFEOPS_RCLONE_TOOL,'--receipts',receipts,'--local-root',weeklyRoot,'--fixture-time','2026-11-30T04:00:00+08:00'],pulled=cli(...args),again=cli(...args);assert.equal(pulled.retrieved,1);assert.equal(pulled.missingClosedWeeks.length,3);assert.equal(again.retrieved,0);assert.equal(again.replayed,1);const archiveDirectory=join(weeklyRoot,pulled.entries[0].directory),destination=join(f.root,'Independent');
  const proof=await restoreEncryptedFictionalChannel({archiveDirectory,destination,identityPath:f.identityPath,bundleDirectory,ageTool:age,fixtureOnly:true});assert(proof.encryptedArchiveVerified);const restored=await f.open(destination),host=restored.service.store.backend.host;assert.equal((await host.store.readHabitDb()).habits[0].id,habit.activity.id);const restoredIdea=await host.core.findIdea(host.store,idea.activity.id);assert((await host.store.readPath(restoredIdea.path)).endsWith(body+'\n'));assert.equal(restored.service.store.snapshot().tasks.length,0);await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);await restored.queue.enqueue(event('replica-confirm','确定'));await restored.queue.drain();assert.equal(restored.service.store.snapshot().tasks.length,1);assert.equal(restored.service.store.snapshot().tasks[0].dueDate,'2026-12-03');assert.equal(f.models,1);assert.equal(f.service.store.snapshot().tasks.length,0);
});

test('actual rclone refuses changed immutable objects, retires only a matching object and rejects a changed executable before initialization',async t=>{
  const f=await fixture(t),root=join(f.root,'Server/EncryptedBackups'),encrypted=await runFictionalEncryptedBackup(f.service,f.queue,{root,recipient:f.recipient,ageTool:age,create:true,now:new Date('2026-11-28T04:00:00+08:00')}),spool=await openFictionalCipherReplica({root:join(f.root,'Spool'),transport:f.transport,create:true});f.controllers.push(spool);const archive=join(root,encrypted.archive);await spool.stageArchive(archive);const r=(await spool.flush()).lastReceipt,original=await readFile(join(archive,'business-backup.age')),commit=await f.transport.get(r.commitKey,16384);await f.transport.deleteImmutable(r.commitKey,{sha256:r.commitSha256,bytes:commit.length});assert.equal(await f.transport.get(r.commitKey),null);assert((await f.transport.deleteImmutable(r.commitKey,{sha256:r.commitSha256,bytes:commit.length})).alreadyAbsent);await f.transport.putImmutable(r.commitKey,join(spool.root,'job-'+r.sha256,'commit.json'),{sha256:r.commitSha256,bytes:commit.length});
  await writeFile(join(f.remoteRoot,r.cipherKey),'fictional corrupt replica');await assert.rejects(f.transport.putImmutable(r.cipherKey,join(archive,'business-backup.age'),{sha256:r.sha256,bytes:r.bytes}),/differs/u);await assert.rejects(retrieveFictionalCipherReplica({receipt:r,transport:f.transport,destination:join(f.root,'Refused')}),/original manifest/u);assert.equal(await readFile(join(f.remoteRoot,r.cipherKey),'utf8'),'fictional corrupt replica');assert.deepEqual(await readFile(join(archive,'business-backup.age')),original);
  const refused=join(f.root,'BadTool');await assert.rejects(createFictionalRcloneReplica({root:refused,tool:{...rclone,sha256:'0'.repeat(64)},create:true}),/pinned digest/u);await assert.rejects(lstat(refused),{code:'ENOENT'});
});

test('a failed durable staging hook prevents original local retention from removing an older encrypted archive',async t=>{
  const f=await fixture(t),root=join(f.root,'Server/EncryptedBackups');for(let day=1;day<=8;day++)await runFictionalEncryptedBackup(f.service,f.queue,{root,recipient:f.recipient,ageTool:age,create:day===1,now:new Date('2026-11-'+String(day).padStart(2,'0')+'T04:00:00+08:00')});const names=(await readdir(root)).filter(n=>n.startsWith('backup-')),old=names.find(n=>n.startsWith('backup-2026-11-02-'));assert(old);const bytes=await readFile(join(root,old,'business-backup.age'));
  await assert.rejects(runFictionalEncryptedBackup(f.service,f.queue,{root,recipient:f.recipient,ageTool:age,now:new Date('2026-11-09T04:00:00+08:00'),beforePrune:async()=>{throw Error('fictional outbox full');}}),/outbox full/u);assert.deepEqual(await readFile(join(root,old,'business-backup.age')),bytes);assert.equal(JSON.parse(await readFile(join(root,'LAST_RESULT.json'),'utf8')).status,'encrypted-cleanup-pending');assert.equal(f.service.store.snapshot().tasks.length,0);
});

test('the actual existing server CLI starts optional replica delivery and restarts without a second same-day archive',async t=>{
  const f=await fixture(t);await f.queue.close();await f.service.close();const plugin=join(f.root,'Lab/.obsidian/plugins/lifeops-shared-fictional-lab');await mkdir(plugin,{recursive:true});await writeFile(join(f.root,'Lab/FICTIONAL_LAB_ONLY'),LAB_MARKER);const settings=join(plugin,'data.json');await writeFile(settings,JSON.stringify({deviceToken:'fictional-config-secret-sentinel',encryptedBackups:{enabled:true,recipient:f.recipient,ageTool:age,replica:{enabled:true,root:f.remoteRoot,tool:rclone}}}),{mode:0o600});
  const entry=resolve(here,'../server.mjs'),argv=[process.execPath,entry,'--fictional','--data-dir',join(f.root,'Server/Core'),'--core-bundle',bundleDirectory,'--port','0','--backup-settings',settings];
  async function boot(){
    const script=`const ActualDate=Date;globalThis.Date=class extends ActualDate{constructor(...a){super(...(a.length?a:['2026-11-28T04:00:00+08:00']));}static now(){return +new ActualDate('2026-11-28T04:00:00+08:00');}};process.argv=${JSON.stringify(argv)};await import(${JSON.stringify(pathToFileURL(entry).href)});`,child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
    const stop=async()=>{if(child.exitCode!==null)return;const closed=new Promise(resolve=>child.once('close',code=>resolve(code)));child.kill('SIGTERM');const code=await closed;assert.equal(code,0);};f.controllers.push({close:stop});
    let startup,status;const deadline=Date.now()+15000;while(Date.now()<deadline){startup=output.split('\n').flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}}).find(v=>v.encryptedBackups?.replicaStatusFile);if(startup){try{status=JSON.parse(await readFile(startup.encryptedBackups.replicaStatusFile,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}if(status?.phase==='verified')break;}if(child.exitCode!==null)throw Error('Fictional CLI ended before replica verification');await new Promise(resolve=>setTimeout(resolve,25));}
    assert(startup&&status?.phase==='verified','CLI replica startup was not verified');assert(!output.includes('fictional-config-secret-sentinel'));return {startup,status,stop};
  }
  const first=await boot();await first.stop();const cipher=await readFile(join(f.remoteRoot,first.status.lastReceipt.cipherKey));assert.equal((await readdir(join(f.root,'Server/EncryptedBackups'))).filter(n=>n.startsWith('backup-')).length,1);const second=await boot();await second.stop();assert.equal(second.status.lastReceipt.sha256,first.status.lastReceipt.sha256);assert.deepEqual(await readFile(join(f.remoteRoot,first.status.lastReceipt.cipherKey)),cipher);assert.equal((await readdir(join(f.root,'Server/EncryptedBackups'))).filter(n=>n.startsWith('backup-')).length,1);assert.equal((await readdir(join(f.remoteRoot,'objects'))).length,1);assert.equal((await readdir(join(f.remoteRoot,'commits'))).length,1);
});
