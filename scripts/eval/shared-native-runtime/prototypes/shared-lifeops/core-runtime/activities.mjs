import {ENTITY_TYPES,prepareEntity,executeEntity,finishEntity,validateEntityReceipts} from './entities.mjs';
import {CommandError} from '../command-error.mjs';
import {ACTIVITY_TYPES,validateActivityCommand} from '../activity-commands.mjs';
import {historyDigest} from '../history.mjs';
import {originalUndo} from './create-batch.mjs';
import {createHash} from 'node:crypto';
export {ACTIVITY_TYPES};
const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);},clone=v=>structuredClone(v),revision=(core,row)=>row?core.recordRevision(row):null,sha=v=>v===null?'absent':createHash('sha256').update(v).digest('hex');
export const hasActivityApi=core=>['listIdeas','findIdea','setIdeaStatus','ideaNoteFromMarkdown','isManualHabitSource'].every(k=>typeof core[k]==='function');
function activityFacts(core,tracked,db,readIdea){
 check(tracked?.version===1&&tracked.habits&&tracked.checkins&&tracked.ideas,'习惯/想法事实指纹无效');
 return{version:1,habits:Object.fromEntries(Object.keys(tracked.habits).map(id=>[id,revision(core,db.habits.find(r=>r.id===id))])),checkins:Object.fromEntries(Object.keys(tracked.checkins).map(key=>{const pair=JSON.parse(key);check(Array.isArray(pair)&&pair.length===2&&pair.every(v=>typeof v==='string'),'打卡指纹目标无效');return[key,revision(core,db.checkins.find(r=>r.habitId===pair[0]&&r.date===pair[1]))];})),ideas:Object.fromEntries(Object.keys(tracked.ideas).map(path=>[path,sha(readIdea(path))]))};
}
export async function projectActivityFacts(state,host){
 if(!state.coreActivities)return;const paths=Object.keys(state.coreActivities.ideas),texts=await Promise.all(paths.map(p=>host.store.getFile(p)?host.store.readPath(p):null)),ideas=new Map(paths.map((p,i)=>[p,texts[i]])),db=await host.store.readHabitDb();state.coreActivities=activityFacts(host.core,state.coreActivities,db,p=>ideas.get(p));
}
export function validateActivityFacts(state,files,core,store){
 if(!state.coreActivities)return;const bytes=files.get(store.habitDbPath()),db=bytes?JSON.parse(bytes.toString('utf8')):{habits:[],checkins:[]};
 for(const path of Object.keys(state.coreActivities.ideas))check(path.startsWith(store.settings.folders.ideas+'/')&&path.endsWith('.md')&&!path.split('/').some(p=>!p||p.startsWith('.'))&&!path.includes('\\'),'想法事实指纹越界');
 const expected=activityFacts(core,state.coreActivities,db,p=>files.has(p)?files.get(p).toString('utf8'):null);check(historyDigest(expected)===historyDigest(state.coreActivities),'习惯或想法原件与已保存事实指纹不同');
}
function validDate(date){try{return typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(date)&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;}catch{return false;}}
export async function readCoreActivities(host,date,sourceRevision){
 check(hasActivityApi(host.core),'此同核包尚未接入习惯和想法网页入口',400);check(validDate(date),'请选择有效的打卡日期',400);
 const {core,store}=host,policy=core.contextDataPolicy(store),board=await store.getTaskDashboard(date,{forContext:true}),context=core.dashboardContextData(board);check(context&&policy===core.contextDataPolicy(store)&&!await core.hasPendingFactOperation(store),'当前习惯来源尚未稳定');
 const habits=context.habits.available?board.habits.map(row=>({id:row.habit.id,name:row.habit.name,habitRevision:core.recordRevision(row.habit),checkinRevision:revision(core,row.checkin),checkin:row.checkin??null,manual:core.isManualHabitSource(row.habit.source),target:row.habit.target??null,status:row.status,periodDone:row.periodDone,periodTarget:row.periodTarget,periodLabel:row.periodLabel,periodUnit:row.periodUnit??null,unavailable:!!row.periodUnavailable,healthUnrecorded:!!row.healthUnrecorded})):[];
 const ideas=(await core.listIdeas(store)).map(row=>({id:row.ideaId,path:row.path,title:row.title,description:row.description,status:row.status,nextAction:row.nextAction,lastProgress:row.lastProgress,nextReview:row.nextReview,revision:row.revision}));
 check(policy===core.contextDataPolicy(store),'读取期间来源权限已变化');return{fixtureOnly:true,date,sourceRevision,habitsAvailable:context.habits.available,habitsFiltered:!!context.habits.filtered,habits,ideas,ideaStates:clone(core.IDEA_STATES)};
}
export async function prepareActivity(host,c,now){
 try{validateActivityCommand(c);}catch(e){throw new CommandError(e.message,400);}check(hasActivityApi(host.core),'此同核包尚未接入习惯和想法网页入口',400);
 if(ENTITY_TYPES.has(c.type))return prepareEntity(host,c,now);
 const plan={kind:'activity',operationId:'shared:'+c.id,command:clone(c),policy:host.core.contextDataPolicy(host.store)};
 if(c.type==='recordHabit'){
  check(validDate(c.date),'打卡日期无效',400);const db=await host.store.readHabitDb(),habit=db.habits.find(r=>r.id===c.habitId),entry=db.checkins.find(r=>r.habitId===c.habitId&&r.date===c.date);
  check(habit&&habit.name===c.habitName&&host.core.recordRevision(habit)===c.expectedHabitRevision&&revision(host.core,entry)===c.expectedCheckinRevision,'这项习惯或当天记录已变化，请刷新后核对');check(host.core.isManualHabitSource(habit.source),'自动来源习惯请到原数据入口记录',400);
  const data=await readCoreActivities(host,c.date,0);check(data.habitsAvailable&&data.habits.some(r=>r.id===habit.id),'这项习惯当前不可读取');
 }else{const idea=await host.core.findIdea(host.store,c.ideaId);check(idea.revision===c.expectedRevision&&idea.title===c.ideaTitle,'这份想法原文已变化，请刷新后核对');check(idea.status!==c.status||idea.ideaReminderDays?.length,'想法已经是所选状态，无需再次保存',400);plan.ideaPath=idea.path;}
 return plan;
}
export async function executeActivity(host,plan,{readOnly,resultFor}){
 if(ENTITY_TYPES.has(plan.command.type))return executeEntity(host,plan,{readOnly,resultFor});
 if(readOnly){const result=await resultFor(plan.operationId);check(result,'原习惯或想法操作未取得可核对回执，没有重新执行',503);return result;}
 const c=plan.command,name=c.type==='recordHabit'?'shared_record_habit':'shared_set_idea_status';
 return host.runtime.executeLocalOperation(name,{command:clone(c),...(plan.ideaPath?{ideaPath:plan.ideaPath}:{})},async store=>{
  if(c.type==='recordHabit'){
   const db=await store.readHabitDb(),habit=db.habits.find(r=>r.id===c.habitId),entry=db.checkins.find(r=>r.habitId===c.habitId&&r.date===c.date);check(habit&&host.core.recordRevision(habit)===c.expectedHabitRevision&&revision(host.core,entry)===c.expectedCheckinRevision,'打卡前记录已变化');check(host.core.isManualHabitSource(habit.source),'自动来源习惯不能在此手动打卡');
   await store.recordHabitStatus(habit.id,c.status,c.date,c.note,c.value===null?undefined:c.value,c.unit||undefined);
  }else{const idea=await host.core.findIdea(store,c.ideaId);check(idea.revision===c.expectedRevision&&idea.path===plan.ideaPath,'保存前想法原文已变化');await host.core.setIdeaStatus(store,idea,c.status);}
 },plan.operationId,{assertCurrent:()=>check(host.core.contextDataPolicy(host.store)===plan.policy,'习惯或想法来源权限已变化')});
}
export async function finishActivity(host,plan,actual,info,state){
 check(actual.success,'原核心未保存：'+actual.output,400);const c=plan.command;let activity;
 if(ENTITY_TYPES.has(c.type)){const receipt=await finishEntity(host,plan,actual,info);state.coreActivities??={version:1,habits:{},checkins:{},ideas:{}};if(receipt.activity.kind==='habit')state.coreActivities.habits[receipt.activity.id]=null;else state.coreActivities.ideas[receipt.activity.path]=null;await projectActivityFacts(state,host);return receipt;}
 if(c.type==='recordHabit'){const db=await host.store.readHabitDb(),entry=db.checkins.find(r=>r.habitId===c.habitId&&r.date===c.date);check(entry&&entry.status===c.status,'原打卡读回不一致');activity={id:c.habitId,name:c.habitName,date:c.date,status:entry.status,beforeRevision:c.expectedCheckinRevision,afterRevision:revision(host.core,entry)};}
 else{const idea=await host.core.findIdea(host.store,c.ideaId);check(idea.status===c.status,'原想法状态读回不一致');activity={id:c.ideaId,name:idea.title,path:idea.path,status:idea.status,beforeRevision:c.expectedRevision,afterRevision:idea.revision};}
 state.coreActivities??={version:1,habits:{},checkins:{},ideas:{}};if(c.type==='recordHabit'){state.coreActivities.habits[c.habitId]=null;state.coreActivities.checkins[JSON.stringify([c.habitId,c.date])]=null;}else state.coreActivities.ideas[plan.ideaPath]=null;await projectActivityFacts(state,host);
 return{status:'saved',coreOperationId:plan.operationId,coreEngine:info,activityAction:c.type,activity};
}
/** Both live acceptance and independent restore verify the actual original undo
 * snapshots. Display metadata cannot manufacture a habit or idea save. */
