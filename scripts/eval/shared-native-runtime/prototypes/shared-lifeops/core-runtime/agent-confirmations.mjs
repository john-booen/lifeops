import {historyDigest} from '../history.mjs';
import {CommandError} from '../store.mjs';
import {creationBatch,creationBatchOperationId} from './create-batch.mjs';
import {validateCancelledConfirmation} from './cancel-confirmation.mjs';
import {retainedTaskPlan,validateRetainedTaskPlan} from './task-plan.mjs';
import {mixedTaskBatch,mixedTaskUpdates,mixedBatchOperationId} from './mixed-task-batch.mjs';

const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
const copy=value=>structuredClone(value);
const memoryReview=action=>action?.type==='review_memory'&&typeof action.memoryId==='string'&&['confirm','correct','forget'].includes(action.memoryDecision)
  &&!action.memorySourceDependenciesHash&&/^[a-f0-9]{64}$/u.test(action.expectedTargetRevisions?.['memory:'+action.memoryId]??'');
function deletion(action){return action?.type==='delete_task'&&Array.isArray(action.taskIds)&&action.taskIds.length===1&&typeof action.taskIds[0]==='string'&&/^[a-f0-9]{64}$/u.test(action.expectedTargetRevisions?.['task:'+action.taskIds[0]]??'')?action.taskIds[0]:null;}
function updates(action){
  if(action?.type!=='tool_batch'||action.toolBatch?.length!==1||action.toolBatch[0].name!=='update_tasks')return null;
  const rows=action.toolBatch[0].arguments?.updates;
  if(!Array.isArray(rows)||!rows.length||rows.length>100||new Set(rows.map(row=>row?.taskIdOrTitle)).size!==rows.length)return null;
  return rows.every(row=>typeof row?.taskIdOrTitle==='string'&&/^[a-f0-9]{64}$/u.test(row.expectedRevision??''))?rows:null;
}
function creation(action){
  const call=action?.type==='tool_batch'&&action.toolBatch?.length===1?action.toolBatch[0]:null;
  return call?.name==='create_task'&&typeof call.arguments?.title==='string'&&call.arguments.title.trim()?call:null;
}

/** Keep the exact core-generated approval; display text never becomes tool arguments. */
export function retainAgentConfirmations(state,result,command,at){
  const ids=[];
  for(const [index,action]of(result.confirmations??[]).entries()){
    const mixed=mixedTaskBatch(action);
    const id='confirmation-'+command.id+'-'+index,rows=updates(action)??(mixed?mixedTaskUpdates(mixed):null),create=creation(action),createBatch=creationBatch(action),plan=retainedTaskPlan(action,result),memory=memoryReview(action)?state.memories.find(row=>row.id===action.memoryId):null;
    const deleteId=deletion(action),deleteTask=deleteId?state.tasks.find(task=>task.id===deleteId):null;if(deleteId)check(deleteTask&&deleteTask.coreRecordRevision===action.expectedTargetRevisions['task:'+deleteId],'核心删除目标已变化，未发布旧卡');
    if(memory)check(memory.coreRecordRevision===action.expectedTargetRevisions['memory:'+action.memoryId],'核心记忆确认目标已变化，未发布旧卡');
    const supportsMemory=!!memory&&!memory.sourceBound&&memory.status!=='forgotten';
    const targets=rows?.map(row=>{
      const task=state.tasks.find(task=>task.id===row.taskIdOrTitle);
      check(task&&task.coreRecordRevision===row.expectedRevision,'核心确认目标已变化，未发布旧卡');
      return {taskId:task.id,baseVersion:task.version,coreRecordRevision:row.expectedRevision};
    })??(supportsMemory?[{memoryId:memory.id,baseVersion:memory.version,coreRecordRevision:memory.coreRecordRevision}]:deleteTask?[{taskId:deleteTask.id,baseVersion:deleteTask.version,coreRecordRevision:deleteTask.coreRecordRevision,title:deleteTask.title}]:[]);
    state.confirmations.push({id,kind:'core-agent',sourceCommandId:command.id,conversationId:command.conversationId,
      sourceActionId:action.id,action:copy(action),actionSha256:historyDigest(action),targets,
      ...(plan?{taskPlanReview:plan}:{}),support:mixed?'task-mixed-batch':rows?'task-batch':create?'task-create':createBatch?'task-create-batch':plan?'task-plan':supportsMemory?'memory-review':deleteTask?'task-delete':'unsupported',status:rows||create||createBatch||plan||supportsMemory||deleteTask?'pending':'blocked',at});
    ids.push(id);
  }
  return ids;
}

