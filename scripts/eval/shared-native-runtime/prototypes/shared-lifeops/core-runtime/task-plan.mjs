import {createHash} from 'node:crypto';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
const copy=value=>structuredClone(value);
const fileSha=raw=>raw===null?'absent':createHash('sha256').update(raw).digest('hex');
const ledgerSha=async host=>createHash('sha256').update(await host.store.readPath(new host.core.OperationLedger(host.store).filePath)).digest('hex');
const preparedApprovals=new WeakMap();
export function retainedTaskPlan(action,result){
 if(action?.type!=='task_plan')return null;
 const rows=result.taskPlanReviews?.filter(row=>row.token===action.taskPlanToken)??[];
 check(rows.length===1,'原安排缺少可恢复的核对依据，未发布旧卡');
 if((rows[0].review.version??1)!==1||rows[0].review.job.projectBinding)return null;
 return copy(rows[0].review);
}
export function validateRetainedTaskPlan(card,sourceResult,core){
 const review=retainedTaskPlan(card.action,sourceResult);check(review?.job,'原安排来源无效');const job=review.job;
 check(historyDigest(review)===historyDigest(card.taskPlanReview)&&core?.validateProjectJobDocument({version:review.version??1,job})
  &&(review.version??1)===1&&!job.projectBinding&&job.status==='queued'&&job.revision===0&&job.nextStep===0
  &&job.steps.every(step=>step.toolName==='create_task'),'原安排的冻结任务或依据已变化');
 return review;
}
export const taskPlanUserMessage=plan=>plan.review.job.userMessage+'\n\n[LifeOps原卡确认 '+plan.confirmationId+']';
function matchesOriginal(job,plan){
 const original=plan.review.job;
 check(job.userMessage===taskPlanUserMessage(plan)&&historyDigest(job.baseline)===historyDigest(original.baseline)
  &&historyDigest(job.steps.map(row=>({toolName:row.toolName,arguments:row.arguments})))===historyDigest(original.steps.map(row=>({toolName:row.toolName,arguments:row.arguments})))
  &&job.deadlineAt===original.deadlineAt&&!job.projectBinding,'持久安排与原确认卡的依据已变化或不一致，原记录保留');
}
async function prepareCurrent(plan,host,now){
 const instant=new Date(now()),runner=new host.core.ProjectJobRunner(host.store,host.runtime,()=>new Date(instant));
 const remaining=Date.parse(plan.review.job.deadlineAt)-+instant;check(remaining>0,'这张安排卡已到期，未创建任务');
 const review=await runner.prepare(copy(plan.review.job.steps.map(row=>row.arguments)),taskPlanUserMessage(plan),copy(plan.review.job.baseline.sourcePaths),remaining);
 matchesOriginal(review.job,plan);return review;
}
/** Reject stale/expired previews before the shared execution intent is saved. */
export async function preflightRetainedTaskPlan(plan,host,now,{retainCapability=true}={}){
 const runner=new host.core.ProjectJobRunner(host.store,host.runtime,()=>new Date(now()));
 const inspection=await runner.inspect();let execution;
 if(inspection.snapshot.document.job){const job=inspection.snapshot.document.job;matchesOriginal(job,plan);check(inspection.savedStateVerified&&(job.status==='completed'||inspection.canResume),'原安排已停止、到期或依据变化，未继续保存');execution={executionJobId:job.id,executionPlanHash:job.planHash};}
 else{
  const review=await prepareCurrent(plan,host,now),job=review.job,document={...inspection.snapshot.document,version:1,job};
  const expectedAuthorization={jobId:job.id,planHash:job.planHash,generation:0,fromRevision:null,toRevision:0,fromStatus:null,toStatus:'queued',
    beforeHash:fileSha(inspection.snapshot.raw),afterHash:fileSha(JSON.stringify(document,null,2)+'\n')};
  execution={executionJobId:job.id,executionPlanHash:job.planHash,expectedAuthorization};
  if(retainCapability){let entries=preparedApprovals.get(host);if(!entries){entries=new Map();preparedApprovals.set(host,entries);}entries.set(plan.confirmationId,review);}
 }
 return {...plan,...execution,executionLedgerSha256:await ledgerSha(host)};
}
async function notStartedEvidence(plan,host){
 if(plan.executionLedgerSha256&&await ledgerSha(host)===plan.executionLedgerSha256)return true;
 const expected=plan.expectedAuthorization;if(!expected||expected.jobId!==plan.executionJobId||expected.planHash!==plan.executionPlanHash)return false;
 const ledger=new host.core.OperationLedger(host.store),document=await ledger.readFullHistory(),row=document.records.find(item=>item.operationId==='job:'+expected.jobId+':authorize');
 const path=host.core.projectJobPath(host.store),raw=host.store.getFile(path)?await host.store.readPath(path):null;
 if(!row||!['executing','failed'].includes(row.status)||row.result?.success===true||row.toolName!=='project_job_metadata'||row.source!=='system'
  ||historyDigest(row.arguments)!==historyDigest(expected)||row.fingerprint!==host.core.operationFingerprint(row.toolName,row.arguments)
  ||fileSha(raw)!==expected.beforeHash||await host.core.hasPendingFactOperation(host.store))return false;
 // The original Runner authorizes its metadata before it can dispatch any
 // step. This exact failed pre-job claim is known to contain no task effect.
 if(row.status==='executing')check(await ledger.failClaim(row,'原安排在启动前中断，任务尚未派发。'),'原启动记录已变化，保留原请求');return true;
}
/** Only explicit first-party approval starts the original Runner. A restart only
 * inspects its canonical Job/Fact/Ledger; it never replays the model request. */
