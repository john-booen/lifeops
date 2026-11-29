import {isTaskMoveForm,proposeTaskMoveForm,prepareTaskMoveForm,cancelTaskMoveForm,executeTaskMoveForm,finishTaskMoveForm,validateTaskMoveForms} from './task-move-form.mjs';
import {isTaskDeleteForm,proposeTaskDeleteForm,prepareTaskDeleteForm,cancelTaskDeleteForm,executeTaskDeleteForm,finishTaskDeleteForm,validateTaskDeleteForms} from './task-delete-form.mjs';
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {CORE_MARKER} from '../core-markers.mjs';
import {validateEveningState} from '../evening.mjs';
import {readCoreEveningFacts} from './evening-facts.mjs';
import {CommandError} from '../command-error.mjs';
import {applySharedProtocolCommand} from '../protocol-commands.mjs';
import {businessStateDigest,historyDigest} from '../history.mjs';
import {prepareReviewContext,reviewContextCurrent,SourceReferenceError} from '../source-reference.mjs';
import {openFictionalCoreHost,loadFictionalCore,fixtureReply} from './host.mjs';
import {openFictionalTurnMailbox} from './turn-mailbox.mjs';
import {noteDigest} from '../notes.mjs';
import {projectCoreTasks,projectCoreMemories} from './projection.mjs';
import {retainAgentConfirmations,validateAgentConfirmations,prepareAgentApproval,adjacentAgentApproval,appendApprovalChat} from './agent-confirmations.mjs';
import {prepareFormCreation,prepareFormEditProposal,prepareFormApproval,executeFormPlan,taskFormSource} from './task-details.mjs';
import {appendFormConversation,validateFormConversations} from './task-form-context.mjs';
import {emptySourceRead,validateCoreSourceReads} from './source-read-proof.mjs';
import {fictionalCoreReviewReply} from '../source-read-view.mjs';
import {executeCreationBatch,creationSource,validateCreationBatchReceipts} from './create-batch.mjs';
import {executeMixedTaskBatch,mixedTaskIds,validateMixedTaskReceipts} from './mixed-task-batch.mjs';
import {prepareReminderForm,executeReminderForm,finishReminderForm,validateReminderFormReceipts} from './reminder-forms.mjs';
import {prepareReminderCompletion,assertReminderPolicy,validateReminderCompletionReceipts} from './reminder-completion.mjs';
import {validateCompletionReceipts} from './completion-receipts.mjs';
import {validateSharedProtocolState} from '../protocol-integrity.mjs';
import {taskCompletionTarget} from '../task-completion.mjs';
import {cancelAgentConfirmation,adjacentAgentCancellation} from './cancel-confirmation.mjs';
import {executeRetainedTaskPlan,validateTaskPlanReceipts,preflightRetainedTaskPlan,archiveCommittedTaskPlan,cancelRetainedTaskPlan,taskPlanCanonicalFiles} from './task-plan.mjs';
import {createLocalHttpProvider} from './local-http-provider.mjs';
import {createServerHttpsProvider} from './server-https-provider.mjs';
import {hasEntityApi,readEntityDetails} from './entities.mjs';
import {ACTIVITY_TYPES,hasActivityApi,readCoreActivities,prepareActivity,executeActivity,finishActivity,validateActivityReceipts,projectActivityFacts} from './activities.mjs';
import {MANUAL_TASK_TYPES,hasManualTaskApi,prepareManualTask,executeManualTask,finishManualTask,validateManualTaskReceipts} from './manual-task-actions.mjs';
import {hasIdeaTaskApi,prepareIdeaTask,executeIdeaTask,finishIdeaTask,validateIdeaTaskReceipts} from './idea-task-actions.mjs';
import {prepareHabitClear,proposeHabitDeletion,isHabitDeletion,prepareHabitDeletion,cancelHabitDeletion,executeHabitLifecycle,finishHabitLifecycle,validateHabitLifecycle} from './habit-lifecycle.mjs';
import {readUndoDetails,prepareExplicitUndo,executeExplicitUndo,finishExplicitUndo,validateExplicitUndo} from './explicit-undo.mjs';

const check=(v,m,status=400)=>{if(!v)throw new CommandError(m,status);};
const clone=v=>structuredClone(v);
const commandHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pendingPath='Runtime/shared-protocol-pending.json';
const taskCommands=new Set(['createTask','createIdeaTask','setTaskCompletion','completeReminderTask','submitReminderForm','confirm','clearHabitCheckin','undoOperation',...ACTIVITY_TYPES,...MANUAL_TASK_TYPES]);

