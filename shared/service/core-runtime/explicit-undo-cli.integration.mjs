import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {loadFictionalCore} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {readFileSync} from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url)), sha = b => createHash('sha256').update(b).digest('hex');
let bundleDirectory, core, ownsBundle = false;
before(async () => {
  if (process.env.LIFEOPS_CORE_PREBUILT) bundleDirectory = await realpath(process.env.LIFEOPS_CORE_PREBUILT);
  else { ownsBundle = true; bundleDirectory = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-undo-cli-build-'))); const {buildFictionalCore} = await import('./build.mjs'); await buildFictionalCore({coreRoot: process.env.LIFEOPS_CORE_SOURCE || resolve(here, '../../../../lifeops'), outdir: bundleDirectory}); }
  ({core} = await loadFictionalCore(bundleDirectory));
});
after(() => ownsBundle ? rm(bundleDirectory, {recursive: true, force: true}) : undefined);
async function waitUntil(read, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await read(); if (value) return value; await new Promise(r => setTimeout(r, 50)); }
  throw Error('Fictional original CLI did not reach the expected boundary');
}
test('original CLI SIGKILL after archived selected undo but before its receipt resumes bookkeeping once without reversing again', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-undo-cli-'))), folder = join(root, 'Core'), owner = join(root, 'Owner'), gate = join(root, 'original-undo-settled.json'), preload = join(root, 'hold-before-receipt.mjs'), children = [];
  const dummy = new core.LifeOpsStore({vault: {}}, structuredClone(core.DEFAULT_SETTINGS)), ledgerPath = join(folder, 'CoreVault', new core.OperationLedger(dummy).filePath), taskPath = join(folder, 'CoreVault', dummy.taskDbPath()), mirrorPath = join(folder, 'CoreVault', dummy.taskMirrorPath());
  await writeFile(preload, `import{loadFictionalCore}from${JSON.stringify(new URL('./host.mjs', import.meta.url).href)};import{writeFile}from'node:fs/promises';const{core}=await loadFictionalCore(process.env.LIFEOPS_UNDO_FIXTURE_BUNDLE);const execute=core.AgentRuntime.prototype.executeLocalOperation;core.AgentRuntime.prototype.executeLocalOperation=async function(name,...args){if(name==='shared_explicit_undo'){await writeFile(process.env.LIFEOPS_UNDO_FIXTURE_GATE,JSON.stringify({fixtureOnly:true,selectedReversalAlreadySettled:true}));await new Promise(()=>{});}return execute.call(this,name,...args);};`);
  t.after(async () => { for (const entry of children) if (entry.child.exitCode === null && entry.child.signalCode === null) { entry.child.kill('SIGKILL'); await entry.exited; } await rm(root, {recursive: true, force: true}); });
  const start = async hold => {
    const child = spawn(process.execPath, [...(hold ? ['--import', preload] : []), resolve(here, '../server.mjs'), '--fictional', '--core-bundle', bundleDirectory, '--data-dir', folder, '--port', '0', ...(hold ? ['--owner-vault', owner] : [])], {env: {...process.env, LIFEOPS_UNDO_FIXTURE_BUNDLE: bundleDirectory, LIFEOPS_UNDO_FIXTURE_GATE: gate}, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '', errors = ''; child.stdout.on('data', b => out += b); child.stderr.on('data', b => errors += b); const exited = once(child, 'exit'), entry = {child, exited}; children.push(entry);
    const ready = await waitUntil(async () => { if (child.exitCode !== null || child.signalCode !== null) throw Error('Fictional CLI exited before ready: ' + errors); try { return JSON.parse(out.trim().split('\n')[0]); } catch { return null; } });
    return {...entry, origin: ready.origin};
  };
  const seed = await startFictionalServer({folder, accessMode:'fixture-open', morningIntervalMs:0, coreRuntime:{bundleDirectory}});
  try {
    const seeded = await seed.store.submit({id:'fictional-original-to-undo',client:'mac-a',type:'createManualTask',input:{title:'虚构原CLI指定撤销',date:'2026-11-29'}});
    for(let i=0;i<505;i++)assert((await seed.store.backend.host.runtime.executeLocalOperation('fictional_history_cli_metadata',{index:i},async()=>{},'undo-cli-meta-'+i)).success);
    const raw = JSON.parse(await readFile(ledgerPath));assert(!raw.records.some(r=>r.operationId===seeded.coreOperationId));
  } finally { await seed.close(); }
  const first = await start(true), settings = JSON.parse(await readFile(join(owner, '.obsidian/plugins/lifeops-shared-fictional-lab/data.json'), 'utf8'));
  const send = async (origin, c) => { const r = await fetch(origin + '/api/commands', {method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer ' + settings.deviceToken}, body: JSON.stringify(c)}); return {http: r.status, ...await r.json()}; };
  const response = await fetch(first.origin + '/api/undo-details?operationId=fictional-original-to-undo', {headers: {authorization: 'Bearer ' + settings.deviceToken}}), detail = await response.json(); assert.equal(response.status, 200, detail.error);
  const command = {id: 'fictional-original-explicit-undo', client: 'mac-a', type: 'undoOperation', targetOperationId: detail.targetOperationId, targetCoreOperationId: detail.targets[0].coreOperationId, expectedReceiptSha256: detail.receiptSha256, expectedUndoSha256: detail.targets[0].undoSha256};
  const controller = new AbortController(); const sending = fetch(first.origin + '/api/commands', {method: 'POST', headers: {'content-type': 'application/json', authorization: 'Bearer ' + settings.deviceToken}, body: JSON.stringify(command), signal: controller.signal}).catch(() => null);
  await waitUntil(async () => { try { return JSON.parse(await readFile(gate, 'utf8')); } catch { return null; } });
  const before = JSON.parse(await readFile(ledgerPath)); assert.equal(before.records.find(r => r.operationId === command.targetCoreOperationId).status, 'reverted'); assert(!before.records.some(r => r.operationId === 'shared:' + command.id)); assert.equal(JSON.parse(await readFile(taskPath)).tasks.length, 0);
  const factHashes = await Promise.all([taskPath, mirrorPath].map(async p => sha(await readFile(p))));
  first.child.kill('SIGKILL'); const [, signal] = await first.exited; assert.equal(signal, 'SIGKILL'); controller.abort(); await sending;
  const second = await start(false), result = await send(second.origin, command); assert.equal(result.http, 200, result.error); assert(result.receipt.replayed); assert.equal(result.receipt.undoneCoreOperationId, command.targetCoreOperationId);
  assert.deepEqual(await Promise.all([taskPath, mirrorPath].map(async p => sha(await readFile(p)))), factHashes);
  const doc = JSON.parse(await readFile(ledgerPath)); assert.equal(doc.records.filter(r => r.operationId === 'shared:' + command.id && r.status === 'verified').length, 1);
  const full = core.verifyLedgerProofHistory(doc,new core.OperationLedger(dummy).filePath,path=>JSON.parse(readFileSync(join(folder,'CoreVault',path),'utf8')));
  assert.equal(full.records.find(r => r.operationId === command.targetCoreOperationId).status, 'reverted');
  const settled = await Promise.all([taskPath, mirrorPath, ledgerPath].map(async p => sha(await readFile(p)))); assert((await send(second.origin, command)).receipt.replayed); assert.deepEqual(await Promise.all([taskPath, mirrorPath, ledgerPath].map(async p => sha(await readFile(p)))), settled);
  second.child.kill('SIGTERM'); const [code] = await second.exited; assert.equal(code, 0);
});
