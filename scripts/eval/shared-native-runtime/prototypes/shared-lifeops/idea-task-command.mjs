import {TASK_FORM_FIELDS} from './task-editor.mjs';

export const MANUAL_TASK_INPUT_FIELDS=Object.freeze([...TASK_FORM_FIELDS,'priority','quadrant','category','estimateMin','project','repeatUnit','repeatInterval','repeatUntil','note']);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const check=(v,m)=>{if(!v)throw Error(m);};
/** Portable request shape only; the server still uses the original core rules. */
export function validateIdeaTaskCommand(c){
 const fields=['id','client','type','ideaId','ideaTitle','expectedIdeaRevision','input'];
 check(object(c)&&c.type==='createIdeaTask'&&Object.keys(c).every(k=>fields.includes(k))&&fields.every(k=>Object.hasOwn(c,k)),'想法任务字段不完整');
 check(typeof c.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/u.test(c.id)&&['phone','mac-a','mac-b'].includes(c.client),'想法任务请求编号或入口无效');
 check(typeof c.ideaId==='string'&&c.ideaId.trim()&&c.ideaId.length<=1000&&typeof c.ideaTitle==='string'&&c.ideaTitle.trim()&&c.ideaTitle.length<=64000&&typeof c.expectedIdeaRevision==='string'&&/^[a-f0-9]{64}$/u.test(c.expectedIdeaRevision),'请提供原想法及版本');
 check(object(c.input)&&Object.keys(c.input).every(k=>MANUAL_TASK_INPUT_FIELDS.includes(k))&&typeof c.input.title==='string'&&c.input.title.trim()&&c.input.title.length<=1000,'想法任务输入包含不支持字段');
 for(const[k,v]of Object.entries(c.input)){
  if(['estimateMin','repeatInterval'].includes(k))check(Number.isSafeInteger(v)&&v>=1&&v<=(k==='estimateMin'?10080:365),'任务分钟数或重复间隔无效');
  else check(typeof v==='string'&&v.length<=(k==='note'?16000:k==='project'?200:k==='category'?100:1000),'任务输入文字无效');
 }
 return c;
}
export function ideaTaskOriginalText(c){
 validateIdeaTaskCommand(c);
 const names={date:'可开始日期',endDate:'计划完成日期',scheduleMode:'安排方式',time:'原有单点时刻',startTime:'计划开始',endTime:'计划结束',dueDate:'必须截止日期',dueTime:'必须截止时刻',priority:'优先级',quadrant:'象限',category:'分类',estimateMin:'预计分钟',project:'项目',repeatUnit:'重复单位',repeatInterval:'重复间隔',repeatUntil:'重复结束',note:'备注'};
 const values={priority:{high:'高',medium:'中',low:'低',none:'无'},scheduleMode:{window:'期间完成',fixed:'固定安排'},quadrant:{'important-urgent':'重要紧急','important-not-urgent':'重要不紧急','not-important-urgent':'不重要紧急','not-important-not-urgent':'不重要不紧急'},repeatUnit:{none:'不重复',day:'天',week:'周',month:'月'}};
 return '从想法「'+c.ideaTitle+'」新建任务「'+c.input.title+'」\n'+Object.entries(c.input).filter(([k])=>k!=='title').map(([k,v])=>names[k]+'：'+(values[k]?.[v]??v)).join('\n');
}
