import {createHash} from 'node:crypto';
import {CommandError} from '../command-error.mjs';
import {historyDigest} from '../history.mjs';
import {taskFormPlanView} from './task-form-fields.mjs';
import {originalUndo} from './create-batch.mjs';

const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
const copy=v=>structuredClone(v),sha=v=>createHash('sha256').update(v).digest('hex'),kind='core-task-move-form';
const keys=(v,names)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===names.length&&names.every(k=>Object.hasOwn(v,k));
function command(c,utilities){
 check(keys(c,['id','client','type','targetDate','targets'])&&c.type==='proposeTaskMove'&&/^[A-Za-z0-9-]{1,80}$/u.test(c.id??'')&&['mac-a','mac-b','phone'].includes(c.client),'整批改期请求字段无效',400);
 check(typeof c.targetDate==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(c.targetDate)&&utilities.normalizeJournalDate(c.targetDate)===c.targetDate,'改期须指定有效的完整日期，未解释相对日期',400);
 check(Array.isArray(c.targets)&&c.targets.length>0&&c.targets.length<=20&&new Set(c.targets.map(r=>r?.taskId)).size===c.targets.length,'请一次提供一至二十个不重复的准确任务',400);
 check(c.targets.every(r=>keys(r,['taskId','taskTitle','expectedVersion'])&&typeof r.taskId==='string'&&r.taskId&&typeof r.taskTitle==='string'&&r.taskTitle&&Number.isSafeInteger(r.expectedVersion)&&r.expectedVersion>0),'整批改期缺少准确编号、标题或版本',400);
}
function decision(c,type){check(keys(c,['id','client','type','confirmationId'])&&c.type===type&&/^[A-Za-z0-9-]{1,80}$/u.test(c.id??'')&&['mac-a','mac-b','phone'].includes(c.client)&&typeof c.confirmationId==='string'&&c.confirmationId,'整批改期确认字段无效',400);}
function patchFor(task,date,core){
 const u=core.taskFormUtilities;check(task.status==='active','已完成任务不重新安排，本批未修改',400);
 check(!task.endDate||task.date&&u.normalizeJournalDate(task.date)===task.date&&u.normalizeJournalDate(task.endDate)===task.endDate&&task.endDate>=task.date,'原任务期间日期无效，请先核对原任务',400);
 const patch={date};
 if(task.endDate){const days=(Date.parse(task.endDate+'T12:00:00Z')-Date.parse(task.date+'T12:00:00Z'))/86400000;check(Number.isSafeInteger(days)&&days>=0,'原任务期间无法核对',400);patch.endDate=u.addDays(date,days);}
 // Same canonical schedule updater as update_tasks; deadline fields are absent.
 try{return core.taskPlanUpdate(task,patch);}catch(error){throw new CommandError(error.message,400);}
}
function changesFor(c,tasks,displayed,core){return c.targets.map(target=>{
 const visible=displayed.find(t=>t.id===target.taskId),before=tasks.find(t=>t.id===target.taskId);
 check(visible&&before&&visible.title===target.taskTitle&&before.title===target.taskTitle&&visible.version===target.expectedVersion&&core.recordRevision(before)===visible.coreRecordRevision,'一项任务已变化或不可用，请整批重新预览');
 const patch=patchFor(before,c.targetDate,core);return{taskId:before.id,title:before.title,baseVersion:visible.version,baseRevision:visible.coreRecordRevision,patch,before:taskFormPlanView(before,core.taskFormUtilities),after:taskFormPlanView({...before,...patch},core.taskFormUtilities)};
});}
function actionFor(changes){return{toolName:'update_tasks',arguments:{updates:changes.map(r=>({taskIdOrTitle:r.taskId,expectedRevision:r.baseRevision,...r.patch}))}};}
function warningsFor(changes){return changes.filter(r=>r.after.dueDate&&((r.after.endDate||r.after.date)>r.after.dueDate||(r.after.endDate||r.after.date)===r.after.dueDate&&r.after.dueTime&&(r.after.endTime||r.after.time||'')>r.after.dueTime)).map(r=>({taskId:r.taskId,title:r.title,plannedEndDate:r.after.endDate||r.after.date,dueDate:r.after.dueDate,dueTime:r.after.dueTime}));}
async function current(host,c,state){
 const policy=host.core.contextDataPolicy(host.store),view=await host.core.readContextTasks(host.store);
 check(view.available&&host.core.contextDataPolicy(host.store)===policy,'任务来源或权限已变化');
 const visible=new Set(view.tasks.map(t=>t.id));check(c.targets.every(t=>visible.has(t.taskId)),'一项任务当前不可用，整批未修改');
 const tasks=(await host.store.readTaskDb({readOnly:true})).tasks,changes=changesFor(c,tasks,state.tasks,host.core);
 check(host.core.contextDataPolicy(host.store)===policy,'任务权限已变化');return{policy,tasks,changes};
}
export const isTaskMoveForm=card=>card?.kind===kind;
export async function proposeTaskMoveForm(state,c,host,now){
 command(c,host.core.taskFormUtilities);const{changes,policy}=await current(host,c,state);
 check(changes.some(r=>historyDigest(r.before)!==historyDigest(r.after)),'所选任务已在该日期，无需重复改期',400);
 const action=actionFor(changes),card={id:'confirmation-'+c.id,kind,sourceCommand:copy(c),changes,action,actionSha256:historyDigest(action),policy,deadlineWarnings:warningsFor(changes),status:'pending',at:new Date(now()).toISOString()};
 state.confirmations.push(card);return{status:'pending',confirmationId:card.id,taskMoveFormApiVersion:1,taskIds:changes.map(r=>r.taskId),targetDate:c.targetDate};
}
export async function prepareTaskMoveForm(state,c,card,host){
 decision(c,'confirm');check(isTaskMoveForm(card)&&card.status==='pending'&&card.id===c.confirmationId,'这份整批改期确认不可执行');command(card.sourceCommand,host.core.taskFormUtilities);
 const{changes,tasks,policy}=await current(host,card.sourceCommand,state);
 check(policy===card.policy&&historyDigest(changes)===historyDigest(card.changes)&&historyDigest(actionFor(changes))===card.actionSha256&&historyDigest(card.action)===card.actionSha256,'一项任务或原预览已变化，整批未修改');
 return{kind:'task-move-form',operationId:'shared-date:'+card.id,confirmationId:card.id,sourceCommand:copy(card.sourceCommand),action:copy(card.action),changes:copy(changes),policy,beforeTasksRevision:historyDigest(tasks),baseVersions:Object.fromEntries(changes.map(r=>[r.taskId,r.baseVersion]))};
}
export async function executeTaskMoveForm(host,plan){
 const guard=()=>check(host.core.contextDataPolicy(host.store)===plan.policy,'任务权限已变化，整批未保存');guard();
 const actual=await host.runtime.executeToolCall({toolName:plan.action.toolName,arguments:copy(plan.action.arguments),source:'system',callId:plan.operationId,confirmedByUser:true},{assertCurrent:guard});
 if(!actual.success&&!await host.core.hasPendingFactOperation(host.store)){
  // Only an exact completed rollback can release the failed shared intent.
  guard();check(historyDigest((await host.store.readTaskDb({readOnly:true})).tasks)===plan.beforeTasksRevision,'原任务集已变化，保留中断现场');
 }
 return actual;
}
export async function finishTaskMoveForm(host,plan,actual,info,state,project,now,c){
 check(actual.success,'原核心未保存整批改期',400);await project(state);const card=state.confirmations.find(r=>r.id===plan.confirmationId);check(isTaskMoveForm(card),'整批改期缺少原确认卡');
 for(const change of plan.changes){const saved=await host.store.getTask(change.taskId);check(historyDigest(taskFormPlanView(saved,host.core.taskFormUtilities))===historyDigest(change.after),'整批改期读回不一致');}
 const receipt={status:'saved',taskMoveFormApiVersion:1,taskIds:plan.changes.map(r=>r.taskId),taskVersions:Object.fromEntries(plan.changes.map(r=>[r.taskId,state.tasks.find(t=>t.id===r.taskId).version])),targetDate:plan.sourceCommand.targetDate,coreOperationId:plan.operationId,coreEngine:info,effectId:card.id,savedAt:new Date(now()).toISOString()};
 card.status='saved';card.receipt=copy(receipt);card.confirmCommand=copy(c);return receipt;
}
export function cancelTaskMoveForm(state,c){
 decision(c,'cancelConfirmation');const card=state.confirmations.find(r=>r.id===c.confirmationId);check(isTaskMoveForm(card),'没有这份整批改期确认',404);
 if(card.status==='cancelled')return{...copy(card.cancelReceipt),replayed:true};check(card.status==='pending','已经保存，请按原操作整批撤销');
 const receipt={status:'saved',confirmationId:card.id,confirmationDecision:'cancelled',taskMoveFormApiVersion:1};card.status='cancelled';card.cancelCommand=copy(c);card.cancelReceipt=copy(receipt);return receipt;
}
function originalEffect(core,store,record,card){
 check(record&&['verified','reverted'].includes(record.status)&&record.toolName==='update_tasks'&&record.result?.success&&historyDigest(record.arguments)===historyDigest(card.action.arguments)&&core.operationFingerprint(record.toolName,record.arguments)===record.fingerprint,'整批改期缺少相同原核心账本');
 const undo=originalUndo(record),file=undo.kind==='restore_guarded_files'&&undo.files.find(f=>f.path===store.taskDbPath());
 check(file&&typeof file.before==='string'&&typeof file.after==='string'&&sha(file.before)===file.beforeHash&&sha(file.after)===file.afterHash&&undo.files.every(f=>[store.taskDbPath(),store.taskMirrorPath()].includes(f.path)),'整批改期缺少原事务快照');
 const before=JSON.parse(file.before).tasks,after=JSON.parse(file.after).tasks,ids=new Set(card.changes.map(r=>r.taskId));
 check(before.length===after.length&&historyDigest(before.map(t=>t.id))===historyDigest(after.map(t=>t.id))&&historyDigest(before.filter(t=>!ids.has(t.id)))===historyDigest(after.filter(t=>!ids.has(t.id))),'整批改期改变了其他任务');
 for(const change of card.changes){const b=before.find(t=>t.id===change.taskId),a=after.find(t=>t.id===change.taskId);check(b&&a&&core.recordRevision(b)===change.baseRevision&&b.title===change.title&&historyDigest(taskFormPlanView(b,core.taskFormUtilities))===historyDigest(change.before)&&historyDigest(taskFormPlanView(a,core.taskFormUtilities))===historyDigest(change.after)&&historyDigest({...b,...change.patch,updatedAt:a.updatedAt})===historyDigest(a),'整批改期与原任务或独立截止不同');}
}
export function validateTaskMoveForms(state,ledger,core,store){
 const records=new Map((ledger.records??[]).map(r=>[r.operationId,r]));
 for(const card of state.confirmations.filter(isTaskMoveForm)){
  const c=card.sourceCommand;command(c,core.taskFormUtilities);const op=state.operations[c.id];
  check(state.executionEngine.taskMoveFormApiVersion===1&&card.id==='confirmation-'+c.id&&['pending','saved','cancelled'].includes(card.status)&&op?.digest===sha(JSON.stringify(c))&&op.receipt.status==='pending'&&op.receipt.confirmationId===card.id&&op.receipt.taskMoveFormApiVersion===1&&op.receipt.targetDate===c.targetDate&&historyDigest(op.receipt.taskIds)===historyDigest(c.targets.map(r=>r.taskId)),'整批改期缺少原预览请求');
  check(Array.isArray(card.changes)&&card.changes.length===c.targets.length&&historyDigest(card.action)===card.actionSha256&&historyDigest(actionFor(card.changes))===card.actionSha256&&historyDigest(warningsFor(card.changes))===historyDigest(card.deadlineWarnings),'整批改期原动作或预览被修改');
  for(const[i,change]of card.changes.entries()){const target=c.targets[i];check(change.taskId===target.taskId&&change.title===target.taskTitle&&change.before.title===change.title&&change.baseVersion===target.expectedVersion&&/^[a-f0-9]{64}$/u.test(change.baseRevision??'')&&historyDigest(change.patch)===historyDigest(patchFor({...change.before,status:'active'},c.targetDate,core))&&historyDigest(change.after)===historyDigest(taskFormPlanView({...change.before,...change.patch},core.taskFormUtilities)),'整批改期目标或日期不一致');}
  if(card.status==='cancelled'){decision(card.cancelCommand,'cancelConfirmation');const op=state.operations[card.cancelCommand.id];check(card.cancelCommand.confirmationId===card.id&&op?.digest===sha(JSON.stringify(card.cancelCommand))&&op.receipt.confirmationDecision==='cancelled'&&op.receipt.confirmationId===card.id&&historyDigest(card.cancelReceipt)===historyDigest({status:'saved',confirmationId:card.id,confirmationDecision:'cancelled',taskMoveFormApiVersion:1}),'整批改期取消缺少原回执');}
  if(card.status==='saved'){
   const r=card.receipt,c=card.confirmCommand;decision(c,'confirm');const op=state.operations[c.id];check(c.confirmationId===card.id&&op?.digest===sha(JSON.stringify(c))&&r?.taskMoveFormApiVersion===1&&r.effectId===card.id&&r.coreOperationId==='shared-date:'+card.id&&r.targetDate===card.sourceCommand.targetDate&&historyDigest(r.taskIds)===historyDigest(card.changes.map(t=>t.taskId))&&historyDigest(op.receipt.coreEngine)===historyDigest(state.executionEngine)&&op.receipt.coreOperationId===r.coreOperationId,'整批改期保存回执不同');
   const versions=Object.fromEntries(card.changes.map(t=>[t.taskId,t.baseVersion+(historyDigest(t.before)===historyDigest(t.after)?0:1)]));check(historyDigest(r.taskVersions)===historyDigest(versions),'整批改期版本回执不同');originalEffect(core,store,records.get(r.coreOperationId),card);
  }
 }
 for(const[id,op]of Object.entries(state.operations)){
  const r=op.receipt;if(r.taskMoveFormApiVersion!==1)continue;const card=state.confirmations.find(t=>t.id===(r.effectId??r.confirmationId));check(isTaskMoveForm(card),'整批改期回执缺少原确认卡');
  if(r.coreOperationId&&!r.taskMoveReplayCommand){const{operationId,revision,persisted,...original}=r;check(card.confirmCommand?.id===id&&historyDigest(original)===historyDigest(card.receipt),'整批改期原回执被修改');}
  if(!r.taskMoveReplayCommand)continue;const c=r.taskMoveReplayCommand;decision(c,'confirm');const{taskMoveReplayCommand:_,replayed,operationId,revision,persisted,...original}=r;check(c.id===id&&op.digest===sha(JSON.stringify(c))&&card.status==='saved'&&c.confirmationId===card.id&&replayed===true&&historyDigest(original)===historyDigest(card.receipt),'整批改期重复确认缺少原回执');
 }
}
