import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,realpath,readFile,writeFile,readdir,rm,symlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,dirname} from 'node:path';
import {FictionalNotesFileClient} from './file-client.mjs';import {startFictionalServer} from './server.mjs';import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();import {LAB_MARKER} from './obsidian-lab/mirror.mjs';
import {noteDigest} from './notes.mjs';
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function setup(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-file-client-'))),service=await startFictionalServer({...core.options(),accessMode:'fixture-open',folder:join(root,'service')}),clients=[];
  t.after(async()=>{for(const c of clients)await c.close();await service.close();await rm(root,{recursive:true,force:true});});
  async function open(client,hooks={}){
    const vault=join(root,client);await mkdir(vault,{recursive:true});await writeFile(join(vault,'FICTIONAL_LAB_ONLY'),LAB_MARKER);
    const transport={snapshot:async()=>{if(hooks.offline)throw Error('fictional offline');if(hooks.snapshot)return hooks.snapshot();return (await fetch(service.origin+'/api/notes')).json();},send:async command=>{if(hooks.offline)throw Error('fictional offline');if(hooks.send)return hooks.send(command);const response=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});assert.equal(response.status,200);const result=await response.json();if(hooks.afterSend)await hooks.afterSend(command,result);return result;}};
    const instance=await FictionalNotesFileClient.open({vault,client,transport,processLocal:async(relative,transform)=>{
      const path=join(vault,'共享笔记',relative);if(hooks.beforeProcess)await hooks.beforeProcess(path);
      if(hooks.unindexed)return false;
      let current=await readFile(path,'utf8'),next=transform(current);
      if(hooks.secondProcessContent){current=hooks.secondProcessContent;hooks.secondProcessContent=null;await writeFile(path,current);next=transform(current);}
      if(next!==current)await writeFile(path,next);return true;
    }});clients.push(instance);return instance;
  }
  const put=async(id,content,version=0)=>service.store.submit({id,client:'phone',type:'putNote',path:'虚构目录/蓝纸.md',content,expectedVersion:version});
  return {root,service,open,put};
}
async function local(client,content,path='虚构目录/蓝纸.md'){const full=join(client.editable,path);await mkdir(dirname(full),{recursive:true});await writeFile(full,content);}
const body=client=>readFile(join(client.editable,'虚构目录/蓝纸.md'),'utf8');

