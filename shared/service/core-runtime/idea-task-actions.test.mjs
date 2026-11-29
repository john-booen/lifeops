import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {join} from 'node:path';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';
import {runInNewContext} from 'node:vm';

const bundleDirectory=process.env.LIFEOPS_CORE_PREBUILT;
async function fixture(t,extra={}){
 assert(bundleDirectory,'Provide the fixed fictional core');
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-idea-task-'))),services=[];
 let service,models=0;
 const options={accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory,fixtureResponses:()=>{models++;throw Error('Direct idea tasks must not call a model');},...extra}};
 const open=async folder=>{service=await startFictionalServer({...options,folder});services.push(service);};
 await open(join(root,'service'));
 t.after(async()=>{for(const s of services)await s.close();assert.equal(models,0);await rm(root,{recursive:true,force:true});});
 const send=async c=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(c)});return{http:r.status,...await r.json()};};
 const idea=async(id=randomUUID(),title='虚构青纸想法',created='2026-11-29')=>{const r=await send({id,creationId:id,client:'phone',type:'createIdea',title,body:'虚构：把纸样整理成索引，原文不应在建任务时被改写。',created,nextAction:'虚构整理纸样'});assert.equal(r.http,200,r.error);return r.receipt.activity;};
 return{root,send,idea,get service(){return service;},get host(){return service.store.backend.host;},async reopen(){const folder=service.store.folder;await service.close();await open(folder);},async restore(backup){const old=service.store.folder;await service.close();await rm(old,{recursive:true,force:true});const folder=join(root,'independent');await restoreCoreFictionalBackup(folder,backup,{bundleDirectory});await open(folder);}};
}
const command=origin=>({id:'idea-task-first',client:'mac-b',type:'createIdeaTask',ideaId:origin.id,ideaTitle:origin.name,expectedIdeaRevision:origin.afterRevision,input:{title:'虚构整理纸样为目录',date:'2026-11-29',endDate:'2026-12-05',scheduleMode:'window',dueDate:'2026-12-06',dueTime:'17:30'}});

test('an original phone idea creates exactly one linked period task without changing its original text',async t=>{
 const f=await fixture(t),origin=await f.idea(),original=await f.host.store.readPath(origin.path),c=command(origin),r=await f.send(c);
 assert.equal(r.http,200,r.error);const tasks=(await f.host.store.readTaskDb({readOnly:true})).tasks;assert.equal(tasks.length,1);const task=tasks[0];
 assert.equal(task.ideaId,origin.id);assert.equal(task.sourceNotePath,origin.path);assert.equal(task.category,'idea');assert.equal(task.endDate,'2026-12-05');assert.equal(task.dueDate,'2026-12-06');assert.equal(task.dueTime,'17:30');assert.equal(await f.host.store.readPath(origin.path),original);
 assert.equal(r.receipt.ideaTaskApiVersion,1);assert.equal(r.receipt.idea.id,origin.id);assert.equal(r.receipt.idea.revision,origin.afterRevision);assert.equal(r.state.tasks[0].ideaId,origin.id);assert.equal(r.state.tasks[0].sourceNotePath,origin.path);assert.equal(r.state.captures.length,0);assert.equal(r.state.conversations.length,0);
 const files=await f.host.files.snapshotFiles();assert((await f.send(c)).receipt.replayed);assert.deepEqual(await f.host.files.snapshotFiles(),files);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.host.core);
});

test('same-title ideas retain their exact original identity and a changed request cannot reuse an earlier operation number',async t=>{
 const f=await fixture(t),first=await f.idea(),second=await f.idea(),c=command(second),r=await f.send(c);assert.equal(r.http,200,r.error);
 assert.notEqual(first.id,second.id);assert.equal(r.receipt.idea.id,second.id);assert.equal(r.receipt.idea.path,second.path);assert.notEqual(r.receipt.idea.path,first.path);
 const files=await f.host.files.snapshotFiles();const changed=await f.send({...c,input:{...c.input,title:'虚构改变原请求'}});assert.equal(changed.http,409);assert.deepEqual(await f.host.files.snapshotFiles(),files);assert.equal((await f.host.store.readTaskDb({readOnly:true})).tasks.length,1);
});

test('invented links, source paths, old titles, invalid dates and changed idea revisions refuse before original writes',async t=>{
 const f=await fixture(t),origin=await f.idea(),c=command(origin),before=await f.host.files.snapshotFiles();
 for(const patch of[{ideaPath:'Other/private.md'},{ideaTitle:'虚构错误标题'},{ideaId:'idea-does-not-exist'},{expectedIdeaRevision:'0'.repeat(64)},{input:{...c.input,ideaId:'idea-injected'}},{input:{...c.input,sourceNotePath:'Other/private.md'}},{input:{...c.input,source:'pretend'}},{input:{...c.input,date:'2026-02-30'}},{input:{...c.input,dueDate:'',dueTime:'18:00'}}]){
  const r=await f.send({...c,...patch});assert([400,409].includes(r.http),r.error);assert.deepEqual(await f.host.files.snapshotFiles(),before);
 }
 const changed=await f.send({id:'idea-body-update',client:'phone',type:'updateIdea',ideaId:origin.id,ideaTitle:origin.name,expectedRevision:origin.afterRevision,patch:{body:'虚构已更新的想法正文'}});assert.equal(changed.http,200,changed.error);const latest=await f.host.files.snapshotFiles();assert.equal((await f.send(c)).http,409);assert.deepEqual(await f.host.files.snapshotFiles(),latest);assert.equal((await f.host.store.readTaskDb({readOnly:true})).tasks.length,0);
});

