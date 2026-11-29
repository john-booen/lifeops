import {createHash} from 'node:crypto';
import {CommandError} from '../command-error.mjs';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';
import {hasManualTaskApi,validateManualTaskInput,taskSnapshot} from './manual-task-actions.mjs';
import {validateIdeaTaskCommand} from '../idea-task-command.mjs';

const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
const clone=v=>structuredClone(v),sha=v=>createHash('sha256').update(v).digest('hex');
export const hasIdeaTaskApi=core=>hasManualTaskApi(core)&&typeof core.findIdea==='function'&&typeof core.contextDataPolicy==='function';
export const ideaTaskSource=id=>'lifeops-shared-idea-task:'+id;

function validateCommand(c,core){
 try{validateIdeaTaskCommand(c);}catch(error){throw new CommandError(error.message,400);}
 return validateManualTaskInput(c.input,core);
}
function validateOrigin(c,origin,store){
 check(origin&&Object.keys(origin).sort().join(',')==='id,name,path,revision'&&origin.id===c.ideaId&&origin.name===c.ideaTitle&&origin.revision===c.expectedIdeaRevision,'想法任务原来源与请求不符');
 const prefix=store.settings.folders.ideas+'/';
 check(typeof origin.path==='string'&&origin.path.startsWith(prefix)&&origin.path.endsWith('.md')&&origin.path.split('/').every(p=>p&&p!=='.'&&p!=='..')&&!origin.path.includes('\\'),'想法任务来源路径无效');
 return origin;
}
async function readOrigin(host,c,store=host.store){
 let idea;try{idea=await host.core.findIdea(store,c.ideaId);}catch{throw new CommandError('原想法不可用或已变化，请刷新后核对',409);}
 check(idea.title===c.ideaTitle&&idea.revision===c.expectedIdeaRevision,'想法原文已变化，请刷新后核对');
 const raw=await store.readPath(idea.path);check(typeof raw==='string'&&sha(raw)===idea.revision,'读取期间想法原文已变化');
 return validateOrigin(c,{id:idea.ideaId,name:idea.title,path:idea.path,revision:idea.revision},store);
}
function taskInput(c,origin,core,id){
 const input=validateManualTaskInput(c.input,core);
 return{...input,category:input.category??'idea',ideaId:origin.id,sourceNotePath:origin.path,source:ideaTaskSource(id)};
}
export async function prepareIdeaTask(host,c){
 check(hasIdeaTaskApi(host.core),'缺少原想法与任务关联规则',400);validateCommand(c,host.core);
 const policy=host.core.contextDataPolicy(host.store),origin=await readOrigin(host,c);
 check(policy===host.core.contextDataPolicy(host.store),'读取期间想法权限已变化');
 return{kind:'idea-task',operationId:'shared:'+c.id,command:clone(c),origin,policy};
}
export async function executeIdeaTask(host,plan,{readOnly,resultFor}){
 if(readOnly){const old=await resultFor(plan.operationId);check(old,'想法任务原保存尚无可核对回执，未重新创建',503);return old;}
 const c=plan.command,assertSource=async(store=host.store)=>{
  check(host.core.contextDataPolicy(store)===plan.policy,'想法来源权限已变化');
  const current=await readOrigin(host,c,store);check(historyDigest(current)===historyDigest(plan.origin)&&host.core.contextDataPolicy(store)===plan.policy,'保存前想法原文或权限已变化');
 };
 return host.runtime.executeLocalOperation('shared_create_idea_task',{command:clone(c),ideaOrigin:clone(plan.origin)},async store=>{
  await assertSource(store);await store.createTask(taskInput(c,plan.origin,host.core,plan.operationId));
 },plan.operationId,{assertBeforeCommit:()=>assertSource()});
}
const summaries=new WeakMap();
function summarize(core,record,store){
 const cached=Object.isFrozen(record)&&summaries.get(record);
 if(cached?.core===core&&cached.path===store.taskDbPath())return cached.value;
 const c=record.arguments?.command;validateCommand(c,core);const origin=validateOrigin(c,record.arguments.ideaOrigin,store);
 const undo=originalUndo(record),allowed=new Set([store.taskDbPath(),store.taskMirrorPath()]);
 check(undo.kind==='restore_guarded_files'&&undo.files.every(f=>allowed.has(f.path)),'建想法任务修改了任务库以外的原件');
 const{before,after}=taskSnapshot(record,store.taskDbPath()),prior=new Map(before.map(t=>[t.id,t])),current=new Map(after.map(t=>[t.id,t]));
 check(prior.size===before.length&&current.size===after.length&&after.length===before.length+1&&before.every(t=>core.recordRevision(t)===core.recordRevision(current.get(t.id))),'想法任务没有唯一新增或改动了原任务');
 const added=after.filter(t=>!prior.has(t.id));check(added.length===1,'想法任务未取得唯一新增编号');const saved=added[0];
 const wanted=core.taskFormUtilities.buildTaskFromInput(taskInput(c,origin,core,record.operationId),new Date(saved.createdAt),()=>saved.id);
 check(core.recordRevision(wanted)===core.recordRevision(saved),'想法任务与原请求或来源关联不同');
 const value=Object.freeze({taskId:saved.id,taskIds:Object.freeze([saved.id]),idea:Object.freeze(clone(origin)),beforeRevision:null,afterRevision:core.recordRevision(saved)});
 if(Object.isFrozen(record))summaries.set(record,{core,path:store.taskDbPath(),value});return value;
}
export async function finishIdeaTask(host,plan,actual,info,state,project){
 check(actual.success,'原核心未保存想法任务：'+actual.output,400);
 const record=await new host.core.OperationLedger(host.store).readRecord(plan.operationId);
 check(record?.status==='verified'&&record.result?.success,'想法任务缺少已核对原账本');
 const effects=summarize(host.core,record,host.store);await project(state);
 return{status:'saved',ideaTaskApiVersion:1,taskAction:'createIdeaTask',coreOperationId:plan.operationId,coreEngine:info,...effects,taskVersion:state.tasks.find(t=>t.id===effects.taskId).version};
}
export function validateIdeaTaskReceipts(state,ledger,core,store){
 const records=new Map(ledger.records.map(r=>[r.operationId,r]));
 for(const[id,row]of Object.entries(state.operations)){
  const r=row.receipt,record=records.get('shared:'+id);
  if(!r.ideaTaskApiVersion&&record?.toolName!=='shared_create_idea_task')continue;
  check(state.executionEngine.ideaTaskApiVersion===1&&hasIdeaTaskApi(core)&&r.ideaTaskApiVersion===1,'缺少想法任务关联协议');
  const c=record?.arguments?.command;
  check(record&&['verified','reverted'].includes(record.status)&&record.result?.success&&record.toolName==='shared_create_idea_task'&&c?.id===id&&sha(JSON.stringify(c))===row.digest&&r.taskAction==='createIdeaTask'&&r.coreOperationId===record.operationId&&historyDigest(r.coreEngine)===historyDigest(state.executionEngine),'想法任务回执缺少对应原请求');
  const effects=summarize(core,record,store);
  for(const key of['taskId','taskIds','idea','beforeRevision','afterRevision'])check(historyDigest(r[key])===historyDigest(effects[key]),'想法任务回执与原事务不同');
  check(Number.isSafeInteger(r.taskVersion)&&r.taskVersion>=1&&state.coreTaskVersions[r.taskId]?.version>=r.taskVersion,'想法任务回执缺少原任务版本');
 }
}
