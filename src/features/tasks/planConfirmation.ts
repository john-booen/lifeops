import type { ToolCallResult } from "../../agentRuntime";
import { readContextTasks } from "../../contextData";
import { recordRevision } from "../../operationIdentity";
import type { StoreHost } from "../../store/settingsSlice";
import { taskScheduleLabel, taskScheduleMode } from "../../taskSchedule";
import { TASK_SCHEDULE_FIELDS, taskPlanUpdate } from "./scheduleUpdate";
import { taskDeadlineLabel } from "./deadlineInput";
import {taskScheduleInput} from './scheduleInput';
import {buildTaskFromInput} from '../../vaultApi';
import {explicitReminderClock} from '../../taskReference';
import {stripTaskWaitSuffix} from './creationPolicy';
import {formatDate,normalizeJournalDate} from '../../date';
import {rescheduledTaskPlan} from './rescheduleInput';
import {resolveTaskByReference} from '../../toolRegistry';

/** Freeze the exact existing records shown in a batch's confirmation preview. */
export async function bindTaskPlanConfirmation(store: StoreHost, batch: ToolCallResult,userMessage=''): Promise<void> {
  const action = batch.actions[0], calls = action?.toolBatch;
  if (action?.type !== "tool_batch" || !calls?.some(call => ['update_tasks','create_task','reschedule_task'].includes(call.name))) return;
  try {
    const instant=new Date(),baseDate=formatDate(instant);
    const { tasks } = await readContextTasks(store), original = structuredClone(calls), preview: string[] = [];
    // Legacy single-point moves share the canonical batch executor and its
    // version binding. Do not leave raw title/date calls on a confirmation card.
    const moves: Record<string, unknown>[] = [];
    for (const call of original.filter(call => call.name === 'reschedule_task')) {
      const ref = call.arguments.taskIdOrTitle;
      const found = typeof ref === 'string' ? await resolveTaskByReference(store, ref, true) : undefined;
      if (found?.kind !== 'match' || !tasks.some(task => task.id === found.item.id)) throw Error('改期对象无法唯一核对，原安排保留。');
      moves.push({taskIdOrTitle: found.item.id, ...rescheduledTaskPlan(found.item, call.arguments, baseDate)});
    }
    let inserted = false;
    const frozen = original.flatMap(call => {
      if (call.name !== 'reschedule_task') return [call];
      if (inserted) return [];
      inserted = true; return [{...call, name: 'update_tasks', arguments: {updates: moves}}];
    });
    const completedTargets = new Set<string>();
    for (const call of frozen) {
      if(call.name==='create_task'){
        if(typeof call.arguments.title!=='string'||!call.arguments.title.trim())throw Error('新任务缺少具体标题，尚未保存。');
        const schedule=taskScheduleInput(call.arguments,{baseDate,reminderClock:explicitReminderClock(stripTaskWaitSuffix(userMessage)),bindReminderPoint:true});
        const other=Object.fromEntries(Object.entries(call.arguments).filter(([key])=>!['date','time','endDate','startTime','endTime','scheduleMode','dueDate','dueTime','estimateMin'].includes(key)));
        call.arguments={...other,...schedule};
        const task=buildTaskFromInput({title:call.arguments.title as string,...call.arguments},instant);
        preview.push(`新建「${task.title}」：${[task.date||'未安排日期',taskScheduleLabel(task),taskDeadlineLabel(task),task.estimateMin!==undefined?'预计用时'+task.estimateMin+'分钟':''].filter(Boolean).join('；')}`);continue;
      }
      if(call.name==='complete_task'){
        const ref=call.arguments.taskIdOrTitle;
        const found=typeof ref==='string'?await resolveTaskByReference(store,ref):undefined;
        if(found?.kind!=='match'||found.item.status!=='active'||!tasks.some(task=>task.id===found.item.id))throw Error('完成对象无法唯一核对，原任务保留。');
        if(completedTargets.has(found.item.id))throw Error('整份安排重复登记同一原任务完成，尚未保存，请保留一项完成操作。');
        completedTargets.add(found.item.id);
        const date=call.arguments.date===undefined?baseDate:typeof call.arguments.date==='string'?normalizeJournalDate(call.arguments.date,baseDate):'';
        if(!date||date>baseDate)throw Error('完成日期须为有效的今天或过去日期。');
        call.arguments={...call.arguments,taskIdOrTitle:found.item.id,date,expectedRevision:recordRevision(found.item)};
        preview.push(`完成「${found.item.title}」；完成日期：${date}${typeof call.arguments.note==='string'&&call.arguments.note?'；备注：'+call.arguments.note:''}`);continue;
      }
      if (call.name !== "update_tasks") {
        preview.push(call.name === "create_task" ? `新建「${String(call.arguments.title ?? "")}」${call.arguments.date ? `，${call.arguments.date}` : ""}`
          : `另含一项操作：${call.name}（${JSON.stringify(call.arguments)}）`);
        continue;
      }
      if (!Array.isArray(call.arguments.updates)) throw Error("计划修改清单无效，请重新准备。");
      for (const row of call.arguments.updates) {
        if (!row || typeof row !== "object" || Array.isArray(row)) throw Error("计划修改格式需要核对。");
        const matches = tasks.filter(task => task.id === row.taskIdOrTitle || task.title === row.taskIdOrTitle);
        if (matches.length !== 1) throw Error("计划中有任务无法唯一定位，请先核对标题；原安排保留。");
        const before = matches[0];
        // A repeated old title/note is preservation, not a requested edit.
        for (const key of ["title", "note"] as const) if (Object.prototype.hasOwnProperty.call(row, key)
          && Object.is(before[key], row[key])) delete row[key];
        const frozenPlan = taskPlanUpdate(before, row,baseDate);
        // The displayed dates and approved payload must keep the same meaning
        // if confirmation happens after midnight or a later restart.
        Object.assign(row, frozenPlan);
        const next = { ...before, ...frozenPlan };
        // A model may echo list_tasks' derived mode even though the user only
        // changed clocks. Preserve the original metadata unless the mode is
        // different or is needed to keep that meaning under the new dates.
        if (row.scheduleMode !== undefined && row.scheduleMode === taskScheduleMode(before)
          && taskScheduleMode({ ...next, scheduleMode: before.scheduleMode }) === row.scheduleMode) delete row.scheduleMode;
        row.taskIdOrTitle = before.id; row.expectedRevision = recordRevision(before);
        const oldPlan = [before.date, taskScheduleLabel(before)].filter(Boolean).join(" ") || "未排时间";
        const newPlan = [next.date, taskScheduleLabel(next)].filter(Boolean).join(" ") || "未排时间";
        const plan = TASK_SCHEDULE_FIELDS.some(key => row[key] !== undefined) ? `：${oldPlan} → ${newPlan}` : "";
        const deadline = row.dueDate !== undefined || row.dueTime !== undefined ? `；${taskDeadlineLabel(before) || "未另设必须截止"} → ${taskDeadlineLabel(next) || "清除必须截止"}` : "";
        preview.push(`「${before.title}」${plan}${deadline}${row.title !== undefined ? `；新标题「${row.title}」` : ""}${row.note !== undefined ? `；新备注：${row.note}` : ""}`);
      }
    }
    action.toolBatch = frozen; action.id = `proposal:batch:${recordRevision(frozen)}`; batch.callId = action.id;
    action.content = preview.map((line, index) => `${index + 1}. ${line}`).join("\n");
    action.description = "核对整份调整后，点击确认；只有这一份相邻计划时也可回复“确认”或“确定”。记录变化后旧计划不执行。";
  } catch (error) {
    batch.success = false; batch.actions = [];
    batch.output = error instanceof Error ? error.message : "这份计划未能核对，原安排保留。";
  }
}
