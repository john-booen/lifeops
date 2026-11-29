export const TASK_FORM_FIELDS=Object.freeze(['title','date','endDate','scheduleMode','time','startTime','endTime','dueDate','dueTime']);
/** Native date/time inputs may display an old value as blank. Only actual edits become a patch. */
export function taskEditorPatch(before,values,dirty){const patch={};for(const field of dirty){if(!TASK_FORM_FIELDS.includes(field)||typeof values[field]!=='string')throw Error('任务表单字段无效，原安排保留');const value=values[field].trim();if(value!==(before[field]??''))patch[field]=value;}return patch;}