/** The protocol's tasks are projections. Only the original LifeOps core writes task facts. */
export async function createFictionalCoreBackend({bundleDirectory,fixtureResponses,localHttpProvider,serverProvider,afterCanonical,now=()=>new Date()}={}) {
  const {manifest,confirmationUtilities,core:loadedCore}=await loadFictionalCore(bundleDirectory);check(loadedCore.taskFormUtilities&&manifest.taskFormUtilities,'缺少同版原任务表单规则，请重新准备完整虚构运行包');
  check(loadedCore.OPERATION_PROOFS_API_VERSION===1&&typeof loadedCore.verifyLedgerProofHistory==='function','需要原核心持久操作证据读取器');
  check(localHttpProvider===undefined||fixtureResponses===undefined,'本机HTTP与脚本模型不能混用');
  check(serverProvider===undefined||localHttpProvider===undefined&&fixtureResponses===undefined,'Only one explicit model transport may be selected');
  const provider=serverProvider!==undefined?createServerHttpsProvider(loadedCore,serverProvider):localHttpProvider===undefined?null:createLocalHttpProvider(loadedCore,localHttpProvider);
  check(manifest.taskScheduleWebUtilities&&createHash('sha256').update(await readFile(new URL('../task-schedule-web.mjs',import.meta.url))).digest('hex')===manifest.taskScheduleWebUtilities.sha256,'表单浏览器规则与同核包不同，请重新准备完整虚构运行包');
  const info={kind:'lifeops-core',version:manifest.coreVersion,sourceCommit:manifest.coreCommit,bundleSha256:manifest.sha256,model:provider?.model??'fictional-script-no-network',taskFormUtilitiesSha256:manifest.taskFormUtilities.sha256,
    ...(hasActivityApi(loadedCore)?{activityApiVersion:1}:{}),
    ...(hasEntityApi(loadedCore)?{activityEditorApiVersion:1}:{}),
    ...(hasManualTaskApi(loadedCore)?{manualTaskApiVersion:1}:{}),
    ...(hasIdeaTaskApi(loadedCore)?{ideaTaskApiVersion:1}:{}),
    habitLifecycleApiVersion:1,explicitUndoApiVersion:1,ledgerHistoryApiVersion:1,taskDeletionFormApiVersion:1,taskMoveFormApiVersion:1,
    ...(provider?{[serverProvider!==undefined?'serverHttpsProvider':'localHttpProvider']:{configurationSha256:provider.binding,utilitiesSha256:manifest.localProviderUtilities.sha256}}:{})};
  const compatible=state=>check(state.coreProtocolVersion===1&&historyDigest(state.executionEngine)===historyDigest(info),'核心版本或数据协议不匹配，拒绝改写',409);
  let host,mailbox,pendingFile,pending=null,pendingRaw,canonicalOutcomeHash=null,initializing=true,closed=false;
  const recordRevision=value=>host.core.recordRevision(value);
  const savePending=async value=>{
    const text=JSON.stringify({fixtureOnly:true,version:1,pending:value},null,2)+'\n';
    await host.files.app.vault.process(pendingFile,current=>{check(current===pendingRaw,'核心提交信箱已变化，原请求保留',409);return text;});
    pendingRaw=text;pending=clone(value);
  };
  const project=async state=>{
    const tasks=(await host.store.readTaskDb({readOnly:true})).tasks;
    projectCoreTasks(state,tasks,recordRevision,host.core.taskFormUtilities);await projectActivityFacts(state,host);return projectCoreMemories(state,(await host.store.readPersonalMemories()).records,recordRevision);
  };
  const validate=async(state,{historyOnly=false,force=false}={})=>{
    compatible(state);
    validateEveningState(state,host.core);validateReminderCompletionReceipts(state);
    check(Array.isArray(state.tasks)&&state.coreTaskVersions&&state.coreTaskCaptures,'核心任务投影格式无效');
    check(new Set(state.tasks.map(row=>row.id)).size===state.tasks.length,'核心任务投影编号重复');
    if(initializing&&pending&&!force)return;
    validateSharedProtocolState(state);
    validateAgentConfirmations(state,mailbox.snapshot(),host.core);
    const ledger=await new host.core.OperationLedger(host.store).readFullHistory();validateReminderFormReceipts(state,ledger,host.store.taskDbPath(),host.core);validateFormConversations(state,ledger);validateCreationBatchReceipts(state,ledger,host.store.taskDbPath());validateMixedTaskReceipts(state,ledger,host.store.taskDbPath(),host.core);
    validateActivityReceipts(state,ledger,host.core,host.store);
    validateManualTaskReceipts(state,ledger,host.store.taskDbPath(),host.core);
    validateIdeaTaskReceipts(state,ledger,host.core,host.store);
    validateHabitLifecycle(state,ledger,host.core,host.store);validateTaskDeleteForms(state,ledger,host.core,host.store);validateTaskMoveForms(state,ledger,host.core,host.store);validateExplicitUndo(state,ledger,host.core,host.store);
    validateCompletionReceipts(state,ledger,host.store.taskDbPath(),host.core,(await host.store.readTaskDb({readOnly:true})).tasks);
    if(state.confirmations.some(card=>card.support==='task-plan'&&(card.status==='saved'||card.taskPlanProgress)))validateTaskPlanReceipts(state,ledger,await taskPlanCanonicalFiles(host,state),host.core);
    validateCoreSourceReads(state,mailbox.snapshot(),host.store.settings);
    if(historyOnly)return;
    const expected=clone(state);await project(expected);
    check(historyDigest(expected.coreActivities??null)===historyDigest(state.coreActivities??null),'习惯或想法原件与已保存事实指纹不同',409);
    check(historyDigest(expected.tasks)===historyDigest(state.tasks)&&historyDigest(expected.coreTaskVersions)===historyDigest(state.coreTaskVersions),'任务展示副本与核心事实不一致，已停止保存',409);
    check(historyDigest(expected.memories)===historyDigest(state.memories)&&historyDigest(expected.coreMemoryVersions)===historyDigest(state.coreMemoryVersions),'记忆展示副本与核心事实不一致，已停止保存',409);
  };
  const resultFor=async operationId=>{
    const row=await new host.core.OperationLedger(host.store).readRecord(operationId);
    return row?.status==='verified'&&row.result?.success?{callId:operationId,...clone(row.result)}:null;
  };
  const prepare=async(state,c)=>{
    const before=clone(state),validation=clone(state);
    if(c.type==='clearHabitCheckin')return prepareHabitClear(host,c);
    if(c.type==='undoOperation')return prepareExplicitUndo(state,c,host);
    if(MANUAL_TASK_TYPES.has(c.type))return prepareManualTask(state,c,host);
    if(c.type==='createIdeaTask')return prepareIdeaTask(host,c);
    if(ACTIVITY_TYPES.has(c.type))return prepareActivity(host,c,now);
    if(c.type==='submitReminderForm')return prepareReminderForm(state,c,host,now);
    if(c.type==='completeReminderTask')return prepareReminderCompletion(state,c,host,now);
    if(c.type==='startChat'){
      check(Object.keys(c).every(key=>['id','client','type','content'].includes(key))&&typeof c.content==='string'&&c.content.trim()&&c.content.length<=16000,'首次会话请求无效');
      const capture={id:c.id,client:c.client,type:'capture',content:c.content},seeded=clone(state),created=applySharedProtocolCommand(seeded,capture);
      const plan=await prepare(seeded,{...c,type:'chat',conversationId:created.conversationId});
      return {...plan,initialCapture:capture};
    }
    if(c.type==='chat'){
      check(Object.keys(c).every(key=>['id','client','type','conversationId','content','reviewRange','reviewBasis'].includes(key))&&typeof c.content==='string'&&c.content.trim()&&c.content.length<=16000,'会话请求无效');
      const thread=state.conversations.find(row=>row.id===c.conversationId);check(thread,'会话不存在',404);
      const approval=adjacentAgentApproval(state,c,confirmationUtilities?.isLiteralTaskConfirmation);
      if(approval)return approval.kind==='task-plan'?preflightRetainedTaskPlan(approval,host,now):approval;
      let context;try{context=prepareReviewContext(validation,thread,c.reviewRange,c.reviewBasis);}catch(error){if(error instanceof SourceReferenceError)throw new CommandError(error.message,error.status);throw error;}
      const responses=provider?[]:fixtureResponses?await fixtureResponses({command:clone(c),state:clone(state),reviewContext:clone(context)}):context?[
        fixtureReply('',[{id:'shared-source-'+c.id,name:'get_summaries',arguments:{level:'week',range:clone(context.range),includeOriginals:true}}]),
        fixtureReply('虚构原文工具已结束，以下按实际片段回执显示。'),fixtureReply('虚构原文工具已结束，以下按实际片段回执显示。')
      ]:[fixtureReply(`虚构核心：已接续同一会话。最初的灵感是「${thread.messages.find(row=>row.role==='user').content}」。本轮原话已保存。`)];
      check(Array.isArray(responses),'虚构脚本没有提供有效回复');
      return {kind:'chat',context,responses,request:{id:'shared-'+c.id,client:c.client,conversationId:c.conversationId,content:c.content,now:new Date(now()).toISOString(),responses}};
    }
    if(c.type==='createTask')return prepareFormCreation(state,c,host);
    if(c.type==='confirm'){
      check(Object.keys(c).every(key=>['id','client','type','confirmationId'].includes(key)),'确认请求包含不支持的字段');
      const proposal=state.confirmations.find(row=>row.id===c.confirmationId);check(proposal,'确认不存在',404);
      if(isTaskMoveForm(proposal))return prepareTaskMoveForm(state,c,proposal,host);
      if(isTaskDeleteForm(proposal))return prepareTaskDeleteForm(state,c,proposal,host);
      if(isHabitDeletion(proposal))return prepareHabitDeletion(state,c,proposal,host,now);
      if(proposal.kind==='core-agent'){const approval=prepareAgentApproval(state,c,proposal);return approval.kind==='task-plan'?preflightRetainedTaskPlan(approval,host,now):approval;}
      check(state.tasks.find(row=>row.id===proposal.taskId)?.version===proposal.baseVersion,'这份确认已过期，当前任务保留',409);
    }else if(c.type==='setTaskCompletion')taskCompletionTarget(state,c,check);
    else throw new CommandError('此请求不需要核心事务');
    const operationId='shared:'+c.id;
    if(c.type==='setTaskCompletion'){
      const row=before.tasks.find(row=>row.id===c.taskId);
      return {kind:'completion',operationId,taskId:c.taskId,completed:c.completed,expectedRevision:row.coreRecordRevision};
    }
    if(c.type==='confirm')return prepareFormApproval(state,c,before.confirmations.find(row=>row.id===c.confirmationId),host);
    throw new CommandError('此请求不需要核心事务');
  };
  const executeCanonical=async(plan,c,{readOnly=false}={})=>{
    if(readOnly)check(!await host.core.hasPendingFactOperation(host.store),'原保存尚未结算，原请求保留，未重新派发',503);
    if(plan.kind==='habit-lifecycle')return executeHabitLifecycle(host,plan,{readOnly,resultFor});
    if(plan.kind==='explicit-undo')return executeExplicitUndo(host,plan,{readOnly});
    if(plan.kind==='manual-task')return executeManualTask(host,plan,{readOnly,resultFor});
    if(plan.kind==='idea-task')return executeIdeaTask(host,plan,{readOnly,resultFor});
    if(plan.kind==='activity')return executeActivity(host,plan,{readOnly,resultFor});
    if(plan.kind==='saved-confirmation')return {success:true,output:'这份修改已经保存，没有重复执行。'};
    if(plan.kind==='chat'){
      const job=mailbox.snapshot().jobs.find(row=>row.request.id===plan.request.id);
      if(readOnly)check(job&&job.status!=='queued','中断会话尚未取得派发证据，原请求已保留，未自动执行',503);
      const assertSourceCurrent=()=>{
        if(!plan.context)return;
        const state=backend.currentState,thread=state.conversations.find(row=>row.id===c.conversationId),current=prepareReviewContext(clone(state),thread,plan.context.range);
        check(reviewContextCurrent(state,plan.context)&&historyDigest(current.sources)===historyDigest(plan.context.sources)&&current.eligibleCount===plan.context.eligibleCount,'本轮共享原文或引用范围已变化，未发布旧内容',409);
      };
      assertSourceCurrent();
      const jobResult=await mailbox.submit(plan.request,{...(plan.context?{sourceView:{context:plan.context,assertCurrent:assertSourceCurrent,allowCanonicalFacts:c.reviewRange===undefined}}:{}),historyTransform:history=>{
        const thread=backend.currentState?.conversations.find(thread=>thread.id===c.conversationId);
        const prior=(thread?.messages??history).map(row=>{
          const actions=(row.coreConfirmationIds??[]).map(id=>backend.currentState.confirmations.find(card=>card.id===id))
            .filter(card=>card?.kind==='core-agent'&&card.status==='pending').map(card=>clone(card.action));
          const checked={role:row.role,content:row.content,...(row.coreReceipts?{receipts:clone(row.coreReceipts)}:{}),...(actions.length?{actions}:{})};
          return row.role==='assistant'&&row.reviewContext&&!reviewContextCurrent(backend.currentState,row.reviewContext)
            ?{...checked,content:'此前引用原文已停用或更新；本轮必须重新核对当前来源。'}:checked;
        });
        return prior;
      }});
      assertSourceCurrent();return {job:jobResult,result:jobResult.result??jobResult.review};
    }
    if(plan.kind==='task-plan')return executeRetainedTaskPlan(plan,host,now,{readOnly});
    if(readOnly){const result=await resultFor(plan.operationId);check(result,'中断写入尚无已核对回执，原请求保留，未自动执行',503);return result;}
    if(plan.kind==='reminder-form')return executeReminderForm(plan,host,now);
    if(plan.kind==='create-batch')return executeCreationBatch(plan,host);
    if(plan.kind==='mixed-tasks')return executeMixedTaskBatch(plan,host);
    if(plan.kind==='form-create'||plan.kind==='form-edit')return executeFormPlan(plan,host);
    if(plan.kind==='task-move-form')return executeTaskMoveForm(host,plan);
    if(plan.formTaskDeletion)return executeTaskDeleteForm(host,plan,resultFor);
    if(plan.kind==='memory-review'||plan.kind==='task-delete'){
      const saved=await host.core.runConfirmedToolAction(clone(plan.action),{store:host.store,refreshViews:async()=>{}});
      check(saved,'核心没有执行这份确认',409);const receipt=await resultFor(plan.operationId);check(receipt,'确认尚未取得已核对核心回执',503);return receipt;
    }
    if(plan.kind==='completion')return host.runtime.executeLocalOperation('shared_set_task_completion',
      {taskId:plan.taskId,completed:plan.completed,expectedRevision:plan.expectedRevision},async store=>{
        const task=await store.getTask(plan.taskId);check(recordRevision(task)===plan.expectedRevision,'任务已在另一端更新，请重新核对',409);
        if((task.status==='completed')===plan.completed)return;
        if(plan.completed)await store.completeTaskAndLog(task.id);
        else await store.updateTask(task.id,current=>({...current,status:'active',completedAt:''}));
        const saved=await store.getTask(task.id);check((saved.status==='completed')===plan.completed,'完成状态读回未通过',409);
      },plan.operationId,{assertCurrent:()=>assertReminderPolicy(plan,host,now)});
    return host.runtime.executeToolCall({toolName:plan.toolName,arguments:plan.arguments,source:'system',callId:plan.operationId,confirmedByUser:c.type==='confirm'||plan.agentConfirmation===true,userMessage:c.type==='createTask'?c.title:''});
  };
  const finish=async(next,c,plan,actual)=>{
    const at=new Date(now()).toISOString();
    if(plan.kind==='task-move-form')return finishTaskMoveForm(host,plan,actual,info,next,project,now,c);
    if(plan.formTaskDeletion)return finishTaskDeleteForm(host,plan,actual,info,next,project,now);
    if(plan.kind==='habit-lifecycle')return finishHabitLifecycle(host,plan,actual,info,next);
    if(plan.kind==='explicit-undo')return finishExplicitUndo(host,plan,actual,info,next,project);
    if(plan.kind==='manual-task')return finishManualTask(host,plan,actual,info,next,project);
    if(plan.kind==='idea-task')return finishIdeaTask(host,plan,actual,info,next,project);
    if(plan.kind==='activity')return finishActivity(host,plan,actual,info,next);
    if(plan.kind==='saved-confirmation'){
      const receipt=next.confirmations.find(row=>row.id===plan.confirmationId).receipt;
      appendApprovalChat(next,c,plan,receipt,actual.output,at);
      return {...clone(receipt),replayed:true};
    }
    if(plan.kind==='chat'){
      const initial=plan.initialCapture?applySharedProtocolCommand(next,plan.initialCapture):null,conversationId=plan.request.conversationId;
      const thread=next.conversations.find(row=>row.id===conversationId),result=actual.result;
      if(initial){next.captures.find(row=>row.id===initial.captureId).at=plan.request.now;thread.messages[0].at=plan.request.now;}
      const context=actual.job?.status==='complete'&&plan.context&&(c.reviewRange!==undefined||actual.job.sourceRead?.calls.length)?plan.context:null;
      const sourceRead=context?actual.job.sourceRead??emptySourceRead(context):null;
      const text=context?fictionalCoreReviewReply(context,sourceRead):result.text;
      if(context){next.referenceProtocolVersion=1;next.noteReferences??=[];}
      const priorIds=new Set(next.tasks.map(row=>row.id));await project(next);const origin=next.captures.find(row=>row.conversationId===conversationId);if(origin)for(const task of next.tasks)if(!priorIds.has(task.id)&&!next.coreTaskCaptures[task.id]){next.coreTaskCaptures[task.id]=origin.id;task.captureId=origin.id;}
      const confirmationIds=retainAgentConfirmations(next,result,{...c,conversationId},at);
      if(!initial)thread.messages.push({id:randomUUID(),commandId:c.id,role:'user',content:c.content,client:c.client,at});
      thread.messages.push({id:randomUUID(),commandId:c.id,role:'assistant',content:text,client:c.client,at,coreReceipts:result.receipts??[],coreConfirmationIds:confirmationIds,...(context?{reviewContext:context,coreSourceRead:sourceRead}:{})});
      return {status:'saved',conversationId:thread.id,...(initial?{captureId:initial.captureId}:{}),fictionalModel:true,coreEngine:info,coreReceipts:result.receipts??[],
        confirmationIds,
        ...(context?{reviewContextVersion:1,reviewRange:context.range,reviewBasis:context.rangeBasis,sourceContextSha256:noteDigest(JSON.stringify(context)),coreSourceReadSha256:historyDigest(sourceRead)}:{})};
    }
    check(actual.success,'核心没有保存本次操作：'+actual.output,400);
    if(plan.kind==='reminder-form')return finishReminderForm(next,plan,host,project);
    if(plan.kind==='task-plan'){
      if(actual.taskPlanNotStarted){
        const receipt={status:'saved',confirmationId:plan.confirmationId,confirmationIds:actual.taskPlanExpired?[]:[plan.confirmationId],taskPlanOutcome:'not-started',taskPlanExpired:actual.taskPlanExpired,conversationId:plan.conversationId};
        appendApprovalChat(next,c,plan,receipt,actual.output,at);return receipt;
      }
      const job=actual.taskPlanJob,ids=job.effects.filter(row=>row.phase==='committed').map(row=>row.taskId),complete=job.status==='completed',canResume=actual.taskPlanCanResume;check(ids.length===job.nextStep&&new Set(ids).size===ids.length,'原安排未取得对应步骤回执',409);
      for(const id of ids)next.coreTaskCaptures[id]=plan.captureId;await project(next);
      const proposal=next.confirmations.find(row=>row.id===plan.confirmationId),receipt={status:'saved',...(ids.length?{taskId:ids[0],taskVersion:next.tasks.find(task=>task.id===ids[0]).version}:{}),
        taskIds:ids,taskVersions:Object.fromEntries(ids.map(id=>[id,next.tasks.find(task=>task.id===id).version])),coreOperationId:actual.coreOperationId,
        taskPlanJobId:job.id,taskPlanHash:job.planHash,taskPlanComplete:complete,taskPlanStatus:job.status,coreEngine:info,effectId:proposal.id,savedAt:at,
        ...(!complete&&canResume?{confirmationIds:[proposal.id]}:{})};
      if(complete){proposal.status='saved';proposal.receipt=receipt;}else proposal.taskPlanProgress=clone(receipt);
      const text=complete?'已保存整份'+ids.length+'项任务安排；任务仍为待办：':'已核对保存'+ids.length+'/'+job.steps.length+'项；剩余尚未保存。'+(canResume?'再次确认会从原进度继续，取消只停止剩余安排，已保存项保留。':'期限已到或原依据暂不可用，剩余不会继续；已保存项保留，请先取消原安排再重新准备。');
      appendApprovalChat(next,c,plan,receipt,text+'\n'+ids.map(id=>'• '+next.tasks.find(task=>task.id===id).title).join('\n'),at);return clone(receipt);
    }
    if(plan.kind==='mixed-tasks'){
      const tasks=(await host.store.readTaskDb({readOnly:true})).tasks,ids=mixedTaskIds(plan.calls,plan.sourceActionId,tasks);
      for(const id of ids.createdTaskIds)next.coreTaskCaptures[id]=plan.captureId;await project(next);
      const proposal=next.confirmations.find(row=>row.id===plan.confirmationId),receipt={status:'saved',...ids,taskId:ids.taskIds[0],taskVersion:next.tasks.find(row=>row.id===ids.taskIds[0]).version,taskVersions:Object.fromEntries(ids.taskIds.map(id=>[id,next.tasks.find(row=>row.id===id).version])),coreOperationId:plan.operationId,coreEngine:info,effectId:proposal.id,savedAt:at};
      const completed=plan.calls.filter(row=>row.name==='complete_task').length;
      proposal.status='saved';proposal.receipt=receipt;appendApprovalChat(next,c,plan,receipt,(completed?'已登记完成'+completed+'项、修改'+(ids.updatedTaskIds.length-completed)+'项':'已修改'+ids.updatedTaskIds.length+'项')+'、新建'+ids.createdTaskIds.length+'项；本次整批保存：\n'+ids.taskIds.map(id=>'• '+next.tasks.find(row=>row.id===id).title).join('\n'),at);return clone(receipt);
    }
    if(plan.kind==='create-batch'){
      const tasks=(await host.store.readTaskDb({readOnly:true})).tasks,ids=plan.calls.map((_,index)=>{const rows=tasks.filter(task=>task.source===creationSource(plan.sourceActionId,index));check(rows.length===1,'整批新建没有取得唯一任务回执',409);next.coreTaskCaptures[rows[0].id]=plan.captureId;return rows[0].id;});
      await project(next);const proposal=next.confirmations.find(row=>row.id===plan.confirmationId),receipt={status:'saved',taskId:ids[0],taskVersion:next.tasks.find(task=>task.id===ids[0]).version,taskIds:ids,taskVersions:Object.fromEntries(ids.map(id=>[id,next.tasks.find(task=>task.id===id).version])),coreOperationId:plan.operationId,coreEngine:info,effectId:proposal.id,savedAt:at};
      proposal.status='saved';proposal.receipt=receipt;appendApprovalChat(next,c,plan,receipt,'已保存'+ids.length+'项新任务：\n'+ids.map(id=>'• '+next.tasks.find(task=>task.id===id).title).join('\n'),at);return clone(receipt);
    }
    if(plan.kind==='form-create'){const tasks=(await host.store.readTaskDb({readOnly:true})).tasks.filter(task=>task.source===taskFormSource(plan.operationId));check(tasks.length===1,'核心表单创建回执未能绑定唯一任务',409);next.coreTaskCaptures[tasks[0].id]=plan.captureId;}
    if(plan.kind==='tool'&&plan.toolName==='create_task'){
      const tasks=(await host.store.readTaskDb({readOnly:true})).tasks.filter(task=>task.source==='lifeops-agent-tool:'+plan.operationId);
      check(tasks.length===1,'核心创建回执未能绑定唯一任务',409);next.coreTaskCaptures[tasks[0].id]=plan.captureId;
    }
    await project(next);
    if(plan.kind==='task-delete'){
      const version=next.coreTaskVersions[plan.taskId],proposal=next.confirmations.find(row=>row.id===plan.confirmationId);check(proposal&&!next.tasks.some(row=>row.id===plan.taskId)&&version?.present===false&&version.version===plan.baseVersion+1,'核心删除未通过读回',409);const receipt={status:'saved',taskId:plan.taskId,taskTitle:plan.taskTitle,taskVersion:version.version,taskAction:'delete',coreOperationId:plan.operationId,coreEngine:info,effectId:proposal.id,savedAt:at};proposal.status='saved';proposal.receipt=receipt;appendApprovalChat(next,c,plan,receipt,'已删除任务「'+plan.taskTitle+'」，其他任务和原会话保留。',at);return clone(receipt);
    }
    if(plan.kind==='memory-review'){
      const memory=next.memories.find(row=>row.id===plan.memoryId),proposal=next.confirmations.find(row=>row.id===plan.confirmationId);
      check(memory&&proposal,'核心记忆读回未找到',409);
      const decision=plan.action.memoryDecision;
      check(decision==='forget'?memory.status==='forgotten':memory.status==='active','核心记忆审查未通过读回',409);
      const receipt={status:'saved',memoryId:memory.id,memoryVersion:memory.version,memoryDecision:decision,coreOperationId:plan.operationId,coreEngine:info,effectId:proposal.id,savedAt:at};
      proposal.status='saved';proposal.receipt=receipt;
      const text=decision==='forget'?'已停止使用这条记忆，原日记和历史记录保留。':(decision==='correct'?'已更正记忆：':'已确认记忆：')+memory.content;
      appendApprovalChat(next,c,plan,receipt,text,at);return clone(receipt);
    }
    let taskId=plan.kind==='completion'||plan.kind==='form-edit'?plan.taskId:plan.taskIds?.[0]??(plan.confirmationId?next.confirmations.find(row=>row.id===plan.confirmationId).taskId:null);
    if(plan.kind==='tool'&&plan.toolName==='create_task'){
      const source=(await host.store.readTaskDb({readOnly:true})).tasks.find(row=>row.source==='lifeops-agent-tool:'+plan.operationId);taskId=source.id;
    }
    if(plan.kind==='form-create')taskId=(await host.store.readTaskDb({readOnly:true})).tasks.find(row=>row.source===taskFormSource(plan.operationId)).id;
    const savedTask=next.tasks.find(row=>row.id===taskId);
    check(savedTask,'核心任务未找到',409);
    const receipt={status:'saved',taskId:savedTask.id,taskVersion:savedTask.version,coreOperationId:plan.operationId,coreEngine:info,
      ...(plan.taskIds?{taskIds:plan.taskIds,taskVersions:Object.fromEntries(plan.taskIds.map(id=>[id,next.tasks.find(row=>row.id===id).version]))}:{})};
    if(plan.kind==='completion')return {...receipt,...(plan.reminder?{reminder:{reference:plan.reminder.reference,title:plan.reminder.title}}:{}),taskAction:'setCompletion',completed:savedTask.completed,completedAt:savedTask.completedAt,changed:next.coreTaskVersions[savedTask.id].hash!==plan.expectedRevision};
    appendFormConversation(next,c,plan,savedTask,receipt,at);
    if(plan.confirmationId){
      const proposal=next.confirmations.find(row=>row.id===plan.confirmationId);proposal.status='saved';proposal.receipt={...receipt,effectId:proposal.id,savedAt:at};
      const changed=plan.agentConfirmation?proposal.targets.filter(target=>next.coreTaskVersions[target.taskId].hash!==target.coreRecordRevision).length:0;
      const text=plan.agentConfirmation&&plan.toolName==='create_task'?`已保存新任务「${savedTask.title}」。`:plan.agentConfirmation?(changed?`已保存${changed}项修改：`:'已核对，任务内容没有变化。')+'\n'
        +plan.taskIds.map(id=>'• '+next.tasks.find(row=>row.id===id).title).join('\n'):actual.output;
      appendApprovalChat(next,c,plan,proposal.receipt,text,at);return clone(proposal.receipt);
    }
    return receipt;
  };
  const backend={marker:CORE_MARKER,currentState:null,
    initialState(){return {coreProtocolVersion:1,executionEngine:clone(info),coreTaskVersions:{},coreTaskCaptures:{},memories:[],coreMemoryVersions:{},eveningProtocolVersion:1,eveningReports:[]};},
    readEveningFacts(date,revision,tasks){return readCoreEveningFacts(host,date,revision,tasks);},
    readActivities(date,revision){return readCoreActivities(host,date,revision);},
    readActivityDetails(kind,id,date){return readEntityDetails(host,kind,id,date);},
    readUndoDetails(state,id){return readUndoDetails(state,id,host);},
    async open(folder,state){
      // Refuse mismatched sources before opening the core vault or its WAL.
      compatible(state);
      let exists=true;try{await lstat(join(folder,'CoreVault'));}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
      check(exists||state.revision===0,'核心事实目录缺失，不能用展示副本重建任务',409);
      host=await openFictionalCoreHost({folder:join(folder,'CoreVault'),bundleDirectory,create:!exists,recoverInterrupted:true,localHttpProvider,serverProvider});
      mailbox=await openFictionalTurnMailbox(host);await host.store.ensureFolder('Runtime');
      pendingFile=host.files.app.vault.getFileByPath(pendingPath);if(!pendingFile)pendingFile=await host.files.app.vault.create(pendingPath,JSON.stringify({fixtureOnly:true,version:1,pending:null},null,2)+'\n');
      pendingRaw=await host.files.app.vault.read(pendingFile);const document=JSON.parse(pendingRaw);
      check(document.fixtureOnly===true&&document.version===1,'核心提交信箱格式无效');pending=document.pending;
      if(pending)check(commandHash(pending.command)===pending.commandHash&&['intent','ready'].includes(pending.stage),'核心原请求无法核对');
    },
    validate,
    async resume(store){
      backend.currentState=store.snapshot();
      if(pending){
        const prior=backend.currentState.operations[pending.command.id];
        if(prior){check(prior.digest===pending.commandHash,'核心原请求与已提交记录冲突',409);await archiveCommittedTaskPlan(host,prior.receipt,now);await savePending(null);}
        else{backend.recovering=true;try{await store.submit(pending.command);}finally{backend.recovering=false;}}
      }
      for(const card of store.snapshot().confirmations.filter(row=>row.support==='task-plan'&&['saved','cancelled'].includes(row.status)))await archiveCommittedTaskPlan(host,card.receipt??card.taskPlanProgress,now);
      initializing=false;await validate(store.snapshot());
    },
    async assertSettled(){
      if(pending)throw Object.assign(new CommandError('有一条原请求等待核对，原记录和待发已保留',503),{
        code:'CORE_PENDING_ORIGINAL',pendingOriginal:{operationId:pending.command.id,client:pending.command.client,commandSha256:pending.commandHash,baseRevision:pending.baseRevision}
      });
    },
    async preflightConfirmation(card){
      await backend.assertSettled();if(card.support!=='task-plan'||card.status!=='pending')return true;
      // Both paths are read-only. A known refusal must not leave an executing
      // channel event blocking all later messages.
      try{await preflightRetainedTaskPlan({review:card.taskPlanReview,confirmationId:card.id},host,now,{retainCapability:false});return true;}catch{return false;}
    },
    async apply(next,c){
      backend.currentState=clone(next);
      const resumingOriginal=!!pending;
      if(pending){check(pending.commandHash===commandHash(c),'上次核心提交尚未核对，请先重发原请求',503);
        check(next.revision===pending.baseRevision&&businessStateDigest(next)===pending.baseDigest,'核心提交前的记录版本已变化',409);
      }
      if(!pending&&c.type==='confirm'){
        const proposal=next.confirmations.find(row=>row.id===c.confirmationId);
        if(proposal?.status==='saved'){
          if(isHabitDeletion(proposal)||isTaskDeleteForm(proposal)||isTaskMoveForm(proposal))check(Object.keys(c).every(key=>['id','client','type','confirmationId'].includes(key)),'确认包含不支持字段',400);
          return {...clone(proposal.receipt),replayed:true,...(isHabitDeletion(proposal)?{habitConfirmationReplayCommand:clone(c)}:{}),...(isTaskDeleteForm(proposal)?{taskDeletionReplayCommand:clone(c)}:{}),...(isTaskMoveForm(proposal)?{taskMoveReplayCommand:clone(c)}:{})};
        }
      }
      if(!pending){const cancellation=adjacentAgentCancellation(next,c,confirmationUtilities?.isLiteralTaskCancellation);
        if(cancellation){await backend.assertSettled();if(['pending','blocked'].includes(cancellation.status))await cancelRetainedTaskPlan(cancellation,host,now);
          return cancelAgentConfirmation(next,c,new Date(now()).toISOString(),confirmationUtilities.isLiteralTaskCancellation);}}
      const usesCore=c.type==='chat'||c.type==='startChat'||taskCommands.has(c.type);
      if(!usesCore){
        await backend.assertSettled();
        if(c.type==='proposeTaskMove')return proposeTaskMoveForm(next,c,host,now);
        if(c.type==='cancelConfirmation'&&isTaskMoveForm(next.confirmations.find(row=>row.id===c.confirmationId)))return cancelTaskMoveForm(next,c);
        if(c.type==='proposeTaskDelete')return proposeTaskDeleteForm(next,c,host,now);
        if(c.type==='cancelConfirmation'&&isTaskDeleteForm(next.confirmations.find(row=>row.id===c.confirmationId)))return cancelTaskDeleteForm(next,c);
        if(c.type==='proposeHabitDelete')return proposeHabitDeletion(next,c,host,now);
        if(c.type==='cancelConfirmation'&&isHabitDeletion(next.confirmations.find(row=>row.id===c.confirmationId)))return cancelHabitDeletion(next,c);
        if(c.type==='cancelConfirmation'){const card=next.confirmations.find(row=>row.id===c.confirmationId);if(card)await cancelRetainedTaskPlan(card,host,now);return cancelAgentConfirmation(next,c,new Date(now()).toISOString());}
        if(c.type==='proposeTaskEdit'){const proposal=await prepareFormEditProposal(next,c,host,now);next.confirmations.push(proposal);return{confirmationId:proposal.id,status:'pending',taskVersion:proposal.baseVersion};}
        return applySharedProtocolCommand(next,c);
      }
      if(!pending){await validate(next,{historyOnly:true});canonicalOutcomeHash=null;const plan=await prepare(next,c);await savePending({stage:'intent',command:clone(c),commandHash:commandHash(c),baseRevision:next.revision,baseDigest:businessStateDigest(next),plan});}
      if(pending.stage==='ready'){Object.assign(next,clone(pending.next));return clone(pending.result);}
      let readOnly=backend.recovering===true||resumingOriginal;
      const retryable=new Set(['manual-task','idea-task','completion','form-create','form-edit','task-move-form','habit-lifecycle','create-batch','mixed-tasks','activity']);
      const ledger=new host.core.OperationLedger(host.store);
      // A live-process resubmission only reconciles existing verified writes.
      // Only startup recovery may resume an unclaimed/stale native identity.
      if(backend.recovering===true&&retryable.has(pending.plan.kind)&&await ledger.canRetryUnsettledClaim(pending.plan.operationId)){await validate(next,{historyOnly:true,force:true});readOnly=false;}
      if(backend.recovering===true&&pending.plan.kind==='explicit-undo'&&(await ledger.readRecord(pending.plan.targetCoreOperationId))?.status==='verified'&&await ledger.canRetryUnsettledClaim(pending.plan.operationId)){await validate(next,{historyOnly:true,force:true});readOnly=false;}
      const actual=await executeCanonical(pending.plan,c,{readOnly});
      if(actual.success===false){if(!await host.core.hasPendingFactOperation(host.store))await savePending(null);throw new CommandError('核心未保存：'+actual.output,400);}
      canonicalOutcomeHash=commandHash(c);
      await afterCanonical?.({command:clone(c),result:clone(actual)});
      const result=await finish(next,c,pending.plan,actual);await savePending({...pending,stage:'ready',next:clone(next),result:clone(result)});return result;
    },
    async afterCommit(c){
      const receipt=backend.currentState?.operations[c.id]?.receipt;
      // currentState precedes the commit; pending.ready has the actual receipt.
      await archiveCommittedTaskPlan(host,pending?.command.id===c.id?pending.result:receipt,now);
      const cancellation=c.type==='cancelConfirmation'?backend.currentState?.confirmations.find(card=>card.id===c.confirmationId)
        :adjacentAgentCancellation(backend.currentState,c,confirmationUtilities?.isLiteralTaskCancellation);
      if(cancellation)await archiveCommittedTaskPlan(host,cancellation.taskPlanProgress,now);
      if(pending?.command.id===c.id)await savePending(null);
    },
    async close(){if(closed)return;closed=true;await host?.close();},
    get host(){return host;},get pending(){return clone(pending);},get canonicalOutcomePending(){return !!pending&&(pending.stage==='ready'||canonicalOutcomeHash===pending.commandHash);}
  };
  return backend;
}
