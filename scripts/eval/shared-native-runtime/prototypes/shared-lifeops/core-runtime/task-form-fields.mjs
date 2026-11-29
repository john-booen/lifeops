import{TASK_FORM_FIELDS}from'../task-editor.mjs';
const check=(value,message)=>{if(!value)throw Error(message+'；原任务保留');};
/** Form transport validation; schedule classification and record validation remain canonical. */
export function validateTaskFormFields(fields,before,utilities){
 check(utilities&&typeof utilities.validateTaskSchedule==='function'&&typeof utilities.validateTaskRecords==='function','缺少同版原任务表单规则');check(fields&&typeof fields==='object'&&!Array.isArray(fields)&&Object.keys(fields).length>0&&Object.keys(fields).every(field=>TASK_FORM_FIELDS.includes(field)),'任务表单字段无效');const patch={};
 for(const[field,value]of Object.entries(fields)){check(typeof value==='string','任务字段须为文字');patch[field]=value.trim();if(field==='title')check(patch[field]&&patch[field].length<=1000&&!/[\r\n]/u.test(patch[field]),'请核对任务标题');else if(['date','endDate','dueDate'].includes(field))check(!patch[field]||utilities.normalizeJournalDate(patch[field])===patch[field],'日期须为有效的年-月-日');else if(['time','startTime','endTime','dueTime'].includes(field))check(!patch[field]||utilities.timeMinutes(patch[field])!==undefined,'时刻须为有效HH:mm');else if(field==='scheduleMode')check(['fixed','window'].includes(patch[field]),'安排方式无效');}
 if(!before)check(typeof patch.title==='string','缺少任务标题');const next=before?{...before,...patch}:utilities.buildTaskFromInput({date:'',endDate:'',time:'',dueDate:'',dueTime:'',...patch},new Date('2000-01-01T00:00:00Z'),()=> 'task-form-preview');
 if(!before||Object.hasOwn(patch,'dueDate')||Object.hasOwn(patch,'dueTime'))check(!next.dueTime||!!next.dueDate,'填写必须截止时刻时须同时选择截止日期');utilities.validateTaskSchedule(next);utilities.validateTaskRecords([next]);return patch;
}
export function taskFormPlanView(task,utilities){
 const mode=utilities.taskScheduleMode(task),label=utilities.taskScheduleLabel(task),endDate=task.endDate??'',dates=endDate&&endDate!==task.date?task.date+' → '+endDate:task.date;
 const completeLabel=mode==='window'||task.startTime&&task.endTime&&endDate&&endDate!==task.date;
 const corePlanLabel=!task.date?'尚未安排日期'+(label?' · '+label:''):completeLabel?label:dates+' · '+(label||'固定安排');
 const coreDeadlineLabel=task.dueDate?'必须截止 '+task.dueDate+(task.dueTime?' '+task.dueTime:''):task.dueTime?'原有截止时刻 '+task.dueTime+' · 日期未定':'';
 return{title:task.title,date:task.date,endDate,scheduleMode:mode,time:task.time??'',startTime:task.startTime??'',endTime:task.endTime??'',dueDate:task.dueDate??'',dueTime:task.dueTime??'',corePlanLabel,coreDeadlineLabel};
}
