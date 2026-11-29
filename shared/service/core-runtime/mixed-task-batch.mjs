import {historyDigest} from '../history.mjs';
import {creationSource,originalUndo} from './create-batch.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
export const mixedBatchOperationId=action=>'confirmed:'+action.id+':mixed-tasks';
export function mixedTaskBatch(action){
 const calls=action?.type==='tool_batch'?action.toolBatch:null;
 if(!Array.isArray(calls)||calls.length<2||calls.length>21)return null;
 let creates=0,edits=0;const ids=new Set();
 for(const call of calls){
  if(call?.name==='create_task'&&typeof call.arguments?.title==='string'&&call.arguments.title.trim()){creates++;continue;}
  if(call?.name==='complete_task'){
   const row=call.arguments;
   if(typeof row?.taskIdOrTitle!=='string'||!row.taskIdOrTitle.trim()||!/^[a-f0-9]{64}$/u.test(row.expectedRevision??'')
     ||!/^\d{4}-\d{2}-\d{2}$/u.test(row.date??'')||row.note!==undefined&&typeof row.note!=='string'||ids.has(row.taskIdOrTitle))return null;
   ids.add(row.taskIdOrTitle);edits++;continue;
  }
  const rows=call?.name==='update_tasks'?call.arguments?.updates:null;
  if(!Array.isArray(rows)||!rows.length||rows.length>20)return null;
  for(const row of rows){if(typeof row?.taskIdOrTitle!=='string'||!/^[a-f0-9]{64}$/u.test(row.expectedRevision??'')||ids.has(row.taskIdOrTitle))return null;ids.add(row.taskIdOrTitle);edits++;}
 }
 return creates&&edits&&creates+edits<=21?calls:null;
}
export const mixedTaskUpdates=calls=>calls.flatMap(call=>call.name==='update_tasks'?call.arguments.updates:call.name==='complete_task'?[call.arguments]:[]);

/** Both original handlers run inside one original fact transaction. */
export function executeMixedTaskBatch(plan,host){
 const guard=host.core.taskContentWriteGuard(host.store);guard();
 return host.runtime.executeLocalOperation('shared_confirm_mixed_tasks',{sourceActionId:plan.sourceActionId,toolBatch:plan.calls},async store=>{
  for(const [index,call]of plan.calls.entries()){
   guard();const tool=host.core.getLifeOpsTool(call.name);check(tool?.safety==='direct-write'&&store.runFactOperation,'混合任务须使用原受保护处理器');
   const result=await tool.execute(structuredClone(call.arguments),{store,refreshViews:async()=>{}},{operationId:'confirmed:'+plan.sourceActionId+':'+index,source:'system',confirmedByUser:true,userMessage:'',assertCurrent:guard});
   check(result.success&&!result.actions.length,'整批尚未保存：'+result.output);
  }
  guard();
 },plan.operationId,{assertCurrent:guard});
}

export function mixedTaskIds(calls,sourceActionId,tasks){
 const createdTaskIds=calls.flatMap((call,index)=>{if(call.name!=='create_task')return[];const rows=tasks.filter(task=>task.source===creationSource(sourceActionId,index));check(rows.length===1,'混合新建缺少唯一原始任务');return rows[0].id;});
 const updatedTaskIds=mixedTaskUpdates(calls).map(row=>row.taskIdOrTitle);check(updatedTaskIds.every(id=>tasks.some(task=>task.id===id)),'混合修改缺少原任务');
 return{createdTaskIds,updatedTaskIds,taskIds:[...updatedTaskIds,...createdTaskIds]};
}

export function validateMixedTaskReceipts(state,ledger,taskDbPath,core){
 for(const card of state.confirmations.filter(row=>row.support==='task-mixed-batch'&&row.status==='saved')){
  const calls=mixedTaskBatch(card.action),record=ledger.records?.find(row=>row.operationId===mixedBatchOperationId(card.action));
  check(calls&&record&&['verified','reverted'].includes(record.status)&&record.toolName==='shared_confirm_mixed_tasks'&&record.result?.success,'混合任务缺少原核心事务');
  check(record.arguments.sourceActionId===card.sourceActionId&&historyDigest(record.arguments.toolBatch)===historyDigest(calls),'混合事务与原确认卡不同');
  const undo=originalUndo(record),snapshot=undo.kind==='restore_guarded_files'&&undo.files.find(row=>row.path===taskDbPath);check(typeof snapshot?.before==='string'&&typeof snapshot.after==='string','混合任务缺少原前后快照');
  const before=JSON.parse(snapshot.before).tasks,after=JSON.parse(snapshot.after).tasks;
  for(const row of mixedTaskUpdates(calls)){const task=before.find(task=>task.id===row.taskIdOrTitle);check(task&&core.recordRevision(task)===row.expectedRevision,'混合修改与原任务版本不同');}
  for(const call of calls.filter(row=>row.name==='complete_task')){
   const previous=before.find(row=>row.id===call.arguments.taskIdOrTitle),saved=after.find(row=>row.id===previous.id),entry=saved?.completionLog?.at(-1);
   check(previous.status==='active'&&saved?.status==='completed'&&typeof core.taskCompletionDay==='function'
    &&core.taskCompletionDay(saved.completedAt)===call.arguments.date&&saved.completionLog.length===previous.completionLog.length+1
    &&entry.completedAt===saved.completedAt&&entry.note===(call.arguments.note??'').trim(),'混合完成与原事务记录不同');
  }
  const ids=mixedTaskIds(calls,card.sourceActionId,after);for(const key of ['taskIds','createdTaskIds','updatedTaskIds'])check(historyDigest(ids[key])===historyDigest(card.receipt?.[key]),'混合任务回执与原核心事务不同');
 }
}
