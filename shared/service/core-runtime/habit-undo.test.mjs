import {before, after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {loadFictionalCore, fixtureReply} from './host.mjs';
import {startFictionalServer} from '../server.mjs';
import {makeCoreFictionalBackup, verifyCoreFictionalBackup, restoreCoreFictionalBackup} from './backup.mjs';
import {validateHabitLifecycle} from './habit-lifecycle.mjs';
import {validateExplicitUndo} from './explicit-undo.mjs';
import {historyDigest} from '../history.mjs';

const here = dirname(fileURLToPath(import.meta.url)); let bundleDirectory, ownsBundle = false;
before(async () => {
  if (process.env.LIFEOPS_CORE_PREBUILT) { bundleDirectory = await realpath(process.env.LIFEOPS_CORE_PREBUILT); await loadFictionalCore(bundleDirectory); return; }
  ownsBundle = true; bundleDirectory = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-habit-undo-build-')));
  const {buildFictionalCore} = await import('./build.mjs'); await buildFictionalCore({coreRoot: process.env.LIFEOPS_CORE_SOURCE || resolve(here, '../../../../lifeops'), outdir: bundleDirectory});
});
after(() => ownsBundle ? rm(bundleDirectory, {recursive: true, force: true}) : undefined);
async function fixture(t, {scriptedModel, afterCanonical, accessMode = 'fixture-open'} = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-habit-undo-'))), services = []; let service, models = 0;
  const open = async folder => { service = await startFictionalServer({folder, morningIntervalMs: 0, accessMode, coreRuntime: {bundleDirectory, afterCanonical, fixtureResponses: request => { models++; if (!scriptedModel) throw Error('Manual lifecycle and undo must not call a model'); return scriptedModel(request); }}}); services.push(service); };
  await open(join(root, 'source'));
  t.after(async () => { for (const s of services) await s.close(); if (!scriptedModel) assert.equal(models, 0); await rm(root, {recursive: true, force: true}); });
  return {root, get service() { return service; }, get host() { return service.store.backend.host; }, get state() { return service.store.snapshot(); }, get models() { return models; },
    async send(c, token) { const r = await fetch(service.origin + '/api/commands', {method: 'POST', headers: {'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {})}, body: JSON.stringify(c)}); return {http: r.status, ...await r.json()}; },
    async detail(kind, id) { const r = await fetch(service.origin + '/api/activity-details?' + new URLSearchParams({kind, id, date: '2026-11-29'})); return {http: r.status, ...await r.json()}; },
    async undoDetails(id, token) { const r = await fetch(service.origin + '/api/undo-details?' + new URLSearchParams({operationId: id}), {headers: token ? {authorization: 'Bearer ' + token} : {}}); return {http: r.status, ...await r.json()}; },
    async addHabit(name = '虚构周整理') { const id = randomUUID(), r = await this.send({id, creationId: id, client: 'mac-a', type: 'createHabit', input: {name, frequencyUnit: 'week', frequencyInterval: 1, targetCount: 3, target: {kind: 'boolean'}, startDate: '2026-11-23', color: '#27ae60'}}); ok(r); return r.receipt.activity.id; },
    async record(id, date = '2026-11-28', note = '虚构一次打卡') { const d = await this.detail('habit', id), db = await this.host.store.readHabitDb(), old = db.checkins.find(row => row.habitId === id && row.date === date), c = {id: randomUUID(), client: 'phone', type: 'recordHabit', habitId: id, habitName: d.name, date, expectedHabitRevision: d.revision, expectedCheckinRevision: old ? this.host.core.recordRevision(old) : null, status: 'done', note, value: null, unit: ''}; const r = await this.send(c); ok(r); return {c, r}; },
    async clear(id, date = '2026-11-28') { const d = await this.detail('habit', id), db = await this.host.store.readHabitDb(), row = db.checkins.find(row => row.habitId === id && row.date === date); return {id: randomUUID(), client: 'mac-b', type: 'clearHabitCheckin', habitId: id, habitName: d.name, date, expectedHabitRevision: d.revision, expectedCheckinRevision: row ? this.host.core.recordRevision(row) : '0'.repeat(64)}; },
    async propose(id) { const d = await this.detail('habit', id), c = {id: randomUUID(), client: 'mac-a', type: 'proposeHabitDelete', habitId: id, habitName: d.name, expectedHabitRevision: d.revision, expectedCheckinsRevision: d.checkinsRevision}; const r = await this.send(c); ok(r); return {c, r, card: this.state.confirmations.find(row => row.id === r.receipt.confirmationId)}; },
    async addTask(title = '虚构独立任务') { const c = {id: randomUUID(), client: 'mac-b', type: 'createManualTask', input: {title, date: '2026-11-29'}}, r = await this.send(c); ok(r); return {c, r, task: this.state.tasks.find(row => row.id === r.receipt.taskId)}; },
    async tasks() { return (await this.host.store.readTaskDb({readOnly: true})).tasks; },
    async undoCommand(id, coreId) { const d = await this.undoDetails(id); assert.equal(d.http, 200, d.error); const target = d.targets.find(row => row.available && (!coreId || row.coreOperationId === coreId)); assert(target, JSON.stringify(d)); return {id: randomUUID(), client: 'mac-b', type: 'undoOperation', targetOperationId: id, targetCoreOperationId: target.coreOperationId, expectedReceiptSha256: d.receiptSha256, expectedUndoSha256: target.undoSha256}; },
    async reopen() { const folder = service.folder; await service.close(); await open(folder); },
    async restore(b) { await service.close(); const folder = join(root, 'independent-' + randomUUID()); await restoreCoreFictionalBackup(folder, b, {bundleDirectory}); await open(folder); }
  };
}
const ok = r => assert.equal(r.http, 200, r.error);
const confirm = card => ({id: randomUUID(), client: 'phone', type: 'confirm', confirmationId: card.id});
const cancel = card => ({id: randomUUID(), client: 'mac-b', type: 'cancelConfirmation', confirmationId: card.id});

test('clear one exact checkin preserves every other habit, record and task; a repeated request does not write', async t => {
  const f = await fixture(t), a = await f.addHabit(), b = await f.addHabit('虚构同名外另一项'); await f.record(a); await f.record(a, '2026-11-27'); await f.record(b); await f.addTask();
  const before = await f.host.store.readHabitDb(), tasks = await f.tasks(), c = await f.clear(a), r = await f.send(c); ok(r);
  const after = await f.host.store.readHabitDb(); assert.deepEqual(after.habits, before.habits); assert.deepEqual(after.checkins, before.checkins.filter(row => !(row.habitId === a && row.date === c.date))); assert.deepEqual(await f.tasks(), tasks);
  const files = await f.host.files.snapshotFiles(); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), files); assert.equal(f.state.coreActivities.checkins[JSON.stringify([a, c.date])], null);
});
test('a stale, missing or malformed checkin refuses before writing any canonical file or ledger', async t => {
  const f = await fixture(t), id = await f.addHabit(); await f.record(id); const old = await f.clear(id); await f.record(id, old.date, '虚构另一端更新后的记录'); const files = await f.host.files.snapshotFiles();
  for (const c of [old, {...old, id: randomUUID(), habitName: '错误原名'}, {...old, id: randomUUID(), date: '2026-02-31'}, {...old, id: randomUUID(), expectedCheckinRevision: null}]) assert([400, 409].includes((await f.send(c)).http));
  assert.deepEqual(await f.host.files.snapshotFiles(), files);
});
test('deletion preview and cancellation have no fact or ledger write, retain the actual card, and cannot be confirmed later', async t => {
  const f = await fixture(t), id = await f.addHabit(); await f.record(id); await f.record(id, '2026-11-27'); const facts = await f.host.files.snapshotFiles(), {r, card} = await f.propose(id);
  assert.equal(r.receipt.status, 'pending'); assert.equal(card.kind, 'core-habit-delete'); assert.equal(card.impact.deletedCheckins.length, 2); assert.deepEqual(await f.host.files.snapshotFiles(), facts);
  const c = cancel(card); ok(await f.send(c)); assert.equal(f.state.confirmations[0].status, 'cancelled'); assert.deepEqual(await f.host.files.snapshotFiles(), facts); assert((await f.send({...c, id: randomUUID()})).receipt.replayed); assert.equal((await f.send(confirm(card))).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), facts);
});
test('confirm deletes only the selected habit and all its history, retains linked compensation tasks, and never reexecutes', async t => {
  const f = await fixture(t, {scriptedModel: () => [fixtureReply('虚构夹具只读接续。')]}), id = await f.addHabit(), other = await f.addHabit('虚构保留习惯'); await f.record(id); await f.record(id, '2026-11-27'); await f.record(other);
  const seeded = await f.host.runtime.executeLocalOperation('fictional_existing_compensation', {}, async store => {
    await store.createTask({title: '虚构原有反思待办', date: '2026-11-29', category: 'punishment', habitPunishment: {habitId: id, period: 'week', judgedDate: '2026-11-28', level: 1, missedDates: ['2026-11-26'], openEarlier: 0, evidence: '虚构记录', rule: {kind: 'reflection', minChars: 20}}});
    const db = await store.readHabitDb(); db.habitPunishmentCheckedThrough = {[id]: '2026-11-28', [other]: '2026-11-27'}; await store.writeHabitDb(db);
  }); assert(seeded.success, seeded.output);
  // The seed represents a pre-existing canonical compensation, not a client
  // supplied field. Let the existing core turn project that fact before editing.
  ok(await f.send({id: randomUUID(), client: 'mac-a', type: 'startChat', content: '核对虚构原有待办'}));
  const before = await f.host.store.readHabitDb(), tasks = await f.tasks(), {card} = await f.propose(id); assert.deepEqual(card.impact.retainedTaskIds, [tasks[0].id]);
  const c = confirm(card), r = await f.send(c); ok(r); const db = await f.host.store.readHabitDb();
  assert.deepEqual(db.habits, before.habits.filter(row => row.id !== id)); assert.deepEqual(db.checkins, before.checkins.filter(row => row.habitId !== id)); assert.deepEqual(db.habitPunishmentCheckedThrough, {[other]: '2026-11-27'}); assert.deepEqual(await f.tasks(), tasks); assert.equal(r.receipt.effect.removedCheckins.length, 2);
  const files = await f.host.files.snapshotFiles(), replay = await f.send(confirm(card)); ok(replay); assert(replay.receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), files); assert.equal((await f.send(cancel(card))).http, 409);
  verifyCoreFictionalBackup(await makeCoreFictionalBackup(f.service.store), f.host.core);
});
test('new history invalidates an old deletion preview before the first write; the old card does not block an unrelated valid operation', async t => {
  const f = await fixture(t), id = await f.addHabit(); const {card} = await f.propose(id); await f.record(id); const files = await f.host.files.snapshotFiles(); assert.equal((await f.send(confirm(card))).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), files); assert.equal(f.state.confirmations[0].status, 'pending'); await f.addTask(); assert.equal((await f.host.store.readHabitDb()).habits.length, 1);
});
test('a pending deletion survives complete independent restore and remains a real preview until approval', async t => {
  const f = await fixture(t), id = await f.addHabit(); await f.record(id); const {card} = await f.propose(id), backup = await makeCoreFictionalBackup(f.service.store); await f.restore(backup); assert.equal((await f.host.store.readHabitDb()).habits.length, 1); assert.equal(f.state.confirmations[0].status, 'pending'); ok(await f.send(confirm(card))); assert.equal((await f.host.store.readHabitDb()).habits.length, 0);
});
test('named task undo can reverse an older creation while retaining a newer unrelated task and its exact record', async t => {
  const f = await fixture(t), a = await f.addTask('虚构先建青纸'), b = await f.addTask('虚构后建紫纸'), before = (await f.tasks()).find(row => row.id === b.task.id), c = await f.undoCommand(a.c.id), r = await f.send(c); ok(r);
  assert.deepEqual(await f.tasks(), [before]); assert.equal(r.receipt.undoneCoreOperationId, a.r.receipt.coreOperationId); assert.equal(r.receipt.coreOperationId, 'shared:' + c.id); assert.equal(r.receipt.targetOperationId, a.c.id);
  const settled = await f.host.files.snapshotFiles(); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), settled); assert.equal((await f.send({...c, id: randomUUID()})).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), settled);
  const d = await f.undoDetails(a.c.id); assert.equal(d.targets[0].available, false); assert.equal(d.targets[0].reason, '已撤销');
});
test('a selected task changed after undo preview is never overwritten and the newer unrelated operation is not substituted', async t => {
  const f = await fixture(t), a = await f.addTask(), c = await f.undoCommand(a.c.id), changed = await f.send({id: randomUUID(), client: 'phone', type: 'setTaskQuadrant', taskId: a.task.id, taskTitle: a.task.title, expectedVersion: a.task.version, quadrant: 'important-urgent'}); ok(changed);
  const files = await f.host.files.snapshotFiles(); assert.equal((await f.send(c)).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), files); assert.equal(f.state.tasks[0].quadrant, 'important-urgent'); assert.equal((await f.undoDetails(a.c.id)).targets[0].available, false);
});
test('clear and confirmed deletion each undo by exact original ID, restoring original definitions and complete checkin bytes', async t => {
  for (const kind of ['clear', 'delete']) await t.test(kind, async sub => {
    const f = await fixture(sub), id = await f.addHabit(); await f.record(id); await f.record(id, '2026-11-27', '虚构保留的原备注'); const before = await f.host.store.readHabitDb();
    let c; if (kind === 'clear') c = await f.clear(id); else c = confirm((await f.propose(id)).card);
    ok(await f.send(c)); const undo = await f.undoCommand(c.id); ok(await f.send(undo)); assert.deepEqual(await f.host.store.readHabitDb(), before);
    const backup = await makeCoreFictionalBackup(f.service.store); verifyCoreFictionalBackup(backup, f.host.core); await f.restore(backup); assert.deepEqual(await f.host.store.readHabitDb(), before); assert((await f.send(undo)).receipt.replayed);
    const files = await f.host.files.snapshotFiles(); assert((await f.send(c)).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), files);
  });
});
test('habit undo preview refuses later history under the original whole-file guard and never rolls that history back', async t => {
  const f = await fixture(t), id = await f.addHabit(), first = await f.record(id, '2026-11-27'), undo = await f.undoCommand(first.c.id); await f.record(id, '2026-11-28'); const before = await f.host.files.snapshotFiles();
  assert.equal((await f.undoDetails(first.c.id)).targets[0].available, false); assert.equal((await f.send(undo)).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), before); assert.equal((await f.host.store.readHabitDb()).checkins.length, 2);
});
test('habit clear, delete approval and named undo all refuse newly excluded sources before writing', async t => {
  const f = await fixture(t), id = await f.addHabit(), recorded = await f.record(id), clear = await f.clear(id), {card, c: proposal} = await f.propose(id), undo = await f.undoCommand(recorded.c.id);
  f.host.store.settings.privacy.excludedVaultPrefixes = [f.host.store.habitDbPath()]; const before = await f.host.files.snapshotFiles();
  for (const command of [clear, {...proposal, id: randomUUID()}, confirm(card), undo]) assert.equal((await f.send(command)).http, 409);
  assert.equal((await f.undoDetails(recorded.c.id)).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), before);
  f.host.store.settings.privacy.excludedVaultPrefixes = [];
});
test('lost acknowledgments of clear, deletion and undo reopen from settled original facts without repeating any write', async t => {
  for (const kind of ['clear', 'delete', 'undo']) await t.test(kind, async sub => {
    let failedId, once = true; const f = await fixture(sub, {afterCanonical: ({command}) => { if (command.id === failedId && once) { once = false; throw Error('Fictional ACK lost after original commit'); } }});
    let c;
    if (kind === 'undo') { const task = await f.addTask(); c = await f.undoCommand(task.c.id); }
    else { const id = await f.addHabit(); await f.record(id); c = kind === 'clear' ? await f.clear(id) : confirm((await f.propose(id)).card); }
    failedId = c.id; assert.equal((await f.send(c)).http, 500); await f.reopen(); const r = await f.send(c); ok(r); assert(r.receipt.replayed);
    const facts = await f.host.files.snapshotFiles(); assert((await f.send({...c, id: c.id})).receipt.replayed); assert.deepEqual(await f.host.files.snapshotFiles(), facts); assert.equal(f.state.tasks.length, 0); const db = await f.host.store.readHabitDb(); assert.equal(db.checkins.length, 0); if (kind === 'delete') assert.equal(db.habits.length, 0);
  });
});
test('explicit undo of a core chat write selects the recorded tool operation and makes no additional model request', async t => {
  const f = await fixture(t, {scriptedModel: () => [fixtureReply('', [{id: 'fictional-chat-create-selected', name: 'create_task', arguments: {title: '虚构聊天新建', date: '2026-11-29'}}]), fixtureReply('虚构已创建。')]});
  const chat = {id: randomUUID(), client: 'phone', type: 'startChat', content: '创建今天的虚构聊天新建任务'}, r = await f.send(chat); ok(r); assert.equal(f.state.tasks.length, 1); assert.equal(r.receipt.coreReceipts.length, 1); const count = f.models;
  ok(await f.send(await f.undoCommand(chat.id))); assert.equal(f.state.tasks.length, 0); assert.equal(f.models, count);
});
test('named original batch undo reverses all three confirmed tasks and preserves a later unrelated creation', async t => {
  const titles = ['虚构整批青纸', '虚构整批紫纸', '虚构整批黄纸'];
  const f = await fixture(t, {scriptedModel: () => [fixtureReply('', titles.map((title, i) => ({id: 'fictional-named-batch-' + i, name: 'create_task', arguments: {title, date: '2026-11-29', endDate: '2026-12-06', scheduleMode: 'window', dueDate: '2026-12-09'}})))]});
  ok(await f.send({id: randomUUID(), client: 'phone', type: 'startChat', content: '创建虚构整批青纸、虚构整批紫纸、虚构整批黄纸；先给我预览，等我确认再保存。'}));
  assert.equal(f.state.confirmations[0].support, 'task-create-batch'); const approval = confirm(f.state.confirmations[0]), r = await f.send(approval); ok(r); assert.equal(r.receipt.taskIds.length, 3);
  const later = await f.addTask('虚构其他设备后建任务'), original = (await f.tasks()).find(row => row.id === later.task.id), models = f.models;
  const c = await f.undoCommand(approval.id); ok(await f.send(c)); assert.deepEqual(await f.tasks(), [original]); assert.equal(f.models, models);
  const backup = await makeCoreFictionalBackup(f.service.store); await f.restore(backup); assert.deepEqual(await f.tasks(), [original]); assert((await f.send(c)).receipt.replayed); assert((await f.send(confirm(f.state.confirmations[0]))).receipt.replayed); assert.deepEqual(await f.tasks(), [original]);
});
test('named original edit undo restores the selected prior record and keeps a later independent task byte-for-byte', async t => {
  const f = await fixture(t), a = await f.addTask('虚构明确修改目标'), before = (await f.tasks())[0];
  const edit = {id: randomUUID(), client: 'phone', type: 'setTaskQuadrant', taskId: a.task.id, taskTitle: a.task.title, expectedVersion: a.task.version, quadrant: 'not-important-urgent'}; ok(await f.send(edit));
  const later = await f.addTask('虚构后来另一项'), independent = (await f.tasks()).find(row => row.id === later.task.id); ok(await f.send(await f.undoCommand(edit.id)));
  assert.deepEqual((await f.tasks()).find(row => row.id === a.task.id), before); assert.deepEqual((await f.tasks()).find(row => row.id === later.task.id), independent); assert.equal(f.state.tasks.find(row => row.id === a.task.id).version, 3);
});
test('forged target identity, missing original confirmation and mismatched request guards cannot verify or execute', async t => {
  const f = await fixture(t), a = await f.addTask(), c = await f.undoCommand(a.c.id), files = await f.host.files.snapshotFiles();
  assert.equal((await f.send({...c, expectedReceiptSha256: '0'.repeat(64)})).http, 409); assert.equal((await f.send({...c, id: randomUUID(), targetCoreOperationId: 'unrelated-core-id'})).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), files);
  const occupied = 'fictional-occupied-undo', seed = await f.host.runtime.executeLocalOperation('fictional_noop_identity', {}, async () => {}, 'shared:' + occupied); assert(seed.success, seed.output);
  const occupiedFiles = await f.host.files.snapshotFiles(); assert.equal((await f.send({...c, id: occupied})).http, 409); assert.deepEqual(await f.host.files.snapshotFiles(), occupiedFiles);
  ok(await f.send(c)); const doc = await f.host.store.readJson(new f.host.core.OperationLedger(f.host.store).filePath, {}), bad = f.state; bad.operations[c.id].receipt.undoIdentity = '0'.repeat(64); assert.throws(() => validateExplicitUndo(bad, doc, f.host.core, f.host.store), /指定撤销/u);
  const id = await f.addHabit(); await f.record(id); const {card} = await f.propose(id); const approved = confirm(card); ok(await f.send(approved)); const saved = f.state, ledger = await f.host.store.readJson(new f.host.core.OperationLedger(f.host.store).filePath, {}); saved.confirmations.find(row => row.id === card.id).status = 'pending'; assert.throws(() => validateHabitLifecycle(saved, ledger, f.host.core, f.host.store), /习惯删除/u);
});
test('undo inspection and lifecycle commands obey missing, spoofed and revoked device access', async t => {
  const f = await fixture(t, {accessMode: 'required'}), owner = await f.service.access.createOwner({client: 'mac-a', label: '虚构管理端'});
  assert.equal((await f.undoDetails('unknown')).http, 401); const command = {id: randomUUID(), client: 'mac-a', type: 'createManualTask', input: {title: '虚构受控任务', date: '2026-11-29'}}, created = await f.send(command, owner.token); ok(created);
  const grant = await f.service.access.invite(f.service.access.authenticate(owner.token), {client: 'mac-b', label: '虚构设备'}), device = await f.service.access.enroll({code: grant.code, nonce: randomUUID(), client: 'mac-b'});
  const detail = await f.undoDetails(command.id, device.token); assert.equal(detail.http, 200); const undo = {id: randomUUID(), client: 'mac-a', type: 'undoOperation', targetOperationId: command.id, targetCoreOperationId: detail.targets[0].coreOperationId, expectedReceiptSha256: detail.receiptSha256, expectedUndoSha256: detail.targets[0].undoSha256}, files = await f.host.files.snapshotFiles();
  assert.equal((await f.send(undo, device.token)).http, 403); await f.service.access.revoke(f.service.access.authenticate(owner.token), device.device.id); assert.equal((await f.undoDetails(command.id, device.token)).http, 401); assert.equal((await f.send({...undo, client: 'mac-b'}, device.token)).http, 401); assert.deepEqual(await f.host.files.snapshotFiles(), files);
});
