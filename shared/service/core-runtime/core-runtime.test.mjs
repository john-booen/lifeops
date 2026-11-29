import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile, symlink, link, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildFictionalCore} from './build.mjs';
import {openFictionalCoreHost, loadFictionalCore, fixtureReply} from './host.mjs';
import {openFictionalFileVault} from './file-vault.mjs';
import {openFictionalTurnMailbox} from './turn-mailbox.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const coreRoot = process.env.LIFEOPS_CORE_SOURCE || resolve(here, '../../../../lifeops');
let bundleDirectory, core;
before(async () => {
  const built = await buildFictionalCore({coreRoot}); bundleDirectory = built.outdir;
  ({core} = await loadFictionalCore(bundleDirectory));
});
async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'lifeops-fictional-core-'));
  let host = await openFictionalCoreHost({folder, bundleDirectory, create: true});
  t.after(async () => { await host.close(); await rm(folder, {recursive: true, force: true}); });
  return {folder, get host() { return host; }, async reopen() { await host.close(); host = await openFictionalCoreHost({folder, bundleDirectory}); return host; }};
}
const call = (name, arguments_, id) => ({name, arguments: arguments_, id});
const now = '2026-11-24T09:00:00+08:00';

test('unchanged AgentLoop saves a period task, restarts and retains its exact range outside tomorrow', async t => {
  const f = await fixture(t);
  const {result} = await f.host.runTurn({now, message: '保存虚构纸鹤周整理，在11月24日至30日内分次完成，没有另设硬截止。', responses: [
    fixtureReply('', [call('create_task', {title: '虚构纸鹤周整理', date: '2026-11-24', endDate: '2026-11-30', scheduleMode: 'window'}, 'fixture-week-create')]),
    fixtureReply('已保存这项期间任务。')
  ]});
  assert.deepEqual(result.toolCalls, [{name: 'create_task', ok: true}]); assert.equal(result.receipts.length, 1);
  await f.reopen(); const tasks = (await f.host.store.readTaskDb({readOnly: true})).tasks;
  assert.equal(tasks.length, 1); assert.equal(tasks[0].scheduleMode, 'window');
  assert.equal(tasks[0].date, '2026-11-24'); assert.equal(tasks[0].endDate, '2026-11-30'); assert.equal(tasks[0].dueDate, '');
  const board = await f.host.store.getTaskDashboard('2026-11-24');
  assert.equal(board.tomorrow.length, 0); assert.equal(board.allActive.length, 1);
  assert.ok((await readFile(join(f.folder, f.host.store.taskDbPath()), 'utf8')).includes(tasks[0].id));
});

test('canonical tool receipt is idempotent across restart, rejects same-id different payload, and undoes the original write', async t => {
  const f = await fixture(t), request = {toolName: 'create_task', arguments: {title: '虚构收据纸袋'}, source: 'system', callId: 'fixture-stable-write-1'};
  const first = await f.host.runtime.executeToolCall(request); assert.equal(first.success, true);
  await f.reopen(); const replay = await f.host.runtime.executeToolCall(request);
  assert.equal(replay.success, true); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 1);
  const mismatch = await f.host.runtime.executeToolCall({...request, arguments: {title: '虚构不可覆盖'}});
  assert.equal(mismatch.success, false);
  assert.equal(await f.host.runtime.undoOperation(first.receipt.operationId), true);
  await f.reopen(); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 0);
  const reverted = await f.host.runtime.executeToolCall(request); assert.equal(reverted.success, false);
  assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 0);
});

test('one real AgentLoop turn creates five tasks and reports actual receipts without a one-item limit', async t => {
  const f = await fixture(t), calls = Array.from({length: 5}, (_, i) => call('create_task', {title: '虚构纸鹤步骤' + (i + 1)}, 'fixture-many-' + i));
  const {result} = await f.host.runTurn({now, message: '把五项虚构纸鹤步骤一次全部建成待办，不安排具体时间。', responses: [fixtureReply('', calls), fixtureReply('五项已创建。')]});
  const tasks = (await f.host.store.readTaskDb({readOnly: true})).tasks;
  assert.equal(tasks.length, 5); assert.equal(result.confirmations.length, 0);
  assert.ok(result.receipts.length >= 1); assert.ok(result.toolCalls.every(row => row.ok));
  await f.reopen(); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 5);
});

