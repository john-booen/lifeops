import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonicalCoreFixture} from '../helpers/core-fixture.mjs';
import {fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {verifyCoreFictionalBackup} from './backup.mjs';
import {historyDigest,businessStateDigest} from '../history.mjs';
import {createHash} from 'node:crypto';
import {adjacentAgentCancellation} from './cancel-confirmation.mjs';
const core=canonicalCoreFixture();
async function fixture(t,options={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-adjacent-cancel-')));let service,models=0;
 const coreRuntime={...core.options().coreRuntime,...options,fixtureResponses:({command})=>{models++;return command.id==='preview'?[fixtureReply('',[{id:'fictional-cancel-create',name:'create_task',arguments:{title:'虚构待确认蓝纸',date:'2026-11-27'}}])]:[fixtureReply('收到这句虚构原话，尚未处理提案。')];}};
 const open=async(folder=join(root,'service'))=>{service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime});};await open();
 t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
 const facts=()=>{const host=service.store.backend.host;return Promise.all([host.store.taskDbPath(),host.store.taskMirrorPath(),new host.core.OperationLedger(host.store).filePath].map(path=>host.store.readPath(path)));};
 const before=await facts(),preview=await service.store.submit({id:'preview',client:'mac-b',type:'startChat',content:'创建虚构待确认蓝纸，先给确认卡，等我确认后再保存。'});assert.deepEqual(await facts(),before);const card=service.store.snapshot().confirmations[0];assert.equal(card.status,'pending');
 return{root,card,before,facts,conversationId:preview.conversationId,get service(){return service;},get models(){return models;},async reopen(){const folder=service.folder;await service.close();await open(folder);},async restore(backup){await service.close();await core.restore(join(root,'independent'),backup);await open(join(root,'independent'));}};
}
const cancel=(f,id='phone-cancel',content='  取消。 ')=>( {id,client:'phone',type:'chat',conversationId:f.conversationId,content} );

test('phone literal cancellation binds the one adjacent Mac card after reopening without task or ledger writes',async t=>{
 const f=await fixture(t);await f.reopen();const command=cancel(f),receipt=await f.service.store.submit(command);
 assert.equal(f.service.store.snapshot().confirmations[0].status,'cancelled');assert.equal(receipt.confirmationDecision,'cancelled');assert.equal(f.models,1);assert.deepEqual(await f.facts(),f.before);
 const thread=f.service.store.snapshot().conversations[0];assert.equal(thread.messages.at(-2).content,command.content);assert.match(thread.messages.at(-1).content,/已取消/u);assert.equal(f.service.store.snapshot().tasks.length,0);
 await f.restore(await core.backup(f.service.store));assert.equal(f.service.store.snapshot().confirmations[0].status,'cancelled');await assert.rejects(f.service.store.submit({id:'late-confirm',client:'mac-a',type:'confirm',confirmationId:f.card.id}),/已经取消/u);assert.deepEqual(await f.facts(),f.before);
});

