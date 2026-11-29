import{CommandError}from'../store.mjs';import{TASK_FORM_FIELDS}from'../task-editor.mjs';import{validateTaskFormFields,taskFormPlanView}from'./task-form-fields.mjs';
const check=(value,message,status=400)=>{if(!value)throw new CommandError(message,status);};
export const taskFormSource=operationId=>'lifeops-shared-form:'+operationId;
export function prepareFormCreation(state,c,host){
 check(Object.keys(c).every(key=>['id','client','type','captureId',...TASK_FORM_FIELDS].includes(key)),'创建任务包含不支持字段');check(state.captures.some(row=>row.id===c.captureId),'灵感不存在',404);
 const fields=Object.fromEntries(TASK_FORM_FIELDS.filter(key=>c[key]!==undefined).map(key=>[key,c[key]]));let input;try{input=validateTaskFormFields(fields,null,host.core.taskFormUtilities);}catch(error){throw new CommandError(error.message);}
 return{kind:'form-create',operationId:'shared:'+c.id,input,captureId:c.captureId};
}
export async function prepareFormEditProposal(state,c,host,now){
 check(Object.keys(c).every(key=>['id','client','type','taskId','taskTitle','expectedVersion','patch'].includes(key)),'修改请求包含不支持字段');const row=state.tasks.find(row=>row.id===c.taskId);check(row,'任务不存在',404);check(c.expectedVersion===row.version,'任务已在另一端更新，请查看当前内容',409);check(c.taskTitle===undefined||c.taskTitle===row.title,'原任务标题已变化，请查看当前内容',409);
 const before=await host.store.getTask(row.id);check(host.core.recordRevision(before)===row.coreRecordRevision,'核心任务已变化，旧确认未准备',409);let normalized;try{normalized=validateTaskFormFields(c.patch,before,host.core.taskFormUtilities);}catch(error){throw new CommandError(error.message);}
 const patch=Object.fromEntries(Object.entries(normalized).filter(([key,value])=>value!==(before[key]??''))),after={...before,...patch};
 return{id:'confirmation-'+c.id,formDetailsVersion:1,taskId:row.id,baseVersion:row.version,coreRecordRevision:row.coreRecordRevision,patch,before:taskFormPlanView(before,host.core.taskFormUtilities),after:taskFormPlanView(after,host.core.taskFormUtilities),status:'pending',at:new Date(now()).toISOString()};
}
export async function prepareFormApproval(state,c,proposal,host){
 const row=state.tasks.find(row=>row.id===proposal.taskId);check(proposal.formDetailsVersion===1&&row&&row.version===proposal.baseVersion,'这份确认已过期，当前任务保留',409);const before=await host.store.getTask(row.id);check(host.core.recordRevision(before)===proposal.coreRecordRevision,'核心任务已变化，原确认保留',409);
 let patch={};try{if(Object.keys(proposal.patch??{}).length)patch=validateTaskFormFields(proposal.patch,before,host.core.taskFormUtilities);}catch(error){throw new CommandError(error.message);}
 const view=taskFormPlanView(before,host.core.taskFormUtilities),after=taskFormPlanView({...before,...patch},host.core.taskFormUtilities);check(host.core.recordRevision(view)===host.core.recordRevision(proposal.before)&&host.core.recordRevision(after)===host.core.recordRevision(proposal.after),'确认预览与原任务修改不一致，原任务保留',409);
 return{kind:'form-edit',operationId:'shared:'+c.id,taskId:row.id,expectedRevision:proposal.coreRecordRevision,patch,taskTitle:before.title,confirmationId:proposal.id};
}
export async function executeFormPlan(plan,host){
 if(plan.kind==='form-create')return host.runtime.executeLocalOperation('local_createTask',{arguments:[{...plan.input,source:taskFormSource(plan.operationId)}]},async store=>{const task=await store.createTask({...plan.input,source:taskFormSource(plan.operationId)}),saved=await store.getTask(task.id);for(const[field,value]of Object.entries(plan.input))check((saved[field]??'')===value,'任务表单创建后读回不一致',409);},plan.operationId);
 return host.runtime.executeLocalOperation('local_updateTaskDetails',{arguments:[plan.taskId,{...plan.patch,title:plan.patch.title??plan.taskTitle}],expectedRevision:plan.expectedRevision},async store=>{const before=await store.getTask(plan.taskId);check(host.core.recordRevision(before)===plan.expectedRevision,'任务已在另一端更新，原确认保留',409);const expected={...before,...plan.patch};if(host.core.recordRevision(expected)===host.core.recordRevision(before))return;await store.updateTaskDetails(plan.taskId,{...plan.patch,title:plan.patch.title??before.title});const saved=await store.getTask(plan.taskId),{updatedAt:oldAt,...wanted}=expected,{updatedAt:newAt,...actual}=saved;check(host.core.recordRevision(wanted)===host.core.recordRevision(actual),'任务表单修改后读回不一致',409);},plan.operationId);
}
