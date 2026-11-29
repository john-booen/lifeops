import {createHash} from 'node:crypto';
import {CommandError} from '../command-error.mjs';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';

const check = (v, m, status = 409) => { if (!v) throw new CommandError(m, status); };
const copy = v => structuredClone(v), sha = v => v === null ? 'absent' : createHash('sha256').update(v).digest('hex');
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v);
const publicId = v => typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/u.test(v);
const allowed = ['id', 'client', 'type', 'targetOperationId', 'targetCoreOperationId', 'expectedReceiptSha256', 'expectedUndoSha256'];
function validateCommand(c) {
  check(c?.type === 'undoOperation' && publicId(c.id) && ['mac-a', 'mac-b', 'phone'].includes(c.client) && Object.keys(c).every(k => allowed.includes(k)) && allowed.every(k => Object.hasOwn(c, k)) && publicId(c.targetOperationId) && typeof c.targetCoreOperationId === 'string' && c.targetCoreOperationId.length <= 512 && hash(c.expectedReceiptSha256) && hash(c.expectedUndoSha256), '指定撤销字段不完整，请先读取原操作', 400);
}
function origin(state, id) {
  const op = state.operations[id]; check(op?.receipt?.status === 'saved' && !op.receipt.undoProtocolVersion, '请选择原来保存的操作，不能撤销另一份撤销', 404);
  check(!op.receipt.taskPlanJobId, '这份安排包含多个保存步骤，须使用整份计划的撤销流程，未只撤最后一步', 400);
  const ids = [...new Set([op.receipt.coreOperationId, ...(op.receipt.coreReceipts ?? []).map(row => row.operationId)].filter(id => typeof id === 'string'))];
  check(ids.length, '这份操作没有可核对的原核心写入', 400); return {op, ids};
}
function descriptor(record, core) {
  check(record?.result?.success && core.operationFingerprint(record.toolName, record.arguments) === record.fingerprint, '原账本身份不符');
  const undo = originalUndo(record);
  check(undo.kind === 'restore_guarded_files' && undo.files.length && new Set(undo.files.map(row => row.path)).size === undo.files.length, '这条原记录没有受保护的撤销快照', 400);
  for (const f of undo.files) check((f.before === null || typeof f.before === 'string') && (f.after === null || typeof f.after === 'string') && sha(f.before) === f.beforeHash && sha(f.after) === f.afterHash, '原撤销文件未通过字节校验');
  return undo;
}
function identity(record, core) {
  const undo = descriptor(record, core), {undo: _, ...result} = record.result;
  return historyDigest({operationId: record.operationId, fingerprint: record.fingerprint, toolName: record.toolName, source: record.source, trigger: record.trigger ?? null, arguments: record.arguments, createdAt: record.createdAt, result, undo});
}
function effects(record, core, store) {
  const undo = descriptor(record, core), file = undo.files.find(row => row.path === store.taskDbPath());
  let tasks = [];
  if (file) {
    const parse = text => text === null ? [] : JSON.parse(text).tasks, before = parse(file.before), after = parse(file.after);
    check(Array.isArray(before) && Array.isArray(after), '原撤销任务快照无效');
    const b = new Map(before.map(row => [row.id, row])), a = new Map(after.map(row => [row.id, row]));
    check(b.size === before.length && a.size === after.length, '原撤销任务编号重复');
    tasks = [...new Set([...b.keys(), ...a.keys()])].filter(id => (b.has(id) ? core.recordRevision(b.get(id)) : null) !== (a.has(id) ? core.recordRevision(a.get(id)) : null)).map(id => ({id, beforeRevision: a.has(id) ? core.recordRevision(a.get(id)) : null, afterRevision: b.has(id) ? core.recordRevision(b.get(id)) : null}));
  }
  return {tasks, files: undo.files.filter(row => !file || ![store.taskDbPath(), store.taskMirrorPath()].includes(row.path)).map(row => ({path: row.path, beforeHash: row.afterHash, afterHash: row.beforeHash}))};
}
const untouched = (core, tasks, affected) => core.recordRevision(tasks.filter(row => !affected.has(row.id)));
async function ledger(host) { return new host.core.OperationLedger(host.store).readFullHistory(); }
function assertScope(host, record, policy) {
  check(host.core.contextDataPolicy(host.store) === policy, '撤销来源权限已变化');
  const excluded = host.store.settings.privacy?.excludedVaultPrefixes;
  check(descriptor(record, host.core).files.every(f => !host.core.migrationUtilities.isVaultPathExcluded(f.path, excluded)), '原操作含当前不可使用的来源，未撤销');
}
async function sourceCurrent(host, effect) {
  const tasks = (await host.store.readTaskDb({readOnly: true})).tasks;
  if (effect.tasks.some(row => { const task = tasks.find(t => t.id === row.id); return (task ? host.core.recordRevision(task) : null) !== row.beforeRevision; })) return false;
  for (const row of effect.files) { const file = host.store.getFile(row.path), raw = file ? await host.store.readPath(row.path) : null; if (sha(raw) !== row.beforeHash) return false; }
  return true;
}
export async function readUndoDetails(state, id, host) {
  check(publicId(id), '请选择有效的原操作编号', 400); const {op, ids} = origin(state, id), doc = await ledger(host), targets = [];
  const policy = host.core.contextDataPolicy(host.store);
  for (const coreId of ids) {
    const record = doc.records.find(row => row.operationId === coreId);
    if (!record) { targets.push({coreOperationId: coreId, available: false, reason: '原详细账本已不可用'}); continue; }
    if (record.status !== 'verified' || !record.result?.undo || record.trigger !== 'user') { targets.push({coreOperationId: coreId, available: false, reason: record.status === 'reverted' ? '已撤销' : '没有可安全撤销的原写入'}); continue; }
    assertScope(host, record, policy);
    const effect = effects(record, host.core, host.store);
    if (!await sourceCurrent(host, effect)) { targets.push({coreOperationId: coreId, available: false, reason: '这项涉及的原记录后来已修改，不能覆盖后续记录'}); continue; }
    targets.push({coreOperationId: coreId, available: true, toolName: record.toolName, originalOutput: record.result.output, undoSha256: identity(record, host.core), effects: effect});
  }
  return {fixtureOnly: true, undoProtocolVersion: 1, targetOperationId: id, receiptSha256: historyDigest(op.receipt), targets};
}
export async function prepareExplicitUndo(state, c, host) {
  validateCommand(c); const {op, ids} = origin(state, c.targetOperationId);
  check(historyDigest(op.receipt) === c.expectedReceiptSha256 && ids.includes(c.targetCoreOperationId), '原操作回执或所选保存项已变化');
  const doc = await ledger(host), record = doc.records.find(row => row.operationId === c.targetCoreOperationId), policy = host.core.contextDataPolicy(host.store);
  check(!doc.records.some(row => row.operationId === 'shared:' + c.id), '此请求编号已被原核心账本使用，未开始撤销');
  check(record?.status === 'verified' && record.trigger === 'user' && record.result?.undo, '所选操作已经撤销或不可安全撤销');
  check(identity(record, host.core) === c.expectedUndoSha256, '原操作的撤销依据已变化'); assertScope(host, record, policy);
  const effect = effects(record, host.core, host.store), tasks = (await host.store.readTaskDb({readOnly: true})).tasks;
  check(await sourceCurrent(host, effect), '所选操作涉及的原记录后来已修改，未撤销');
  return {kind: 'explicit-undo', command: copy(c), operationId: 'shared:' + c.id, targetCoreOperationId: c.targetCoreOperationId, targetIdentity: c.expectedUndoSha256, effect, policy,
    untouchedTasksRevision: untouched(host.core, tasks, new Set(effect.tasks.map(row => row.id)))};
}
async function verifyRestored(host, plan) {
  const record = (await ledger(host)).records.find(row => row.operationId === plan.targetCoreOperationId);
  check(record?.status === 'reverted' && typeof record.revertedAt === 'string' && identity(record, host.core) === plan.targetIdentity, '指定撤销尚未取得原账本结算', 503);
  const tasks = (await host.store.readTaskDb({readOnly: true})).tasks;
  for (const row of plan.effect.tasks) { const task = tasks.find(t => t.id === row.id); check((task ? host.core.recordRevision(task) : null) === row.afterRevision, '指定撤销任务读回不同', 503); }
  check(untouched(host.core, tasks, new Set(plan.effect.tasks.map(row => row.id))) === plan.untouchedTasksRevision, '指定撤销影响了其他任务', 503);
  for (const row of plan.effect.files) { const file = host.store.getFile(row.path), raw = file ? await host.store.readPath(row.path) : null; check(sha(raw) === row.afterHash, '指定撤销原文件读回不同', 503); }
  return {success: true, output: '已撤销选定的原操作，并完成读回；没有选择其他端最近的操作。'};
}
async function settleUndoReceipt(host, plan) {
  await verifyRestored(host, plan);
  const target = (await ledger(host)).records.find(row => row.operationId === plan.targetCoreOperationId); assertScope(host, target, plan.policy);
  // The selected original reversal is already durably settled. This second,
  // metadata-only original Runtime operation binds the request to that reversal.
  // Recovery may settle this receipt; it must never dispatch the reversal again.
  const result = await host.runtime.executeLocalOperation('shared_explicit_undo', {command: copy(plan.command), targetIdentity: plan.targetIdentity, effects: copy(plan.effect)}, async store => {
    await verifyRestored({...host, store}, plan);
  }, plan.operationId, {assertCurrent: () => assertScope(host, target, plan.policy)});
  check(result.success, '原撤销已结算，回执尚待核对；没有再次执行撤销', 503);
  return result;
}
export async function executeExplicitUndo(host, plan, {readOnly}) {
  const record = (await ledger(host)).records.find(row => row.operationId === plan.targetCoreOperationId);
  assertScope(host, record, plan.policy);
  check(identity(record, host.core) === plan.targetIdentity, '撤销前原依据已变化');
  if (readOnly) return settleUndoReceipt(host, plan);
  check(record.status === 'verified', '所选操作已经撤销');
  check(await sourceCurrent(host, plan.effect), '撤销前所选原记录已变化');
  // This original API reverts the selected ledger ID in its existing Fact/WAL
  // transaction. Do not wrap it in a second local fact transaction or a model call.
  try { await host.runtime.undoOperation(plan.targetCoreOperationId); }
  catch (error) {
    if (await host.core.hasPendingFactOperation(host.store)) throw error;
    const target = (await ledger(host)).records.find(row => row.operationId === plan.targetCoreOperationId);
    if (target?.status !== 'reverted') return {success: false, output: error.message};
  }
  return settleUndoReceipt(host, plan);
}
export async function finishExplicitUndo(host, plan, actual, info, state, project) {
  check(actual.success, actual.output, 400); await verifyRestored(host, plan); await project(state);
  return {status: 'saved', taskAction: 'undoOperation', undoProtocolVersion: 1, undoCommand: copy(plan.command), coreOperationId: plan.operationId,
    undoneCoreOperationId: plan.targetCoreOperationId, coreEngine: info, undoIdentity: plan.targetIdentity, undoEffects: copy(plan.effect), targetOperationId: plan.command.targetOperationId};
}
export function validateExplicitUndo(state, doc, core, store) {
  const records = new Map((doc.records ?? []).map(row => [row.operationId, row]));
  const settled = new Set();
  for (const [id, op] of Object.entries(state.operations)) {
    const r = op.receipt, own = records.get('shared:' + id); if (!r.undoProtocolVersion && r.taskAction !== 'undoOperation' && own?.toolName !== 'shared_explicit_undo') continue;
    const c = r.undoCommand; validateCommand(c);
    check(state.executionEngine.explicitUndoApiVersion === 1 && r.undoProtocolVersion === 1 && c.id === id && sha(JSON.stringify(c)) === op.digest && r.taskAction === 'undoOperation' && r.targetOperationId === c.targetOperationId && r.coreOperationId === 'shared:' + id && r.undoneCoreOperationId === c.targetCoreOperationId && historyDigest(r.coreEngine) === historyDigest(state.executionEngine)
      && own?.toolName === 'shared_explicit_undo' && own.status === 'verified' && own.result?.success && !own.result.undo && core.operationFingerprint(own.toolName, own.arguments) === own.fingerprint && historyDigest(own.arguments.command) === historyDigest(c) && own.arguments.targetIdentity === c.expectedUndoSha256 && historyDigest(own.arguments.effects) === historyDigest(r.undoEffects), '指定撤销没有原请求');
    const {op: target, ids} = origin(state, c.targetOperationId), record = records.get(c.targetCoreOperationId);
    check(!settled.has(c.targetCoreOperationId) && target.receipt.revision < r.revision && historyDigest(target.receipt) === c.expectedReceiptSha256 && ids.includes(c.targetCoreOperationId) && record?.status === 'reverted' && record.trigger === 'user' && typeof record.revertedAt === 'string' && identity(record, core) === c.expectedUndoSha256 && r.undoIdentity === c.expectedUndoSha256 && historyDigest(r.undoEffects) === historyDigest(effects(record, core, store)), '指定撤销与原账本结算不同');
    settled.add(c.targetCoreOperationId);
  }
}
