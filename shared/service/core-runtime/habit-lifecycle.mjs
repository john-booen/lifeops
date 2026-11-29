import {createHash} from 'node:crypto';
import {CommandError} from '../command-error.mjs';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';
import {validEntityDate} from '../entity-commands.mjs';
import {projectActivityFacts} from './activities.mjs';

const check = (value, message, status = 409) => { if (!value) throw new CommandError(message, status); };
const copy = value => structuredClone(value), sha = text => createHash('sha256').update(text).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const lifecycleKind = 'core-habit-delete';
const fields = {clearHabitCheckin: ['habitId', 'habitName', 'date', 'expectedHabitRevision', 'expectedCheckinRevision'], proposeHabitDelete: ['habitId', 'habitName', 'expectedHabitRevision', 'expectedCheckinsRevision']};
function validateCommand(c) {
  const allowed = fields[c?.type];
  check(allowed && /^[A-Za-z0-9-]{1,80}$/u.test(c.id ?? '') && ['mac-a', 'mac-b', 'phone'].includes(c.client) && Object.keys(c).every(k => ['id', 'client', 'type', ...allowed].includes(k)) && allowed.every(k => Object.hasOwn(c, k)), '习惯清除或删除字段不完整', 400);
  check(typeof c.habitId === 'string' && c.habitId && typeof c.habitName === 'string' && c.habitName && hash(c.expectedHabitRevision), '请核对原习惯', 400);
  if (c.type === 'clearHabitCheckin') check(validEntityDate(c.date) && hash(c.expectedCheckinRevision), '请选择有原记录版本的打卡日期', 400);
  else check(hash(c.expectedCheckinsRevision), '请核对全部原打卡记录', 400);
}
const checkinsFor = (db, id) => db.checkins.filter(row => row.habitId === id);
function target(core, db, c) {
  const habit = db.habits.find(row => row.id === c.habitId);
  check(habit && habit.name === c.habitName && core.recordRevision(habit) === c.expectedHabitRevision, '原习惯或名称已变化');
  check(core.isManualHabitSource(habit.source), '自动来源习惯请到原数据入口处理', 400);
  const records = checkinsFor(db, habit.id);
  if (c.type === 'clearHabitCheckin') {
    const row = records.find(r => r.date === c.date); check(row && core.recordRevision(row) === c.expectedCheckinRevision, '当天打卡已变化或不存在');
  } else check(core.recordRevision(records) === c.expectedCheckinsRevision, '原习惯的打卡记录已变化');
  return {habit, records};
}
async function readable(host, date) {
  const {core, store} = host, policy = core.contextDataPolicy(store), board = await store.getTaskDashboard(date, {forContext: true});
  check(core.dashboardContextData(board)?.habits.available && policy === core.contextDataPolicy(store), '习惯来源当前不可用');
  return store.readHabitDb();
}
function impact(core, db, tasks, c) {
  const {habit, records} = target(core, db, c);
  return {habitId: habit.id, habitName: habit.name, habitRevision: core.recordRevision(habit), checkinsRevision: core.recordRevision(records),
    deletedCheckins: records.map(row => ({date: row.date, revision: core.recordRevision(row)})),
    retainedTaskIds: tasks.filter(row => row.habitPunishment?.habitId === habit.id).map(row => row.id).sort(),
    retainedTasksRevision: core.recordRevision(tasks.filter(row => row.habitPunishment?.habitId === habit.id))};
}
export async function prepareHabitClear(host, c) {
  validateCommand(c); const db = await readable(host, c.date); target(host.core, db, c);
  return {kind: 'habit-lifecycle', operationId: 'shared:' + c.id, command: copy(c), policy: host.core.contextDataPolicy(host.store)};
}
export async function proposeHabitDeletion(state, c, host, now) {
  validateCommand(c); const db = await readable(host, new Date(now()).toISOString().slice(0, 10)), tasks = (await host.store.readTaskDb({readOnly: true})).tasks;
  const card = {id: 'confirmation-' + c.id, kind: lifecycleKind, sourceCommand: copy(c), impact: impact(host.core, db, tasks, c), status: 'pending', at: new Date(now()).toISOString()};
  state.confirmations.push(card); return {status: 'pending', confirmationId: card.id, habitLifecycleApiVersion: 1, impact: copy(card.impact)};
}
export async function prepareHabitDeletion(state, c, card, host, now) {
  check(Object.keys(c).every(key => ['id', 'client', 'type', 'confirmationId'].includes(key)), '确认包含不支持字段', 400);
  check(card?.kind === lifecycleKind && card.status === 'pending' && card.id === c.confirmationId, '这份习惯删除确认不可执行');
  const db = await readable(host, new Date(now()).toISOString().slice(0, 10)), tasks = (await host.store.readTaskDb({readOnly: true})).tasks;
  check(historyDigest(impact(host.core, db, tasks, card.sourceCommand)) === historyDigest(card.impact), '习惯、打卡或关联待办已变化，请重新预览');
  return {kind: 'habit-lifecycle', operationId: 'shared:' + c.id, command: copy(c), sourceCommand: copy(card.sourceCommand), impact: copy(card.impact), confirmationId: card.id, policy: host.core.contextDataPolicy(host.store)};
}
export const isHabitDeletion = card => card?.kind === lifecycleKind;
export function cancelHabitDeletion(state, c) {
  check(Object.keys(c).every(key => ['id', 'client', 'type', 'confirmationId'].includes(key)), '取消包含不支持字段', 400);
  const card = state.confirmations.find(row => row.id === c.confirmationId); check(isHabitDeletion(card), '没有这份习惯删除确认', 404);
  if (card.status === 'cancelled') return {...copy(card.cancelReceipt), replayed: true};
  check(card.status === 'pending', '已经保存，取消不会撤销原删除');
  const receipt = {status: 'saved', confirmationId: card.id, confirmationDecision: 'cancelled', habitLifecycleApiVersion: 1};
  card.status = 'cancelled'; card.cancelCommand = copy(c); card.cancelReceipt = copy(receipt); return receipt;
}
export async function executeHabitLifecycle(host, plan, {readOnly, resultFor}) {
  if (readOnly) { const result = await resultFor(plan.operationId); check(result, '原习惯操作没有已核对回执，未重新执行', 503); return result; }
  const c = plan.sourceCommand ?? plan.command, deleting = c.type === 'proposeHabitDelete';
  return host.runtime.executeLocalOperation(deleting ? 'shared_delete_habit' : 'shared_clear_habit_checkin',
    {command: copy(plan.command), ...(deleting ? {sourceCommand: copy(c), impact: copy(plan.impact), confirmationId: plan.confirmationId} : {})}, async store => {
      const db = await store.readHabitDb(); target(host.core, db, c);
      if (deleting) {
        check(historyDigest(impact(host.core, db, (await store.readTaskDb({readOnly: true})).tasks, c)) === historyDigest(plan.impact), '删除前习惯或关联记录已变化');
        await store.deleteHabit(c.habitId);
      } else await store.clearHabitCheckin(c.habitId, c.date);
    }, plan.operationId, {assertCurrent: () => check(host.core.contextDataPolicy(host.store) === plan.policy, '习惯来源权限已变化')});
}
function transaction(core, store, record) {
  const undo = originalUndo(record), file = undo.kind === 'restore_guarded_files' && undo.files.find(row => row.path === store.habitDbPath());
  check(file && typeof file.before === 'string' && typeof file.after === 'string' && sha(file.before) === file.beforeHash && sha(file.after) === file.afterHash, '习惯清除或删除缺少原事务快照');
  const before = JSON.parse(file.before), after = JSON.parse(file.after), c = record.arguments.sourceCommand ?? record.arguments.command; validateCommand(c);
  const {habit, records} = target(core, before, c), expected = copy(before);
  let removed;
  if (c.type === 'clearHabitCheckin') { removed = records.filter(row => row.date === c.date); expected.checkins = expected.checkins.filter(row => !(row.habitId === habit.id && row.date === c.date)); }
  else { removed = records; expected.habits = expected.habits.filter(row => row.id !== habit.id); expected.checkins = expected.checkins.filter(row => row.habitId !== habit.id); if (expected.habitPunishmentCheckedThrough) delete expected.habitPunishmentCheckedThrough[habit.id]; }
  check(core.recordRevision(expected) === core.recordRevision(after), '习惯清除或删除改动了其他原记录');
  check(undo.files.every(row => [store.habitDbPath(), store.habitMirrorPath()].includes(row.path)), '习惯清除或删除越出原习惯文件');
  return {habitId: habit.id, habitName: habit.name, beforeHabitRevision: core.recordRevision(habit), afterHabitRevision: c.type === 'clearHabitCheckin' ? core.recordRevision(habit) : null,
    removedCheckins: removed.map(row => ({date: row.date, revision: core.recordRevision(row)})), beforeCheckinsRevision: core.recordRevision(records), afterCheckinsRevision: core.recordRevision(checkinsFor(after, habit.id))};
}
export async function finishHabitLifecycle(host, plan, actual, info, state) {
  check(actual.success, '原核心没有保存：' + actual.output, 400);
  const ledger = await host.store.readJson(new host.core.OperationLedger(host.store).filePath, {records: []}), record = ledger.records.find(row => row.operationId === plan.operationId);
  check(record?.status === 'verified' && record.result?.success, '习惯清除或删除缺少原账本');
  const effect = transaction(host.core, host.store, record), db = await host.store.readHabitDb(), saved = db.habits.find(row => row.id === effect.habitId);
  check((saved ? host.core.recordRevision(saved) : null) === effect.afterHabitRevision && host.core.recordRevision(checkinsFor(db, effect.habitId)) === effect.afterCheckinsRevision, '习惯清除或删除读回不符');
  state.coreActivities ??= {version: 1, habits: {}, checkins: {}, ideas: {}}; state.coreActivities.habits[effect.habitId] = null;
  for (const row of effect.removedCheckins) state.coreActivities.checkins[JSON.stringify([effect.habitId, row.date])] = null;
  await projectActivityFacts(state, host);
  const receipt = {status: 'saved', habitLifecycleApiVersion: 1, habitLifecycleAction: plan.sourceCommand ? 'deleteHabit' : 'clearHabitCheckin', coreOperationId: plan.operationId, coreEngine: info, effect,
    ...(plan.confirmationId ? {confirmationId: plan.confirmationId, retainedTaskIds: copy(plan.impact.retainedTaskIds)} : {})};
  if (plan.confirmationId) { const card = state.confirmations.find(row => row.id === plan.confirmationId); card.status = 'saved'; card.receipt = copy(receipt); }
  return receipt;
}
export function validateHabitLifecycle(state, ledger, core, store) {
  const records = new Map((ledger.records ?? []).map(row => [row.operationId, row]));
  for (const card of state.confirmations.filter(isHabitDeletion)) {
    validateCommand(card.sourceCommand); const op = state.operations[card.sourceCommand.id];
    check(card.id === 'confirmation-' + card.sourceCommand.id && ['pending', 'saved', 'cancelled'].includes(card.status) && op?.digest === sha(JSON.stringify(card.sourceCommand)) && op.receipt.confirmationId === card.id && op.receipt.status === 'pending' && historyDigest(op.receipt.impact) === historyDigest(card.impact), '习惯删除确认没有原预览');
    const c = card.sourceCommand, i = card.impact;
    check(i.habitId === c.habitId && i.habitName === c.habitName && i.habitRevision === c.expectedHabitRevision && i.checkinsRevision === c.expectedCheckinsRevision && Array.isArray(i.deletedCheckins) && i.deletedCheckins.every(row => validEntityDate(row.date) && hash(row.revision)) && Array.isArray(i.retainedTaskIds) && hash(i.retainedTasksRevision), '习惯删除预览与原目标不同');
    if (card.status === 'cancelled') {
      const command = card.cancelCommand, r = state.operations[command?.id];
      check(command?.type === 'cancelConfirmation' && command.confirmationId === card.id && Object.keys(command).every(k => ['id', 'client', 'type', 'confirmationId'].includes(k)) && r?.digest === sha(JSON.stringify(command)) && r.receipt.confirmationDecision === 'cancelled' && r.receipt.confirmationId === card.id && !r.receipt.coreOperationId && historyDigest(card.cancelReceipt) === historyDigest({status: 'saved', confirmationId: card.id, confirmationDecision: 'cancelled', habitLifecycleApiVersion: 1}), '习惯删除取消缺少原回执');
    }
    if (card.status === 'saved') check(card.receipt?.habitLifecycleAction === 'deleteHabit' && Object.values(state.operations).some(row => row.receipt.coreOperationId === card.receipt.coreOperationId && row.receipt.confirmationId === card.id), '习惯删除确认没有原保存回执');
  }
  for (const [id, op] of Object.entries(state.operations)) {
    const r = op.receipt, record = records.get('shared:' + id);
    if (r.habitConfirmationReplayCommand) {
      const command = r.habitConfirmationReplayCommand, card = state.confirmations.find(row => row.id === r.confirmationId);
      const {habitConfirmationReplayCommand: _, replayed, operationId, revision, persisted, ...original} = r;
      const originalRecord = records.get(r.coreOperationId), originalId = originalRecord?.arguments?.command?.id, source = state.operations[originalId];
      check(command.id === id && command.type === 'confirm' && command.confirmationId === card?.id && Object.keys(command).every(k => ['id', 'client', 'type', 'confirmationId'].includes(k)) && op.digest === sha(JSON.stringify(command)) && isHabitDeletion(card) && card.status === 'saved' && replayed === true && historyDigest(original) === historyDigest(card.receipt)
        && originalId !== id && originalRecord?.toolName === 'shared_delete_habit' && source?.receipt.habitLifecycleAction === 'deleteHabit' && !source.receipt.habitConfirmationReplayCommand, '习惯删除重复确认没有原回执');
      continue;
    }
    if (!r.habitLifecycleAction && !['shared_delete_habit', 'shared_clear_habit_checkin'].includes(record?.toolName)) continue;
    const c = record?.arguments?.command;
    check(state.executionEngine.habitLifecycleApiVersion === 1 && r.habitLifecycleApiVersion === 1 && record && ['verified', 'reverted'].includes(record.status) && record.result?.success && c?.id === id && sha(JSON.stringify(c)) === op.digest && r.coreOperationId === record.operationId && historyDigest(r.coreEngine) === historyDigest(state.executionEngine), '习惯清除或删除回执没有原请求');
    const effect = transaction(core, store, record);
    check(historyDigest(r.effect) === historyDigest(effect) && Object.hasOwn(state.coreActivities?.habits ?? {}, effect.habitId) && effect.removedCheckins.every(row => Object.hasOwn(state.coreActivities?.checkins ?? {}, JSON.stringify([effect.habitId, row.date]))), '习惯清除或删除回执与原事务不同');
    if (record.toolName === 'shared_delete_habit') {
      const card = state.confirmations.find(row => row.id === r.confirmationId);
      check(c.type === 'confirm' && c.confirmationId === card?.id && isHabitDeletion(card) && card.status === 'saved' && card.receipt.coreOperationId === record.operationId && historyDigest(record.arguments.sourceCommand) === historyDigest(card.sourceCommand) && historyDigest(record.arguments.impact) === historyDigest(card.impact) && historyDigest(r.retainedTaskIds) === historyDigest(card.impact.retainedTaskIds) && historyDigest(effect.removedCheckins) === historyDigest(card.impact.deletedCheckins) && r.habitLifecycleAction === 'deleteHabit', '习惯删除没有完整原确认');
    } else check(c.type === 'clearHabitCheckin' && r.habitLifecycleAction === 'clearHabitCheckin' && !r.confirmationId, '单日清除回执类型不同');
  }
}
