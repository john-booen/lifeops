import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,readFile,writeFile,readdir,rm,symlink,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {fileURLToPath} from 'node:url';
import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';import{historyDigest}from'./history.mjs';const core=canonicalCoreFixture();

import {startFictionalServer} from './server.mjs';
import {prepareFictionalLab} from './obsidian-lab/prepare-lab.mjs';

async function fixture(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-backup-'))),folder=join(root,'source');
  const store=await core.open(folder);t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});return {root,folder,store};
}
async function richState(store){
  const capture={id:'original',client:'phone',type:'capture',content:'虚构备份原话：蓝纸索引。'},first=await store.submit(capture);
  await store.submit({id:'chat',client:'mac-b',type:'chat',conversationId:first.conversationId,content:'接着保留同一段会话。'});
  const task=await store.submit({id:'task',client:'mac-b',type:'createTask',captureId:first.captureId,title:'虚构蓝纸',date:'2026-11-23',endDate:'2026-12-02',scheduleMode:'window'});
  const proposal=await store.submit({id:'proposal',client:'phone',type:'proposeTaskEdit',taskId:task.taskId,expectedVersion:1,patch:{title:'虚构蓝纸目录'}});
  const confirm={id:'confirm',client:'phone',type:'confirm',confirmationId:proposal.confirmationId},saved=await store.submit(confirm);
  const pending=await store.submit({id:'pending',client:'mac-a',type:'proposeTaskEdit',taskId:task.taskId,expectedVersion:2,patch:{title:'虚构待确认目录'}});
  await store.submit({id:'note',client:'mac-a',type:'putNote',path:'虚构目录/蓝纸.md',content:'  虚构笔记\n',expectedVersion:0});
  await store.submit({id:'note-current',client:'mac-b',type:'putNote',path:'虚构目录/蓝纸.md',content:'  虚构当前笔记\n',expectedVersion:1});
  const conflict={id:'note-other',client:'phone',type:'putNote',path:'虚构目录/蓝纸.md',content:'  虚构竞争原话\n',expectedVersion:1};await store.submit(conflict);
  return {capture,confirm,saved,pending,conflict};
}
function repack(backup,change){const state=JSON.parse(backup.stateJson);change(state);const stateJson=JSON.stringify(state);const value={...backup,stateJson,stateSha256:createHash('sha256').update(stateJson).digest('hex'),revision:state.revision};delete value.payloadSha256;return{...value,payloadSha256:historyDigest(value)};}

