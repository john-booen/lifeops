import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID, createHash} from 'node:crypto';
import {loadFictionalCore} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup, restoreCoreFictionalBackup, verifyCoreFictionalBackup} from './backup.mjs';
import {manualTasksRevision, validateManualTaskReceipts} from './manual-task-actions.mjs';
import {historyDigest} from '../history.mjs';

let bundleDirectory, ownsBundle = false;
const here = dirname(fileURLToPath(import.meta.url));
before(async () => {
  if (process.env.LIFEOPS_CORE_PREBUILT) { bundleDirectory = await realpath(process.env.LIFEOPS_CORE_PREBUILT); await loadFictionalCore(bundleDirectory); return; }
  ownsBundle = true; bundleDirectory = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-manual-build-')));
  const {buildFictionalCore} = await import('./build.mjs');
  await buildFictionalCore({coreRoot: process.env.LIFEOPS_CORE_SOURCE || resolve(here, '../../../../lifeops'), outdir: bundleDirectory});
});
after(() => ownsBundle ? rm(bundleDirectory, {recursive: true, force: true}) : undefined);
const newTask = (input = {}, id = randomUUID()) => ({id, client: 'mac-a', type: 'createManualTask', input: {title: '虚构青纸整理', date: '2026-11-29', ...input}});
const action = (type, row, extra = {}) => ({id: randomUUID(), client: 'mac-b', type, taskId: row.id, taskTitle: row.title, expectedVersion: row.version, ...extra});
async function fixture(t, options = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-manual-actions-'))), services = [];
  let service, modelCalls = 0;
  const open = async folder => {
    service = await startFictionalServer({folder, morningIntervalMs: 0, accessMode: 'fixture-open', coreRuntime: {bundleDirectory, fixtureResponses: () => { modelCalls++; throw Error('No model may interpret a manual action'); }, ...options}});
    services.push(service);
  };
  await open(join(root, 'service'));
  t.after(async () => { for (const s of services) await s.close(); assert.equal(modelCalls, 0); await rm(root, {recursive: true, force: true}); });
  return {root, get service() { return service; }, get state() { return service.store.snapshot(); }, get host() { return service.store.backend.host; },
    async send(c) { const r = await fetch(service.origin + '/api/commands', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(c)}); return {http: r.status, ...await r.json()}; },
    async add(input) { const r = await this.send(newTask(input)); assert.equal(r.http, 200, r.error); return this.state.tasks.find(row => row.id === r.receipt.taskId); },
    async tasks() { return (await this.host.store.readTaskDb({readOnly: true})).tasks; },
    async reopen() { const folder = service.folder; await service.close(); await open(folder); },
    async restore(b) { await service.close(); const folder = join(root, 'independent-restored'); await restoreCoreFictionalBackup(folder, b, {bundleDirectory}); await open(folder); }
  };
}
const saved = r => assert.equal(r.http, 200, r.error);
function reseal(backup, change) {
  const bad = structuredClone(backup), state = JSON.parse(bad.stateJson); change(state);
  bad.stateJson = JSON.stringify(state); bad.stateSha256 = createHash('sha256').update(bad.stateJson).digest('hex');
  const {payloadSha256, ...payload} = bad; bad.payloadSha256 = historyDigest(payload); return bad;
}

