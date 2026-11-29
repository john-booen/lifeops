import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile,symlink,realpath} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {spawn} from 'node:child_process';import {once} from 'node:events';
async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-fictional-'))),store=await core.open(join(root,'shared'));const opened=[store];t.after(async()=>{for(const entry of opened.reverse())await entry.close();await rm(root,{recursive:true,force:true});});return {store,root,opened};}
const capture=(id='first',client='phone',content='虚构灵感：把蓝纸按编号归档。')=>({id,client,type:'capture',content});
async function seeded(store){const c=await store.submit(capture());const r=await store.submit({id:'new-task',client:'mac-b',type:'createTask',captureId:c.captureId,title:'虚构归档任务',date:'2026-11-23',endDate:'2026-11-30',scheduleMode:'window'});return {capture:c,taskId:r.taskId};}

test('phone capture → Mac B same conversation → phone confirm → Mac A sees the same result',async t=>{
  const {store}=await fixture(t),{capture:c,taskId}=await seeded(store);
  const before=store.snapshot();assert.equal(before.conversations[0].id,c.conversationId);
  await store.submit({id:'continue',client:'mac-b',type:'chat',conversationId:c.conversationId,content:'接着刚才这条灵感继续整理。'});
  assert(store.snapshot().conversations[0].messages.at(-1).content.includes('把蓝纸按编号归档'));
  const proposal=await store.submit({id:'edit-phone',client:'phone',type:'proposeTaskEdit',taskId,expectedVersion:1,patch:{title:'虚构按编号归档',endDate:'2026-12-02'}});
  assert.equal(store.snapshot().tasks[0].title,'虚构归档任务');
  const receipt=await store.submit({id:'confirm-phone',client:'phone',type:'confirm',confirmationId:proposal.confirmationId});
  assert(receipt.persisted);assert.equal(receipt.taskVersion,2);assert.equal(store.snapshot().tasks[0].title,'虚构按编号归档');
  const exported=JSON.parse(await readFile(join(store.exportDirectory,'State.json'),'utf8'));
  assert.deepEqual(exported.tasks,store.snapshot().tasks);assert((await readFile(join(store.exportDirectory,'Tasks.md'),'utf8')).includes('虚构按编号归档'));
});
test('offline retransmission and repeated confirmation produce one effect',async t=>{
  const {store}=await fixture(t),command=capture();const receipts=await Promise.all(Array.from({length:8},()=>store.submit(command)));
  assert.equal(store.snapshot().captures.length,1);assert.equal(new Set(receipts.map(x=>x.revision)).size,1);
  const task=await store.submit({id:'create',client:'mac-a',type:'createTask',captureId:receipts[0].captureId,title:'虚构贴签',date:'2026-11-23',endDate:'2026-11-24',scheduleMode:'window'});
  const p=await store.submit({id:'proposal',client:'phone',type:'proposeTaskEdit',taskId:task.taskId,expectedVersion:1,patch:{title:'虚构贴绿签'}});
  const c={id:'approved',client:'mac-b',type:'confirm',confirmationId:p.confirmationId};
  const result=await Promise.all([store.submit(c),store.submit(c),store.submit({...c,id:'approved-again',client:'phone'})]);
  assert.equal(new Set(result.map(x=>x.effectId)).size,1);assert.equal(store.snapshot().tasks[0].version,2);
});
test('two overlapping edits retain the saved winner and refuse the stale confirmation',async t=>{
  const {store}=await fixture(t),{taskId}=await seeded(store);
  const proposals=await Promise.all(['mac-a','mac-b'].map((client,i)=>store.submit({id:'edit-'+i,client,type:'proposeTaskEdit',taskId,expectedVersion:1,patch:{title:'虚构修改'+i}})));
  await store.submit({id:'save-a',client:'mac-a',type:'confirm',confirmationId:proposals[0].confirmationId});
  await assert.rejects(store.submit({id:'save-b',client:'mac-b',type:'confirm',confirmationId:proposals[1].confirmationId}),e=>e.status===409);
  assert.equal(store.snapshot().tasks[0].title,'虚构修改0');assert.equal(store.snapshot().tasks[0].version,2);
});
test('service restart restores shared content and the exact operation receipt',async t=>{
  const {store,root,opened}=await fixture(t),first=await store.submit(capture());await store.close();
  const restored=await core.open(join(root,'shared'));opened.push(restored);
  assert.equal(restored.snapshot().captures[0].content,capture().content);
  const replay=await restored.submit(capture());assert.equal(replay.operationId,first.operationId);assert.equal(replay.revision,first.revision);assert(replay.replayed);
});
test('does not overwrite an unmarked folder or follow a symlink to one',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-scope-')));t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(join(root,'original.txt'),'虚构原件保持');await assert.rejects(core.open(root),/虚构标记/);
  assert.equal(await readFile(join(root,'original.txt'),'utf8'),'虚构原件保持');await symlink(root,root+'-link');t.after(()=>rm(root+'-link'));
  await assert.rejects(core.open(root+'-link'),/符号链接/);
});
test('rejects conflicting operation payloads and malformed dates without changing the shared version',async t=>{
  const {store}=await fixture(t),{taskId}=await seeded(store),before=store.snapshot();
  await assert.rejects(store.submit(capture('first','phone','虚构被篡改的内容')),e=>e.status===409);
  for(const endDate of ['2026-11-31','2026-10-01','invalid'])await assert.rejects(store.submit({id:'invalid-'+endDate,client:'phone',type:'proposeTaskEdit',taskId,expectedVersion:1,patch:{endDate}}),e=>e.status===400);
  assert.deepEqual(store.snapshot(),before);
});
test('concurrent clients keep every distinct original and monotonically persisted revisions',async t=>{
  const {store}=await fixture(t),receipts=await Promise.all(Array.from({length:12},(_,i)=>store.submit(capture('parallel-'+i,['phone','mac-a','mac-b'][i%3],'虚构原话'+i))));
  assert.equal(store.snapshot().captures.length,12);assert.deepEqual(receipts.map(r=>r.revision),Array.from({length:12},(_,i)=>i+1));
  await store.close();await assert.rejects(store.submit(capture('closed')),e=>e.status===503);
});
test('a second writer cannot open the same directory while the first is alive',async t=>{
  const {store}=await fixture(t);await assert.rejects(core.open(store.folder),e=>e.status===409);await store.submit(capture());assert.equal(store.snapshot().revision,1);
});
test('an interrupted service reopens the committed generation and keeps retry idempotent',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-crash-')));let restored;t.after(async()=>{await restored?.close();await rm(root,{recursive:true,force:true});});
  const source=`import {FictionalSharedStore} from ${JSON.stringify(new URL('./store.mjs',import.meta.url).href)};import {createFictionalCoreBackend} from ${JSON.stringify(new URL('./core-runtime/shared-backend.mjs',import.meta.url).href)};const s=await FictionalSharedStore.open(process.argv[1],{backend:await createFictionalCoreBackend({bundleDirectory:process.argv[2]})});await s.submit(${JSON.stringify(capture())});console.log('committed');setInterval(()=>{},1000);`;
  const child=spawn(process.execPath,['--input-type=module','-e',source,join(root,'shared'),core.options().coreRuntime.bundleDirectory],{stdio:['ignore','pipe','pipe']});
  t.after(()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGKILL');});
  let timer;try{await Promise.race([once(child.stdout,'data'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Fixture service did not commit')),5000);timer.unref();})]);}finally{clearTimeout(timer);}
  child.kill('SIGKILL');await once(child,'exit');
  restored=await core.open(join(root,'shared'));
  assert.equal(restored.snapshot().captures.length,1);assert((await restored.submit(capture())).replayed);assert.equal(restored.snapshot().revision,1);
});
