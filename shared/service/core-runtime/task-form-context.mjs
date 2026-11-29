import{createHash}from'node:crypto';
import{TASK_FORM_FIELDS}from'../task-editor.mjs';import{historyDigest}from'../history.mjs';
const check=(value,message)=>{if(!value)throw Error('表单会话回执'+message);};
const labels={title:'任务内容',date:'可开始日期',endDate:'计划完成日期',scheduleMode:'安排方式',time:'原有单点时刻',startTime:'计划开始',endTime:'计划结束／希望完成',dueDate:'必须截止日期',dueTime:'必须截止时刻'};
const fieldsOf=input=>Object.fromEntries(TASK_FORM_FIELDS.filter(key=>input?.[key]!==undefined).map(key=>[key,input[key]]));
export function formEventText(proof){return '表单已保存任务'+(proof.kind==='create'?'创建':'修改')+'「'+proof.fields.title+'」。\n'+Object.entries(proof.fields).filter(([key])=>key!=='title').map(([key,value])=>labels[key]+'：'+(value===''?'已清除':key==='scheduleMode'?(value==='window'?'期间完成':'固定安排'):value)).join('\n');}
/** This is a readback of a real form action, never an invented user utterance. */
export function appendFormConversation(state,command,plan,task,receipt,at){
 if(plan.kind!=='form-create'&&plan.kind!=='form-edit'||plan.kind==='form-edit'&&!Object.keys(plan.patch).length)return;
 const captureId=state.coreTaskCaptures[task.id],capture=state.captures.find(row=>row.id===captureId);if(!capture)return;
 const input=plan.kind==='form-create'?plan.input:{...plan.patch,title:plan.patch.title??plan.taskTitle};
 const proof={version:1,command:structuredClone(command),kind:plan.kind==='form-create'?'create':'edit',commandId:command.id,coreOperationId:plan.operationId,taskId:task.id,captureId,conversationId:capture.conversationId,fields:fieldsOf(input),...(plan.confirmationId?{confirmationId:plan.confirmationId}:{})};
 const thread=state.conversations.find(row=>row.id===proof.conversationId);check(thread,'缺少原会话');check(!thread.messages.some(row=>row.id==='form-'+command.id),'重复');
 thread.messages.push({id:'form-'+command.id,commandId:command.id,role:'assistant',content:formEventText(proof),client:command.client,at,coreReceipts:[{operationId:plan.operationId}],coreTaskFormEvent:structuredClone(proof)});receipt.formEvent=structuredClone(proof);
}
export function validateFormConversations(state,ledger){
 const events=state.conversations.flatMap(thread=>thread.messages.filter(m=>m.coreTaskFormEvent!==undefined).map(message=>({thread,message}))),seen=new Set();
 for(const{thread,message}of events){const p=message.coreTaskFormEvent,receipt=state.operations[p.commandId]?.receipt,record=ledger.records?.find(row=>row.operationId===p.coreOperationId),capture=state.captures.find(row=>row.id===p.captureId);
  check(p.version===1&&['create','edit'].includes(p.kind)&&p.coreOperationId==='shared:'+p.commandId&&!seen.has(p.commandId),'身份无效');seen.add(p.commandId);
  check(p.command?.id===p.commandId&&createHash('sha256').update(JSON.stringify(p.command)).digest('hex')===state.operations[p.commandId]?.digest&&message.client===p.command.client,'原请求不同');
  check(p.kind==='create'?p.command.type==='createTask'&&p.command.captureId===p.captureId:p.command.type==='confirm'&&p.command.confirmationId===p.confirmationId,'原请求目标不同');
  check(thread.id===p.conversationId&&capture?.conversationId===thread.id&&state.coreTaskCaptures[p.taskId]===capture.id,'原会话或任务关联不同');
  check(message.id==='form-'+p.commandId&&message.commandId===p.commandId&&message.role==='assistant'&&message.content===formEventText(p)&&historyDigest(message.coreReceipts)===historyDigest([{operationId:p.coreOperationId}]),'文字或操作标识不同');
  check(receipt?.taskId===p.taskId&&receipt.coreOperationId===p.coreOperationId&&historyDigest(receipt.formEvent)===historyDigest(p),'缺少相同共享保存结果');
  check(record&&['verified','reverted'].includes(record.status)&&record.result?.success&&record.toolName===(p.kind==='create'?'local_createTask':'local_updateTaskDetails'),'缺少原核心保存证据');
  const args=record.arguments.arguments,input=p.kind==='create'?args?.[0]:args?.[1];check(input&&historyDigest(fieldsOf(input))===historyDigest(p.fields),'字段与原核心参数不同');
  if(p.kind==='create')check(input.source==='lifeops-shared-form:'+p.coreOperationId&&!p.confirmationId,'创建来源不同');
  else{const card=state.confirmations.find(row=>row.id===p.confirmationId);check(args[0]===p.taskId&&card?.formDetailsVersion===1&&card.status==='saved'&&card.taskId===p.taskId&&card.coreRecordRevision===record.arguments.expectedRevision&&card.receipt.coreOperationId===p.coreOperationId,'缺少原修改确认');}
 }
 for(const item of Object.values(state.operations))if(item.receipt.formEvent)check(seen.has(item.receipt.formEvent.commandId),'未进入原会话');
 return state;
}
