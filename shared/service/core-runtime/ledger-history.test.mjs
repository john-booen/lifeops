import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, readFile, writeFile, rm, readdir, link, lstat, utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {loadFictionalCore} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup, restoreCoreFictionalBackup} from './backup.mjs';
import {openFictionalFileVault} from './file-vault.mjs';

const here = dirname(fileURLToPath(import.meta.url)); let bundleDirectory, core, ownsBundle = false;
before(async () => {
  if (process.env.LIFEOPS_CORE_PREBUILT) bundleDirectory = await realpath(process.env.LIFEOPS_CORE_PREBUILT);
  else { ownsBundle = true; bundleDirectory = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-history-build-'))); const {buildFictionalCore} = await import('./build.mjs'); await buildFictionalCore({coreRoot: process.env.LIFEOPS_CORE_SOURCE || resolve(here, '../../../../lifeops'), outdir: bundleDirectory}); }
  ({core} = await loadFictionalCore(bundleDirectory));
});
after(() => ownsBundle ? rm(bundleDirectory, {recursive: true, force: true}) : undefined);
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-history-service-'))), services = []; let service;
  const open = async folder => { service = await startFictionalServer({folder, accessMode: 'fixture-open', morningIntervalMs: 0, coreRuntime: {bundleDirectory, fixtureResponses: () => { throw Error('History proof test must not call a model'); }}}); services.push(service); };
  await open(join(root, 'source'));
  t.after(async () => { for (const s of services) await s.close(); await rm(root, {recursive: true, force: true}); });
  return {root, get service() { return service; }, get host() { return service.store.backend.host; }, get state() { return service.store.snapshot(); },
    async get(path) { const r = await fetch(service.origin + path); return {http: r.status, ...await r.json()}; },
    async send(c) { const r = await fetch(service.origin + '/api/commands', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(c)}); return {http: r.status, ...await r.json()}; },
    async task(title) { const c = {id: randomUUID(), client: 'mac-a', type: 'createManualTask', input: {title, date: '2026-11-29'}}, r = await this.send(c); ok(r); return {c, r, task: this.state.tasks.find(row => row.id === r.receipt.taskId)}; },
    async pressure(count = 505) { for (let i = 0; i < count; i++) { const r = await this.host.runtime.executeLocalOperation('fictional_history_metadata', {index: i}, async () => {}, 'fiction-history-meta-' + i); assert(r.success, r.output); } },
    async independent(backup) { const source = service.folder; await service.close(); await rm(source, {recursive: true, force: true}); const target = join(root, 'independent'); await restoreCoreFictionalBackup(target, backup, {bundleDirectory}); await open(target); }
  };
}
const ok = r => assert.equal(r.http, 200, r.error);

test('after hot-ledger eviction the service still saves, confirms and cancels old cards, undoes the archived exact original, and restores independently', {timeout: 120000}, async t => {
  const f = await fixture(t), a = await f.task('虚构留存青纸'), b = await f.task('虚构旧可撤紫纸');
  const edit = {id: randomUUID(), client: 'mac-b', type: 'proposeTaskEdit', taskId: a.task.id, taskTitle: a.task.title, expectedVersion: a.task.version, patch: {title: '虚构留存青纸新名'}}, proposal = await f.send(edit); ok(proposal);
  const habitId = randomUUID(), created = await f.send({id: habitId, creationId: habitId, client: 'phone', type: 'createHabit', input: {name: '虚构周打卡', frequencyUnit: 'week', frequencyInterval: 1, targetCount: 3, target: {kind: 'boolean'}, startDate: '2026-11-23', color: '#27ae60'}}); ok(created);
  const detail = await f.get('/api/activity-details?' + new URLSearchParams({kind: 'habit', id: created.receipt.activity.id, date: '2026-11-29'})); ok(detail);
  const deletion = await f.send({id: randomUUID(), client: 'phone', type: 'proposeHabitDelete', habitId: detail.id, habitName: detail.name, expectedHabitRevision: detail.revision, expectedCheckinsRevision: detail.checkinsRevision}); ok(deletion);
  await f.pressure(); const ledger = new f.host.core.OperationLedger(f.host.store), raw = await f.host.store.readJson(ledger.filePath, {});
  assert.equal(raw.records.length, 500); assert(!raw.records.some(row => row.operationId === a.r.receipt.coreOperationId)); ok(await f.get('/api/state'));
  const c = await f.task('虚构边界后黄纸'); ok(await f.send({id: randomUUID(), client: 'mac-b', type: 'confirm', confirmationId: proposal.receipt.confirmationId}));
  const beforeCancel = await f.host.files.snapshotFiles(); ok(await f.send({id: randomUUID(), client: 'mac-a', type: 'cancelConfirmation', confirmationId: deletion.receipt.confirmationId})); assert.deepEqual(await f.host.files.snapshotFiles(), beforeCancel);
  const undoView = await f.get('/api/undo-details?' + new URLSearchParams({operationId: b.c.id})); ok(undoView); const selected = undoView.targets.find(row => row.available); assert(selected);
  const undo = {id: randomUUID(), client: 'phone', type: 'undoOperation', targetOperationId: b.c.id, targetCoreOperationId: selected.coreOperationId, expectedReceiptSha256: undoView.receiptSha256, expectedUndoSha256: selected.undoSha256}; ok(await f.send(undo));
  assert.equal(f.state.tasks.length, 2); assert.equal(f.state.tasks.find(row => row.id === a.task.id).title, '虚构留存青纸新名'); assert(f.state.tasks.some(row => row.id === c.task.id));
  const canonical = (await f.host.store.readTaskDb({readOnly: true})).tasks, backup = await makeCoreFictionalBackup(f.service.store); await f.independent(backup);
  assert.deepEqual((await f.host.store.readTaskDb({readOnly: true})).tasks, canonical); assert.equal(f.state.confirmations.find(row => row.id === deletion.receipt.confirmationId).status, 'cancelled');
  const files = await f.host.files.snapshotFiles(); for (const command of [a.c, b.c, undo, {id: randomUUID(), client: 'phone', type: 'confirm', confirmationId: proposal.receipt.confirmationId}]) { const r = await f.send(command); ok(r); assert(r.receipt.replayed); } assert.deepEqual(await f.host.files.snapshotFiles(), files); assert.equal(f.state.tasks.length, 2);
});

