import{boundReminder}from'../feishu-fictional/reminder-actions.mjs';
import{CommandError}from'../command-error.mjs';
const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
export async function prepareReminderCompletion(state,c,host,now){
 check(c.client==='phone'&&Object.keys(c).every(k=>['id','client','type','reminder'].includes(k)),'Invalid reminder completion command',400);
 const{task}=boundReminder(state,c.reminder),current=state.tasks.find(row=>row.id===task.id),policy=host.core.contextDataPolicy(host.store);
 check(Date.parse(c.reminder.expiresAt)>+new Date(now()),'Reminder expired');
 check(current&&current.version===task.version&&current.coreRecordRevision===task.coreRecordRevision&&current.completed===false,'Reminder task changed');
 const readable=await host.core.readContextTasks(host.store);check(readable.available&&readable.tasks.some(row=>row.id===task.id&&host.core.recordRevision(row)===task.coreRecordRevision)&&policy===host.core.contextDataPolicy(host.store),'Reminder source is no longer readable');
 return{kind:'completion',operationId:'shared:'+c.id,taskId:task.id,completed:true,expectedRevision:task.coreRecordRevision,reminder:{reference:structuredClone(c.reminder),title:task.title,policy}};
}
export function assertReminderPolicy(plan,host,now){if(plan.reminder)check(host.core.contextDataPolicy(host.store)===plan.reminder.policy&&Date.parse(plan.reminder.reference.expiresAt)>+new Date(now()),'Reminder source permissions changed or expired');}
export function validateReminderCompletionReceipts(state){
 for(const row of Object.values(state.operations)){
  const receipt=row.receipt;if(!receipt.reminder)continue;
  const{task}=boundReminder(state,receipt.reminder.reference);check(receipt.taskAction==='setCompletion'&&receipt.completed===true&&receipt.changed===true&&receipt.taskId===task.id&&receipt.taskVersion===task.version+1&&receipt.reminder.title===task.title,'Reminder receipt differs from its canonical task');
 }
}
