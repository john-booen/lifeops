import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {FictionalSharedStore} from '../store.mjs';
import {makeCoreFictionalBackup,restoreCoreFictionalBackup,verifyCoreFictionalBackup} from './backup.mjs';
import {historicalSharedFixture} from '../helpers/historical-shared.mjs';
import {historyDigest} from '../history.mjs';
import {randomUUID} from 'node:crypto';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-core-bundle-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t,options={}){
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-core-http-')));
  let service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory,...options}});
  t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});
  const send=async command=>{const response=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(command)});return {http:response.status,...await response.json()};};
  return {folder,send,get service(){return service;},async reopen(){await service.close();service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory,...options}});}};
}
async function capture(f,id='core-capture'){return f.send({id,client:'phone',type:'capture',content:'虚构手机纸鹤索引灵感。'});}
async function create(f,first,id='core-create'){return f.send({id,client:'mac-b',type:'createTask',captureId:first.receipt.captureId,title:'虚构共享纸鹤',date:'2026-11-24',endDate:'2026-12-02',scheduleMode:'window'});}

test('existing HTTP protocol uses the canonical core for create, confirmed edit, completion and reopen',async t=>{
  const f=await fixture(t),first=await capture(f),created=await create(f,first);assert.equal(created.http,200);
  assert.equal(created.state.executionEngine.kind,'lifeops-core');assert.equal(created.receipt.coreOperationId,'shared:core-create');
  const id=created.receipt.taskId,canonical=(await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks;
  assert.equal(canonical.length,1);assert.equal(canonical[0].id,id);assert.equal(canonical[0].scheduleMode,'window');
  const proposed=await f.send({id:'core-propose',client:'phone',type:'proposeTaskEdit',taskId:id,expectedVersion:1,patch:{title:'虚构纸鹤新标题',endDate:'2026-12-04'}});assert.equal(proposed.http,200);
  const saved=await f.send({id:'core-confirm',client:'phone',type:'confirm',confirmationId:proposed.receipt.confirmationId});assert.equal(saved.http,200);assert.equal(saved.receipt.taskVersion,2);
  const completed=await f.send({id:'core-complete',client:'mac-a',type:'setTaskCompletion',taskId:id,expectedVersion:2,completed:true});assert.equal(completed.http,200);assert.equal(completed.state.tasks[0].completed,true);assert.equal(completed.receipt.taskVersion,3);
  const reopened=await f.send({id:'core-reopen',client:'phone',type:'setTaskCompletion',taskId:id,expectedVersion:3,completed:false});assert.equal(reopened.http,200);assert.equal(reopened.receipt.taskVersion,4);
  assert.equal(reopened.state.tasks[0].date,'2026-11-24');assert.equal(reopened.state.tasks[0].endDate,'2026-12-04');
  await f.reopen();const state=await(await fetch(f.service.origin+'/api/state?client=mac-b')).json();assert.equal(state.tasks[0].title,'虚构纸鹤新标题');assert.equal(state.tasks[0].completed,false);
  const again=await f.send({id:'core-confirm-again',client:'mac-b',type:'confirm',confirmationId:proposed.receipt.confirmationId});assert.equal(again.http,200);assert.equal(again.state.tasks[0].version,4);
  const old=await f.send({id:'core-old-completion',client:'phone',type:'setTaskCompletion',taskId:id,expectedVersion:2,completed:true});assert.equal(old.http,409);
  const replay=await create(f,first);assert.equal(replay.http,200);assert.equal(replay.state.tasks.length,1);assert.equal(replay.state.tasks[0].version,4);
  assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks[0].status,'active');
});