test('independent backup restores every record and exact replay receipts after the source is removed',async t=>{
  const {root,folder,store}=await fixture(t),commands=await richState(store),original=store.snapshot(),backup=await core.backup(store),path=join(root,'independent.json');
  const written=await core.write(path,backup);assert(written.verified);assert.equal((await stat(path)).mode&0o777,0o600);
  await store.close();await rm(folder,{recursive:true});const saved=JSON.parse(await readFile(path,'utf8')),destination=join(root,'restored');
  const receipt=await core.restore(destination,saved);assert.equal(receipt.operations,9);
  const restored=await core.open(destination);try{
    assert.deepEqual(restored.snapshot(),original);const before=restored.snapshot().revision;
    assert.deepEqual(await restored.submit(commands.confirm),{...commands.saved,replayed:true});await restored.submit(commands.capture);await restored.submit(commands.conflict);
    assert.equal(restored.snapshot().revision,before);assert.equal(restored.snapshot().tasks[0].version,2);assert.equal(restored.snapshot().noteConflicts.length,1);
  }finally{await restored.close();}
});
test('a pending confirmation stays pending and can be confirmed exactly once after restoring to an empty directory',async t=>{
  const {root,store}=await fixture(t),{pending}=await richState(store),destination=join(root,'empty');await mkdir(destination);
  await core.restore(destination,await core.backup(store));const restored=await core.open(destination);
  try{assert.equal(restored.snapshot().tasks[0].title,'虚构蓝纸目录');const command={id:'after-restore',client:'mac-a',type:'confirm',confirmationId:pending.confirmationId},saved=await restored.submit(command);assert.equal(saved.taskVersion,3);await restored.submit(command);assert.equal(restored.snapshot().tasks[0].version,3);assert.equal(store.snapshot().tasks[0].version,2);}finally{await restored.close();}
});
test('a backup queued after a command includes that complete committed prefix',async t=>{
 const {root,store}=await fixture(t),pending=store.submit({id:'later',client:'phone',type:'capture',content:'虚构尚在保存'}),taking=core.backup(store);assert.equal(store.snapshot().revision,0);
 await pending;const backup=await taking;assert.equal(backup.revision,1);assert.equal(store.snapshot().revision,1);
 await core.restore(join(root,'checkpoint'),backup);const restored=await core.open(join(root,'checkpoint'));try{assert.equal(restored.snapshot().revision,1);assert.equal(restored.snapshot().captures.length,1);assert.equal(restored.snapshot().captures[0].content,'虚构尚在保存');}finally{await restored.close();}
});
test('corruption and a readable mirror without operations are refused before changing an empty target',async t=>{
  const {root,store}=await fixture(t);await richState(store);const backup=await core.backup(store),destination=join(root,'untouched');await mkdir(destination);
  for(const bad of [{...backup,stateJson:backup.stateJson+' '},{...backup,format:'other-format'},repack(backup,state=>{delete state.operations;}),repack(backup,state=>{state.tasks[0].version++;}),repack(backup,state=>{state.conversations[0].messages[0].content='丢失了原话';})]){
    assert.throws(()=>core.verify(bad,store));await assert.rejects(core.restore(destination,bad));assert.deepEqual(await readdir(destination),[]);
  }
  assert(!(await readdir(root)).some(name=>name.startsWith('.lifeops-restore-')||name.startsWith('.lifeops-core-restore-')));
});
test('nonempty, file and symlink restore targets retain their original bytes',async t=>{
  const {root,store}=await fixture(t),backup=await core.backup(store),folder=join(root,'personal'),file=join(root,'personal-file'),alias=join(root,'alias');await mkdir(folder);await writeFile(join(folder,'keep.md'),'keep');await writeFile(file,'file');await symlink(folder,alias);
  for(const target of [folder,file,alias])await assert.rejects(core.restore(target,backup),/独立目录/);
  assert.equal(await readFile(join(folder,'keep.md'),'utf8'),'keep');assert.equal(await readFile(file,'utf8'),'file');
});
test('a backup never replaces an existing file or follows its symlink destination',async t=>{
  const {root,store}=await fixture(t),backup=await core.backup(store),file=join(root,'existing.json'),alias=join(root,'alias.json');await writeFile(file,'keep');await symlink(file,alias);
  await assert.rejects(core.write(file,backup),{code:'EEXIST'});await assert.rejects(core.write(alias,backup),{code:'EEXIST'});assert.equal(await readFile(file,'utf8'),'keep');assert(!(await readdir(root)).some(name=>name.startsWith('.lifeops-backup-')));
});
test('backup publication freezes its verified input before asynchronous work',async t=>{
  const {root,store}=await fixture(t);await richState(store);const backup=await core.backup(store),original=structuredClone(backup),output=join(root,'frozen.json');
  const writing=core.write(output,backup);backup.stateJson='caller changed the input';backup.coreVault.files.length=0;
  assert.equal((await writing).verified,true);const saved=JSON.parse(await readFile(output,'utf8'));assert.deepEqual(saved,original);assert.deepEqual(core.verify(saved,store).state,store.snapshot());
});
test('the HTTP backup is a read-only full checkpoint, with foreign origins still refused',async t=>{
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-backup-http-'))),service=await startFictionalServer({...core.options(),accessMode:'fixture-open',folder});t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});
  await richState(service.store);const before=service.store.snapshot(),response=await fetch(service.origin+'/api/backup'),backup=await response.json();
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert(response.headers.get('content-disposition').includes('attachment'));assert.deepEqual(core.verify(backup,service.store).state,before);assert.deepEqual(service.store.snapshot(),before);
  assert.equal((await fetch(service.origin+'/api/backup',{headers:{Origin:'https://fiction.invalid'}})).status,403);
});
test('the CLI refuses missing fictional scope, mixed arguments and non-loopback origins before creating files',async t=>{
  const {root}=await fixture(t),target=join(root,'must-not-exist.json'),cli=fileURLToPath(new URL('./backup-cli.mjs',import.meta.url)),run=promisify(execFile);
  const bundle=['--core-bundle',core.options().coreRuntime.bundleDirectory];
  for(const args of [['create','--origin','http://127.0.0.1:1','--output',target],['create','--fictional',...bundle,'--origin','https://example.invalid','--output',target],['create','--fictional',...bundle,'--origin','http://127.0.0.1:1','--backup',target],['restore','--fictional',...bundle,'--backup',target]])await assert.rejects(run(process.execPath,[cli,...args],{timeout:5000}));
  await assert.rejects(readFile(target),{code:'ENOENT'});
});
test('the CLI restores an independent canonical checkpoint without the original service',async t=>{
  const {root,folder,store}=await fixture(t),{pending}=await richState(store),original=store.snapshot(),backup=join(root,'complete.json'),target=join(root,'restored-cli');
  await core.write(backup,await core.backup(store));await store.close();await rm(folder,{recursive:true});
  const cli=fileURLToPath(new URL('./backup-cli.mjs',import.meta.url)),run=promisify(execFile),result=await run(process.execPath,[cli,'restore','--fictional','--core-bundle',core.options().coreRuntime.bundleDirectory,'--backup',backup,'--folder',target],{timeout:10000});
  const receipt=JSON.parse(result.stdout);assert.equal(receipt.verified,true);assert.equal(receipt.operations,Object.keys(original.operations).length);
  const restored=await core.open(target);try{assert.deepEqual(restored.snapshot(),original);const confirm={id:'cli-confirm',client:'phone',type:'confirm',confirmationId:pending.confirmationId};await restored.submit(confirm);const settled=restored.snapshot();assert.equal(settled.tasks[0].version,3);assert.equal((await restored.submit(confirm)).replayed,true);assert.deepEqual(restored.snapshot(),settled);}finally{await restored.close();}
});
test('the CLI backs up a protected service through marked plugin settings without exporting credentials',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-backup-access-'))),service=await startFictionalServer({...core.options(),folder:join(root,'service')});t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  const owner=await service.access.createOwner({client:'mac-a',label:'虚构备份管理入口'}),vault=join(root,'lab');await prepareFictionalLab({folder:vault,origin:service.origin,client:'mac-a',deviceToken:owner.token});
  await service.store.submit({id:'backup-access',client:'mac-a',type:'capture',content:'虚构受保护备份原话'});
  const cli=fileURLToPath(new URL('./backup-cli.mjs',import.meta.url)),run=promisify(execFile),output=join(root,'independent.json'),settings=join(vault,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json'),args=['create','--fictional','--core-bundle',core.options().coreRuntime.bundleDirectory,'--origin',service.origin,'--output',output];
  await assert.rejects(run(process.execPath,[cli,...args],{timeout:5000}),error=>!error.stdout.includes(owner.token)&&!error.stderr.includes(owner.token));await assert.rejects(readFile(output),{code:'ENOENT'});
  const result=await run(process.execPath,[cli,...args,'--settings',settings],{timeout:5000}),bytes=await readFile(output,'utf8');assert(!result.stdout.includes(owner.token)&&!result.stderr.includes(owner.token)&&!bytes.includes(owner.token));assert.equal(core.verify(JSON.parse(bytes),service.store).state.captures[0].content,'虚构受保护备份原话');
  await service.access.revoke(service.access.authenticate(owner.token),owner.device.id);await assert.rejects(run(process.execPath,[cli,...args.slice(0,-1),join(root,'after-revoke.json'),'--settings',settings],{timeout:5000}));await assert.rejects(readFile(join(root,'after-revoke.json')),{code:'ENOENT'});
});
test('the backup CLI refuses wrong origins and linked settings without writing a backup or exposing credentials',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-backup-settings-'))),service=await startFictionalServer({...core.options(),folder:join(root,'service')});t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  const owner=await service.access.createOwner({client:'mac-b',label:'虚构备份端'}),vault=join(root,'lab');await prepareFictionalLab({folder:vault,origin:service.origin,client:'mac-b',deviceToken:owner.token});
  const settings=join(vault,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json'),original=await readFile(settings),cli=fileURLToPath(new URL('./backup-cli.mjs',import.meta.url)),output=join(root,'must-not-exist.json'),run=promisify(execFile),args=['create','--fictional','--core-bundle',core.options().coreRuntime.bundleDirectory,'--origin',service.origin,'--output',output,'--settings',settings];
  await writeFile(settings,JSON.stringify({origin:'http://127.0.0.1:1',client:'mac-b',deviceToken:owner.token}));await assert.rejects(run(process.execPath,[cli,...args],{timeout:5000}),error=>!error.stderr.includes(owner.token));
  const outside=join(root,'outside.json');await writeFile(outside,original);await rm(settings);await symlink(outside,settings);await assert.rejects(run(process.execPath,[cli,...args],{timeout:5000}),error=>!error.stderr.includes(owner.token));assert((await readFile(outside)).equals(original));await assert.rejects(readFile(output),{code:'ENOENT'});
});
