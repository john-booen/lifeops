/** Render common direct-form cards without guessing unsupported generic fields. */
export function renderDirectTaskConfirmation({row,state,card,node,button,enqueue,taskPlanText}){
 if(row.kind==='core-task-move-form'){
  card.append(node('h3','整批改期：'+row.changes.length+'项 → '+row.sourceCommand.targetDate));
  for(const change of row.changes)card.append(node('p',change.title),node('small','原安排：'+taskPlanText(change.before)),node('small','新安排：'+taskPlanText(change.after)));
  for(const warning of row.deadlineWarnings)card.append(node('p','「'+warning.title+'」计划结束晚于必须截止 '+warning.dueDate+(warning.dueTime?' '+warning.dueTime:'')+'；必须截止保持原值。','error'));
  const stale=row.changes.some(change=>{const current=state.tasks.find(t=>t.id===change.taskId);return !current||current.version!==change.baseVersion||current.coreRecordRevision!==change.baseRevision;});
  if(stale)card.append(node('p','有任务在另一端更新，整份确认已过期。全部当前任务保留，请重新预览。','error'));
  else card.append(button('确认整批改期',()=>enqueue('confirm',{confirmationId:row.id})));
  card.append(button('取消整批改期',()=>enqueue('cancelConfirmation',{confirmationId:row.id})));return true;
 }
 if(row.kind==='core-task-delete-form'){
  card.append(node('h3','删除任务「'+row.sourceCommand.taskTitle+'」'),node('p','按准确编号删除；同名的其他任务保留。'));
  const current=state.tasks.find(t=>t.id===row.sourceCommand.taskId);
  if(!current||current.version!==row.sourceCommand.expectedVersion||current.coreRecordRevision!==row.baseRevision)card.append(node('p','这份删除确认已过期，当前任务保留，请重新预览。','error'));
  else card.append(button('确认删除任务',()=>enqueue('confirm',{confirmationId:row.id})));
  card.append(button('取消删除任务',()=>enqueue('cancelConfirmation',{confirmationId:row.id})));return true;
 }
 return false;
}