test('chat runs AgentLoop tools and projects its real receipts into the same HTTP task list',async t=>{
  const f=await fixture(t,{fixtureResponses:({command,state})=>command.id==='core-chat-create'?[
    fixtureReply('',[{id:'chat-task-a',name:'create_task',arguments:{title:'虚构聊天任务甲'}},{id:'chat-task-b',name:'create_task',arguments:{title:'虚构聊天任务乙'}}]),fixtureReply('已创建两项虚构任务。')
  ]:[fixtureReply('已接续虚构灵感：'+state.captures[0].content)]});
  const prompts=[],run=f.service.store.backend.host.runTurn;
  f.service.store.backend.host.runTurn=async input=>{const out=await run(input);prompts.push(...out.requests);return out;};
  const first=await capture(f),chat=await f.send({id:'core-chat-create',client:'mac-b',type:'chat',conversationId:first.receipt.conversationId,content:'把两项虚构纸鹤步骤都存成待办，不安排时间。'});
  assert.equal(chat.http,200);assert.equal(chat.state.tasks.length,2);assert.equal(chat.receipt.coreReceipts.length,2);
  assert.ok(prompts[0].messages.some(row=>row.role==='user'&&row.content.includes(first.state.captures[0].content)),'The actual core model input must contain the phone original, not only a scripted answer');
  assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,2);
  await f.reopen();const next=await f.send({id:'core-chat-followup',client:'phone',type:'chat',conversationId:first.receipt.conversationId,content:'接着刚刚这段灵感聊。'});assert.equal(next.http,200);
  assert.ok(next.state.conversations[0].messages.at(-1).content.includes(first.state.captures[0].content));
  assert.equal(next.state.conversations[0].messages[2].coreReceipts.length,2);
  const oldProposal=await f.send({id:'core-chat-proposal',client:'phone',type:'proposeTaskEdit',taskId:next.state.tasks[0].id,expectedVersion:1,patch:{title:'虚构过期改名'}});assert.equal(oldProposal.http,200);
});

test('lost protocol receipt holds stale reads, then restart reconciles the already committed core without creating another task',async t=>{
  let interrupted=false;
  const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='lost-core-create'&&!interrupted){interrupted=true;throw Error('Injected loss after canonical commit');}}});
  const first=await capture(f),failed=await create(f,first,'lost-core-create');assert.equal(failed.http,500);
  assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,1);
  for(const path of ['/api/state','/api/export','/api/notes','/api/recovery?revision=1','/exports/State.json'])assert.equal((await fetch(f.service.origin+path)).status,503);
  await f.reopen();const recovered=await(await fetch(f.service.origin+'/api/state')).json();assert.equal(recovered.tasks.length,1);assert.equal(recovered.revision,2);
  const replay=await create(f,first,'lost-core-create');assert.equal(replay.http,200);assert.equal(replay.receipt.replayed,true);assert.equal(replay.state.tasks.length,1);
  assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,1);
});

test('core marker refuses the preceding engine and the projection cannot silently recreate missing canonical facts',async t=>{
  const f=await fixture(t),first=await capture(f);await create(f,first);
  await f.service.close();await assert.rejects(FictionalSharedStore.open(f.folder),/对应的日用核心/u);
  const bytes=await readFile(join(f.folder,'FICTIONAL_ONLY'),'utf8');assert.match(bytes,/CORE_SHARED/u);
  await f.reopen();const core=f.service.store.backend.host;await core.store.updateTask((await core.store.readTaskDb({readOnly:true})).tasks[0].id,row=>({...row,title:'虚构外部修改'}));
  const attempt=await f.send({id:'projection-stale',client:'mac-a',type:'capture',content:'虚构不能覆盖核心'});assert.equal(attempt.http,409);
  assert.equal((await core.store.readTaskDb({readOnly:true})).tasks[0].title,'虚构外部修改');
});

test('a read arriving during an interrupted canonical commit does not expose its stale protocol task copy',async t=>{
  let entered,release,injected=false;const started=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,{afterCanonical:async({command})=>{if(command.id==='held-write'&&!injected){injected=true;entered();await gate;throw Error('Fictional interrupted commit');}}}),first=await capture(f);
  const saving=create(f,first,'held-write');await started;
  const reading=fetch(f.service.origin+'/api/state').then(async response=>({status:response.status,body:await response.json()}));
  release();const [write,read]=await Promise.all([saving,reading]);assert.equal(write.http,500);assert.equal(read.status,503);assert.equal(read.body.state,undefined);assert.equal(read.body.tasks,undefined);
  await f.reopen();const state=await(await fetch(f.service.origin+'/api/state')).json();assert.equal(state.tasks.length,1);assert.equal(state.revision,2);
});