test('manual creation needs no invented capture or model and preserves a multiweek window plus an independent hard deadline', async t => {
  const f = await fixture(t), c = newTask({endDate: '2026-12-09', scheduleMode: 'window', dueDate: '2026-12-12', dueTime: '18:00', repeatUnit: 'week', repeatInterval: 2, repeatUntil: '2027-01-31', note: '虚构原文不丢', estimateMin: 90, quadrant: 'important-urgent', priority: 'high', project: '虚构项目'});
  const r = await f.send(c); saved(r); const [task] = await f.tasks();
  assert.equal(task.id, r.receipt.taskId); assert.equal(task.endDate, '2026-12-09'); assert.equal(task.dueDate, '2026-12-12'); assert.equal(task.dueTime, '18:00'); assert.equal(task.note, c.input.note); assert.equal(task.repeatInterval, 2); assert.equal(task.estimateMin, 90);
  assert.equal(f.state.tasks[0].captureId, null); assert.equal(f.state.captures.length, 0); assert.equal(f.state.conversations.length, 0);
  const files = await f.host.files.snapshotFiles(); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), files);
  assert.equal((await f.send({...c, input: {...c.input, title: '虚构不能重用编号'}})).http, 409); assert.equal((await f.tasks()).length, 1);
});
test('invalid manual fields, invented identity, incomplete deadline and malformed dates refuse with no canonical writes', async t => {
  const f = await fixture(t), before = await f.host.files.snapshotFiles();
  for (const input of [{title: '虚构', source: 'pretend'}, {title: '虚构', id: 'task-injected'}, {title: '虚构', category: 'punishment'}, {title: '虚构', dueDate: '', dueTime: '10:00'}, {title: '虚构', date: '2026-02-31'}, {title: '虚构', repeatInterval: 0}, {title: '虚构', quadrant: 'unknown'}, {title: '虚构', estimateMin: -5}]) assert.equal((await f.send(newTask(input))).http, 400);
  assert.deepEqual(await f.host.files.snapshotFiles(), before); assert.equal(f.state.revision, 0);
});
test('copy shifts the whole working window but keeps the original hard deadline and source record byte-for-byte', async t => {
  const f = await fixture(t), row = await f.add({endDate: '2026-12-06', scheduleMode: 'window', dueDate: '2026-12-16', dueTime: '17:30', repeatUnit: 'week', repeatInterval: 2, note: '虚构必须保留', project: '青纸'}), before = (await f.tasks())[0];
  const c = action('duplicateTask', row, {date: '2026-12-13'}), r = await f.send(c); saved(r);
  const tasks = await f.tasks(), copy = tasks.find(x => x.id === r.receipt.taskId);
  assert.notEqual(copy.id, row.id); assert.deepEqual(tasks.find(x => x.id === row.id), before); assert.equal(copy.parentTaskId, row.id); assert.equal(copy.date, '2026-12-13'); assert.equal(copy.endDate, '2026-12-20'); assert.equal(copy.dueDate, '2026-12-16'); assert.equal(copy.dueTime, '17:30'); assert.equal(copy.repeatInterval, 2); assert.equal(copy.note, before.note);
  const facts = await f.host.files.snapshotFiles(); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), facts); assert.equal((await f.tasks()).length, 2);
});
test('a stale source cannot be copied and same-title records never choose the wrong original', async t => {
  const f = await fixture(t), a = await f.add({note: '虚构第一份'}), b = await f.add({note: '虚构第二份'});
  saved(await f.send(action('setTaskQuadrant', a, {quadrant: 'not-important-urgent'})));
  const facts = await f.host.files.snapshotFiles(); assert.equal((await f.send(action('duplicateTask', a, {date: '2026-12-01'}))).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), facts);
  const r = await f.send(action('duplicateTask', b, {date: '2026-12-01'})); saved(r); assert.equal((await f.tasks()).find(x => x.id === r.receipt.taskId).note, '虚构第二份');
});
test('skip advances one weekly occurrence, while the last occurrence is abandoned without a false completion or new task', async t => {
  const f = await fixture(t), row = await f.add({repeatUnit: 'week', repeatInterval: 1, repeatUntil: '2026-12-06', dueDate: '2026-11-30', note: '虚构原备注'});
  const c = action('skipRepeatedTask', row); saved(await f.send(c)); let [task] = await f.tasks(); assert.equal(task.date, '2026-12-06'); assert.equal(task.dueDate, '2026-12-07'); assert.equal(task.status, 'active'); assert.equal(task.completionLog.length, 0);
  saved(await f.send(action('skipRepeatedTask', f.state.tasks[0]))); [task] = await f.tasks(); assert.equal(task.status, 'abandoned'); assert.equal(task.date, '2026-12-06'); assert.equal(task.completedAt, ''); assert(task.note.endsWith('已跳过最后一次重复任务。')); assert.equal((await f.tasks()).length, 1);
});
test('abandon and quadrant change only the selected original; nonrepeat skip and repeat of a settled action never write more facts', async t => {
  const f = await fixture(t), row = await f.add(), other = await f.add({title: '虚构不可改变的另一项'}), beforeOther = (await f.tasks()).find(x => x.id === other.id);
  const facts = await f.host.files.snapshotFiles(); assert.equal((await f.send(action('skipRepeatedTask', row))).http, 400); assert.deepEqual(await f.host.files.snapshotFiles(), facts);
  const quadrant = action('setTaskQuadrant', row, {quadrant: 'not-important-not-urgent'}); saved(await f.send(quadrant)); const changed = f.state.tasks.find(x => x.id === row.id); assert.equal(changed.quadrant, 'not-important-not-urgent'); assert.equal(changed.status, 'active');
  const abandon = action('abandonTask', changed); saved(await f.send(abandon)); assert.equal(f.state.tasks.find(x => x.id === row.id).status, 'abandoned'); assert.deepEqual((await f.tasks()).find(x => x.id === other.id), beforeOther);
  const final = await f.host.files.snapshotFiles(); assert((await f.send(abandon)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), final);
});
test('order swaps the original neighbour and refuses a stale neighbour even when the selected task version is unchanged', async t => {
  const f = await fixture(t), a = await f.add({title: '虚构第一项'}); await new Promise(r => setTimeout(r, 2)); const b = await f.add({title: '虚构第二项'}); await new Promise(r => setTimeout(r, 2)); const c = await f.add({title: '虚构第三项'});
  const old = f.state, command = action('moveTaskOrder', b, {direction: 'up', expectedTasksRevision: manualTasksRevision(old.tasks)});
  saved(await f.send(action('setTaskQuadrant', c, {quadrant: 'important-urgent'}))); assert.equal(f.state.tasks.find(x => x.id === b.id).version, b.version);
  const untouched = await f.host.files.snapshotFiles(); assert.equal((await f.send(command)).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), untouched);
  const before = await f.tasks(), r = await f.send({...command, id: randomUUID(), expectedTasksRevision: manualTasksRevision(f.state.tasks)}); saved(r); const after = await f.tasks();
  assert.equal(after.find(x => x.id === b.id).sortOrder, before.find(x => x.id === a.id).sortOrder); assert.equal(after.find(x => x.id === a.id).sortOrder, before.find(x => x.id === b.id).sortOrder); assert.deepEqual(after.find(x => x.id === c.id), before.find(x => x.id === c.id)); assert.equal(r.receipt.taskIds.length, 2);
});
test('lost save acknowledgments reconcile every manual action once after reopening the original service', async t => {
  for (const type of ['createManualTask', 'duplicateTask', 'skipRepeatedTask', 'abandonTask', 'setTaskQuadrant', 'moveTaskOrder']) await t.test(type, async sub => {
    let failingId, once = true;
    const f = await fixture(sub, {afterCanonical: ({command}) => { if (command.id === failingId && once) { once = false; throw Error('Fictional saved ACK lost'); } }});
    const row = await f.add({repeatUnit: 'week', repeatUntil: '2027-01-31'}); await new Promise(r => setTimeout(r, 2)); await f.add({title: '虚构相邻项'});
    const c = type === 'createManualTask' ? newTask() : action(type, row, type === 'duplicateTask' ? {date: '2026-12-06'} : type === 'setTaskQuadrant' ? {quadrant: 'important-urgent'} : type === 'moveTaskOrder' ? {direction: 'down', expectedTasksRevision: manualTasksRevision(f.state.tasks)} : {}); failingId = c.id;
    assert.equal((await f.send(c)).http, 500); const canonical = await f.host.files.snapshotFiles(); await f.reopen();
    const r = await f.send(c); saved(r); assert(r.receipt.replayed); assert.equal((await f.tasks()).length, ['createManualTask', 'duplicateTask'].includes(type) ? 3 : 2);
    const settled = await f.host.files.snapshotFiles(); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), settled);
    const ledger = await f.host.store.readJson(new f.host.core.OperationLedger(f.host.store).filePath, {}); assert.equal(ledger.records.filter(x => x.operationId === 'shared:' + c.id).length, 1); assert(canonical);
  });
});
test('a complete independent restore keeps task effects and deduplication; forged targets or missing capability cannot pass verification', async t => {
  const f = await fixture(t), row = await f.add({repeatUnit: 'week', dueDate: '2026-12-20'}), c = action('duplicateTask', row, {date: '2026-12-06'}); saved(await f.send(c));
  const b = await makeCoreFictionalBackup(f.service.store), core = f.host.core; verifyCoreFictionalBackup(b, core);
  const ledger = await f.host.store.readJson(new core.OperationLedger(f.host.store).filePath, {}), badTarget = f.state, badCapability = f.state;
  badTarget.operations[c.id].receipt.taskId = row.id; delete badCapability.executionEngine.manualTaskApiVersion;
  assert.throws(() => validateManualTaskReceipts(badTarget, ledger, f.host.store.taskDbPath(), core), /手动任务/u);
  assert.throws(() => validateManualTaskReceipts(badCapability, ledger, f.host.store.taskDbPath(), core), /手动任务/u);
  assert.throws(() => verifyCoreFictionalBackup(reseal(b, s => { s.operations[c.id].receipt.taskId = row.id; }), core));
  assert.throws(() => verifyCoreFictionalBackup(reseal(b, s => { delete s.executionEngine.manualTaskApiVersion; }), core));
  const expected = await f.tasks(); await f.restore(b); assert.deepEqual(await f.tasks(), expected); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.tasks(), expected);
});