test('the same core reads real fictional journal originals and passes the returned evidence into its next model turn', async t => {
  const f = await fixture(t), original = '虚构：紫纸归档第二步还没做，不能算完成。';
  await f.host.store.appendDaily('2026-11-17', '日记', original, '早', original);
  const {result, requests} = await f.host.runTurn({now, message: '只读取11月17日虚构紫纸日记原话，不修改。', responses: [
    fixtureReply('', [call('query_vault', {domain: 'journal', operation: 'get', date: '2026-11-17', period: '早'}, 'fixture-original-read')]),
    fixtureReply('原话说明第二步还没做。')
  ]});
  assert.ok(result.toolCalls.some(row => row.name === 'query_vault' && row.ok));
  assert.ok(requests.at(-1).messages.filter(row => row.role === 'tool').some(row => row.content.includes(original)));
  assert.equal(result.receipts.length, 0); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 0);
});

test('canceled turn does not dispatch a write, and exhausted script never falls back to a network provider', async t => {
  const f = await fixture(t), controller = new AbortController(); controller.abort();
  await assert.rejects(f.host.runTurn({now, message: '保存虚构取消任务。', signal: controller.signal,
    responses: [fixtureReply('', [call('create_task', {title: '虚构不应创建'}, 'fixture-canceled')])]}), {name: 'AbortError'});
  const originalFetch = globalThis.fetch; let requests = 0;
  globalThis.fetch = async () => { requests++; throw Error('Network must not be called'); };
  try { await f.host.runTurn({now, message: '解释虚构纸鹤分类的方法，只讨论。'}).catch(() => {}); }
  finally { globalThis.fetch = originalFetch; }
  assert.equal(requests, 0); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 0);
});

test('dedicated file host refuses existing unmarked data, second writers, traversal, symlinks and hardlinks', async t => {
  const base = await mkdtemp(join(tmpdir(), 'lifeops-fictional-boundary-'));
  let files;
  t.after(async () => { await files?.close(); await rm(base, {recursive: true, force: true}); });
  const unmarked = join(base, 'unmarked'); await mkdir(unmarked); await writeFile(join(unmarked, 'original.md'), '虚构保留');
  await assert.rejects(openFictionalFileVault({folder: unmarked, core, create: true}), /completely empty/u);
  await assert.rejects(openFictionalFileVault({folder: unmarked, core}));
  assert.equal(await readFile(join(unmarked, 'original.md'), 'utf8'), '虚构保留');
  const folder = join(base, 'fixture'); files = await openFictionalFileVault({folder, core, create: true});
  await assert.rejects(openFictionalFileVault({folder, core}), {code: 'EEXIST'});
  for (const path of ['../unmarked/original.md', '/tmp/outside', 'x/../../outside', '.obsidian/data.json']) assert.throws(() => files.app.vault.getAbstractFileByPath(path));
  await symlink(unmarked, join(folder, 'outside')); assert.throws(() => files.app.vault.getAbstractFileByPath('outside/original.md'), /Links/u);
  await link(join(unmarked, 'original.md'), join(folder, 'hard.md')); assert.throws(() => files.app.vault.getAbstractFileByPath('hard.md'), /Links/u);
  assert.equal(await readFile(join(unmarked, 'original.md'), 'utf8'), '虚构保留');
  assert.throws(() => files.app.workspace.getActiveFile(), /desktop UI/u);
});

test('real YAML nested fields, multiline originals and binary bytes survive; concurrent process calls do not lose updates', async t => {
  const f = await fixture(t), {vault, metadataCache} = f.host.files.app;
  const yaml = core.stringifyYaml({title: '虚构嵌套', date: '2026-11-24', lines: '甲\n乙\n', tags: ['a', 'b'], nested: {allowed: false}});
  const file = await vault.create('LifeOps/虚构元数据.md', '---\n' + yaml + '---\n\n原文');
  assert.deepEqual(metadataCache.getFileCache(file).frontmatter, {title: '虚构嵌套', date: '2026-11-24', lines: '甲\n乙\n', tags: ['a', 'b'], nested: {allowed: false}});
  const counter = await vault.create('LifeOps/虚构计数.md', '0');
  await Promise.all(Array.from({length: 8}, () => vault.process(counter, text => String(Number(text) + 1))));
  assert.equal(await vault.read(counter), '8');
  const bytes = Buffer.from([0, 255, 128, 42]); await writeFile(join(f.folder, 'LifeOps/虚构字节.bin'), bytes);
  assert.deepEqual(Buffer.from(await vault.readBinary(vault.getFileByPath('LifeOps/虚构字节.bin'))), bytes);
});

const turnRequest = (id, client, content, responses = [], conversationId = 'fictional-shared-thread') => ({id, client, conversationId, content, now, responses});