test('corrupt archived evidence refuses the next save before facts or the original ledger can change', {timeout: 120000}, async t => {
  const f = await fixture(t), first = await f.task('虚构不可篡改原任务'); await f.pressure();
  const ledgerPath = new f.host.core.OperationLedger(f.host.store).filePath, doc = await f.host.store.readJson(ledgerPath, {}), idHash = (await import('node:crypto')).createHash('sha256').update(first.r.receipt.coreOperationId).digest('hex'), entry = doc.operationProofs.entries[idHash]; assert(entry);
  ok(await f.get('/api/state')); // warm the immutable-file snapshot cache
  const path = ledgerPath.slice(0, ledgerPath.lastIndexOf('/')) + '/Proofs/v1/' + entry.root.slice(0, 2) + '/' + entry.root + '.json', full = join(f.host.files.root, path), stat = await lstat(full), bytes = await readFile(full);
  bytes[0] = 91; await writeFile(full, bytes); await utimes(full, stat.atime, stat.mtime); // same inode, length and original mtime
  const before = await f.host.files.snapshotFiles(), response = await f.send({id: randomUUID(), client: 'mac-b', type: 'createManualTask', input: {title: '虚构不该保存', date: '2026-11-29'}});
  assert.notEqual(response.http, 200); assert.deepEqual(await f.host.files.snapshotFiles(), before); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 1); assert.equal(f.service.store.backend.pending, null);
});

test('exclusive file creation recovers only owned interrupted temporary links and never overwrites an existing destination', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-proof-atomic-'))), folder = join(root, 'Core'); let files = await openFictionalFileVault({folder, core, create: true});
  t.after(async () => { await files.close(); await rm(root, {recursive: true, force: true}); }); await files.app.vault.createFolder('Proofs'); await files.close();
  const temp = join(folder, 'Proofs/.core-create-' + randomUUID()), target = join(folder, 'Proofs/original.json'), stale = join(folder, 'Proofs/.core-write-' + randomUUID()); await writeFile(temp, '虚构已完整发表的原字节'); await link(temp, target); await writeFile(stale, '虚构未发表临时字节');
  assert.equal((await lstat(target)).nlink, 2); files = await openFictionalFileVault({folder, core}); assert.equal((await lstat(target)).nlink, 1); assert.deepEqual(await readdir(join(folder, 'Proofs')), ['original.json']); assert.equal(await files.app.vault.read(files.app.vault.getFileByPath('Proofs/original.json')), '虚构已完整发表的原字节');
  await assert.rejects(files.app.vault.create('Proofs/original.json', '不能覆盖')); assert.equal(await readFile(target, 'utf8'), '虚构已完整发表的原字节'); await files.app.vault.create('Proofs/new.json', '虚构完整新节点'); assert.equal((await lstat(join(folder, 'Proofs/new.json'))).nlink, 1);
});