test('manual commands use the existing device boundary: missing, spoofed and revoked identities never write', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-manual-access-')));
  const service = await startFictionalServer({folder: join(root, 'service'), morningIntervalMs: 0, coreRuntime: {bundleDirectory}});
  t.after(async () => { await service.close(); await rm(root, {recursive: true, force: true}); });
  const owner = await service.access.createOwner({client: 'mac-a', label: '虚构操作管理员'});
  const grant = await service.access.invite(service.access.authenticate(owner.token), {client: 'mac-b', label: '虚构另一台Mac'});
  const device = await service.access.enroll({code: grant.code, nonce: randomUUID(), client: 'mac-b'});
  const post = async (c, token) => { const r = await fetch(service.origin + '/api/commands', {method: 'POST', headers: {'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {})}, body: JSON.stringify(c)}); return {status: r.status, ...await r.json()}; };
  const empty = await service.store.backend.host.files.snapshotFiles();
  assert.equal((await post(newTask())).status, 401);
  assert.equal((await post(newTask(), device.token)).status, 403);
  assert.deepEqual(await service.store.backend.host.files.snapshotFiles(), empty);
  const created = await post({...newTask(), client: 'mac-b'}, device.token); assert.equal(created.status, 200, created.error);
  const row = service.store.snapshot().tasks[0], facts = await service.store.backend.host.files.snapshotFiles();
  await service.access.revoke(service.access.authenticate(owner.token), device.device.id);
  assert.equal((await post(action('abandonTask', row), device.token)).status, 401);
  assert.deepEqual(await service.store.backend.host.files.snapshotFiles(), facts); assert.equal(service.store.snapshot().tasks[0].status, 'active');
});