test('current source reference rules still constrain scripted core reviews and revoked originals are not repeated',async t=>{
  const f=await fixture(t),first=await capture(f);
  const note=await f.send({id:'core-source-note',client:'mac-a',type:'putNote',path:'虚构原文.md',content:'虚构：纸鹤第二步尚未完成。',expectedVersion:0});assert.equal(note.http,200);
  const row=note.state.notes[0],grant={id:'core-source-allow',client:'phone',type:'setNoteReference',noteId:row.id??row.path,sourceDate:'2026-11-17',allowed:true,expectedVersion:0,expectedNoteVersion:row.version,noteSha256:row.sha256};
  const allowed=await f.send(grant);assert.equal(allowed.http,200);
  const review=await f.send({id:'core-source-review',client:'phone',type:'chat',conversationId:first.receipt.conversationId,content:'核对这段虚构原文，只讨论。',reviewRange:{from:'2026-11-17',to:'2026-11-23'}});assert.equal(review.http,200);
  assert.ok(review.state.conversations[0].messages.at(-1).content.includes('第二步尚未完成'));
  await f.send({...grant,id:'core-source-revoke',allowed:false,expectedVersion:1});
  const follow=await f.send({id:'core-source-follow',client:'mac-b',type:'chat',conversationId:first.receipt.conversationId,content:'接着核对同一个范围。',reviewBasis:'core-source-review'});assert.equal(follow.http,200);
  assert.ok(!follow.state.conversations[0].messages.at(-1).content.includes('第二步尚未完成'));
  assert.equal(follow.state.conversations[0].messages.at(-1).reviewContext.sources.length,0);
});

test('format 1 backup restores canonical tasks, undo ledger, same protocol receipts and current source grants',async t=>{
  const f=await fixture(t),first=await capture(f),created=await create(f,first);
  const task=created.receipt.taskId;
  await f.send({id:'backup-completion',client:'phone',type:'setTaskCompletion',taskId:task,expectedVersion:1,completed:true});
  const note=await f.send({id:'backup-source',client:'mac-a',type:'putNote',path:'虚构备份原文.md',content:'虚构：纸鹤本周只归档第一页。',expectedVersion:0}),source=note.state.notes[0];
  await f.send({id:'backup-source-grant',client:'phone',type:'setNoteReference',noteId:source.id,sourceDate:'2026-11-17',allowed:true,expectedVersion:0,expectedNoteVersion:source.version,noteSha256:source.sha256});
  const review=await f.send({id:'backup-source-read',client:'phone',type:'chat',conversationId:first.receipt.conversationId,content:'核对这段虚构原文。',reviewRange:{from:'2026-11-17',to:'2026-11-23'}});assert.equal(review.http,200);
  const response=await fetch(f.service.origin+'/api/backup'),backup=await response.json();assert.equal(response.status,200);assert.equal(backup.format,'lifeops-fictional-core-service-backup-v1');
  assert.ok(backup.coreVault.files.some(row=>row.path===backup.coreVault.ledgerPath));
  verifyCoreFictionalBackup(backup,f.service.store.backend.host.core);const historical=await historicalSharedFixture('e28ce3c');t.after(()=>historical.close());assert.throws(()=>historical.backup.verifyFictionalBackup(backup),/格式不支持/u);
  const destination=join(f.folder,'restored');const restored=await restoreCoreFictionalBackup(destination,backup,{bundleDirectory});assert.equal(restored.verified,true);
  const second=await startFictionalServer({folder:destination,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}});t.after(()=>second.close());
  const state=await(await fetch(second.origin+'/api/state')).json();assert.equal(state.tasks[0].id,task);assert.equal(state.tasks[0].completed,true);
  assert.equal(state.noteReferences[0].allowed,true);assert.equal(state.notes[0].content,'虚构：纸鹤本周只归档第一页。');assert.equal(state.conversations[0].messages.at(-1).reviewContext.sources[0].noteId,source.id);
  const replay=await fetch(second.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'core-create',client:'mac-b',type:'createTask',captureId:first.receipt.captureId,title:'虚构共享纸鹤',date:'2026-11-24',endDate:'2026-12-02',scheduleMode:'window'})});
  const value=await replay.json();assert.equal(replay.status,200);assert.equal(value.receipt.replayed,true);assert.equal(value.state.tasks.length,1);assert.equal(value.state.tasks[0].completed,true);
  const ledger=new second.store.backend.host.core.OperationLedger(second.store.backend.host.store),proof=await ledger.readSettledOperations(['shared:core-create','shared:backup-completion']);assert.equal(proof.verified.size,2);
  await second.close();
});

