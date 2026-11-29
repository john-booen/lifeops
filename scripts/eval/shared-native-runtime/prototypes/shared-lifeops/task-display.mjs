export function taskPlanText(task){
  if(typeof task.corePlanLabel==='string')return task.corePlanLabel+(task.coreDeadlineLabel?' · '+task.coreDeadlineLabel:'');
  if(!task.date)return '尚未安排日期';
  const dates=task.endDate&&task.endDate!==task.date?task.date+' → '+task.endDate:task.date;
  return dates+' · '+(task.scheduleMode==='window'?'期间完成':'固定安排');
}
