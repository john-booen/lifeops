import{canonicalCoreFixture}from'../helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile,readFile,mkdir,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {LAB_MARKER,saveFictionalMirror} from './mirror.mjs';
import {prepareFictionalLab} from './prepare-lab.mjs';

async function setup(t){
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-mirror-')));
  const vault=join(folder,'vault'),data=join(folder,'shared');await mkdir(vault);await writeFile(join(vault,'FICTIONAL_LAB_ONLY'),LAB_MARKER);
  const store=await core.open(data);t.after(async()=>{await store.close();await rm(folder,{recursive:true,force:true});});
  await store.submit({id:'first',client:'phone',type:'capture',content:'虚构手机镜像原话'});
  return {folder,vault,store};
}
test('each fictional Mac receives the same coherent readable snapshot and keeps prior generations',async t=>{
  const {vault,folder,store}=await setup(t),b=join(folder,'mac-b');await mkdir(b);await writeFile(join(b,'FICTIONAL_LAB_ONLY'),LAB_MARKER);
  const bundle=store.exportBundle(),aResult=await saveFictionalMirror(vault,bundle),bResult=await saveFictionalMirror(b,bundle);
  assert.equal(aResult.fingerprint,bResult.fingerprint);assert.equal(aResult.revision,1);
  for(const root of [vault,b]){const current=JSON.parse(await readFile(join(root,'LifeOps虚构共享镜像/CURRENT.json'),'utf8'));const markdown=await readFile(join(root,'LifeOps虚构共享镜像',current.generation,'Captures.md'),'utf8');assert(markdown.includes('虚构手机镜像原话'));}
  assert((await saveFictionalMirror(vault,bundle)).replayed);
  await store.submit({id:'second',client:'mac-b',type:'capture',content:'虚构新版本'});const next=await saveFictionalMirror(vault,store.exportBundle());assert.equal(next.revision,2);
  assert((await readFile(join(vault,'LifeOps虚构共享镜像',aResult.generation,'Captures.md'),'utf8')).includes('虚构手机镜像原话'));
  assert((await saveFictionalMirror(vault,bundle)).ignoredOlder);assert.equal(JSON.parse(await readFile(join(vault,'LifeOps虚构共享镜像/CURRENT.json'),'utf8')).revision,2);
});
test('missing fictional marker, symlink mirror and mismatched export never overwrite a vault',async t=>{
  const {folder,vault,store}=await setup(t),other=join(folder,'unmarked');await mkdir(other);await writeFile(join(other,'personal.md'),'keep');
  await assert.rejects(saveFictionalMirror(other,store.exportBundle()),/ENOENT|标记/);assert.equal(await readFile(join(other,'personal.md'),'utf8'),'keep');
  const corrupt=store.exportBundle();corrupt.files['Tasks.md']+='bad';await assert.rejects(saveFictionalMirror(vault,corrupt),/校验失败/);
  await symlink(other,join(vault,'LifeOps虚构共享镜像'));await assert.rejects(saveFictionalMirror(vault,store.exportBundle()),/符号链接/);assert.equal(await readFile(join(other,'personal.md'),'utf8'),'keep');
});
test('mixed snapshot versions are refused before a new mirror pointer appears',async t=>{
  const {vault,store}=await setup(t),bundle=store.exportBundle();bundle.revision++;
  await assert.rejects(saveFictionalMirror(vault,bundle),/版本不一致/);
  await assert.rejects(readFile(join(vault,'LifeOps虚构共享镜像/CURRENT.json')),/ENOENT/);
});
test('lab preparation creates a separate marked Mac entry and refuses to replace it',async t=>{
  const {folder}=await setup(t),vault=join(folder,'prepared-mac-b'),config={folder:vault,origin:'http://127.0.0.1:61996',client:'mac-b'};
  const result=await prepareFictionalLab(config);assert.equal(result.fixtureOnly,true);assert.equal(result.nativeVerified,false);
  assert.equal(await readFile(join(vault,'FICTIONAL_LAB_ONLY'),'utf8'),LAB_MARKER);
  assert.deepEqual(JSON.parse(await readFile(join(vault,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json'),'utf8')),{origin:config.origin,client:config.client});
  assert((await readFile(join(vault,'.obsidian/plugins/lifeops-shared-fictional-lab/main.js'),'utf8')).includes('verifyLabVault'));
  await assert.rejects(prepareFictionalLab(config),/空的独立虚构库/);
  await assert.rejects(prepareFictionalLab({...config,folder:join(folder,'bad'),origin:'http://example.invalid'}),/全虚构服务/);
});
test('readable mirror preserves each ordinary note path and the full competing original',async t=>{
  const {vault,store}=await setup(t),original='  虚构笔记\n\n- 保留原文\n';
  await store.submit({id:'note-first',client:'mac-a',type:'putNote',path:'虚构目录/蓝纸.md',content:original,expectedVersion:0});
  await store.submit({id:'note-conflict',client:'phone',type:'putNote',path:'虚构目录/蓝纸.md',content:'  虚构另一份\n',expectedVersion:0});
  const bundle=store.exportBundle(),result=await saveFictionalMirror(vault,bundle),root=join(vault,'LifeOps虚构共享镜像',result.generation);
  assert.equal(await readFile(join(root,'Notes/虚构目录/蓝纸.md'),'utf8'),original);
  assert.equal(await readFile(join(root,'NoteConflicts/note-conflict-note-conflict.md'),'utf8'),'  虚构另一份\n');
  assert.equal(result.files.length,6);assert((await saveFictionalMirror(vault,bundle)).replayed);
});
test('a missing note or unsafe nested export is rejected before the mirror pointer changes',async t=>{
  const {vault,store}=await setup(t);await store.submit({id:'safe',client:'mac-a',type:'putNote',path:'虚构目录/安全.md',content:'虚构安全原文',expectedVersion:0});
  const missing=store.exportBundle();delete missing.files['Notes/虚构目录/安全.md'];await assert.rejects(saveFictionalMirror(vault,missing),/清单不一致/);
  const unsafe=store.exportBundle(),state=JSON.parse(unsafe.files['State.json']);state.notes[0].path='../../outside.md';unsafe.files['State.json']=JSON.stringify(state);unsafe.sha256['State.json']=createHash('sha256').update(unsafe.files['State.json']).digest('hex');
  await assert.rejects(saveFictionalMirror(vault,unsafe),/路径无效/);await assert.rejects(readFile(join(vault,'LifeOps虚构共享镜像/CURRENT.json')),/ENOENT/);
});
