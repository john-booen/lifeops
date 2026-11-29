import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,realpath,readdir,readFile,stat,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';

async function bytes(root){let total=0;for(const item of await readdir(root,{withFileTypes:true})){const path=join(root,item.name);total+=item.isDirectory()?await bytes(path):(await stat(path)).size;}return total;}
test('200 captures keep two exports with linear storage while replay history and independent restore stay complete',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-generation-retention-')));let store=await core.open(join(root,'service')),restored;
  t.after(async()=>{await restored?.close();await store.close();await rm(root,{recursive:true,force:true});});
  const command=i=>({id:'capture-'+i,client:'phone',type:'capture',content:'虚构灵感'+i+'：记录和完整回执都保留。'});
  let at100;
  for(let i=0;i<200;i++){await store.submit(command(i));if(i===99)at100=await bytes(store.folder);}
  const at200=await bytes(store.folder),generations=(await readdir(store.folder)).filter(name=>name.startsWith('generation-'));
  assert.equal(generations.length,2);assert(at200<at100*2.5,JSON.stringify({at100,at200}));
  const before=store.snapshot(),history=store.historyAt(1);assert.equal(before.captures.length,200);assert.equal(Object.keys(before.operations).length,200);
  const backup=await core.backup(store);await core.restore(join(root,'restored'),backup);restored=await core.open(join(root,'restored'));assert.deepEqual(restored.snapshot(),before);assert.deepEqual(restored.historyAt(1),history);
  await store.close();store=await core.open(join(root,'service'));
  assert((await store.submit(command(0))).replayed);assert.deepEqual(store.snapshot(),before);assert.deepEqual(store.historyAt(1),history);
  console.log(JSON.stringify({fixtureOnly:true,at100,at200,ratio:at200/at100,generations:generations.length,captures:200,allReplayReceiptsRetained:true,independentRestore:true}));
});
test('retention preserves an unverifiable generation and never changes its bytes',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-generation-foreign-'))),store=await core.open(root);
  t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});
  const folder=join(root,'generation-1-00000000-0000-4000-8000-000000000000');await mkdir(folder);await writeFile(join(folder,'State.json'),'foreign evidence');
  for(let i=0;i<4;i++)await store.submit({id:'x-'+i,client:'phone',type:'capture',content:'虚构保留'+i});
  assert.equal(await readFile(join(folder,'State.json'),'utf8'),'foreign evidence');
});