test('lost acknowledgement reconciles its original task once without redispatch, including after restart and a later source edit',async t=>{
 let fault=true;const f=await fixture(t,{afterCanonical:({command:c})=>{if(c.type==='createIdeaTask'&&fault){fault=false;throw Error('Fictional idea-task reply lost');}}}),origin=await f.idea(),c=command(origin);
 assert.equal((await f.send(c)).http,500);assert.equal((await f.host.store.readTaskDb({readOnly:true})).tasks.length,1);
 const proto=f.host.core.AgentRuntime.prototype,original=proto.executeLocalOperation;proto.executeLocalOperation=()=>{throw Error('Verified task must not dispatch again');};let saved;
 try{saved=await f.send(c);assert.equal(saved.http,200,saved.error);assert.equal(saved.receipt.coreOperationId,'shared:'+c.id);assert.equal(saved.state.tasks.length,1);}finally{proto.executeLocalOperation=original;}
 await f.reopen();const changed=await f.send({id:'later-idea-edit',client:'phone',type:'updateIdea',ideaId:origin.id,ideaTitle:origin.name,expectedRevision:origin.afterRevision,patch:{nextAction:'虚构后续新的行动'}});assert.equal(changed.http,200,changed.error);
 const before=await f.host.files.snapshotFiles(),repeat=await f.send(c);assert.equal(repeat.http,200,repeat.error);assert(repeat.receipt.replayed);assert.deepEqual(await f.host.files.snapshotFiles(),before);assert.equal((await f.host.store.readTaskDb({readOnly:true})).tasks.length,1);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.host.core);
});

async function undo(f,id,requestId){
 const detail=await f.service.store.backend.readUndoDetails(f.service.store.snapshot(),id),target=detail.targets.find(t=>t.available);assert(target);
 const r=await f.send({id:requestId,client:'mac-a',type:'undoOperation',targetOperationId:id,targetCoreOperationId:target.coreOperationId,expectedReceiptSha256:detail.receiptSha256,expectedUndoSha256:target.undoSha256});assert.equal(r.http,200,r.error);return r;
}
test('deleting the source service and restoring independently retains the link, original completion progress and both original Undo operations',async t=>{
 const f=await fixture(t),origin=await f.idea(undefined,'虚构跨周恢复想法','2026-11-20'),raw=await f.host.store.readPath(origin.path),c=command(origin),created=await f.send(c);assert.equal(created.http,200,created.error);
 await f.restore(await makeCoreFictionalBackup(f.service.store));assert((await f.send(c)).receipt.replayed);const row=f.service.store.snapshot().tasks[0];assert.equal(row.ideaId,origin.id);
 const done=await f.send({id:'idea-task-done',client:'phone',type:'setTaskCompletion',taskId:row.id,expectedVersion:row.version,completed:true});assert.equal(done.http,200,done.error);
 const progressed=await f.host.core.findIdea(f.host.store,origin.id);assert.notEqual(progressed.lastProgress,'2026-11-20');assert.equal(progressed.nextAction,'虚构整理纸样');
 await undo(f,'idea-task-done','undo-idea-task-done');assert.equal(await f.host.store.readPath(origin.path),raw);assert.equal((await f.host.store.getTask(row.id)).status,'active');
 await undo(f,c.id,'undo-idea-task-create');assert.equal((await f.host.store.readTaskDb({readOnly:true})).tasks.length,0);assert.equal(await f.host.store.readPath(origin.path),raw);assert((await f.send(c)).receipt.replayed);assert.equal((await f.host.store.readTaskDb({readOnly:true})).tasks.length,0);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.host.core);
});

test('an original mirror failure rolls the task back, preserves the idea and permits a newly numbered reviewed request',async t=>{
 const f=await fixture(t),origin=await f.idea(),c=command(origin),h=f.host,paths=[h.store.taskDbPath(),h.store.taskMirrorPath(),origin.path],before=await Promise.all(paths.map(p=>h.store.readPath(p))),original=h.files.app.vault.process;let fault=true;
 h.files.app.vault.process=async function(file,fn){if(file.path===h.store.taskMirrorPath()&&fault){fault=false;throw Error('Fictional idea-task mirror disk failure');}return original.call(this,file,fn);};
 const r=await f.send(c);h.files.app.vault.process=original;assert.equal(r.http,400,r.error);assert.deepEqual(await Promise.all(paths.map(p=>h.store.readPath(p))),before);assert.equal(f.service.store.backend.pending,null);assert.equal(f.service.store.snapshot().operations[c.id],undefined);
 const fresh=await f.send({...c,id:'idea-task-retry-reviewed'});assert.equal(fresh.http,200,fresh.error);assert.equal((await h.store.readTaskDb({readOnly:true})).tasks.length,1);const ledger=await new h.core.OperationLedger(h.store).readFullHistory();assert(ledger.records.some(r=>r.operationId==='shared:'+c.id&&r.status==='failed'));verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),h.core);
});

