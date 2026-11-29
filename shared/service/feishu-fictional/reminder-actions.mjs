import{createHmac,timingSafeEqual}from'node:crypto';
import{historyDigest}from'../history.mjs';
import{validateFictionalNotification}from'./notifications.mjs';
const check=(v,m,status=409)=>{if(!v)throw Object.assign(Error(m),{status});};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const keys=['version','decision','sourceKind','sourceId','sourceDigest','taskId','taskVersion','taskRevision','actorId','chatId','expiresAt'];
const exact=(value,wanted)=>value&&Object.keys(value).sort().join(',')===[...wanted].sort().join(',');
function signature(value,key){check(Buffer.isBuffer(key)&&key.length>=32,'A private reminder signing key is required');return createHmac('sha256',key).update(historyDigest(value)).digest('hex');}
export const REMINDER_NOT_EXECUTED='这次完成没有执行。提醒已过期、任务或读取范围已变化；请查看当前任务后再操作。';
export function reminderTasks(notification){return notification.kind==='morning'?notification.briefing.priorities:notification.kind==='evening'?notification.report.facts.actionableTasks:[];}
export function reminderSourceDigest(notification){const report=notification.briefing??notification.report;return historyDigest({[notification.kind==='morning'?'briefing':'report']:report,receipt:notification.receipt});}
export function signReminderValue(notification,task,key,decision='complete-task'){
 validateFictionalNotification(notification);check(['complete-task','open-reschedule','open-journal'].includes(decision)&&(decision==='open-journal'?task===null:reminderTasks(notification).some(row=>historyDigest(row)===historyDigest(task))&&hex(task.coreRecordRevision)),'The reminder has no exact canonical task reference');
 const report=notification.briefing??notification.report;
 const payload={version:1,decision,sourceKind:notification.kind,sourceId:report.id,sourceDigest:reminderSourceDigest(notification),taskId:task?.id??null,taskVersion:task?.version??0,taskRevision:task?.coreRecordRevision??null,actorId:notification.target.actorId,chatId:notification.target.chatId,expiresAt:new Date(Date.parse(report.generatedAt)+86400000).toISOString()};
 return{...payload,signature:signature(payload,key)};
}
export function validateReminderEvent(event){
 const v=event?.value;check(event?.kind==='reminder-action'&&event.client==='phone'&&exact(v,[...keys,'signature'])&&v.version===1&&['complete-task','open-reschedule','open-journal'].includes(v.decision)&&['morning','evening'].includes(v.sourceKind)&&typeof v.sourceId==='string'&&hex(v.sourceDigest)&&(v.decision==='open-journal'?v.taskId===null&&v.taskVersion===0&&v.taskRevision===null:typeof v.taskId==='string'&&Number.isSafeInteger(v.taskVersion)&&v.taskVersion>0&&hex(v.taskRevision))&&v.actorId===event.actorId&&v.chatId===event.chatId&&hex(v.signature)&&Number.isFinite(Date.parse(v.expiresAt))&&event.messageId===reminderMessageId(event.eventId,v),'Invalid typed reminder action',400);return event;
}
export const reminderMessageId=(eventId,value)=>'fictional-reminder-'+historyDigest(value.decision==='complete-task'?value:{eventId,value});
export function authorizeReminderEvent(event,key,{now=new Date(),checkExpiry=false}={}){
 try{validateReminderEvent(event);const{signature:received,...payload}=event.value;return timingSafeEqual(Buffer.from(received,'hex'),Buffer.from(signature(payload,key),'hex'))&&(!checkExpiry||Date.parse(payload.expiresAt)>+now);}catch{return false;}
}
export function reminderReference(value){const{signature,version,decision,actorId,chatId,...reference}=value;return reference;}
export function boundReminder(state,reference){
 check(exact(reference,['sourceKind','sourceId','sourceDigest','taskId','taskVersion','taskRevision','expiresAt']),'Invalid reminder source reference');
 const report=reference.sourceKind==='morning'?state.morningBriefings?.find(r=>r.id===reference.sourceId):reference.sourceKind==='evening'?state.eveningReports?.find(r=>r.id===reference.sourceId):null;
 check(report,'The original reminder report is missing');const receipt=state.operations['lifeops-system-'+reference.sourceKind+'-'+report.date]?.receipt;
 check(reference.sourceDigest===historyDigest({[reference.sourceKind==='morning'?'briefing':'report']:report,receipt}),'Reminder differs from its saved report receipt');
 const tasks=reference.sourceKind==='morning'?report.priorities:report.facts.actionableTasks,task=tasks.find(t=>t.id===reference.taskId);
 if(reference.taskId===null){check(reference.taskVersion===0&&reference.taskRevision===null&&reference.expiresAt===new Date(Date.parse(report.generatedAt)+86400000).toISOString(),'Invalid journal source reference');return{report,task:null};}
 check(receipt?.persisted===true&&receipt.status==='saved'&&task&&task.version===reference.taskVersion&&task.coreRecordRevision===reference.taskRevision&&reference.expiresAt===new Date(Date.parse(report.generatedAt)+86400000).toISOString(),'The reminder task differs from its saved source');
 return{report,task};
}
export function reminderReply(reference,receipt,title){return receipt?`已完成任务「${title}」。已保存并核对原记录；重复点击不会再次完成。`:REMINDER_NOT_EXECUTED;}
export const reminderThread=reference=>'notification-'+reference.sourceId;
