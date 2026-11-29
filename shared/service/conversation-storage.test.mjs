import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,readdir,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {readConversationGeneration,prepareConversationStorage,writeConversationFiles,retireConversationFiles} from './conversation-storage.mjs';

async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-conversation-storage-')));let store=await core.open(root);t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});return{root,get store(){return store;},async reopen(){await store.close();store=await core.open(root);}};}
const capture=(id,content)=>({id,client:'phone',type:'capture',content});
const chat=(id,conversationId,content)=>({id,client:'mac-b',type:'chat',conversationId,content});

test('new chat stores only its conversation version and exports the complete original conversation on demand',async t=>{
  const f=await fixture(t),a=await f.store.submit(capture('first','虚构第一条原话')),b=await f.store.submit(capture('second','虚构第二条原话'));
  const before=JSON.parse(await readFile(join(f.store.exportDirectory,'State.json'),'utf8')),unchanged=before.conversationStorage.files.find(row=>row.id===b.conversationId),unchangedPath=join(f.root,'Conversations',unchanged.file),metadata=await stat(unchangedPath),original=await readFile(unchangedPath);
  await f.store.submit(chat('first-followup',a.conversationId,'虚构长段续问，原话只保存在本会话文件。'));
  const raw=await readFile(join(f.store.exportDirectory,'State.json'),'utf8'),stored=JSON.parse(raw);assert.equal(stored.conversations,undefined);assert(!raw.includes('虚构长段续问'));assert.deepEqual(await readFile(unchangedPath),original);assert.equal((await stat(unchangedPath)).mtimeMs,metadata.mtimeMs);assert.equal((await stat(unchangedPath)).ino,metadata.ino);
  assert.deepEqual((await readConversationGeneration(f.root,f.store.exportDirectory.split('/').at(-1))).state,f.store.snapshot());
  const exported=f.store.exportBundle();assert(exported.files['Conversations.md'].includes('虚构长段续问'));assert(exported.files['Conversations.md'].includes('虚构第二条原话'));await assert.rejects(stat(join(f.store.exportDirectory,'Conversations.md')),{code:'ENOENT'});
});

test('reopen preserves all original messages, historical receipts and replay while retaining only the two committed conversation versions',async t=>{
  const f=await fixture(t),command=capture('replay-original','虚构原始灵感'),first=await f.store.submit(command);for(let i=0;i<8;i++)await f.store.submit(chat('follow-'+i,first.conversationId,'虚构续问'+i));
  const before=f.store.snapshot(),history=f.store.historyAt(1);assert.equal((await readdir(join(f.root,'Conversations'))).length,2);await f.reopen();assert.deepEqual(f.store.snapshot(),before);assert.deepEqual(f.store.historyAt(1),history);assert((await f.store.submit(command)).replayed);assert.deepEqual(f.store.snapshot(),before);
  await f.store.submit(chat('after-reopen',first.conversationId,'虚构重开之后'));assert.equal((await readdir(join(f.root,'Conversations'))).length,2);assert.equal(f.store.snapshot().conversations[0].messages.length,19);
});

test('an unpublished conversation file is never promoted during restart, and foreign or newer evidence is not retired',async t=>{
  const f=await fixture(t),first=await f.store.submit(capture('unpublished','虚构已提交原话')),before=f.store.snapshot(),pending=structuredClone(before);pending.conversations[0].messages.push({id:'unpublished-original',role:'user',content:'虚构尚未提交原话',client:'phone'});
  const prepared=prepareConversationStorage(pending);await writeConversationFiles(f.root,prepared);const future=prepared.files[0].file;await f.reopen();assert.deepEqual(f.store.snapshot(),before);
  assert.equal(await retireConversationFiles(f.root,[future],{state:before,keep:new Set()}),0);assert((await readFile(join(f.root,'Conversations',future),'utf8')).includes('虚构尚未提交原话'));
  await f.store.submit(chat('published-next',first.conversationId,'虚构真正下一条'));assert((await readFile(join(f.root,'Conversations',future),'utf8')).includes('虚构尚未提交原话'));
});

test('missing, changed or redirected original files fail before reopening the service and preserve all source bytes',async t=>{
  const f=await fixture(t);await f.store.submit(capture('protected','虚构保护原话'));const directory=f.store.exportDirectory,raw=await readFile(join(directory,'State.json'),'utf8'),manifest=JSON.parse(raw),row=manifest.conversationStorage.files[0],path=join(f.root,'Conversations',row.file),original=await readFile(path);await f.store.close();
  await writeFile(path,'虚构外来修改');await assert.rejects(core.open(f.root),/original bytes differ/);assert.equal(await readFile(path,'utf8'),'虚构外来修改');await writeFile(path,original);
  manifest.conversationStorage.files[0].file='../foreign.json';await writeFile(join(directory,'State.json'),JSON.stringify(manifest));await assert.rejects(core.open(f.root),/namespace/);assert.deepEqual(await readFile(path),original);await writeFile(join(directory,'State.json'),raw);
});

test('repeated engine metadata is stored once and rehydrates exact receipts; a differing original engine is retained',async t=>{
  const f=await fixture(t);await f.store.submit(capture('receipt-engine','虚构回执压缩原话'));const state=f.store.snapshot(),engine={kind:'lifeops-core',sourceCommit:'fictional-source',bundleSha256:'fictional-bundle'};state.executionEngine=engine;state.operations['receipt-engine'].receipt.coreEngine=structuredClone(engine);
  state.operations['different-source']={digest:'fictional-other',receipt:{coreEngine:{...engine,sourceCommit:'fictional-other-source'}},stateDigest:'fictional-other'};
  const prepared=prepareConversationStorage(state);assert.equal(prepared.stored.operations['receipt-engine'].receipt.coreEngine,undefined);assert.equal(prepared.stored.operations['receipt-engine'].receiptEngineReference,'executionEngine');assert.equal(prepared.stored.operations['different-source'].receipt.coreEngine.sourceCommit,'fictional-other-source');
  await writeConversationFiles(f.root,prepared);const directory=f.store.exportDirectory;await writeFile(join(directory,'State.json'),JSON.stringify(prepared.stored));assert.deepEqual((await readConversationGeneration(f.root,directory.split('/').at(-1))).state,state);
  prepared.stored.operations['receipt-engine'].receiptEngineReference='foreign';await writeFile(join(directory,'State.json'),JSON.stringify(prepared.stored));await assert.rejects(readConversationGeneration(f.root,directory.split('/').at(-1)),/engine reference/);
});