test('a source changed during task I/O is detected before commit, rolling back only the task and preserving that concurrent original change',async t=>{
 const f=await fixture(t),origin=await f.idea(),c=command(origin),h=f.host,paths=[h.store.taskDbPath(),h.store.taskMirrorPath()],before=await Promise.all(paths.map(p=>h.store.readPath(p))),raw=await h.store.readPath(origin.path),proto=h.core.LifeOpsStore.prototype,original=proto.createTask;let changed=false;
 proto.createTask=async function(input){const result=await original.call(this,input);if(!changed&&input.ideaId===origin.id){changed=true;await h.files.app.vault.process(h.files.app.vault.getFileByPath(origin.path),s=>s+'\n虚构并发原文变更。\n');}return result;};
 let r;try{r=await f.send(c);}finally{proto.createTask=original;}assert.equal(r.http,400,r.error);assert(changed);assert.deepEqual(await Promise.all(paths.map(p=>h.store.readPath(p))),before);assert.equal(await h.store.readPath(origin.path),raw+'\n虚构并发原文变更。\n');assert.equal(f.service.store.backend.pending,null);assert.equal(f.service.store.snapshot().operations[c.id],undefined);
});

function reseal(backup,edit){
 const b=structuredClone(backup),state=JSON.parse(b.stateJson);edit(state);Object.values(state.operations).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1).stateDigest=businessStateDigest(state);b.stateJson=JSON.stringify(state,null,2)+'\n';b.stateSha256=createHash('sha256').update(b.stateJson).digest('hex');const{payloadSha256,...payload}=b;b.payloadSha256=historyDigest(payload);return b;
}
test('recomputed outer backup hashes cannot replace the original idea binding, task identity, outcome or capability',async t=>{
 const f=await fixture(t),origin=await f.idea(),c=command(origin);assert.equal((await f.send(c)).http,200);const b=await makeCoreFictionalBackup(f.service.store),core=f.host.core;
 for(const edit of[s=>s.operations[c.id].receipt.idea.id='idea-forged',s=>s.operations[c.id].receipt.idea.path='Other/forged.md',s=>s.operations[c.id].receipt.idea.revision='0'.repeat(64),s=>s.operations[c.id].receipt.taskId='task-forged',s=>s.operations[c.id].receipt.afterRevision='0'.repeat(64),s=>delete s.executionEngine.ideaTaskApiVersion,s=>delete s.operations[c.id].receipt.ideaTaskApiVersion,s=>s.tasks[0].ideaId='idea-forged'])assert.throws(()=>verifyCoreFictionalBackup(reseal(b,edit),core));
});

test('the actual service-worker install can fetch the new portable command dependency and every declared offline asset',async t=>{
 const f=await fixture(t),response=await fetch(f.service.origin+'/sw.js');assert.equal(response.status,200);const handlers=new Map(),cached=new Set();let installed=false,pending;
 runInNewContext(await response.text(),{self:{addEventListener:(type,fn)=>handlers.set(type,fn),skipWaiting:()=>{installed=true;}},caches:{open:async()=>({addAll:async paths=>{for(const p of paths){const r=await fetch(f.service.origin+p);assert.equal(r.status,200,p);cached.add(p);}}})}});
 handlers.get('install')({waitUntil:p=>{pending=p;}});await pending;assert(installed);assert(cached.has('/idea-task-command.mjs'));assert(cached.has('/client-backup.mjs'));assert(![...cached].some(p=>p.startsWith('/api/')));
});

test('a later unrelated task survives the original linked-task Undo byte-for-byte',async t=>{
 const f=await fixture(t),origin=await f.idea(),c=command(origin);assert.equal((await f.send(c)).http,200);
 const kept=await f.send({id:'idea-task-keep-neighbour',client:'mac-a',type:'createManualTask',input:{title:'虚构后来新增的邻项',date:'2026-12-02'}});assert.equal(kept.http,200,kept.error);const original=structuredClone(await f.host.store.getTask(kept.receipt.taskId));
 await undo(f,c.id,'undo-idea-task-with-neighbour');const tasks=(await f.host.store.readTaskDb({readOnly:true})).tasks;assert.deepEqual(tasks,[original]);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.host.core);
});

test('an excluded original idea refuses the request before creating any intent or write record',async t=>{
 const f=await fixture(t),origin=await f.idea(),c=command(origin),before=await f.host.files.snapshotFiles(),privacy=f.host.store.settings.privacy,old=privacy.excludedVaultPrefixes;
 privacy.excludedVaultPrefixes=[origin.path];let r;try{r=await f.send(c);}finally{privacy.excludedVaultPrefixes=old;}
 assert.equal(r.http,409,r.error);assert.deepEqual(await f.host.files.snapshotFiles(),before);assert.equal(f.service.store.backend.pending,null);
});
