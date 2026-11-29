/** Shared command validation only; the canonical core performs the effect. */
export function taskCompletionTarget(state,command,check){
 check(Object.keys(command).every(key=>['id','client','type','taskId','completed','expectedVersion'].includes(key))&&typeof command.completed==='boolean','任务完成操作无效',400);
 const before=state.tasks.find(row=>row.id===command.taskId);check(before,'任务不存在',404);
 check(Number.isSafeInteger(command.expectedVersion)&&command.expectedVersion===before.version,'任务已在另一端更新，请查看当前内容后再操作',409);return before;
}