test('repeated literal decisions retain the first cancellation and return each distinct message receipt',async t=>{
 const f=await fixture(t),first=cancel(f);await f.service.store.submit(first);const cancelled=f.service.store.snapshot(),again=await f.service.store.submit(first);assert(again.replayed);assert.deepEqual(f.service.store.snapshot(),cancelled);
 const second=cancel(f,'mac-cancel-repeat','不用了');second.client='mac-a';const receipt=await f.service.store.submit(second);assert(receipt.replayed);const state=f.service.store.snapshot();assert.equal(state.confirmations[0].cancelCommand.id,first.id);assert.equal(state.conversations[0].messages.at(-2).content,'不用了');assert.equal(state.conversations[0].messages.at(-1).commandId,second.id);assert.deepEqual(await f.facts(),f.before);assert.equal(f.models,1);await core.backup(f.service.store);
});
test('literal cancellation after a saved card explains its real status without undoing the fact',async t=>{
 const f=await fixture(t);await f.service.store.submit({id:'first-confirm',client:'phone',type:'confirm',confirmationId:f.card.id});const before=await f.facts(),receipt=await f.service.store.submit(cancel(f));assert.equal(receipt.confirmationDecision,'already-saved');assert.equal(f.service.store.snapshot().confirmations[0].status,'saved');assert.equal(f.service.store.snapshot().tasks.length,1);assert.deepEqual(await f.facts(),before);assert.equal(f.models,1);assert.match(f.service.store.snapshot().conversations[0].messages.at(-1).content,/没有撤销原操作/u);await f.restore(await core.backup(f.service.store));assert.equal(f.service.store.snapshot().tasks.length,1);
});
test('examples, quoted words and negations keep the card pending and go through the original conversation path',async t=>{
 for(const content of ['不要取消','比如说取消','“取消”','取消第二项','取消，然后新建一条']){const f=await fixture(t);await f.service.store.submit(cancel(f,'example',content));assert.equal(f.service.store.snapshot().confirmations[0].status,'pending');assert.equal(f.models,2);assert.deepEqual(await f.facts(),f.before);assert.equal(f.service.store.snapshot().conversations[0].messages.at(-2).content,content);}
});
test('an intervening unrelated reply does not let a later cancel reach back to an older card',async t=>{
 const f=await fixture(t);await f.service.store.submit(cancel(f,'unrelated','先讨论另一个虚构话题，不改任务。'));await f.service.store.submit(cancel(f));assert.equal(f.service.store.snapshot().confirmations[0].status,'pending');assert.equal(f.models,3);assert.deepEqual(await f.facts(),f.before);
});
test('multiple adjacent cards remain with the original conversation resolver instead of a guessed target',async t=>{
 const f=await fixture(t),state=f.service.store.snapshot();state.conversations[0].messages.at(-1).coreConfirmationIds.push('fictional-another-card');const before=structuredClone(state);assert.equal(adjacentAgentCancellation(state,cancel(f),f.service.store.backend.host.core.confirmationUtilities.isLiteralTaskCancellation),null);assert.deepEqual(state,before);assert.equal(f.service.store.snapshot().confirmations[0].status,'pending');assert.deepEqual(await f.facts(),f.before);
});
test('an adjacent literal cannot smuggle a target or replacement task field',async t=>{
 const f=await fixture(t),before=f.service.store.snapshot();for(const extra of [{confirmationId:'another-card'},{title:'替换原任务'},{content:42}])await assert.rejects(f.service.store.submit({...cancel(f),...extra}),error=>error.status===400);assert.deepEqual(f.service.store.snapshot(),before);assert.deepEqual(await f.facts(),f.before);
});
test('racing a literal cancellation with approval preserves the first serialized decision',async t=>{
 for(const firstCancel of [true,false]){const f=await fixture(t),approve={id:'racing-approve',client:'mac-a',type:'confirm',confirmationId:f.card.id},commands=firstCancel?[cancel(f),approve]:[approve,cancel(f)],results=await Promise.allSettled(commands.map(command=>f.service.store.submit(command)));assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,firstCancel?'rejected':'fulfilled');assert.equal(f.service.store.snapshot().confirmations[0].status,firstCancel?'cancelled':'saved');assert.equal(f.service.store.snapshot().tasks.length,firstCancel?0:1);if(firstCancel)assert.deepEqual(await f.facts(),f.before);else assert.equal(results[1].value.confirmationDecision,'already-saved');assert.equal(f.models,1);await core.backup(f.service.store);}
});
test('a literal cancellation cannot override an unsettled committed save or undo it after recovery',async t=>{
 let lose=true;const f=await fixture(t,{afterCanonical:({command})=>{if(command.id==='unsettled-approval'&&lose){lose=false;throw Error('Fictional approval receipt missing');}}});await assert.rejects(f.service.store.submit({id:'unsettled-approval',client:'phone',type:'confirm',confirmationId:f.card.id}),/approval receipt missing/);const before=await f.facts();await assert.rejects(f.service.store.submit(cancel(f)),error=>error.status===503);assert.deepEqual(await f.facts(),before);await f.reopen();assert.equal((await f.service.store.submit(cancel(f))).confirmationDecision,'already-saved');assert.deepEqual(await f.facts(),before);assert.equal(f.models,1);await core.backup(f.service.store);
});
test('recomputed backup hashes cannot replace the literal original or remove its adjacent-card proof',async t=>{
 const f=await fixture(t);await f.service.store.submit(cancel(f));const backup=await core.backup(f.service.store),host=f.service.store.backend.host;
 for(const change of [state=>{const c=state.confirmations[0].cancelCommand;c.content='不要取消';state.operations[c.id].digest=createHash('sha256').update(JSON.stringify(c)).digest('hex');state.conversations[0].messages.find(row=>row.id==='cancel-user-'+c.id).content=c.content;},state=>{const rows=state.conversations[0].messages,index=rows.findIndex(row=>row.id==='cancel-user-phone-cancel');delete rows[index-1].coreConfirmationIds;}]){
  const forged=structuredClone(backup),state=JSON.parse(forged.stateJson);change(state);Object.values(state.operations).sort((a,b)=>b.receipt.revision-a.receipt.revision)[0].stateDigest=businessStateDigest(state);forged.stateJson=JSON.stringify(state);forged.stateSha256=createHash('sha256').update(forged.stateJson).digest('hex');const{payloadSha256,...payload}=forged;forged.payloadSha256=historyDigest(payload);assert.throws(()=>verifyCoreFictionalBackup(forged,host.core),/取消确认/u);
 }
 assert.throws(()=>verifyCoreFictionalBackup(backup,{...host.core,confirmationUtilities:{}}),/取消确认缺少原请求/u);
});