test('offline local edits survive restart and two Mac working copies receive the latest shared note',async t=>{
  const s=await setup(t),hooks={offline:true};let a=await s.open('mac-a',hooks);await local(a,'  虚构手写原文\n');
  await assert.rejects(a.sync(),/offline/);const id=a.snapshot().pending[0].command.id;await a.close();hooks.offline=false;a=await s.open('mac-a',hooks);assert.equal(a.snapshot().pending[0].command.id,id);await a.sync();assert.equal(s.service.store.snapshot().notes[0].version,1);
  const b=await s.open('mac-b');await b.sync();assert.equal(await body(b),'  虚构手写原文\n');await local(b,'  虚构Mac B接续原文\n');await b.sync();await a.sync();assert.equal(await body(a),'  虚构Mac B接续原文\n');assert.equal(a.snapshot().pending.length,0);assert.equal(s.service.store.snapshot().notes[0].version,2);
});
test('lost save acknowledgments retry the same operation after reopening without creating another version',async t=>{
  const s=await setup(t);let lose=true;const hooks={afterSend:async()=>{if(lose){lose=false;throw Error('fictional lost acknowledgment');}}};let a=await s.open('mac-a',hooks);await local(a,'虚构回执丢失');await assert.rejects(a.sync(),/lost acknowledgment/);
  const id=a.snapshot().pending[0].command.id;assert(a.snapshot().pending[0].attempted);await a.close();a=await s.open('mac-a',hooks);await a.sync();assert.equal(a.snapshot().receipts[0].command.id,id);assert(a.snapshot().receipts[0].receipt.replayed);assert.equal(s.service.store.snapshot().notes[0].version,1);assert.equal(Object.keys(s.service.store.snapshot().operations).length,1);
});
test('a local edit immediately before Vault.process is preserved, queued and recorded as a conflict',async t=>{
  const s=await setup(t);await s.put('first','虚构共享一');const hooks={};const a=await s.open('mac-a',hooks);await a.sync();await s.put('second','虚构共享二',1);
  hooks.beforeProcess=async path=>{hooks.beforeProcess=null;await writeFile(path,'  虚构刚输入的新原话\n');};await a.sync();assert.equal(await body(a),'  虚构刚输入的新原话\n');assert.equal(a.snapshot().pending[0].command.expectedVersion,1);await a.sync();
  assert.equal(await body(a),'  虚构刚输入的新原话\n');assert.equal(s.service.store.snapshot().notes[0].content,'虚构共享二');assert.equal(s.service.store.snapshot().noteConflicts[0].content,'  虚构刚输入的新原话\n');assert.equal(Object.keys(a.snapshot().blocked).length,1);
});
test('editing while a save waits queues the newer original against the actual acknowledged version',async t=>{
  const s=await setup(t),entered=deferred(),release=deferred();let first=true;const a=await s.open('mac-a',{afterSend:async()=>{if(first){first=false;entered.resolve();await release.promise;}}});await local(a,'虚构先发原文');const sync=a.sync();await entered.promise;await local(a,'虚构发送中又改的原文');release.resolve();await sync;
  assert.equal(await body(a),'虚构发送中又改的原文');assert.equal(a.snapshot().pending[0].command.content,'虚构发送中又改的原文');assert.equal(a.snapshot().pending[0].command.expectedVersion,1);await a.sync();assert.equal(s.service.store.snapshot().notes[0].version,2);assert.equal(s.service.store.snapshot().notes[0].content,'虚构发送中又改的原文');
});
test('an identical already-shared original is adopted without an unnecessary write or conflict',async t=>{
  const s=await setup(t);await s.put('phone-first','  虚构同文\n');const a=await s.open('mac-a');await local(a,'  虚构同文\n');await a.sync();assert.equal(s.service.store.snapshot().revision,1);assert.equal(a.snapshot().pending.length,0);assert.equal(a.snapshot().receipts[0].adoptedCurrentVersion,1);
});
test('a locally removed file is not resurrected and an oversized original is not truncated',async t=>{
  const s=await setup(t);await s.put('phone-first','虚构保留共享版');const a=await s.open('mac-a');await a.sync();await rm(join(a.editable,'虚构目录/蓝纸.md'));const huge='汉'.repeat(6000);await local(a,huge,'虚构目录/大文件.md');await a.sync();await assert.rejects(body(a),{code:'ENOENT'});assert.equal(await readFile(join(a.editable,'虚构目录/大文件.md'),'utf8'),huge);assert.equal(Object.keys(a.snapshot().issues).length,2);assert.equal(s.service.store.snapshot().notes.length,1);
});
test('a rolled-back service version stops uploads before changing either side',async t=>{
  const s=await setup(t);await s.put('first','虚构一');const hooks={},a=await s.open('mac-a',hooks);await a.sync();await s.put('second','虚构二',1);await a.sync();await local(a,'虚构本机新输入');hooks.snapshot=async()=>({fixtureOnly:true,revision:0,notes:[]});await assert.rejects(a.sync(),/版本回退/);assert.equal(s.service.store.snapshot().notes[0].version,2);assert.equal(await body(a),'虚构本机新输入');assert.equal(a.snapshot().pending.length,1);
});
test('unloading during an in-flight save keeps its frozen request for a replay-safe restart',async t=>{
  const s=await setup(t),entered=deferred(),release=deferred();const hooks={afterSend:async()=>{entered.resolve();await release.promise;}};let a=await s.open('mac-a',hooks);await local(a,'虚构卸载时原话');const sync=a.sync();await entered.promise;const closing=a.close();release.resolve();await sync;await closing;assert.equal(a.snapshot().pending.length,1);
  a=await s.open('mac-a');await a.sync();assert(a.snapshot().receipts[0].receipt.replayed);assert.equal(s.service.store.snapshot().notes[0].version,1);
});
test('unmarked vaults, duplicate writers and symbolic links do not read or overwrite other files',async t=>{
  const s=await setup(t),a=await s.open('mac-a');await assert.rejects(s.open('mac-a'),/已有笔记同步/);
  const personal=join(s.root,'personal');await mkdir(personal);await writeFile(join(personal,'keep.md'),'keep');await assert.rejects(FictionalNotesFileClient.open({vault:personal,client:'mac-a'}));assert.deepEqual(await readdir(personal),['keep.md']);
  await symlink(join(personal,'keep.md'),join(a.editable,'outside.md'));await assert.rejects(a.sync(),/符号链接/);assert.equal(await readFile(join(personal,'keep.md'),'utf8'),'keep');assert.equal(s.service.store.snapshot().revision,0);
});
test('a symlink in the metadata parent is rejected before creating any directory outside the lab',async t=>{
  const s=await setup(t),vault=join(s.root,'linked-lab'),outside=join(s.root,'outside');await mkdir(vault);await mkdir(outside);await writeFile(join(vault,'FICTIONAL_LAB_ONLY'),LAB_MARKER);await symlink(outside,join(vault,'.obsidian'));
  await assert.rejects(FictionalNotesFileClient.open({vault,client:'mac-a',transport:{snapshot(){},send(){}},processLocal(){}}),/符号链接/);assert.deepEqual(await readdir(outside),[]);
});
async function conflicted(s,hooks={}){await s.put('base','虚构共享原版');const a=await s.open('mac-a',hooks);await a.sync();await local(a,'  虚构本机改稿\n');await s.put('remote','虚构另一端已改',1);await a.sync();assert.equal(Object.keys(a.snapshot().blocked).length,1);return a;}
test('an explicitly reviewed local version replaces only the checked remote version',async t=>{
  const s=await setup(t),a=await conflicted(s),shown=await a.inspectConflict('虚构目录/蓝纸.md');await a.resolveConflict(shown,'keep-local');assert.equal(Object.keys(a.snapshot().blocked).length,0);assert.equal(s.service.store.snapshot().notes[0].version,3);assert.equal(s.service.store.snapshot().notes[0].content,'  虚构本机改稿\n');const b=await s.open('mac-b');await b.sync();assert.equal(await body(b),'  虚构本机改稿\n');
});
test('adopting a reviewed shared version first saves the complete local original outside the editable folder',async t=>{
  const s=await setup(t),a=await conflicted(s),shown=await a.inspectConflict('虚构目录/蓝纸.md'),before=s.service.store.snapshot().revision;await a.resolveConflict(shown,'use-shared');assert.equal(await body(a),'虚构另一端已改');const resolution=a.snapshot().resolutions[0];assert.equal(await readFile(resolution.localBackup,'utf8'),'  虚构本机改稿\n');assert(!resolution.localBackup.startsWith(a.editable+'/'));assert.equal(s.service.store.snapshot().revision,before);assert.equal(Object.keys(a.snapshot().blocked).length,0);
});
test('changes after the conflict comparison refuse both stale resolutions without overwriting either original',async t=>{
  const s=await setup(t),a=await conflicted(s),shown=await a.inspectConflict('虚构目录/蓝纸.md');await s.put('later','虚构共享又更新',2);const before=s.service.store.snapshot().revision;await assert.rejects(a.resolveConflict(shown,'keep-local'),/又有变化/);assert.equal(s.service.store.snapshot().revision,before);const fresh=await a.inspectConflict('虚构目录/蓝纸.md');await local(a,'虚构本机也又更新');await assert.rejects(a.resolveConflict(fresh,'use-shared'),/又有变化/);assert.equal(await body(a),'虚构本机也又更新');assert.equal(s.service.store.snapshot().notes[0].content,'虚构共享又更新');
});
test('a last-moment edit during shared-version adoption stays intact with the previously reviewed copy preserved',async t=>{
  const s=await setup(t),hooks={},a=await conflicted(s,hooks),shown=await a.inspectConflict('虚构目录/蓝纸.md');hooks.beforeProcess=async path=>{hooks.beforeProcess=null;await writeFile(path,'虚构采用前最后一字');};await assert.rejects(a.resolveConflict(shown,'use-shared'),/又有编辑/);assert.equal(await body(a),'虚构采用前最后一字');assert.equal(Object.keys(a.snapshot().blocked).length,1);const backups=await readdir(join(a.vault,'共享笔记冲突/虚构目录'));assert.equal(backups.length,1);assert.equal(await readFile(join(a.vault,'共享笔记冲突/虚构目录',backups[0]),'utf8'),'  虚构本机改稿\n');
});
test('a repeated atomic callback cannot rebase an unapproved newer local edit',async t=>{
  const s=await setup(t);await s.put('first','虚构共享一');const hooks={},a=await s.open('mac-a',hooks);await a.sync();await s.put('second','虚构共享二',1);hooks.secondProcessContent='虚构回调中又改';await a.sync();assert.equal(await body(a),'虚构回调中又改');assert.equal(a.snapshot().pending[0].command.expectedVersion,1);await a.sync();assert.equal(s.service.store.snapshot().notes[0].content,'虚构共享二');assert.equal(s.service.store.snapshot().noteConflicts[0].content,'虚构回调中又改');
});
test('a symbolic metadata file is rejected without reading it as a pending queue',async t=>{
  const s=await setup(t),a=await s.open('mac-a');await a.close();const state=join(a.metadata,'State.json'),outside=join(s.root,'outside.json'),original=await readFile(state,'utf8');await writeFile(outside,original);await rm(state);await symlink(outside,state);await assert.rejects(s.open('mac-a'),/符号链接/);assert.equal(await readFile(outside,'utf8'),original);assert.equal(s.service.store.snapshot().revision,0);
});
test('a claimed save without an actual corresponding shared record leaves the frozen request pending',async t=>{
  const s=await setup(t),a=await s.open('mac-a',{send:async c=>({receipt:{persisted:true,operationId:c.id,status:'saved',notePath:c.path,noteVersion:1,sha256:noteDigest(c.content)},state:{fixtureOnly:true,revision:1,notes:[]}})});await local(a,'虚构不能只听保存承诺');await assert.rejects(a.sync(),/实际共享正文/);assert.equal(a.snapshot().pending.length,1);assert.equal(s.service.store.snapshot().revision,0);assert.equal(await body(a),'虚构不能只听保存承诺');
});
test('an unindexed working copy reports its pending update and adopts the shared version once indexed',async t=>{
  const s=await setup(t);await s.put('first','虚构原版');const hooks={},a=await s.open('mac-a',hooks);await a.sync();await s.put('second','虚构新共享版',1);hooks.unindexed=true;await a.sync();assert.equal(await body(a),'虚构原版');assert.equal(Object.keys(a.snapshot().waiting).length,1);hooks.unindexed=false;await a.sync();assert.equal(await body(a),'虚构新共享版');assert.deepEqual(a.snapshot().waiting,{});assert.equal(s.service.store.snapshot().notes[0].version,2);
});
test('an oversized encoded resolution keeps the blocked original instead of creating an unsendable queue item',async t=>{
  const s=await setup(t),path=Array(7).fill('汉'.repeat(28)).join('/')+'/'+'字'.repeat(26)+'.md';
  const put=(id,content,expectedVersion)=>s.service.store.submit({id,client:'phone',type:'putNote',path,content,expectedVersion});
  await put('first','虚构原版',0);const a=await s.open('mac-a');await a.sync();await local(a,'虚构本机改稿',path);await put('second','虚构共享改稿',1);await a.sync();
  const original='\n'.repeat(16000);await local(a,original,path);const shown=await a.inspectConflict(path);await assert.rejects(a.resolveConflict(shown,'keep-local'),/编码超过/);assert.equal(a.snapshot().pending.length,0);assert.equal(Object.keys(a.snapshot().blocked).length,1);assert.equal(await readFile(join(a.editable,path),'utf8'),original);
});
