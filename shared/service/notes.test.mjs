import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import {canonicalNotePath,sharedNotesSnapshot,noteDigest} from './notes.mjs';
import {startFictionalServer} from './server.mjs';

async function fixture(t){
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-notes-')));
  const store=await core.open(folder);t.after(async()=>{await store.close();await rm(folder,{recursive:true,force:true});});
  return {folder,store};
}
const put=(id,client,content,expectedVersion=0)=>({id,client,type:'putNote',path:'虚构目录/蓝纸.md',content,expectedVersion});
test('two Macs and the phone edit the same note version while preserving exact original bytes',async t=>{
  const {store}=await fixture(t),original='  虚构蓝纸目录\n\n- 编号\n';
  const first=await store.submit(put('mac-a-1','mac-a',original));assert.equal(first.noteVersion,1);
  assert.equal(sharedNotesSnapshot(store.snapshot()).notes[0].content,original);
  const second=await store.submit(put('phone-2','phone',original+'- 分组\n',1));assert.equal(second.noteVersion,2);
  const third=await store.submit(put('mac-b-3','mac-b','',2));assert.equal(third.noteVersion,3);
  const state=sharedNotesSnapshot(store.snapshot());assert.equal(state.notes.length,1);assert.equal(state.notes[0].content,'');assert.equal(state.notes[0].sha256,noteDigest(''));
});
test('overlapping offline edits retain the saved winner and the full competing original',async t=>{
  const {store}=await fixture(t);await store.submit(put('base','mac-a','虚构原版'));
  await store.submit(put('winner','mac-b','虚构B已保存版本',1));
  const conflict=await store.submit(put('offline-phone','phone','  虚构手机离线原话\n',1));assert.equal(conflict.status,'conflict');assert(conflict.persisted&&conflict.originalPreserved);
  const before=store.snapshot().revision,replayed=await store.submit(put('offline-phone','phone','  虚构手机离线原话\n',1));assert(replayed.replayed);assert.equal(store.snapshot().revision,before);
  const state=sharedNotesSnapshot(store.snapshot());assert.equal(state.notes[0].content,'虚构B已保存版本');assert.equal(state.notes[0].version,2);assert.equal(state.conflicts.length,1);assert.equal(state.conflicts[0].content,'  虚构手机离线原话\n');
});
test('simultaneous new files at the same path produce one note and one recoverable conflict',async t=>{
  const {store}=await fixture(t);const results=await Promise.all([store.submit(put('new-a','mac-a','虚构甲')),store.submit(put('new-b','mac-b','虚构乙'))]);
  assert.deepEqual(results.map(r=>r.status),['saved','conflict']);const state=sharedNotesSnapshot(store.snapshot());assert.equal(state.notes[0].content,'虚构甲');assert.equal(state.conflicts[0].content,'虚构乙');
});
test('case-only filename differences use one portable note identity and preserve the competing content',async t=>{
  const {store}=await fixture(t);await store.submit({...put('case-a','mac-a','虚构当前'),path:'虚构目录/Blue.md'});
  const conflict=await store.submit({...put('case-b','mac-b','虚构另一份'),path:'虚构目录/blue.MD'});assert.equal(conflict.status,'conflict');assert.equal(conflict.notePath,'虚构目录/Blue.md');assert.equal(store.snapshot().notes.length,1);
  await store.submit({...put('case-edit','phone','虚构续接',1),path:'虚构目录/BLUE.md'});assert.equal(store.snapshot().notes[0].path,'虚构目录/Blue.md');assert.equal(store.snapshot().notes[0].content,'虚构续接');
});
test('service restart restores note versions, both originals and exact retry receipts',async t=>{
  const {store,folder}=await fixture(t);await store.submit(put('first','mac-a','虚构一'));await store.submit(put('second','mac-b','虚构二',1));const command=put('conflict','phone','虚构待核对',1),receipt=await store.submit(command);await store.close();
  const reopened=await core.open(folder);try{assert.equal(reopened.snapshot().notes[0].version,2);assert.equal(reopened.snapshot().noteConflicts[0].content,'虚构待核对');assert.deepEqual(await reopened.submit(command),{...receipt,replayed:true});}finally{await reopened.close();}
});
test('unsafe paths, oversized text and missing base versions leave the shared note state untouched',async t=>{
  const {store}=await fixture(t);let index=0;for(const path of ['../private.md','/absolute.md','.obsidian/keys.md','a/../../b.md','notes\\escape.md','fact.json']){
    assert.throws(()=>canonicalNotePath(path));await assert.rejects(store.submit({...put('bad-'+index++,'phone','虚构'),path}));
  }
  await assert.rejects(store.submit({...put('large','phone','汉'.repeat(6000))}),/16KB/);
  await assert.rejects(store.submit({...put('missing','phone','虚构'),expectedVersion:undefined}),/版本/);
  assert.equal(store.snapshot().revision,0);assert.deepEqual(sharedNotesSnapshot(store.snapshot()).notes,[]);
});
test('HTTP acknowledges a stored conflict distinctly from a successfully updated note',async t=>{
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-notes-http-'))),service=await startFictionalServer({...core.options(),accessMode:'fixture-open',folder});t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});
  const send=async command=>{const response=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});assert.equal(response.status,200);return response.json();};
  await send(put('http-first','mac-a','虚构当前'));const result=await send(put('http-other','phone','虚构冲突'));
  assert.equal(result.receipt.status,'conflict');const snapshot=await(await fetch(service.origin+'/api/notes')).json();assert.equal(snapshot.notes[0].content,'虚构当前');assert.equal(snapshot.conflicts[0].content,'虚构冲突');assert(snapshot.fixtureOnly);assert.equal(snapshot.operations,undefined);
});