export function validateAgentConfirmations(state,mailbox,core){
  for(const card of state.confirmations.filter(row=>row.kind==='core-agent')){
    const sourceResult=mailbox.jobs.find(job=>job.request.id==='shared-'+card.sourceCommandId&&job.request.conversationId===card.conversationId)?.result;
    const source=sourceResult?.confirmations?.find(action=>action.id===card.sourceActionId);
    check(source&&historyDigest(source)===card.actionSha256&&historyDigest(card.action)===card.actionSha256,'共享确认与核心原始提案不一致');
    check(state.conversations.some(thread=>thread.id===card.conversationId)&&card.id.startsWith('confirmation-'+card.sourceCommandId+'-'),'确认来源会话无效');
    const mixed=mixedTaskBatch(source),rows=updates(source)??(mixed?mixedTaskUpdates(mixed):null),create=creation(source),createBatch=creationBatch(source),memory=memoryReview(source)&&card.support==='memory-review',deleteId=deletion(source),taskDelete=!!deleteId&&card.support==='task-delete';
    const plan=source.type==='task_plan'&&card.support==='task-plan';if(plan)validateRetainedTaskPlan(card,sourceResult,core);
    check((mixed?card.support==='task-mixed-batch':rows?card.support==='task-batch':create?card.support==='task-create':createBatch?card.support==='task-create-batch':deleteId?taskDelete:plan||memory||card.support==='unsupported')&&Array.isArray(card.targets),'共享确认支持范围无效');
    check(rows||create||createBatch||plan||memory||taskDelete?['pending','saved','cancelled'].includes(card.status):['blocked','cancelled'].includes(card.status),'确认状态无效');
    validateCancelledConfirmation(state,card,core.confirmationUtilities?.isLiteralTaskCancellation);
    if(createBatch){
      check(card.targets.length===0&&state.captures.some(row=>row.conversationId===card.conversationId),'整批新建的会话或目标无效');
      const issued=state.operations[card.sourceCommandId]?.receipt;check(!issued||issued.confirmationIds?.includes(card.id),'整批新建缺少原提案回执');
      if(card.status==='saved')check(card.receipt?.effectId===card.id&&card.receipt.coreOperationId===creationBatchOperationId(source)&&Array.isArray(card.receipt.taskIds)&&card.receipt.taskIds.length===createBatch.length&&new Set(card.receipt.taskIds).size===createBatch.length,'整批新建缺少完整核心回执');
    }
    if(create){
      check(card.targets.length===0&&state.captures.some(row=>row.conversationId===card.conversationId),'新建确认的会话或目标无效');
      const issued=state.operations[card.sourceCommandId]?.receipt;check(!issued||issued.confirmationIds?.includes(card.id),'新建确认缺少原始创建回执');
      if(card.status==='saved')check(card.receipt?.effectId===card.id&&card.receipt.coreOperationId==='confirmed:'+source.id+':0'&&typeof card.receipt.taskId==='string'&&card.receipt.taskVersion>=1,'新建确认缺少核心保存回执');
    }
    if(taskDelete){const target=card.targets[0];check(card.targets.length===1&&target.taskId===deleteId&&target.coreRecordRevision===source.expectedTargetRevisions['task:'+deleteId]&&Number.isSafeInteger(target.baseVersion)&&target.baseVersion>=1&&typeof target.title==='string'&&source.content==='- '+target.title,'删除确认目标或原版本被修改');const created=state.operations[card.sourceCommandId]?.receipt;check(!created||created.confirmationIds?.includes(card.id),'删除确认缺少原始创建回执');if(card.status==='saved')check(card.receipt?.effectId===card.id&&card.receipt.coreOperationId==='confirmed:'+source.id&&card.receipt.taskAction==='delete'&&card.receipt.taskId===deleteId&&card.receipt.taskTitle===target.title&&card.receipt.taskVersion===target.baseVersion+1,'删除确认缺少原核心保存回执');}
    if(memory){
      check(card.targets.length===1&&card.targets[0].memoryId===source.memoryId&&card.targets[0].coreRecordRevision===source.expectedTargetRevisions['memory:'+source.memoryId]&&Number.isSafeInteger(card.targets[0].baseVersion)&&card.targets[0].baseVersion>=1,'记忆确认目标或原版本被修改');
      const created=state.operations[card.sourceCommandId]?.receipt;check(!created||created.confirmationIds?.includes(card.id),'记忆确认缺少原始创建回执');
      if(card.status==='saved')check(card.receipt?.effectId===card.id&&card.receipt.coreOperationId==='confirmed:'+source.id&&card.receipt.memoryId===source.memoryId,'记忆确认缺少核心保存回执');
    }
    if(rows){
      check(card.targets.length===rows.length&&card.targets.every((target,i)=>target.taskId===rows[i].taskIdOrTitle
        &&target.coreRecordRevision===rows[i].expectedRevision&&Number.isSafeInteger(target.baseVersion)&&target.baseVersion>=1),'确认目标或原版本被修改');
      const created=state.operations[card.sourceCommandId]?.receipt;
      check(!created||created.confirmationIds?.includes(card.id),'确认缺少原始创建回执');
      if(card.status==='saved')check(card.receipt?.effectId===card.id&&card.receipt.coreOperationId===(mixed?mixedBatchOperationId(source):'confirmed:'+source.id+':0'),'确认缺少核心保存回执');
    }
  }
}

