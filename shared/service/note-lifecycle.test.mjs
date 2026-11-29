import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';import {createHash} from 'node:crypto';
import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';import{historicalSharedFixture}from'./helpers/historical-shared.mjs';import{CORE_BACKUP_FORMAT}from'./core-runtime/backup.mjs';import{historyDigest}from'./history.mjs';const core=canonicalCoreFixture();import {sharedNotesSnapshot,noteDigest} from './notes.mjs';

import {saveFictionalMirror,LAB_MARKER} from './obsidian-lab/mirror.mjs';import {startFictionalServer} from './server.mjs';
const original='  虚构蓝纸\n\n- 保留完整原文\n',path='虚构目录/Blue.md';
const put=(id,content=original,expectedVersion=0,notePath=path)=>({id,client:'mac-a',type:'putNote',path:notePath,content,expectedVersion});
const change=(id,type,note,patch={})=>({id,client:'phone',type,path:note.path,expectedVersion:note.version,expectedSha256:note.sha256,...patch});
async function fixture(t){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-note-lifecycle-'))),folder=join(root,'service'),store=await core.open(folder),cleanup=[];t.after(async()=>{for(const fn of cleanup)await fn();await store.close();await rm(root,{recursive:true,force:true});});return {root,folder,store,cleanup};}
test('rename keeps the exact original and stable identity, then another client can edit the new path',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));const before=store.snapshot().notes[0];
 const receipt=await store.submit(change('rename','renameNote',before,{toPath:'归档/Green.md'}));const after=store.snapshot().notes[0];
 assert.equal(after.id,before.id);assert.equal(after.content,original);assert.equal(after.version,2);assert.deepEqual(after.pathHistory,[path,'归档/Green.md']);assert.equal(receipt.previousPath,path);
 await store.submit(put('edit','虚构新原文',2,after.path));assert.equal(store.snapshot().notes[0].content,'虚构新原文');assert.equal(store.snapshot().notes[0].id,before.id);await core.backup(store);
});
test('an offline edit to the former name cannot recreate or overwrite a renamed note',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));await store.submit(change('rename','renameNote',store.snapshot().notes[0],{toPath:'新名.md'}));
 for(const [id,version]of [['old-read',1],['guessed-current',2],['new-file',0]]){const receipt=await store.submit(put(id,'虚构离线原话',version));assert.equal(receipt.status,'conflict');}
 const state=store.snapshot();assert.equal(state.notes.length,1);assert.equal(state.notes[0].path,'新名.md');assert.equal(state.notes[0].content,original);assert(state.noteConflicts.every(row=>row.reason==='renamed'&&row.content==='虚构离线原话'));await core.backup(store);
});
test('delete keeps a recoverable original and rejects old and new offline writes until explicit restore',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));await store.submit(change('delete','deleteNote',store.snapshot().notes[0]));
 const snapshot=sharedNotesSnapshot(store.snapshot());assert.equal(snapshot.notes.length,0);assert.equal(snapshot.deletedNotes[0].content,original);
 for(const [id,version]of [['old',1],['guessed',2],['new',0]])assert.equal((await store.submit(put(id,'虚构离线稿',version))).status,'conflict');
 assert.equal(store.snapshot().notes[0].version,2);assert(store.snapshot().notes[0].deletedAt);
 const restored=await store.submit(change('restore','restoreNote',store.snapshot().notes[0]));assert.equal(restored.noteVersion,3);assert.equal(restored.deleted,false);assert.equal(sharedNotesSnapshot(store.snapshot()).notes[0].content,original);await core.backup(store);
});
test('changed content or a stale proof cannot delete, rename or restore a newer note',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));const stale=store.snapshot().notes[0];await store.submit(put('edit','虚构已更新',1));const before=store.snapshot();
 for(const type of ['renameNote','deleteNote','restoreNote'])await assert.rejects(store.submit(change(type,type,stale,{toPath:'别名.md'})),error=>error.status===409);
 await assert.rejects(store.submit(change('wrong-hash','deleteNote',before.notes[0],{expectedSha256:noteDigest('虚构错误正文')})),error=>error.status===409);assert.deepEqual(store.snapshot(),before);
});
test('rename never overwrites an occupied or historical filename, including a deleted record',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));await store.submit(put('second','虚构另一份',0,'Other.md'));
 await store.submit(change('delete','deleteNote',store.snapshot().notes[1]));const before=store.snapshot();
 for(const [index,toPath]of ['Other.md','other.MD','Other.md/child.md'].entries())await assert.rejects(store.submit(change('try-'+index,'renameNote',before.notes[0],{toPath})),error=>error.status===409);
 assert.deepEqual(store.snapshot(),before);await store.submit(change('move','renameNote',before.notes[0],{toPath:'New.md'}));await assert.rejects(store.submit(change('move-back','renameNote',store.snapshot().notes[0],{toPath:path})),error=>error.status===409);await core.backup(store);
});
test('case-only rename is explicit, versioned and portable without creating two records',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));await store.submit(change('case','renameNote',store.snapshot().notes[0],{toPath:'虚构目录/blue.MD'}));
 assert.equal(store.snapshot().notes.length,1);assert.equal(store.snapshot().notes[0].path,'虚构目录/blue.MD');await core.backup(store);
});
test('content edits and rename submitted concurrently keep a single serial winner',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));const before=store.snapshot().notes[0];
 const result=await Promise.allSettled([store.submit(put('edit','虚构先保存',1)),store.submit(change('rename','renameNote',before,{toPath:'Moved.md'}))]);assert.equal(result[0].status,'fulfilled');assert.equal(result[1].status,'rejected');assert.equal(store.snapshot().notes[0].content,'虚构先保存');assert.equal(store.snapshot().notes[0].path,path);await core.backup(store);
});
test('unsafe lifecycle paths and missing read proofs leave all data untouched',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));const note=store.snapshot().notes[0],before=store.snapshot();
 for(const toPath of ['../private.md','.obsidian/keys.md','/absolute.md','x\\escape.md',path+'/child.md'])await assert.rejects(store.submit(change('bad-'+Buffer.from(toPath).toString('hex').slice(0,55),'renameNote',note,{toPath})));
 await assert.rejects(store.submit(change('missing','deleteNote',note,{expectedSha256:undefined})));assert.deepEqual(store.snapshot(),before);
});
test('pinned legacy note and v1 backup retain historical receipt upgrades while the current core refuses the old writable directory',async t=>{
 const legacy=await historicalSharedFixture('e28ce3c'),services=[],folder=join(legacy.folder,'note-service');t.after(async()=>{for(const service of services)await service.close();await legacy.close();});
 const initial=await legacy.server.startFictionalServer({folder});services.push(initial);await initial.store.submit(put('first'));await initial.close();
 const generation=(await readFile(join(folder,'CURRENT'),'utf8')).trim(),file=join(folder,generation,'State.json'),old=JSON.parse(await readFile(file,'utf8'));
 delete old.notes[0].id;delete old.notes[0].pathHistory;delete old.operations.first.receipt.noteId;delete old.operations.first.receipt.noteAction;delete old.operations.first.stateDigest;await writeFile(file,JSON.stringify(old));await rm(join(folder,'LINEAGE.json'));
 const reopened=await legacy.server.startFictionalServer({folder});services.push(reopened);const current=legacy.backup.makeFictionalBackup(reopened.store);assert.equal(current.format,'lifeops-fictional-service-backup-v3');const {lineage,lineageSha256,...oldBackup}=current;oldBackup.format='lifeops-fictional-service-backup-v1';legacy.backup.verifyFictionalBackup(oldBackup);
 await reopened.store.submit(change('rename','renameNote',reopened.store.snapshot().notes[0],{toPath:'旧数据接续.md'}));assert(reopened.store.snapshot().notes[0].id.startsWith('note-legacy-'));legacy.backup.validateBackupState(reopened.store.snapshot());assert.equal(legacy.backup.makeFictionalBackup(reopened.store).format,'lifeops-fictional-service-backup-v3');
 await reopened.close();const pointer=await readFile(join(folder,'CURRENT'));await assert.rejects(core.open(folder),/对应的日用核心服务/);assert((await readFile(join(folder,'CURRENT'))).equals(pointer));
});
test('full backup restores tombstones, renamed identity, pending originals and exact retry receipts',async t=>{
 const {store,root}=await fixture(t);await store.submit(put('first'));const rename=change('rename','renameNote',store.snapshot().notes[0],{toPath:'Moved.md'}),renameReceipt=await store.submit(rename);await store.submit(put('old-offline','虚构待核对',1));
 const deletion=change('delete','deleteNote',store.snapshot().notes[0]),deleteReceipt=await store.submit(deletion),backup=await core.backup(store);core.verify(backup,store);assert.equal(backup.format,CORE_BACKUP_FORMAT);
 assert.throws(()=>core.verify({...backup,format:'lifeops-fictional-service-backup-v1'},store),/不支持/);
 const target=join(root,'restored');await core.restore(target,backup);const restored=await core.open(target);try{assert.deepEqual(restored.snapshot(),store.snapshot());assert.deepEqual(await restored.submit(rename),{...renameReceipt,replayed:true});assert.deepEqual(await restored.submit(deletion),{...deleteReceipt,replayed:true});assert.equal(restored.snapshot().revision,4);await restored.submit(change('restore','restoreNote',restored.snapshot().notes[0]));assert.equal(sharedNotesSnapshot(restored.snapshot()).notes[0].content,original);}finally{await restored.close();}
});
test('a checksum-correct backup cannot omit rename history or forge an undeleted final state',async t=>{
 const {store}=await fixture(t);await store.submit(put('first'));await store.submit(change('rename','renameNote',store.snapshot().notes[0],{toPath:'Moved.md'}));await store.submit(change('delete','deleteNote',store.snapshot().notes[0]));const backup=await core.backup(store);
 for(const tamper of [state=>{state.notes[0].pathHistory=['Moved.md'];},state=>{delete state.notes[0].deletedAt;},state=>{state.operations.rename.receipt.previousPath='Forged.md';},state=>{state.operations.delete.receipt.noteVersion=2;}]){
  const state=JSON.parse(backup.stateJson);tamper(state);const stateJson=JSON.stringify(state,null,2)+'\n',stateSha256=createHash('sha256').update(stateJson).digest('hex');const value={...backup,stateJson,stateSha256};delete value.payloadSha256;assert.throws(()=>core.verify({...value,payloadSha256:historyDigest(value)},store));
 }
});
test('readable mirrors separate deleted originals from live filenames and retain all prior generations',async t=>{
 const {store,root}=await fixture(t);await store.submit(put('first'));const vault=join(root,'vault');await mkdir(vault);await writeFile(join(vault,'FICTIONAL_LAB_ONLY'),LAB_MARKER);const first=await saveFictionalMirror(vault,store.exportBundle());
 await store.submit(change('delete','deleteNote',store.snapshot().notes[0]));const next=await saveFictionalMirror(vault,store.exportBundle()),note=store.snapshot().notes[0];assert(!next.files.includes('Notes/'+path));assert(next.files.includes('DeletedNotes/'+note.id+'.md'));assert.equal(await readFile(join(vault,'LifeOps虚构共享镜像',next.generation,'DeletedNotes',note.id+'.md'),'utf8'),original);assert.equal(await readFile(join(vault,'LifeOps虚构共享镜像',first.generation,'Notes',path),'utf8'),original);
});
test('HTTP lifecycle receipts and notes endpoint distinguish deletion from data loss',async t=>{
 const {store,folder,cleanup}=await fixture(t);await store.close();const service=await startFictionalServer({...core.options(),accessMode:'fixture-open',folder});cleanup.push(()=>service.close());const send=async command=>{const response=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});return {status:response.status,body:await response.json()};};
 await send(put('first'));const before=(await(await fetch(service.origin+'/api/notes')).json()).notes[0];const saved=await send(change('delete','deleteNote',before));assert.equal(saved.status,200);assert(saved.body.receipt.persisted&&saved.body.receipt.originalPreserved);const view=await(await fetch(service.origin+'/api/notes')).json();assert.deepEqual(view.notes,[]);assert.equal(view.deletedNotes[0].content,original);assert.equal(view.noteLifecycleVersion,1);
 const stale=await send(change('stale','renameNote',before,{toPath:'Stale.md'}));assert.equal(stale.status,409);assert.equal(service.store.snapshot().revision,2);
});
test('repeated case-only renames preserve the chronological name history and remain fully restorable',async t=>{
 const {store,root}=await fixture(t);await store.submit(put('first'));await store.submit(change('lower','renameNote',store.snapshot().notes[0],{toPath:'虚构目录/blue.MD'}));await store.submit(change('upper-again','renameNote',store.snapshot().notes[0],{toPath:path}));assert.deepEqual(store.snapshot().notes[0].pathHistory,[path,'虚构目录/blue.MD',path]);const backup=await core.backup(store),target=join(root,'case-restored');await core.restore(target,backup);const reopened=await core.open(target);try{assert.deepEqual(reopened.snapshot(),store.snapshot());}finally{await reopened.close();}
});