export async function executeRetainedTaskPlan(plan,host,now,{readOnly=false}={}){
 check(host.core.ProjectJobRunner,'同核包缺少原持久安排执行器');
 const runner=new host.core.ProjectJobRunner(host.store,host.runtime,()=>new Date(now()));
 let inspection=await runner.inspect(),job=inspection.snapshot.document.job;
 if(!job&&readOnly){
  check(await notStartedEvidence(plan,host),'原安排启动证据无法核对，原请求保留');
  const expired=Date.parse(plan.review.job.deadlineAt)<=+new Date(now());
  return {success:true,taskPlanNotStarted:true,taskPlanExpired:expired,output:expired?'上次确认在开始保存前中断，原卡现已到期，没有创建任务；请重新准备安排。':'上次确认在开始保存前中断，没有创建任务。原卡保留，请重新确认。'};
 }
 try{if(!job){
  check(!readOnly,'原安排尚未启动，原请求保留，未自动执行');
  const entries=preparedApprovals.get(host),review=entries?.get(plan.confirmationId);
  check(review?.job.id===plan.executionJobId&&review.job.planHash===plan.executionPlanHash,'原安排启动许可已失效，未派发任务');entries.delete(plan.confirmationId);
  await runner.startConfirmed(review);inspection=await runner.inspect();job=inspection.snapshot.document.job;
 }else{
  matchesOriginal(job,plan);
  check(job.id===plan.executionJobId&&job.planHash===plan.executionPlanHash,'原安排启动编号不一致，原请求保留');
  if(job.status!=='completed'&&!readOnly&&inspection.canResume){await runner.resume(inspection.snapshot);inspection=await runner.inspect();}
  job=inspection.snapshot.document.job;
 }}catch(error){
  inspection=await runner.inspect();job=inspection.snapshot.document.job;
  if(!job||!inspection.savedStateVerified)throw error;
  matchesOriginal(job,plan);
 }
 check(inspection.savedStateVerified&&['completed','failed','running','queued','cancelled','timed_out'].includes(job.status),'原安排尚未取得可核对进度，原请求保留');
 matchesOriginal(job,plan);
 return {success:true,output:inspection.message,taskPlanJob:copy(job),taskPlanCanResume:inspection.canResume,taskPlanVersion:inspection.snapshot.document.version,
  coreOperationId:'job:'+job.id+':authorize'};
}
export async function cancelRetainedTaskPlan(card,host,now){
 if(card.support!=='task-plan'||!card.taskPlanProgress||card.status==='cancelled')return;
 const runner=new host.core.ProjectJobRunner(host.store,host.runtime,()=>new Date(now())),inspection=await runner.inspect(),job=inspection.snapshot.document.job;
 check(job&&job.id===card.taskPlanProgress.taskPlanJobId,'原安排进度无法核对，未取消');
 matchesOriginal(job,{review:card.taskPlanReview,confirmationId:card.id});check(job.status!=='completed','原安排已经保存，请先核对结果，未用取消覆盖');
 const stopped=await runner.cancel(inspection.snapshot);check(stopped.snapshot.document.job?.status==='cancelled','原安排尚未停止，已保存任务保留');
}
export async function archiveCommittedTaskPlan(host,receipt,now){
 if(!receipt?.taskPlanJobId)return;
 const runner=new host.core.ProjectJobRunner(host.store,host.runtime,()=>new Date(now())),inspection=await runner.inspect(),job=inspection.snapshot.document.job;
 if(job?.id===receipt.taskPlanJobId&&job.planHash===receipt.taskPlanHash&&['completed','cancelled','timed_out'].includes(job.status))await runner.archive(inspection.snapshot);
}
function jobFromFiles(files,jobId,core){
 const store=new core.LifeOpsStore({vault:{}},copy(core.DEFAULT_SETTINGS)),paths=[core.projectJobPath(store),core.projectJobArchivePath(store,jobId)];
 const candidates=[];for(const path of paths){const bytes=files.get(path);if(!bytes)continue;let document;try{document=JSON.parse(bytes.toString('utf8'));}catch{continue;}
  if(document?.job?.id===jobId)candidates.push(document);
 }check(candidates.length===1,'安排回执缺少唯一的原核心进度');return candidates[0];
}
/** Ordinary requests read only referenced Job documents, never all historical
 * turn bodies. Full CoreVault traversal remains an explicit backup operation. */
