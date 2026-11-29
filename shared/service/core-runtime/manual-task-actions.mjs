import {createHash} from 'node:crypto';
import {CommandError} from '../command-error.mjs';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';
import {TASK_FORM_FIELDS} from '../task-editor.mjs';
import {validateTaskFormFields} from './task-form-fields.mjs';
import {MANUAL_TASK_INPUT_FIELDS} from '../idea-task-command.mjs';

export const MANUAL_TASK_TYPES = new Set(['createManualTask', 'duplicateTask', 'skipRepeatedTask', 'abandonTask', 'setTaskQuadrant', 'moveTaskOrder']);
const clone = value => structuredClone(value);
const check = (value, message, status = 409) => { if (!value) throw new CommandError(message, status); };
const sha = value => createHash('sha256').update(value).digest('hex');
const priorities = ['high', 'medium', 'low', 'none'];
const quadrants = ['important-urgent', 'important-not-urgent', 'not-important-urgent', 'not-important-not-urgent'];
const inputFields = MANUAL_TASK_INPUT_FIELDS;
export const manualTaskSource = operationId => 'lifeops-shared-manual:' + operationId;
// Order edits bind the entire observed task set, including a neighbour changed
// on another device. A target-only version cannot protect a swap.
export const manualTasksRevision = tasks => historyDigest(tasks.map(row => [row.id, row.coreRecordRevision]).sort(([a], [b]) => a.localeCompare(b)));
const databaseRevision = (core, tasks) => manualTasksRevision(tasks.map(row => ({id: row.id, coreRecordRevision: core.recordRevision(row)})));
export const hasManualTaskApi = core => ['sortTasks', 'nextRepeatedTaskDates', 'addDays'].every(key => typeof core.taskFormUtilities?.[key] === 'function');