test('phone and both Mac logical clients use the same canonical tasks, receipts and conversation across restart', async t => {
  const f = await fixture(t); let mailbox = await openFictionalTurnMailbox(f.host);
  const request = turnRequest('phone-create-1', 'phone', '保存虚构共享纸鹤任务，不安排时间。', [
    fixtureReply('', [call('create_task', {title: '虚构共享纸鹤'}, 'fictional-shared-create')]), fixtureReply('已保存虚构共享纸鹤。')
  ]);
  const first = await mailbox.submit(request); assert.equal(first.status, 'complete');
  const task = (await f.host.store.readTaskDb({readOnly: true})).tasks[0];
  await f.reopen(); mailbox = await openFictionalTurnMailbox(f.host);
  assert.deepEqual(await mailbox.submit(request), first); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 1);
  const second = await mailbox.submit(turnRequest('mac-b-complete-1', 'mac-b', '把刚刚创建的虚构共享纸鹤标记完成。', [
    fixtureReply('', [call('complete_task', {taskIdOrTitle: task.id}, 'fictional-shared-complete')]), fixtureReply('已标记完成。')
  ]));
  assert.ok(second.result.receipts.length); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks[0].status, 'completed');
  await f.reopen(); mailbox = await openFictionalTurnMailbox(f.host);
  const history = mailbox.getHistory('fictional-shared-thread'); assert.equal(history.length, 4);
  assert.deepEqual(history[1].receipts, first.result.receipts); assert.deepEqual(history[3].receipts, second.result.receipts);
  const third = await mailbox.submit(turnRequest('mac-a-read-1', 'mac-a', '今天有哪些未完成的任务？'));
  assert.equal(third.result.receipts.length, 0); assert.equal(third.result.toolCalls[0].ok, true);
  assert.equal(mailbox.snapshot().jobs.length, 3); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 1);
  await assert.rejects(mailbox.submit({...request, content: '换成另一项虚构内容'}), /different content/u);
});

test('lost response after canonical commit is reconciled after restart without reexecuting the turn or duplicating facts', async t => {
  const f = await fixture(t); let mailbox = await openFictionalTurnMailbox(f.host);
  const request = turnRequest('lost-response-1', 'phone', '保存虚构断回执纸袋，不安排时间。', [
    fixtureReply('', [call('create_task', {title: '虚构断回执纸袋'}, 'fictional-lost-create')]), fixtureReply('应当不再自动生成这段回复。')
  ]);
  await assert.rejects(mailbox.submit(request, {afterCanonicalTool: () => { throw Error('Fictional lost response after commit'); }}), /lost response/u);
  assert.equal(mailbox.snapshot().jobs[0].status, 'interrupted'); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 1);
  await f.reopen(); mailbox = await openFictionalTurnMailbox(f.host);
  const reviewed = await mailbox.submit(request, {beforeTool: () => { throw Error('Must not dispatch again'); }});
  assert.equal(reviewed.status, 'reviewed'); assert.equal(reviewed.review.verified.length, 1); assert.equal(reviewed.review.unverified.length, 0);
  assert.equal(reviewed.review.receipts.length, 1); assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 1);
  const id = reviewed.review.receipts[0].operationId; assert.equal(await f.host.runtime.undoOperation(id), true);
  const afterUndo = await mailbox.review(request.id); assert.equal(afterUndo.review.verified.length, 0); assert.equal(afterUndo.review.reverted.length, 1);
  assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 0);
});

test('interrupted request before dispatch remains unverified and later same-thread messages wait for its review', async t => {
  const f = await fixture(t), mailbox = await openFictionalTurnMailbox(f.host);
  const request = turnRequest('before-dispatch-1', 'mac-a', '保存虚构未派发纸鹤。', [
    fixtureReply('', [call('create_task', {title: '虚构未派发纸鹤'}, 'fictional-before-create')])
  ]);
  await assert.rejects(mailbox.submit(request, {beforeTool: () => { throw Error('Fictional interruption before dispatch'); }}), /before dispatch/u);
  const next = turnRequest('blocked-followup-1', 'mac-b', '今天有哪些未完成的任务？');
  await assert.rejects(mailbox.submit(next), /Review the interrupted/u);
  const reviewed = await mailbox.review(request.id); assert.equal(reviewed.review.verified.length, 0); assert.equal(reviewed.review.unverified.length, 1);
  assert.equal((await f.host.store.readTaskDb({readOnly: true})).tasks.length, 0);
  assert.equal((await mailbox.submit(next)).status, 'complete');
  assert.equal(mailbox.snapshot().jobs[0].request.content, request.content);
});
