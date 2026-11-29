import {createHash} from 'node:crypto';
import {CommandError} from '../command-error.mjs';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';

const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
const copy=v=>structuredClone(v),sha=v=>createHash('sha256').update(v).digest('hex');
const kind='core-task-delete-form',fields=['id','client','type','taskId','taskTitle','expectedVersion'];
function sourceCommand(c){
 check(c?.type==='proposeTaskDelete'&&/^[A-Za-z0-9-]{1,80}$/u.test(c.id??'')&&['mac-a','mac-b','phone'].includes(c.client)&&Object.keys(c).every(k=>fields.includes(k))&&fields.every(k=>Object.hasOwn(c,k)),'任务删除字段不完整',400);
 check(typeof c.taskId==='string'&&c.taskId&&typeof c.taskTitle==='string'&&c.taskTitle&&Number.isSafeInteger(c.expectedVersion)&&c.expectedVersion>0,'请提供准确的原任务及版本',400);
}
function decision(c,type){const fields=['id','client','type','confirmationId'];check(c?.type===type&&/^[A-Za-z0-9-]{1,80}$/u.test(c.id??'')&&['mac-a','mac-b','phone'].includes(c.client)&&typeof c.confirmationId==='string'&&c.confirmationId&&Object.keys(c).every(k=>fields.includes(k))&&fields.every(k=>Object.hasOwn(c,k)),'确认或取消包含不支持字段',400);}
function target(tasks,c,core,revision){
 const row=tasks.find(t=>t.id===c.taskId);check(row&&row.title===c.taskTitle&&(!revision||core.recordRevision(row)===revision),'原任务或标题已变化，请重新预览');
 check(!tasks.some(t=>t.parentTaskId===row.id),'该任务还有子任务，请先处理子任务，未级联删除',400);return row;
}
async function current(host,c,revision){
 const policy=host.core.contextDataPolicy(host.store),view=await host.core.readContextTasks(host.store);
 check(view.available&&host.core.contextDataPolicy(host.store)===policy,'任务来源当前不可用');
 const row=target(view.tasks,c,host.core,revision);
 // Check all canonical relationships too; a private child cannot be orphaned.
 const tasks=(await host.store.readTaskDb({readOnly:true})).tasks;target(tasks,c,host.core,host.core.recordRevision(row));
 check(host.core.contextDataPolicy(host.store)===policy,'任务权限已变化');return{row,policy,tasks};
}
export const isTaskDeleteForm=card=>card?.kind===kind;
export async function proposeTaskDeleteForm(state,c,host,now){
 sourceCommand(c);const displayed=state.tasks.find(t=>t.id===c.taskId);check(displayed&&displayed.version===c.expectedVersion&&displayed.title===c.taskTitle,'任务已在另一端更新，请刷新');
 const{row}=await current(host,c,displayed.coreRecordRevision),tool=host.core.getLifeOpsTool('delete_task');check(tool?.prepareConfirmation,'缺少同版原删除确认规则',400);
 const result=await tool.prepareConfirmation({taskIdOrTitle:row.id},{store:host.store,refreshViews:async()=>{}},{toolName:'delete_task',arguments:{taskIdOrTitle:row.id},source:'system',callId:'preview:'+c.id});
 check(result.success&&result.actions?.length===1,'原核心没有生成删除确认');const action=copy(result.actions[0]);
 check(action.type==='delete_task'&&historyDigest(action.taskIds)===historyDigest([row.id])&&action.expectedTargetRevisions?.['task:'+row.id]===displayed.coreRecordRevision,'原删除确认目标不符');
 const card={id:'confirmation-'+c.id,kind,sourceCommand:copy(c),action,actionSha256:historyDigest(action),baseRevision:displayed.coreRecordRevision,status:'pending',at:new Date(now()).toISOString()};
 state.confirmations.push(card);return{status:'pending',confirmationId:card.id,taskDeletionFormApiVersion:1,taskId:row.id,taskTitle:row.title,taskVersion:c.expectedVersion};
}
export async function prepareTaskDeleteForm(state,c,card,host){
 decision(c,'confirm');check(isTaskDeleteForm(card)&&card.status==='pending'&&card.id===c.confirmationId,'这份任务删除确认不可执行');
 const displayed=state.tasks.find(t=>t.id===card.sourceCommand.taskId);check(displayed&&displayed.version===card.sourceCommand.expectedVersion&&displayed.coreRecordRevision===card.baseRevision,'这份删除确认已过期，全部当前任务保留');
 const{policy,tasks}=await current(host,card.sourceCommand,card.baseRevision);
 return{kind:'task-delete',formTaskDeletion:true,operationId:'confirmed:'+card.action.id,action:copy(card.action),sourceCommand:copy(card.sourceCommand),confirmCommand:copy(c),baseRevision:card.baseRevision,policy,beforeTasksRevision:historyDigest(tasks),afterTasksRevision:historyDigest(tasks.filter(t=>t.id!==displayed.id)),taskId:displayed.id,taskTitle:displayed.title,baseVersion:displayed.version,confirmationId:card.id};
}
export async function assertTaskDeleteFormCurrent(host,plan){await current(host,plan.sourceCommand,plan.baseRevision);}
export async function assertTaskDeleteFormCommit(host,plan){
 // The native Fact boundary checks before and after its guarded writes. The
 // saved state must be the exact planned removal, not the deleted before row.
 check(host.core.contextDataPolicy(host.store)===plan.policy,'任务权限已变化');
 const tasks=(await host.store.readTaskDb({readOnly:true})).tasks,digest=historyDigest(tasks);
 check(digest===plan.beforeTasksRevision||digest===plan.afterTasksRevision,'删除期间任务或关联关系已变化');
 check(host.core.contextDataPolicy(host.store)===plan.policy,'任务权限已变化');
}
export async function executeTaskDeleteForm(host,plan,resultFor){
 await assertTaskDeleteFormCurrent(host,plan);
 try{
  check(await host.core.runConfirmedToolAction(copy(plan.action),{store:host.store,refreshViews:async()=>{}},()=>assertTaskDeleteFormCommit(host,plan)),'原核心没有执行删除确认');
  const result=await resultFor(plan.operationId);check(result,'删除尚未取得原核心回执',503);return result;
 }catch(error){
  const record=await new host.core.OperationLedger(host.store).readRecord(plan.operationId);
  // Release only a fully rolled-back failed write. An unresolved WAL or an
  // externally changed source stays held for original-request recovery.
  if(record?.status==='failed'&&!await host.core.hasPendingFactOperation(host.store)){
   try{await assertTaskDeleteFormCurrent(host,plan);if(historyDigest((await host.store.readTaskDb({readOnly:true})).tasks)===plan.beforeTasksRevision)return{success:false,output:'删除没有保存，原任务已保留。请重新预览后确认。'};}catch{}
  }
  throw error;
 }
}
export function cancelTaskDeleteForm(state,c){
 decision(c,'cancelConfirmation');const card=state.confirmations.find(r=>r.id===c.confirmationId);check(isTaskDeleteForm(card),'没有这份任务删除确认',404);
 if(card.status==='cancelled')return{...copy(card.cancelReceipt),replayed:true};check(card.status==='pending','已经保存，请按原操作撤销');
 const receipt={status:'saved',confirmationId:card.id,confirmationDecision:'cancelled',taskDeletionFormApiVersion:1};card.status='cancelled';card.cancelCommand=copy(c);card.cancelReceipt=copy(receipt);return receipt;
}
export async function finishTaskDeleteForm(host,plan,actual,info,state,project,now){
 check(actual.success,'原核心没有保存：'+actual.output,400);await project(state);
 const version=state.coreTaskVersions[plan.taskId],card=state.confirmations.find(r=>r.id===plan.confirmationId);check(isTaskDeleteForm(card)&&!state.tasks.some(t=>t.id===plan.taskId)&&version?.present===false&&version.version===plan.baseVersion+1,'任务删除未通过读回');
 const receipt={status:'saved',taskDeletionFormApiVersion:1,taskId:plan.taskId,taskTitle:plan.taskTitle,taskVersion:version.version,taskAction:'delete',coreOperationId:plan.operationId,coreEngine:info,effectId:card.id,savedAt:new Date(now()).toISOString()};
 card.status='saved';card.receipt=copy(receipt);card.confirmCommand=copy(plan.confirmCommand);return receipt;
}
function originalEffect(core,store,record,card){
 check(record&&['verified','reverted'].includes(record.status)&&record.toolName==='confirm_delete_task'&&record.result?.success&&core.operationFingerprint(record.toolName,record.arguments)===record.fingerprint,'任务删除缺少原核心账本');
 const a=card.action,r=record.arguments;check(r.type==='delete_task'&&r.content===a.content&&r.date===a.date&&historyDigest(r.taskIds)===historyDigest(a.taskIds)&&historyDigest(r.expectedTargetRevisions)===historyDigest(a.expectedTargetRevisions),'任务删除账本与原卡不同');
 const undo=originalUndo(record),file=undo.kind==='restore_guarded_files'&&undo.files.find(f=>f.path===store.taskDbPath());
 check(file&&typeof file.before==='string'&&typeof file.after==='string'&&sha(file.before)===file.beforeHash&&sha(file.after)===file.afterHash&&undo.files.every(f=>[store.taskDbPath(),store.taskMirrorPath()].includes(f.path)),'任务删除缺少原事务快照');
 const before=JSON.parse(file.before).tasks,after=JSON.parse(file.after).tasks;target(before,card.sourceCommand,core,card.baseRevision);
 check(historyDigest(before.filter(t=>t.id!==card.sourceCommand.taskId))===historyDigest(after),'删除改动了其他任务');
}
export function validateTaskDeleteForms(state,ledger,core,store){
 const records=new Map((ledger.records??[]).map(r=>[r.operationId,r]));
 for(const card of state.confirmations.filter(isTaskDeleteForm)){
  sourceCommand(card.sourceCommand);const c=card.sourceCommand,a=card.action,op=state.operations[c.id];
  check(state.executionEngine.taskDeletionFormApiVersion===1&&card.id==='confirmation-'+c.id&&['pending','saved','cancelled'].includes(card.status)&&op?.digest===sha(JSON.stringify(c))&&op.receipt.status==='pending'&&op.receipt.confirmationId===card.id&&op.receipt.taskDeletionFormApiVersion===1&&op.receipt.taskId===c.taskId&&op.receipt.taskTitle===c.taskTitle&&op.receipt.taskVersion===c.expectedVersion,'任务删除缺少原预览');
  check(a?.type==='delete_task'&&historyDigest(a)===card.actionSha256&&a.content==='- '+c.taskTitle&&historyDigest(a.taskIds)===historyDigest([c.taskId])&&historyDigest(a.expectedTargetRevisions)===historyDigest({['task:'+c.taskId]:card.baseRevision})&&/^[a-f0-9]{64}$/u.test(card.baseRevision??''),'任务删除原卡或版本被修改');
  if(card.status==='cancelled'){decision(card.cancelCommand,'cancelConfirmation');const cancelled=state.operations[card.cancelCommand.id];check(card.cancelCommand.confirmationId===card.id&&cancelled?.digest===sha(JSON.stringify(card.cancelCommand))&&cancelled.receipt.confirmationDecision==='cancelled'&&cancelled.receipt.confirmationId===card.id&&!cancelled.receipt.coreOperationId&&historyDigest(card.cancelReceipt)===historyDigest({status:'saved',confirmationId:card.id,confirmationDecision:'cancelled',taskDeletionFormApiVersion:1}),'任务删除取消缺少原回执');}
  if(card.status==='saved'){
   const receipt=card.receipt,confirmed=card.confirmCommand;decision(confirmed,'confirm');const op=state.operations[confirmed.id];
   check(confirmed.confirmationId===card.id&&op?.digest===sha(JSON.stringify(confirmed))&&receipt?.taskDeletionFormApiVersion===1&&receipt.effectId===card.id&&receipt.taskId===c.taskId&&receipt.taskTitle===c.taskTitle&&receipt.taskVersion===c.expectedVersion+1&&receipt.coreOperationId==='confirmed:'+a.id&&op.receipt.coreOperationId===receipt.coreOperationId&&op.receipt.effectId===card.id&&op.receipt.taskDeletionFormApiVersion===1&&historyDigest(receipt.coreEngine)===historyDigest(state.executionEngine),'任务删除保存回执不符');
   originalEffect(core,store,records.get(receipt.coreOperationId),card);
  }
 }
 for(const[id,op]of Object.entries(state.operations)){
  const r=op.receipt;if(r.taskDeletionFormApiVersion!==1)continue;
  const card=state.confirmations.find(t=>t.id===(r.effectId??r.confirmationId));check(isTaskDeleteForm(card),'任务删除回执缺少原确认卡');
  if(r.coreOperationId&&!r.taskDeletionReplayCommand){const{operationId,revision,persisted,...original}=r;check(card.confirmCommand?.id===id&&historyDigest(original)===historyDigest(card.receipt),'任务删除原回执被修改');}
  if(!r.taskDeletionReplayCommand)continue;
  const c=r.taskDeletionReplayCommand;decision(c,'confirm');const{taskDeletionReplayCommand:_,replayed,operationId,revision,persisted,...original}=r;
  check(c.id===id&&op.digest===sha(JSON.stringify(c))&&isTaskDeleteForm(card)&&card.status==='saved'&&c.confirmationId===card.id&&replayed===true&&historyDigest(original)===historyDigest(card.receipt),'任务删除重复确认缺少原回执');
 }
}
