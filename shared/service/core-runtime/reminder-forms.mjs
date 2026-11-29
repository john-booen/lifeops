import{historyDigest}from'../history.mjs';import{CommandError}from'../command-error.mjs';import{boundReminder,reminderReference}from'../feishu-fictional/reminder-actions.mjs';
import{createHash}from'node:crypto';
import{validateFormTicket,normalizeFormFields,formTicketId}from'../feishu-fictional/reminder-forms.mjs';import{taskFormPlanView}from'./task-form-fields.mjs';import{originalUndo}from'./create-batch.mjs';
const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
async function currentSource(state,reference,host,now,{taskRequired=false}={}){
 const{task}=boundReminder(state,reference);check(Date.parse(reference.expiresAt)>+new Date(now()),'Reminder form expired');const policy=host.core.contextDataPolicy(host.store);if(!task){check(!taskRequired,'This form requires an exact task');return{policy,task:null};}
 const row=state.tasks.find(row=>row.id===task.id);check(row&&row.version===task.version&&row.coreRecordRevision===task.coreRecordRevision&&!row.completed,'Reminder task changed');const readable=await host.core.readContextTasks(host.store);
 check(readable.available&&readable.tasks.some(t=>t.id===task.id&&host.core.recordRevision(t)===task.coreRecordRevision)&&policy===host.core.contextDataPolicy(host.store),'Reminder task is no longer readable');const before=await host.store.getTask(task.id);check(host.core.recordRevision(before)===task.coreRecordRevision,'Canonical task changed');return{policy,task:before};
}
/** Read-only opening under the shared snapshot barrier. The durable queue owns this ticket. */
export async function openReminderForm(state,event,host,now){
 const reference=reminderReference(event.value),kind=event.value.decision==='open-journal'?'journal':'reschedule';check(['open-journal','open-reschedule'].includes(event.value.decision),'Unknown reminder form');const{policy,task}=await currentSource(state,reference,host,now,{taskRequired:kind==='reschedule'});check((kind==='journal')===(task===null),'Reminder form target mismatch');const view=task?taskFormPlanView(task,host.core.taskFormUtilities):null;
 return validateFormTicket({version:1,id:formTicketId(event),kind,reference,actorId:event.actorId,chatId:event.chatId,expiresAt:reference.expiresAt,policy,taskSnapshot:task?structuredClone(task):null,planLabel:view?.corePlanLabel??'',deadlineLabel:view?.coreDeadlineLabel??''},host.core);
}
export async function prepareReminderForm(state,c,host,now){
 check(c.client==='phone'&&Object.keys(c).every(k=>['id','client','type','ticket','fields'].includes(k)),'Invalid form submission',400);const ticket=validateFormTicket(c.ticket,host.core),fields=normalizeFormFields(ticket,c.fields),source=await currentSource(state,ticket.reference,host,now,{taskRequired:ticket.kind==='reschedule'});
 check(ticket.policy===source.policy,'Form source permissions changed');const plan={kind:'reminder-form',operationId:'shared:'+c.id,ticket:structuredClone(ticket),fields,policy:ticket.policy};
 if(ticket.kind==='reschedule'){check(host.core.recordRevision(source.task)===host.core.recordRevision(ticket.taskSnapshot),'Form task changed');const patch=host.core.rescheduledTaskPlan(source.task,{date:fields.new_date},ticket.reference.sourceId.slice(-10));return{...plan,taskId:source.task.id,expectedRevision:ticket.reference.taskRevision,patch};}
 const args={date:fields.journal_date,period:fields.journal_period,content:fields.journal_content.trim(),heading:'日记'};check(host.core.taskFormUtilities.normalizeJournalDate(args.date)===args.date,'Invalid journal date',400);return{...plan,arguments:args,journalPath:host.store.dailyNotePath(args.date,args.period)};
}
export function assertFormCurrent(plan,host,now){check(plan.policy===host.core.contextDataPolicy(host.store)&&Date.parse(plan.ticket.expiresAt)>+new Date(now()),'Form permissions changed or expired');}
export async function executeReminderForm(plan,host,now){
 const assertCurrent=()=>assertFormCurrent(plan,host,now);assertCurrent();
 if(plan.ticket.kind==='journal')return host.runtime.executeToolCall({toolName:'append_journal_entry',arguments:plan.arguments,callId:plan.operationId,source:'system',userMessage:plan.fields.journal_content},{assertCurrent});
 return host.runtime.executeLocalOperation('shared_reminder_reschedule',{taskId:plan.taskId,expectedRevision:plan.expectedRevision,patch:plan.patch},async store=>{
  const before=await store.getTask(plan.taskId);check(host.core.recordRevision(before)===plan.expectedRevision,'Task changed before the form write');
  const patch=host.core.rescheduledTaskPlan(before,{date:plan.fields.new_date},plan.ticket.reference.sourceId.slice(-10));check(historyDigest(patch)===historyDigest(plan.patch),'Original reschedule preview changed');
  if(host.core.recordRevision({...before,...patch})===host.core.recordRevision(before))return;
  await store.updateTaskDetails(before.id,{...patch,title:before.title});const after=await store.getTask(before.id),{updatedAt:beforeAt,...expected}={...before,...patch},{updatedAt:afterAt,...actual}=after;check(host.core.recordRevision(expected)===host.core.recordRevision(actual),'Reschedule readback differs from the original plan');
 },plan.operationId,{assertCurrent});
}
export function formSavedText(receipt){return receipt.form.ticket.kind==='journal'?`已保存${receipt.journal.date}的${receipt.journal.period==='早'?'早间':'晚间'}日记，并读回核对。`:(receipt.taskChanged?'已改期任务「':'任务安排保持不变：「')+receipt.form.ticket.taskSnapshot.title+'」。\n'+receipt.planLabel+'\n'+(receipt.deadlineLabel||'没有独立硬截止。');}
export async function finishReminderForm(next,plan,host,project){
 const form={ticket:structuredClone(plan.ticket),fields:structuredClone(plan.fields)};
 if(plan.ticket.kind==='journal'){const content=await host.store.readPath(plan.journalPath),marker='<!-- lifeops-operation:'+plan.operationId+' -->';check(content.includes(marker),'Original journal marker was not read back');return{status:'saved',coreOperationId:plan.operationId,form,journal:{date:plan.arguments.date,period:plan.arguments.period,path:plan.journalPath}};}
 await project(next);const task=next.tasks.find(t=>t.id===plan.taskId);check(task,'Rescheduled task missing');return{status:'saved',coreOperationId:plan.operationId,form,taskId:task.id,taskVersion:task.version,taskChanged:task.coreRecordRevision!==plan.expectedRevision,planLabel:task.corePlanLabel,deadlineLabel:task.coreDeadlineLabel};
}
function undoFiles(record){const undo=originalUndo(record);check(undo.kind==='restore_guarded_files','Form is missing its original guarded transaction');const hash=text=>text===null?'absent':createHash('sha256').update(text).digest('hex');for(const file of undo.files)check((file.before===null||typeof file.before==='string')&&(file.after===null||typeof file.after==='string')&&hash(file.before)===file.beforeHash&&hash(file.after)===file.afterHash,'Form transaction snapshot checksum changed');return undo.files;}
/** Historical replies stay bound to original transactions even after later edits or undo. */
export function validateReminderFormReceipts(state,ledger,taskDbPath,core){
 const records=new Map((ledger.records??[]).map(row=>[row.operationId,row]));for(const[id,row]of Object.entries(state.operations)){
  const r=row.receipt;if(!r.form)continue;const ticket=validateFormTicket(r.form.ticket,core),fields=normalizeFormFields(ticket,r.form.fields),record=records.get('shared:'+id);boundReminder(state,ticket.reference);
  check(record&&['verified','reverted'].includes(record.status)&&record.result?.success&&r.status==='saved'&&r.coreOperationId==='shared:'+id,'Form receipt has no original verified operation');
  if(ticket.kind==='journal'){
   const args={date:fields.journal_date,period:fields.journal_period,content:fields.journal_content.trim(),heading:'日记'};check(record.toolName==='append_journal_entry'&&historyDigest(record.arguments)===historyDigest(args)&&r.journal?.date===args.date&&r.journal.period===args.period,'Journal form differs from original arguments');
   const file=undoFiles(record).find(f=>f.path===r.journal.path),marker='<!-- lifeops-operation:'+record.operationId+' -->',draft=args.period==='晚'?core.journalDraftContent(args.content):args.content;
   check(file&&typeof file.after==='string'&&file.after.split(marker).length===2&&!(file.before??'').includes(marker)&&file.after.includes(draft)&&(args.period!=='晚'||file.after.includes(core.journalOriginalBlock(fields.journal_content))),'Journal form lacks original content and once-only marker proof');
  }else{
   const patch=core.rescheduledTaskPlan(ticket.taskSnapshot,{date:fields.new_date},ticket.reference.sourceId.slice(-10)),args={taskId:ticket.taskSnapshot.id,expectedRevision:ticket.reference.taskRevision,patch};check(record.toolName==='shared_reminder_reschedule'&&historyDigest(record.arguments)===historyDigest(args)&&r.taskId===args.taskId,'Reschedule form differs from original target or fields');
   const expected={...ticket.taskSnapshot,...patch},changed=core.recordRevision(expected)!==ticket.reference.taskRevision;check(r.taskChanged===changed&&r.taskVersion===ticket.reference.taskVersion+(changed?1:0),'Reschedule version differs from its original effect');
   if(changed){const file=undoFiles(record).find(f=>f.path===taskDbPath),before=JSON.parse(file?.before??'null')?.tasks.find(t=>t.id===args.taskId),after=JSON.parse(file?.after??'null')?.tasks.find(t=>t.id===args.taskId);check(before&&after&&core.recordRevision(before)===args.expectedRevision,'Reschedule form lacks original source snapshot');const{updatedAt:oldAt,...wanted}=expected,{updatedAt:newAt,...actual}=after;check(core.recordRevision(wanted)===core.recordRevision(actual),'Reschedule transaction differs from its frozen form');}
   const view=taskFormPlanView(expected,core.taskFormUtilities);check(r.planLabel===view.corePlanLabel&&r.deadlineLabel===view.coreDeadlineLabel,'Reschedule reply differs from the canonical formatter');
  }
 }
}
