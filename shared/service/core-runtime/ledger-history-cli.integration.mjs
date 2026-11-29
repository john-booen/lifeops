import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {startFictionalServer} from '../server.mjs';
import {loadFictionalCore} from './host.mjs';

const here = dirname(fileURLToPath(import.meta.url)); let bundleDirectory, core, ownsBundle = false;
before(async () => {
  if (process.env.LIFEOPS_CORE_PREBUILT) bundleDirectory = await realpath(process.env.LIFEOPS_CORE_PREBUILT);
  else { ownsBundle = true; bundleDirectory = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-history-cli-build-'))); const {buildFictionalCore} = await import('./build.mjs'); await buildFictionalCore({coreRoot: process.env.LIFEOPS_CORE_SOURCE || resolve(here, '../../../../lifeops'), outdir: bundleDirectory}); }
  ({core} = await loadFictionalCore(bundleDirectory));
});
after(() => ownsBundle ? rm(bundleDirectory, {recursive: true, force: true}) : undefined);
async function waitFor(read) {
  const end = Date.now() + 20000;
  while (Date.now() < end) { const value = await read(); if (value) return value; await new Promise(r => setTimeout(r, 40)); }
  throw Error('Original fictional CLI missed its claim publication boundary');
}
for (const stage of ['before-publish', 'after-publish']) test('original CLI SIGKILL ' + stage + ' resumes one original request across archive publication', {timeout:120000}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-history-cli-'))), folder = join(root,'Core'), owner = join(root,'Owner'), gate = join(root,'gate.json'), preload = join(root,'hold-claim.mjs'), children = [];
  const command = {id:'fictional-history-'+stage,client:'mac-a',type:'createManualTask',input:{title:'虚构强退后只保存一次',date:'2026-11-29'}}, operationId = 'shared:' + command.id;
  const dummy = new core.LifeOpsStore({vault:{}},structuredClone(core.DEFAULT_SETTINGS)), ledgerRelative = new core.OperationLedger(dummy).filePath, ledgerPath = join(folder,'CoreVault',ledgerRelative), taskPath = join(folder,'CoreVault',dummy.taskDbPath());
  t.after(async () => { for (const entry of children) if (entry.child.exitCode === null && entry.child.signalCode === null) { entry.child.kill('SIGKILL'); await entry.exited; } await rm(root,{recursive:true,force:true}); });
  const seed = await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,coreRuntime:{bundleDirectory}}); let original;
  try {
    original = await seed.store.submit({id:'fictional-before-crash',client:'phone',type:'createManualTask',input:{title:'虚构原始保留任务',date:'2026-11-29'}});
    for(let i=0;i<499;i++) assert((await seed.store.backend.host.runtime.executeLocalOperation('fictional_history_cli_metadata',{index:i},async()=>{},'claim-cli-meta-'+i)).success);
  } finally { await seed.close(); }
  const before = JSON.parse(await readFile(ledgerPath)); assert.equal(before.records.length,500); assert(before.records.some(r=>r.operationId===original.coreOperationId));
  await writeFile(preload, `import{loadFictionalCore}from${JSON.stringify(new URL('./host.mjs',import.meta.url).href)};import{writeFile}from'node:fs/promises';const{core}=await loadFictionalCore(process.env.LIFEOPS_HISTORY_BUNDLE);const write=core.LifeOpsStore.prototype.writeJson;core.LifeOpsStore.prototype.writeJson=async function(path,value,...rest){if(path===${JSON.stringify(ledgerRelative)}&&value?.records?.some(r=>r.operationId===${JSON.stringify(operationId)}&&r.status==='executing')){${stage==='after-publish'?'await write.call(this,path,value,...rest);':''}await writeFile(process.env.LIFEOPS_HISTORY_GATE,JSON.stringify({fixtureOnly:true,stage:${JSON.stringify(stage)},factCallbackNotEntered:true,archiveReferencesPrepared:!!value.operationProofs?.entries&&Object.keys(value.operationProofs.entries).length>0}));await new Promise(()=>{});}return write.call(this,path,value,...rest);};`);
  const start = async hold => {
    const child = spawn(process.execPath,[...(hold?['--import',preload]:[]),resolve(here,'../server.mjs'),'--fictional','--core-bundle',bundleDirectory,'--data-dir',folder,'--port','0',...(hold?['--owner-vault',owner]:[])],{env:{...process.env,LIFEOPS_HISTORY_BUNDLE:bundleDirectory,LIFEOPS_HISTORY_GATE:gate},stdio:['ignore','pipe','pipe']});
    let out='',err=''; child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);const exited=once(child,'exit'),entry={child,exited};children.push(entry);
    const ready=await waitFor(async()=>{if(child.exitCode!==null||child.signalCode!==null)throw Error('Original CLI exited: '+err);try{return JSON.parse(out.trim().split('\n')[0]);}catch{return null;}});return{...entry,origin:ready.origin};
  };
  const first = await start(true), settings = JSON.parse(await readFile(join(owner,'.obsidian/plugins/lifeops-shared-fictional-lab/data.json')));
  const send = async(origin,c)=>{const r=await fetch(origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+settings.deviceToken},body:JSON.stringify(c)});return{http:r.status,...await r.json()};};
  const controller = new AbortController(), sending = fetch(first.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+settings.deviceToken},body:JSON.stringify(command),signal:controller.signal}).catch(()=>null);
  const held=await waitFor(async()=>{try{return JSON.parse(await readFile(gate));}catch{return null;}});assert(held.archiveReferencesPrepared);assert.equal(JSON.parse(await readFile(taskPath)).tasks.length,1);
  const interrupted = JSON.parse(await readFile(ledgerPath));assert.equal(interrupted.records.some(r=>r.operationId===operationId),stage==='after-publish');
  first.child.kill('SIGKILL');assert.equal((await first.exited)[1],'SIGKILL');controller.abort();await sending;
  const second=await start(false); // original CLI recovers its persisted original before announcing ready
  assert.equal(JSON.parse(await readFile(taskPath)).tasks.length,2);
  const result=await send(second.origin,command);assert.equal(result.http,200,result.error);assert(result.receipt.replayed);assert.equal(JSON.parse(await readFile(taskPath)).tasks.length,2);
  const settled=await Promise.all([ledgerPath,taskPath].map(p=>readFile(p)));assert((await send(second.origin,command)).receipt.replayed);assert.deepEqual(await Promise.all([ledgerPath,taskPath].map(p=>readFile(p))),settled);
  const ledger=JSON.parse(settled[0]),row=ledger.records.find(r=>r.operationId===operationId);assert.equal(row.status,'verified');assert.equal(row.attempts,stage==='after-publish'?2:1);assert.equal(ledger.records.length,500);
  second.child.kill('SIGTERM');assert.equal((await second.exited)[0],0);
});
