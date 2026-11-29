import {before,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,realpath,rm,lstat,writeFile} from 'node:fs/promises';
import {join,isAbsolute,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {startFictionalServer} from '../server.mjs';
import {makeClientBackup,verifyClientBackup} from '../client-backup.mjs';
import {loadFictionalCore} from './host.mjs';

const previous=process.env.LIFEOPS_PREVIOUS_RUNTIME,bundleDirectory=process.env.LIFEOPS_CORE_PREBUILT;
before(async()=>{
 assert(isAbsolute(previous??'')&&isAbsolute(bundleDirectory??''),'Provide the original accepted R38 runtime and fixed current core');
 const m=JSON.parse(await readFile(join(previous,'PACKAGE-CONTENTS.json')));assert.equal(m.prototypeCommit,'ade25c4e2e7cf65af8a0b43bea45f1fc656482eb');assert.equal(m.coreCommit,'c8e824fc3a2d38b0a5e7b8767062615111f0d8ff');
 execFileSync(process.execPath,[join(previous,'verify-package.mjs')],{stdio:'pipe'});
});
async function tree(root){const rows=[];async function visit(p,prefix=''){for(const n of(await readdir(p)).sort()){const file=join(p,n),s=await lstat(file);if(s.isDirectory())await visit(file,prefix+n+'/');else rows.push([prefix+n,createHash('sha256').update(await readFile(file)).digest('hex')]);}}await visit(root);return rows;}
test('the unmodified R38 CLI refuses a new linked-task instance without writing its original files',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-old-idea-task-'))),folder=join(root,'Core'),service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}});t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
 const id=randomUUID(),idea=await service.store.submit({id,creationId:id,client:'phone',type:'createIdea',title:'虚构旧端拒绝',body:'虚构测试，不可丢失关联。',created:'2026-11-29',nextAction:'虚构下一步'});
 await service.store.submit({id:'old-cli-linked',client:'mac-a',type:'createIdeaTask',ideaId:idea.activity.id,ideaTitle:idea.activity.name,expectedIdeaRevision:idea.activity.afterRevision,input:{title:'虚构原关联任务'}});await service.close();const before=await tree(folder);
 const r=spawnSync(process.execPath,[join(previous,'prototypes/shared-lifeops/server.mjs'),'--fictional','--core-bundle',join(previous,'core'),'--data-dir',folder,'--port','0'],{encoding:'utf8',timeout:20000});assert.notEqual(r.status,0);assert.match(r.stderr,/核心版本或数据协议不匹配/u);assert.deepEqual(await tree(folder),before);
});
test('the original R38 client reader rejects a new linked-task queue while the new reader still accepts original queues',async()=>{
 const old=await import(pathToFileURL(join(previous,'prototypes/shared-lifeops/client-backup.mjs')).href),snapshot=c=>({fixtureOnly:true,client:'phone',serviceRealm:null,queue:[{id:c.id,command:c,status:'pending',at:'2026-11-29T08:00:00Z',sequence:1}],drafts:[]});
 const command={id:'new-linked-local',client:'phone',type:'createIdeaTask',ideaId:'idea-fictional',ideaTitle:'虚构原想法',expectedIdeaRevision:'a'.repeat(64),input:{title:'虚构原任务',date:'2026-11-29'}},backup=await makeClientBackup(snapshot(command));await assert.rejects(old.verifyClientBackup(backup));
 const original=await old.makeClientBackup(snapshot({id:'old-capture',client:'phone',type:'capture',content:'虚构旧版原话'})),restored=await verifyClientBackup(original);assert.equal(restored.snapshot.queue[0].command.content,'虚构旧版原话');
});

