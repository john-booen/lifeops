import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildFictionalCore} from './build.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup,verifyCoreFictionalBackup,restoreCoreFictionalBackup} from './backup.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';

const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-cancel-card-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});
after(()=>rm(bundleDirectory,{recursive:true,force:true}));
async function fixture(t,options={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-cancel-card-')));let service,models=0;
  const coreRuntime={bundleDirectory,...options,fixtureResponses:()=>{models++;return[fixtureReply('',['虚构取消白纸','虚构取消蓝纸'].map((title,index)=>({id:'fictional-cancel-child-'+index,name:'create_task',arguments:{title,date:'2026-11-26'}})))];}};
  const open=async(folder=join(root,'service'))=>{service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open();
  t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};
  const before=await facts(),preview=await service.store.submit({id:'cancel-card-preview',client:'phone',type:'startChat',content:'今天新建虚构取消白纸和虚构取消蓝纸，先给一张确认卡，等我确认后保存。'}),card=service.store.snapshot().confirmations[0];assert.deepEqual(await facts(),before);
  return {root,before,facts,card,conversationId:preview.conversationId,get models(){return models;},get service(){return service;},async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await restoreCoreFictionalBackup(join(root,'independent'),backup,{bundleDirectory});await open(join(root,'independent'));}};
}
const cancel=f=>({id:'cancel-from-mac',client:'mac-b',type:'cancelConfirmation',confirmationId:f.card.id});
const confirm=f=>({id:'confirm-from-phone',client:'phone',type:'confirm',confirmationId:f.card.id});

test('one cross-client card cancellation persists without any task or ledger write and cannot be confirmed after independent restore',async t=>{
  const f=await fixture(t);await f.restore(await makeCoreFictionalBackup(f.service.store));
  const result=await f.service.store.submit(cancel(f));assert.equal(result.confirmationDecision,'cancelled');assert.equal(f.models,1);assert.deepEqual(await f.facts(),f.before);assert.equal(f.service.store.snapshot().confirmations[0].status,'cancelled');
  const count=f.service.store.snapshot().conversations[0].messages.length,again=await f.service.store.submit({...cancel(f),id:'cancel-again-from-phone',client:'phone'});assert(again.replayed);assert.equal(f.service.store.snapshot().conversations[0].messages.length,count);
  const backup=await makeCoreFictionalBackup(f.service.store);verifyCoreFictionalBackup(backup,f.service.store.backend.host.core);await f.service.close();await restoreCoreFictionalBackup(join(f.root,'cancelled-restored'),backup,{bundleDirectory});
  const restored=await startFictionalServer({folder:join(f.root,'cancelled-restored'),accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}});
  try{await assert.rejects(restored.store.submit(confirm(f)),/已经取消/);await assert.rejects(restored.store.submit({id:'bare-after-cancel',client:'phone',type:'chat',conversationId:f.conversationId,content:'确定'}),/已经取消/);assert.equal(restored.store.snapshot().tasks.length,0);verifyCoreFictionalBackup(await makeCoreFictionalBackup(restored.store),restored.store.backend.host.core);}finally{await restored.close();}
});

test('cancelling an already saved card refuses to hide or undo the original committed batch',async t=>{
  const f=await fixture(t);await f.service.store.submit(confirm(f));const before=await f.facts();await assert.rejects(f.service.store.submit(cancel(f)),/已经保存/);assert.deepEqual(await f.facts(),before);assert.equal(f.service.store.snapshot().tasks.length,2);assert.equal(f.service.store.snapshot().confirmations[0].status,'saved');
});

test('cancel requests cannot supply replacement task fields or silently target an unknown card',async t=>{
  const f=await fixture(t);await assert.rejects(f.service.store.submit({...cancel(f),title:'虚构偷偷替换'}),error=>error.status===400);await assert.rejects(f.service.store.submit({...cancel(f),confirmationId:'missing-card'}),error=>error.status===404);assert.deepEqual(await f.facts(),f.before);assert.equal(f.service.store.snapshot().confirmations[0].status,'pending');
});

test('racing cancellation and approval serialize to one decision without partial tasks',async t=>{
  for(const cancellationFirst of [true,false]){
    const f=await fixture(t),commands=cancellationFirst?[cancel(f),confirm(f)]:[confirm(f),cancel(f)],results=await Promise.allSettled(commands.map(c=>f.service.store.submit(c)));
    assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');assert.equal(f.service.store.snapshot().tasks.length,cancellationFirst?0:2);assert.equal(f.service.store.snapshot().confirmations[0].status,cancellationFirst?'cancelled':'saved');if(cancellationFirst)assert.deepEqual(await f.facts(),f.before);verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store),f.service.store.backend.host.core);
  }
});

test('an unresolved canonical save blocks cancellation until the original receipt is recovered',async t=>{
  let lose=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='confirm-from-phone'&&lose){lose=false;throw Error('Fictional save receipt lost before cancellation');}}});
  await assert.rejects(f.service.store.submit(confirm(f)),/save receipt lost/);await assert.rejects(f.service.store.submit(cancel(f)),error=>error.status===503&&error.message.includes('核心提交尚未核对'));assert.equal((await f.service.store.backend.host.store.readTaskDb({readOnly:true})).tasks.length,2);
  await f.reopen();await assert.rejects(f.service.store.submit(cancel(f)),/已经保存/);assert.equal(f.service.store.snapshot().confirmations[0].status,'saved');assert.equal(f.service.store.snapshot().tasks.length,2);assert.equal(f.models,1);
});

test('a recomputed backup cannot invent a cancellation target different from its original request',async t=>{
  const f=await fixture(t);await f.service.store.submit(cancel(f));const backup=await makeCoreFictionalBackup(f.service.store),state=JSON.parse(backup.stateJson);state.confirmations[0].cancelCommand.client='phone';
  const last=Object.values(state.operations).sort((a,b)=>a.receipt.revision-b.receipt.revision).at(-1);last.stateDigest=businessStateDigest(state);backup.stateJson=JSON.stringify(state,null,2)+'\n';backup.stateSha256=createHash('sha256').update(backup.stateJson).digest('hex');const {payloadSha256,...payload}=backup;backup.payloadSha256=historyDigest(payload);
  assert.throws(()=>verifyCoreFictionalBackup(backup,f.service.store.backend.host.core),/取消确认原请求不同/);
});