function validDate(value, utilities) { return typeof value === 'string' && utilities.normalizeJournalDate(value) === value && !!value; }
export function validateManualTaskInput(input, core) {
  check(input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(key => inputFields.includes(key)), '手动任务包含不支持字段', 400);
  const schedule = Object.fromEntries(TASK_FORM_FIELDS.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  let normalized;
  try { normalized = {...input, ...validateTaskFormFields(schedule, null, core.taskFormUtilities)}; }
  catch (error) { throw new CommandError(error.message, 400); }
  for (const [key, max] of [['category', 100], ['project', 200], ['note', 16000]]) if (Object.hasOwn(input, key)) {
    check(typeof input[key] === 'string' && input[key].length <= max, '任务文字字段无效', 400); normalized[key] = input[key].trim();
  }
  check(normalized.category !== 'punishment', '补偿待办由原习惯规则生成', 400);
  for (const [key, values] of [['priority', priorities], ['quadrant', quadrants], ['repeatUnit', ['none', 'day', 'week', 'month']]]) if (Object.hasOwn(input, key)) check(values.includes(input[key]), '任务枚举字段无效', 400);
  if (Object.hasOwn(input, 'estimateMin')) check(Number.isSafeInteger(input.estimateMin) && input.estimateMin >= 1 && input.estimateMin <= 10080, '预计分钟数无效', 400);
  if (Object.hasOwn(input, 'repeatInterval')) check(Number.isSafeInteger(input.repeatInterval) && input.repeatInterval >= 1 && input.repeatInterval <= 365, '重复间隔无效', 400);
  if (Object.hasOwn(input, 'repeatUntil')) check(input.repeatUntil === '' || validDate(input.repeatUntil, core.taskFormUtilities), '重复结束日期无效', 400);
  const preview = core.taskFormUtilities.buildTaskFromInput(normalized, new Date('2000-01-01T00:00:00Z'), () => 'manual-preview');
  core.taskFormUtilities.validateTaskRecords([preview]);
  return normalized;
}
function validateCommand(c, core) {
  check(MANUAL_TASK_TYPES.has(c.type), '不支持的手动任务操作', 400);
  const extras = c.type === 'createManualTask' ? ['input'] : ['taskId', 'taskTitle', 'expectedVersion', ...(c.type === 'duplicateTask' ? ['date'] : c.type === 'setTaskQuadrant' ? ['quadrant'] : c.type === 'moveTaskOrder' ? ['direction', 'expectedTasksRevision'] : [])];
  check(Object.keys(c).every(key => ['id', 'client', 'type', ...extras].includes(key)), '手动任务操作包含不支持字段', 400);
  if (c.type === 'createManualTask') return validateManualTaskInput(c.input, core);
  check(typeof c.taskId === 'string' && c.taskId && typeof c.taskTitle === 'string' && c.taskTitle && Number.isSafeInteger(c.expectedVersion) && c.expectedVersion > 0, '请提供原任务及版本', 400);
  if (c.type === 'duplicateTask') check(validDate(c.date, core.taskFormUtilities), '复制日期无效', 400);
  if (c.type === 'setTaskQuadrant') check(quadrants.includes(c.quadrant), '任务象限无效', 400);
  if (c.type === 'moveTaskOrder') check(['up', 'down'].includes(c.direction) && /^[a-f0-9]{64}$/u.test(c.expectedTasksRevision ?? ''), '顺序或任务集版本无效', 400);
  return null;
}
function targetFor(core, tasks, c) {
  const task = tasks.find(row => row.id === c.taskId);
  check(task && task.title === c.taskTitle, '原任务不存在或标题已变化');
  check(task.status === 'active', '此入口只操作进行中任务', 400);
  if (c.type === 'skipRepeatedTask') check(task.repeatUnit !== 'none' && !!task.date, '只有已安排日期的重复任务才能跳过本次', 400);
  if (c.type === 'setTaskQuadrant') check(task.quadrant !== c.quadrant, '任务已在所选象限', 400);
  if (c.type === 'moveTaskOrder') {
    const sorted = tasks.slice().sort(core.taskFormUtilities.sortTasks), index = sorted.findIndex(row => row.id === task.id), other = sorted[index + (c.direction === 'up' ? -1 : 1)];
    check(other && other.sortOrder !== task.sortOrder, '这个位置没有可调整的相邻顺序', 400);
  }
  return task;
}
export async function prepareManualTask(state, c, host) {
  check(hasManualTaskApi(host.core), '缺少同版原任务操作规则', 400);
  const input = validateCommand(c, host.core), plan = {kind: 'manual-task', operationId: 'shared:' + c.id, command: clone(c), ...(input ? {input} : {})};
  if (c.type === 'createManualTask') return plan;
  const row = state.tasks.find(task => task.id === c.taskId);
  check(row && row.version === c.expectedVersion && row.title === c.taskTitle, '任务已在另一端更新，请刷新后核对');
  const tasks = (await host.store.readTaskDb({readOnly: true})).tasks, task = targetFor(host.core, tasks, c);
  check(host.core.recordRevision(task) === row.coreRecordRevision, '原任务已变化，未开始保存');
  plan.expectedRevision = row.coreRecordRevision;
  if (c.type === 'moveTaskOrder') {
    check(c.expectedTasksRevision === manualTasksRevision(state.tasks) && c.expectedTasksRevision === databaseRevision(host.core, tasks), '任务顺序或相邻任务已变化');
    plan.expectedTasksRevision = c.expectedTasksRevision;
  }
  return plan;
}
export async function executeManualTask(host, plan, {readOnly, resultFor}) {
  if (readOnly) { const result = await resultFor(plan.operationId); check(result, '手动任务原保存尚无可核对回执，未重新执行', 503); return result; }
  const c = plan.command;
  return host.runtime.executeLocalOperation('shared_manual_task_' + c.type,
    {command: clone(c), ...(plan.expectedRevision ? {expectedRevision: plan.expectedRevision} : {}), ...(plan.expectedTasksRevision ? {expectedTasksRevision: plan.expectedTasksRevision} : {})},
    async store => {
      if (c.type === 'createManualTask') { await store.createTask({...plan.input, source: manualTaskSource(plan.operationId)}); return; }
      const tasks = (await store.readTaskDb({readOnly: true})).tasks, task = targetFor(host.core, tasks, c);
      check(host.core.recordRevision(task) === plan.expectedRevision, '保存前原任务已变化');
      if (c.type === 'moveTaskOrder') check(databaseRevision(host.core, tasks) === plan.expectedTasksRevision, '保存前任务顺序已变化');
      if (c.type === 'duplicateTask') await store.duplicateTaskToDate(task.id, c.date);
      else if (c.type === 'skipRepeatedTask') await store.skipRepeatedTask(task.id);
      else if (c.type === 'abandonTask') await store.abandonTask(task.id);
      else if (c.type === 'setTaskQuadrant') await store.moveTaskToQuadrant(task.id, c.quadrant);
      else await store.moveTaskOrder(task.id, c.direction);
    }, plan.operationId);
}
export function taskSnapshot(record, taskDbPath) {
  const undo = originalUndo(record), file = undo.kind === 'restore_guarded_files' && undo.files.find(row => row.path === taskDbPath);
  check(file && typeof file.before === 'string' && typeof file.after === 'string' && sha(file.before) === file.beforeHash && sha(file.after) === file.afterHash, '手动任务缺少有效原事务快照');
  const before = JSON.parse(file.before).tasks, after = JSON.parse(file.after).tasks;
  check(Array.isArray(before) && Array.isArray(after), '手动任务原快照无效');
  return {before, after};
}
const immutableEffects = new WeakMap();
function summarize(core, record, path) {
  const cached = Object.isFrozen(record) && immutableEffects.get(record);
  if (cached?.path === path && cached.core === core) return cached.effects;
  const effects = summarizeOriginal(core, record, path);
  if (Object.isFrozen(record)) immutableEffects.set(record, {path, core, effects});
  return effects;
}
function summarizeOriginal(core, record, path) {
  const {before, after} = taskSnapshot(record, path), c = record.arguments.command;
  validateCommand(c, core);
  const prior = new Map(before.map(row => [row.id, row])), current = new Map(after.map(row => [row.id, row]));
  check(prior.size === before.length && current.size === after.length && before.every(row => current.has(row.id)), '手动任务原事务删除或重复了任务');
  const created = after.filter(row => !prior.has(row.id)), changed = before.filter(row => core.recordRevision(row) !== core.recordRevision(current.get(row.id)));
  const source = c.type === 'createManualTask' ? null : targetFor(core, before, c);
  if (source) check(core.recordRevision(source) === record.arguments.expectedRevision, '手动任务原版本与事务不符');
  if (c.type === 'createManualTask' || c.type === 'duplicateTask') {
    check(created.length === 1 && changed.length === 0, '手动新建或复制没有唯一新增任务');
    const saved = created[0];
    if (c.type === 'createManualTask') {
      const wanted = core.taskFormUtilities.buildTaskFromInput({...validateManualTaskInput(c.input, core), source: manualTaskSource(record.operationId)}, new Date(saved.createdAt), () => saved.id);
      check(core.recordRevision(wanted) === core.recordRevision(saved), '手动新建内容与原请求不同');
    } else {
      const duration = source.endDate ? Math.round((Date.parse(source.endDate + 'T00:00:00Z') - Date.parse(source.date + 'T00:00:00Z')) / 86400000) : null;
      const expectedInput = Object.fromEntries(['title', 'priority', 'quadrant', 'category', 'estimateMin', 'ideaId', 'learningTrackId', 'project', 'scheduleMode', 'time', 'startTime', 'endTime', 'dueDate', 'dueTime', 'repeatUnit', 'repeatInterval', 'repeatUntil', 'note', 'source', 'sourceNotePath'].filter(key => source[key] !== undefined).map(key => [key, source[key]]));
      const wanted = core.taskFormUtilities.buildTaskFromInput({...expectedInput, date: c.date, endDate: duration === null ? '' : core.taskFormUtilities.addDays(c.date, duration), parentTaskId: source.parentTaskId || source.id}, new Date(saved.createdAt), () => saved.id);
      check(core.recordRevision(wanted) === core.recordRevision(saved), '复制内容或跨天期限与原任务不同');
    }
  } else {
    check(created.length === 0, '手动修改不能新建任务');
    if (c.type === 'moveTaskOrder') {
      check(record.arguments.expectedTasksRevision === c.expectedTasksRevision && databaseRevision(core, before) === c.expectedTasksRevision, '调整顺序缺少完整任务集版本');
      const sorted = before.slice().sort(core.taskFormUtilities.sortTasks), index = sorted.findIndex(row => row.id === source.id), other = sorted[index + (c.direction === 'up' ? -1 : 1)];
      check(changed.length === 2 && changed.some(row => row.id === source.id) && changed.some(row => row.id === other.id), '调整顺序改动了其他任务');
      for (const row of changed) { const saved = current.get(row.id), wanted = {...row, sortOrder: row.id === source.id ? other.sortOrder : source.sortOrder, updatedAt: saved.updatedAt}; check(core.recordRevision(saved) === core.recordRevision(wanted), '顺序交换与原相邻任务不同'); }
    } else {
      check(changed.length === 1 && changed[0].id === source.id, '手动修改改动了其他任务');
      const saved = current.get(source.id); let wanted = {...source, updatedAt: saved.updatedAt};
      if (c.type === 'abandonTask') wanted.status = 'abandoned';
      else if (c.type === 'setTaskQuadrant') wanted.quadrant = c.quadrant;
      else { const dates = core.taskFormUtilities.nextRepeatedTaskDates(source); wanted = source.repeatUntil && dates.date > source.repeatUntil ? {...wanted, status: 'abandoned', note: source.note ? source.note + '\n\n已跳过最后一次重复任务。' : '已跳过最后一次重复任务。'} : {...wanted, ...dates}; }
      check(core.recordRevision(saved) === core.recordRevision(wanted), '手动任务结果与原事务规则不同');
    }
  }
  const taskIds = [...created.map(row => row.id), ...changed.map(row => row.id)];
  return {taskIds, beforeRevisions: Object.fromEntries(taskIds.map(id => [id, prior.has(id) ? core.recordRevision(prior.get(id)) : null])), afterRevisions: Object.fromEntries(taskIds.map(id => [id, core.recordRevision(current.get(id))]))};
}
export async function finishManualTask(host, plan, actual, info, state, project) {
  check(actual.success, '原核心未保存手动任务：' + actual.output, 400);
  const ledger = await host.store.readJson(new host.core.OperationLedger(host.store).filePath, {version: 1, records: []}), record = ledger.records.find(row => row.operationId === plan.operationId);
  check(record?.status === 'verified' && record.result?.success, '手动任务缺少已核对原账本');
  const effects = summarize(host.core, record, host.store.taskDbPath()), c = plan.command;
  if (c.type === 'duplicateTask') {
    const captureId = state.coreTaskCaptures[c.taskId]; if (captureId) state.coreTaskCaptures[effects.taskIds[0]] = captureId;
  }
  await project(state);
  return {status: 'saved', taskAction: c.type, manualTaskApiVersion: 1, coreOperationId: plan.operationId, coreEngine: info, ...effects,
    taskId: c.type === 'createManualTask' || c.type === 'duplicateTask' ? effects.taskIds[0] : c.taskId,
    ...(c.type === 'duplicateTask' ? {sourceTaskId: c.taskId} : {}), taskVersions: Object.fromEntries(effects.taskIds.map(id => [id, state.tasks.find(row => row.id === id).version]))};
}
/** The ledger and its original guarded undo are the evidence. No display text,
 * client-supplied ID, or guessed matching title can stand in for a saved task. */
export function validateManualTaskReceipts(state, ledger, taskDbPath, core) {
  const records = new Map((ledger.records ?? []).map(row => [row.operationId, row]));
  for (const [id, row] of Object.entries(state.operations)) {
    const r = row.receipt, record = records.get('shared:' + id);
    if (!r.manualTaskApiVersion && !record?.toolName?.startsWith('shared_manual_task_')) continue;
    check(state.executionEngine.manualTaskApiVersion === 1 && hasManualTaskApi(core) && r.manualTaskApiVersion === 1, '缺少手动任务协议');
    const c = record?.arguments?.command;
    check(record && ['verified', 'reverted'].includes(record.status) && record.result?.success && c?.id === id && sha(JSON.stringify(c)) === row.digest && record.toolName === 'shared_manual_task_' + c.type && r.taskAction === c.type && r.coreOperationId === record.operationId && historyDigest(r.coreEngine) === historyDigest(state.executionEngine), '手动任务回执缺少对应原请求');
    const effects = summarize(core, record, taskDbPath);
    for (const key of ['taskIds', 'beforeRevisions', 'afterRevisions']) check(historyDigest(r[key]) === historyDigest(effects[key]), '手动任务回执与原事务不同');
    check(r.taskId === (['createManualTask', 'duplicateTask'].includes(c.type) ? effects.taskIds[0] : c.taskId) && (c.type === 'duplicateTask' ? r.sourceTaskId === c.taskId : !Object.hasOwn(r, 'sourceTaskId')), '手动任务回执目标不符');
    check(Object.keys(r.taskVersions ?? {}).length === effects.taskIds.length && effects.taskIds.every(taskId => Number.isSafeInteger(r.taskVersions[taskId]) && r.taskVersions[taskId] >= 1 && state.coreTaskVersions[taskId]?.version >= r.taskVersions[taskId]), '手动任务回执缺少任务版本');
  }
}