async function waitFor(read){const end=Date.now()+20000;while(Date.now()<end){const value=await read();if(value)return value;await new Promise(r=>setTimeout(r,40));}throw Error('Original fictional CLI missed linked-task verification boundary');}
test('the actual original CLI SIGKILL at verified linked-task save restarts with one original task and one settled acknowledgement',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-idea-task-cli-'))),folder=join(root,'Core'),owner=join(root,'Owner'),gate=join(root,'verified.json'),preload=join(root,'hold.mjs'),children=[],{core}=await loadFictionalCore(bundleDirectory);
 t.after(async()=>{for(const e of children)if(e.child.exitCode===null&&e.child.signalCode===null){e.child.kill('SIGKILL');await e.exited;}await rm(root,{recursive:true,force:true});});
 const seed=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}}),id=randomUUID(),idea=await seed.store.submit({id,creationId:id,client:'phone',type:'createIdea',title:'虚构CLI强退原想法',body:'虚构持久原话保持原样。',created:'2026-11-29',nextAction:'虚构建任务'});await seed.close();
 const command={id:'idea-task-cli-crash',client:'mac-a',type:'createIdeaTask',ideaId:idea.activity.id,ideaTitle:idea.activity.name,expectedIdeaRevision:idea.activity.afterRevision,input:{title:'虚构强退关联任务',date:'2026-11-29',endDate:'2026-12-05',scheduleMode:'window',dueDate:'2026-12-06',dueTime:'17:30'}},operationId='shared:'+command.id;
 const dummy=new core.LifeOpsStore({vault:{}},structuredClone(core.DEFAULT_SETTINGS)),paths=[dummy.taskDbPath(),dummy.taskMirrorPath(),idea.activity.path].map(p=>join(folder,'CoreVault',p)),ledger=join(folder,'CoreVault',new core.OperationLedger(dummy).filePath),sha=b=>createHash('sha256').update(b).digest('hex');
 await writeFile(preload,`import{loadFictionalCore}from${JSON.stringify(new URL('./host.mjs',import.meta.url).href)};import{writeFile}from'node:fs/promises';const{core}=await loadFictionalCore(process.env.LIFEOPS_IDEA_FIXTURE_BUNDLE),verify=core.OperationLedger.prototype.verify;core.OperationLedger.prototype.verify=async function(id,...args){const result=await verify.call(this,id,...args);if(id===process.env.LIFEOPS_IDEA_FIXTURE_OPERATION){await writeFile(process.env.LIFEOPS_IDEA_FIXTURE_GATE,JSON.stringify({fixtureOnly:true,originalTaskVerified:true}));await new Promise(()=>setInterval(()=>{},1000));}return result;};`);
 const start=async hold=>{const child=spawn(process.execPath,[...(hold?['--import',preload]:[]),join(dirname(fileURLToPath(import.meta.url)),'../server.mjs'),'--fictional','--core-bundle',bundleDirectory,'--data-dir',folder,'--port','0',...(hold?['--owner-vault',owner]:[])],{env:{...process.env,LIFEOPS_IDEA_FIXTURE_BUNDLE:bundleDirectory,LIFEOPS_IDEA_FIXTURE_OPERATION:operationId,LIFEOPS_IDEA_FIXTURE_GATE:gate},stdio:['ignore','pipe','pipe']});let out='',error='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>error+=b);const exited=once(child,'exit'),entry={child,exited};children.push(entry);const ready=await waitFor(()=>{if(child.exitCode!==null||child.signalCode!==null)throw Error('Original CLI exited: '+error);try{return JSON.parse(out.trim().split('\n')[0]);}catch{return null;}});return{...entry,origin:ready.origin};};
 const first=await start(true),settings=JSON.parse(await readFile(join(owner,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json'))),headers={'content-type':'application/json',authorization:'Bearer '+settings.deviceToken},controller=new AbortController(),sending=fetch(first.origin+'/api/commands',{method:'POST',headers,body:JSON.stringify(command),signal:controller.signal}).catch(()=>null);
 await waitFor(async()=>{if(first.child.exitCode!==null||first.child.signalCode!==null)throw Error('CLI exited before original verified save');try{return JSON.parse(await readFile(gate));}catch{return null;}});
 const row=JSON.parse(await readFile(ledger)).records.find(r=>r.operationId===operationId);assert.equal(row.status,'verified');assert.equal(row.attempts,1);const originalTask=JSON.parse(await readFile(paths[0])).tasks[0];assert.equal(originalTask.ideaId,command.ideaId);const facts=await Promise.all(paths.map(async p=>sha(await readFile(p))));
 first.child.kill('SIGKILL');assert.equal((await first.exited)[1],'SIGKILL');controller.abort();await sending;
 const second=await start(false),send=async()=>{const r=await fetch(second.origin+'/api/commands',{method:'POST',headers,body:JSON.stringify(command)});return{http:r.status,...await r.json()};},saved=await send();assert.equal(saved.http,200,saved.error);assert(saved.receipt.replayed);assert.equal(saved.receipt.taskId,originalTask.id);assert.equal(saved.state.tasks.length,1);assert.deepEqual(await Promise.all(paths.map(async p=>sha(await readFile(p)))),facts);
 const settled=await Promise.all([...paths,ledger].map(async p=>sha(await readFile(p))));assert((await send()).receipt.replayed);assert.deepEqual(await Promise.all([...paths,ledger].map(async p=>sha(await readFile(p)))),settled);assert.equal(JSON.parse(await readFile(ledger)).records.filter(r=>r.operationId===operationId).length,1);
 second.child.kill('SIGTERM');assert.equal((await second.exited)[0],0);console.log(JSON.stringify({fixtureOnly:true,originalCli:true,killedMainPid:first.child.pid,killedSignal:'SIGKILL',restartedMainPid:second.child.pid,restartedZeroExit:true,originalVerifiedAttempts:1,originalTaskCount:1}));
});