export function validateActivityReceipts(state,ledger,core,store){
 validateEntityReceipts(state,ledger,core,store);
 const rows=Object.entries(state.operations).filter(([,r])=>r.receipt?.activityAction!==undefined&&!ENTITY_TYPES.has(r.receipt.activityAction));if(!rows.length)return;check(state.executionEngine.activityApiVersion===1&&hasActivityApi(core),'缺少习惯/想法操作协议');
 for(const [id,row]of rows){const r=row.receipt,record=ledger.records.find(x=>x.operationId===r.coreOperationId),c=record?.arguments?.command;check(r.coreEngine&&historyDigest(r.coreEngine)===historyDigest(state.executionEngine),'习惯或想法回执的核心身份不同');check(record&&['verified','reverted'].includes(record.status)&&record.result?.success&&r.coreOperationId==='shared:'+id&&c.id===id&&createHash('sha256').update(JSON.stringify(c)).digest('hex')===row.digest&&r.activityAction===c.type,'习惯或想法回执缺少原请求');validateActivityCommand(c);
  check(state.coreActivities&&(c.type==='recordHabit'?Object.hasOwn(state.coreActivities.habits,c.habitId)&&Object.hasOwn(state.coreActivities.checkins,JSON.stringify([c.habitId,c.date])):Object.hasOwn(state.coreActivities.ideas,record.arguments.ideaPath)),'习惯或想法回执缺少当前事实指纹');
  const undo=originalUndo(record);check(undo.kind==='restore_guarded_files','习惯或想法缺少原事务快照');const path=c.type==='recordHabit'?store.habitDbPath():record.arguments.ideaPath,file=undo.files.find(f=>f.path===path);check(file&&sha(file.before)===file.beforeHash&&sha(file.after)===file.afterHash&&typeof file.before==='string'&&typeof file.after==='string','习惯或想法事务文件无效');
  if(c.type==='recordHabit'){const b=JSON.parse(file.before),a=JSON.parse(file.after),before=b.checkins.find(x=>x.habitId===c.habitId&&x.date===c.date),after=a.checkins.find(x=>x.habitId===c.habitId&&x.date===c.date),h=b.habits.find(x=>x.id===c.habitId);check(record.toolName==='shared_record_habit'&&h&&core.recordRevision(h)===c.expectedHabitRevision&&revision(core,before)===c.expectedCheckinRevision&&after&&after.status===c.status&&after.note===c.note.trim()&&r.activity.id===c.habitId&&r.activity.name===c.habitName&&r.activity.date===c.date&&r.activity.status===c.status&&r.activity.beforeRevision===c.expectedCheckinRevision&&r.activity.afterRevision===revision(core,after),'打卡回执与原事务不同');}
  else{const b=core.ideaNoteFromMarkdown(path,c.ideaTitle,file.before),a=core.ideaNoteFromMarkdown(path,c.ideaTitle,file.after);check(record.toolName==='shared_set_idea_status'&&b&&a&&b.ideaId===c.ideaId&&a.ideaId===c.ideaId&&b.revision===c.expectedRevision&&a.status===c.status&&r.activity.id===c.ideaId&&r.activity.name===a.title&&r.activity.path===path&&r.activity.status===c.status&&r.activity.beforeRevision===b.revision&&r.activity.afterRevision===a.revision,'想法回执与原事务不同');}
 }
}