export function prepareAgentApproval(state,command,proposal){
  check(proposal?.status!=='cancelled','这份确认已经取消，未执行原提案；如需继续，请重新准备');
  check(proposal?.kind==='core-agent'&&['task-batch','task-create','task-create-batch','task-mixed-batch','task-plan','memory-review','task-delete'].includes(proposal.support),'此虚构入口暂不支持该确认类型，原提案保留',400);
  if(proposal.status==='saved')return{kind:'saved-confirmation',confirmationId:proposal.id,viaChat:command.type==='chat',conversationId:proposal.conversationId};
  check(proposal.status==='pending'&&historyDigest(proposal.action)===proposal.actionSha256,'确认内容无效');
  if(proposal.support==='task-plan'){
    const capture=state.captures.find(row=>row.conversationId===proposal.conversationId);check(capture&&proposal.taskPlanReview,'原安排缺少冻结依据');
    return{kind:'task-plan',review:copy(proposal.taskPlanReview),confirmationId:proposal.id,captureId:capture.id,agentConfirmation:true,
      viaChat:command.type==='chat',conversationId:proposal.conversationId,approvalLabel:'确认整份任务安排'};
  }
  if(proposal.support==='task-create-batch'){
    const calls=creationBatch(proposal.action),capture=state.captures.find(row=>row.conversationId===proposal.conversationId);check(calls&&capture,'整批新建范围无效');
    return{kind:'create-batch',calls:copy(calls),sourceActionId:proposal.sourceActionId,operationId:creationBatchOperationId(proposal.action),captureId:capture.id,confirmationId:proposal.id,agentConfirmation:true,viaChat:command.type==='chat',conversationId:proposal.conversationId,approvalLabel:'确认新建'+calls.length+'项任务'};
  }
  if(proposal.support==='task-create'){
    const call=creation(proposal.action),capture=state.captures.find(row=>row.conversationId===proposal.conversationId);check(call&&capture,'新建确认范围无效');
    return{kind:'tool',toolName:'create_task',arguments:copy(call.arguments),operationId:'confirmed:'+proposal.action.id+':0',captureId:capture.id,
      confirmationId:proposal.id,agentConfirmation:true,viaChat:command.type==='chat',conversationId:proposal.conversationId,approvalLabel:'确认新建任务「'+call.arguments.title+'」'};
  }
  if(proposal.support==='task-delete'){const action=proposal.action,target=proposal.targets[0],task=state.tasks.find(task=>task.id===deletion(action));check(task&&target&&task.id===target.taskId&&task.version===target.baseVersion&&task.coreRecordRevision===target.coreRecordRevision&&action.expectedTargetRevisions['task:'+task.id]===target.coreRecordRevision,'这份删除确认已过期，全部当前任务保留');return{kind:'task-delete',operationId:'confirmed:'+action.id,action:copy(action),taskId:task.id,taskTitle:task.title,baseVersion:task.version,confirmationId:proposal.id,agentConfirmation:true,viaChat:command.type==='chat',conversationId:proposal.conversationId,approvalLabel:'确认删除任务「'+task.title+'」'};}
  if(proposal.support==='memory-review'){
    const action=proposal.action,target=proposal.targets[0],memory=state.memories.find(row=>row.id===action.memoryId);
    check(memoryReview(action)&&memory&&!memory.sourceBound&&memory.status!=='forgotten'&&memory.version===target.baseVersion&&memory.coreRecordRevision===target.coreRecordRevision,'这份记忆确认已过期，当前记忆保留');
    return{kind:'memory-review',operationId:'confirmed:'+action.id,action:copy(action),memoryId:action.memoryId,confirmationId:proposal.id,agentConfirmation:true,viaChat:command.type==='chat',conversationId:proposal.conversationId,approvalLabel:action.memoryDecision==='forget'?'确认遗忘记忆':action.memoryDecision==='correct'?'确认更正记忆':'确认此记忆'};
  }
  const mixed=mixedTaskBatch(proposal.action),rows=updates(proposal.action)??(mixed?mixedTaskUpdates(mixed):null);check(rows,'确认修改范围无效');
  for(const [i,row]of rows.entries()){
    const task=state.tasks.find(task=>task.id===row.taskIdOrTitle),target=proposal.targets[i];
    check(task&&task.version===target.baseVersion&&task.coreRecordRevision===row.expectedRevision,'这份整批确认已过期，全部当前任务保留');
  }
  if(mixed){const capture=state.captures.find(row=>row.conversationId===proposal.conversationId);check(capture,'混合任务缺少原会话');return{kind:'mixed-tasks',calls:copy(mixed),sourceActionId:proposal.sourceActionId,operationId:mixedBatchOperationId(proposal.action),captureId:capture.id,confirmationId:proposal.id,agentConfirmation:true,viaChat:command.type==='chat',conversationId:proposal.conversationId,approvalLabel:'确认全部新增和修改'};}
  return {kind:'tool',toolName:'update_tasks',operationId:'confirmed:'+proposal.action.id+':0',
    arguments:copy(proposal.action.toolBatch[0].arguments),taskIds:rows.map(row=>row.taskIdOrTitle),
    confirmationId:proposal.id,agentConfirmation:true,viaChat:command.type==='chat',conversationId:proposal.conversationId};
}

export function adjacentAgentApproval(state,command,isLiteral){
  if(command.reviewRange!==undefined||!isLiteral?.(command.content))return null;
  const thread=state.conversations.find(row=>row.id===command.conversationId);
  const ids=thread?.messages.at(-1)?.coreConfirmationIds??[];
  if(!ids.length)return null;
  check(ids.length===1,'这轮有多份确认，请点击对应的确认卡；原请求保留');
  const proposal=state.confirmations.find(row=>row.id===ids[0]);
  return prepareAgentApproval(state,command,proposal);
}

export function appendApprovalChat(state,command,plan,receipt,text,at){
  if(!plan.viaChat&&!plan.agentConfirmation)return;
  const thread=state.conversations.find(row=>row.id===plan.conversationId);
  thread.messages.push({id:'approval-user-'+command.id,commandId:command.id,role:'user',content:plan.viaChat?command.content:plan.approvalLabel??'确认整批修改',client:command.client,at},
    {id:'approval-assistant-'+command.id,commandId:command.id,role:'assistant',content:text,client:command.client,at,
      coreReceipts:receipt.coreOperationId?[{operationId:receipt.coreOperationId}]:[],coreConfirmationIds:[plan.confirmationId]});
}