export async function taskPlanCanonicalFiles(host,state){
 const paths=new Set(),ids=new Set(Object.values(state.operations).map(row=>row.receipt.taskPlanJobId).filter(Boolean));
 if(ids.size)paths.add(host.core.projectJobPath(host.store));
 for(const id of ids)paths.add(host.core.projectJobArchivePath(host.store,id));
 const files=new Map();for(const path of paths)if(host.store.getFile(path))files.set(path,Buffer.from(await host.store.readPath(path)));return files;
}
/** Historical receipts bind the actual original Job authorization and each
 * original step checkpoint, including after ordinary user undo. */
export function validateTaskPlanReceipts(state,ledger,files,core){
 const store=new core.LifeOpsStore({vault:{}},copy(core.DEFAULT_SETTINGS));
 for(const receipt of Object.values(state.operations).map(row=>row.receipt).filter(row=>row.taskPlanJobId)){
  const card=state.confirmations.find(row=>row.id===receipt.effectId),document=jobFromFiles(files,receipt.taskPlanJobId,core),job=document.job;
  check(card?.support==='task-plan'&&core.validateProjectJobDocument(document)&&job.planHash===receipt.taskPlanHash,'安排回执与核心进度不同');
  matchesOriginal(job,{review:card.taskPlanReview,confirmationId:card.id});
  const authorization=ledger.records?.find(row=>row.operationId===receipt.coreOperationId),queued={...copy(job),revision:0,status:'queued',generation:0,owner:null,updatedAt:job.createdAt,startedAt:null,finishedAt:null,nextStep:0,effects:[],error:''};
  const initial=JSON.stringify({...document,job:queued},null,2)+'\n';
  check(receipt.coreOperationId==='job:'+job.id+':authorize'&&authorization?.status==='verified'&&authorization.result?.success
   &&authorization.toolName==='project_job_metadata'&&authorization.source==='system'&&authorization.arguments.jobId===job.id
   &&authorization.arguments.planHash===job.planHash&&authorization.arguments.fromRevision===null&&authorization.arguments.toRevision===0
   &&authorization.arguments.fromStatus===null&&authorization.arguments.toStatus==='queued'
   &&authorization.fingerprint===core.operationFingerprint(authorization.toolName,authorization.arguments)
   &&authorization.arguments.afterHash===createHash('sha256').update(initial).digest('hex'),'安排回执缺少原核心授权');
  const ids=[];for(const[index,step]of job.steps.entries()){
   if(index>=job.nextStep)break;
   const row=ledger.records.find(row=>row.operationId===step.operationId),effect=job.effects[index],proof=row?.result?.jobCheckpoint;
   check(row&&['verified','reverted'].includes(row.status)&&row.result?.success&&row.source==='system'&&row.toolName===step.toolName
    &&row.fingerprint===step.fingerprint&&historyDigest(row.arguments)===historyDigest(step.arguments)&&effect.phase==='committed'
    &&proof?.jobId===job.id&&proof.planHash===job.planHash&&proof.stepIndex===index,'安排任务缺少原步骤保存依据');
   const checkpoint=JSON.parse(proof.document),undo=originalUndo(row),json=undo.files?.find(file=>file.path===store.taskDbPath()),mirror=undo.files?.find(file=>file.path===store.taskMirrorPath());
   check(fileSha(proof.document)===proof.afterHash&&core.validateProjectJobDocument(checkpoint)&&checkpoint.job.planHash===job.planHash
    &&historyDigest(checkpoint.job.effects[index])===historyDigest({...effect,phase:'effect_recorded'})
    &&undo.kind==='restore_guarded_files'&&undo.files.length===2&&json&&mirror
    &&json.beforeHash===effect.beforeTaskJsonHash&&json.afterHash===effect.afterTaskJsonHash
    &&mirror.beforeHash===effect.beforeTaskMirrorHash&&mirror.afterHash===effect.afterTaskMirrorHash
    &&[json,mirror].every(file=>fileSha(file.before)===file.beforeHash&&fileSha(file.after)===file.afterHash),'安排步骤快照与原保存依据不同');
   const actualTasks=JSON.parse(json.after).tasks.filter(task=>task.source==='lifeops-agent-tool:'+step.operationId);
   check(actualTasks.length===1&&actualTasks[0].id===effect.taskId&&core.recordRevision(actualTasks[0])===effect.taskHash,'安排任务与原步骤事实不同');ids.push(effect.taskId);
  }
  check(Array.isArray(receipt.taskIds)&&historyDigest(receipt.taskIds)===historyDigest(ids.slice(0,receipt.taskIds.length))
   &&receipt.taskIds.length<=ids.length&&typeof receipt.taskPlanComplete==='boolean'
   &&(receipt.taskPlanComplete?job.status==='completed'&&receipt.taskIds.length===job.steps.length:receipt.taskIds.length<job.steps.length)
   &&receipt.effectId===card.id,'安排回执任务与核心步骤不同');
  check(historyDigest(receipt.taskVersions)===historyDigest(Object.fromEntries(receipt.taskIds.map(id=>[id,1])))
   &&(receipt.taskIds.length?receipt.taskId===receipt.taskIds[0]&&receipt.taskVersion===1:receipt.taskId===undefined&&receipt.taskVersion===undefined),'安排回执版本与原新建不同');
  const capture=state.captures.find(row=>row.conversationId===card.conversationId);check(capture&&ids.every(id=>state.coreTaskCaptures[id]===capture.id),'安排任务与原会话来源不同');
  if(card.status==='saved')check(card.receipt.taskPlanComplete===true&&card.receipt.taskPlanJobId===job.id,'完成安排缺少整份回执');
  if(card.status==='cancelled')check(job.status==='cancelled','已取消安排仍可继续，拒绝恢复');
 }
 const base=receipt=>{const {operationId,revision,persisted,replayed,...value}=receipt;return value;};
 for(const card of state.confirmations.filter(row=>row.support==='task-plan')){
  const receipts=Object.values(state.operations).map(row=>row.receipt).filter(row=>row.effectId===card.id&&row.taskPlanJobId).sort((a,b)=>b.revision-a.revision);
  if(card.status==='saved')check(receipts.some(row=>row.taskPlanComplete&&historyDigest(base(row))===historyDigest(card.receipt)),'安排原卡缺少对应整份共享回执');
  if(card.taskPlanProgress){const latest=receipts.find(row=>!row.taskPlanComplete);check(latest&&historyDigest(base(latest))===historyDigest(card.taskPlanProgress),'安排进度与原共享回执不同');}
 }
}
