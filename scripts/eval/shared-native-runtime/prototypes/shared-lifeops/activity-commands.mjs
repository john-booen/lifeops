import {ENTITY_TYPES,validateEntityCommand,entityOriginalText} from './entity-commands.mjs';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v),text=v=>typeof v==='string'&&v.trim()&&v.length<=1000;
export const ACTIVITY_TYPES=new Set(['recordHabit','setIdeaStatus',...ENTITY_TYPES]);
export function validateActivityCommand(c){
 if(ENTITY_TYPES.has(c?.type))return validateEntityCommand(c);
 const fields=c?.type==='recordHabit'?['habitId','habitName','date','expectedHabitRevision','expectedCheckinRevision','status','note','value','unit']:c?.type==='setIdeaStatus'?['ideaId','ideaTitle','expectedRevision','status']:null;
 if(!fields||Object.keys(c).some(key=>!['id','client','type',...fields].includes(key))||fields.some(key=>!Object.hasOwn(c,key)))throw Error('习惯或想法操作字段不完整');
 if(c.type==='recordHabit'){
  if(!text(c.habitId)||!text(c.habitName)||!hash(c.expectedHabitRevision)||c.expectedCheckinRevision!==null&&!hash(c.expectedCheckinRevision)||typeof c.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/u.test(c.date)||!['done','leave','missed'].includes(c.status)||typeof c.note!=='string'||c.note.length>2000||c.value!==null&&(!Number.isFinite(c.value)||c.value<0)||typeof c.unit!=='string'||c.unit.length>20)throw Error('打卡操作无效，请重新核对原习惯');
 }else if(!text(c.ideaId)||!text(c.ideaTitle)||!hash(c.expectedRevision)||!['seed','exploring','validating','building','parked','dropped'].includes(c.status))throw Error('想法状态操作无效');
 return c;
}
export function activityOriginalText(c){if(ENTITY_TYPES.has(c?.type))return entityOriginalText(c);validateActivityCommand(c);return c.type==='recordHabit'?'记录「'+c.habitName+'」'+c.date+'的'+({done:'完成',leave:'请假',missed:'未完成'}[c.status])+(c.value!==null?' '+c.value+' '+c.unit:'')+(c.note?'\n'+c.note:''):'更新「'+c.ideaTitle+'」的状态为'+activityStatusLabel(c);}

export const activityStatusLabel=c=>c.type==='recordHabit'?({done:'已打卡',leave:'请假',missed:'未完成'}[c.status]):({seed:'刚冒出',exploring:'研究中',validating:'验证中',building:'在做',parked:'暂停',dropped:'放弃'}[c.status]);
