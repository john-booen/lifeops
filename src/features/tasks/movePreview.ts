import { addDays, formatDate } from "../../date";
import { recordRevision } from "../../operationIdentity";
import { isTaskWindow, taskPlanOnDate } from "../../taskSchedule";
import type { LifeOpsTask } from "../../types";

/** A visible, absolute move request; none of its values authorize a write. */
export function tomorrowTaskMove(tasks: LifeOpsTask[], now = new Date()) {
  if (!tasks.length || new Set(tasks.map(task => task.id)).size !== tasks.length || tasks.some(task => task.status !== "active")) {
    throw new Error("所选任务已变化，请刷新后重新安排。");
  }
  const date = addDays(formatDate(now), 1);
  const rows = tasks.map(task => {
    const plan = taskPlanOnDate(task, date), end = plan.endDate || plan.date;
    const clock = isTaskWindow(task) ? "" : task.endTime || task.startTime || "";
    const conflict = !!task.dueDate && (end > task.dueDate || end === task.dueDate && !!clock && !!task.dueTime && clock > task.dueTime);
    return {taskId: task.id, title: task.title, date: plan.date, endDate: plan.endDate,
      dueDate: task.dueDate, dueTime: task.dueTime, expectedRevision: recordRevision(task), conflict};
  });
  const conflicts = rows.filter(row => row.conflict);
  const warnings = conflicts.slice(0, 3).map(row => `「${row.title}」计划至 ${row.endDate || row.date}，必须截止仍是 ${row.dueDate}${row.dueTime ? " " + row.dueTime : ""}。`);
  if (conflicts.length > warnings.length) warnings.push(`另有 ${conflicts.length - warnings.length} 项，请在任务中核对。`);
  return {date, taskIds: rows.map(row => row.taskId), expectedRevisions: Object.fromEntries(rows.map(row => [row.taskId, row.expectedRevision])), rows, conflicts,
    confirmationText: [`将所选 ${rows.length} 个进行中任务安排到明天（${date}）？`, "每项原跨天跨度和必须截止保留。", ...warnings].join("\n")};
}