test('backup refuses missing canonical facts, pending submissions and a recomputed display-only forgery',async t=>{
  const f=await fixture(t),first=await capture(f);await create(f,first);
  const backup=await makeCoreFictionalBackup(f.service.store),core=f.service.store.backend.host.core;
  const resign=value=>{const {payloadSha256,...payload}=value;value.payloadSha256=historyDigest(payload);return value;};
  const missing=structuredClone(backup);missing.coreVault.files=missing.coreVault.files.filter(row=>row.path!==missing.coreVault.ledgerPath);assert.throws(()=>verifyCoreFictionalBackup(resign(missing),core),/账本缺失/u);
  const changed=structuredClone(backup),state=JSON.parse(changed.stateJson);state.tasks[0].title='虚构只改展示的伪造';changed.stateJson=JSON.stringify(state);changed.stateSha256=(await import('node:crypto')).createHash('sha256').update(changed.stateJson).digest('hex');
  assert.throws(()=>verifyCoreFictionalBackup(resign(changed),core));
  const pending=structuredClone(backup),row=pending.coreVault.files.find(row=>row.path==='Runtime/shared-protocol-pending.json');row.base64=Buffer.from(JSON.stringify({fixtureOnly:true,version:1,pending:{id:'fictional'}})).toString('base64');row.sha256=(await import('node:crypto')).createHash('sha256').update(Buffer.from(row.base64,'base64')).digest('hex');
  assert.throws(()=>verifyCoreFictionalBackup(resign(pending),core),/未核对核心提交/u);
});

test('backup takes a serialization barrier so a concurrent task update cannot split protocol and canonical snapshots',async t=>{
  const f=await fixture(t),first=await capture(f),created=await create(f,first);
  const [backup,result]=await Promise.all([makeCoreFictionalBackup(f.service.store),f.send({id:'parallel-completion',client:'phone',type:'setTaskCompletion',taskId:created.receipt.taskId,expectedVersion:1,completed:true})]);
  const verified=verifyCoreFictionalBackup(backup,f.service.store.backend.host.core);assert.equal(verified.state.tasks[0].completed,false);assert.equal(result.http,200);assert.equal(result.state.tasks[0].completed,true);
});

test('device authentication and revocation protect canonical writes; restoring business backup does not revive old credentials',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-core-auth-'))),servers=[];
  t.after(async()=>{for(const server of servers)await server.close();await rm(root,{recursive:true,force:true});});
  const service=await startFictionalServer({folder:join(root,'service'),morningIntervalMs:0,coreRuntime:{bundleDirectory}});servers.push(service);
  const owner=await service.access.createOwner({client:'mac-a',label:'虚构核心管理员'}),actor=service.access.authenticate(owner.token,'mac-a');
  const invitation=await service.access.invite(actor,{client:'phone',label:'虚构核心手机'}),phone=await service.access.enroll({code:invitation.code,nonce:randomUUID(),client:'phone'});
  const request=async(token,command)=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(command)});return {http:r.status,...await r.json()};};
  const first=await request(phone.token,{id:'authenticated-capture',client:'phone',type:'capture',content:'虚构鉴权灵感'});assert.equal(first.http,200);
  const created=await request(owner.token,{id:'authenticated-create',client:'mac-a',type:'createTask',captureId:first.receipt.captureId,title:'虚构鉴权任务',date:'2026-11-24',endDate:'2026-11-30',scheduleMode:'window'});assert.equal(created.http,200);
  await service.access.revoke(actor,phone.device.id);
  const rejected=await request(phone.token,{id:'revoked-completion',client:'phone',type:'setTaskCompletion',taskId:created.receipt.taskId,expectedVersion:1,completed:true});assert.equal(rejected.http,401);
  assert.equal((await service.store.backend.host.store.readTaskDb({readOnly:true})).tasks[0].status,'active');
  const backup=await makeCoreFictionalBackup(service.store),destination=join(root,'restore');await restoreCoreFictionalBackup(destination,backup,{bundleDirectory});
  const restored=await startFictionalServer({folder:destination,morningIntervalMs:0,coreRuntime:{bundleDirectory}});servers.push(restored);
  assert.notEqual(restored.access.realmId,service.access.realmId);
  assert.equal((await fetch(restored.origin+'/api/state',{headers:{authorization:'Bearer '+owner.token}})).status,401);
  const newOwner=await restored.access.createOwner({client:'mac-b',label:'虚构恢复管理员'}),state=await(await fetch(restored.origin+'/api/state',{headers:{authorization:'Bearer '+newOwner.token}})).json();assert.equal(state.tasks[0].id,created.receipt.taskId);
});
