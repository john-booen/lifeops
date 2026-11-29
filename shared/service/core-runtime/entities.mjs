import {createHash} from 'node:crypto';import {CommandError} from '../command-error.mjs';import {ENTITY_TYPES,validateEntityCommand,validEntityDate} from '../entity-commands.mjs';import {historyDigest} from '../history.mjs';import {originalUndo} from './create-batch.mjs';
export {ENTITY_TYPES};
const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);},copy=v=>structuredClone(v),sha=v=>v===null?'absent':createHash('sha256').update(v).digest('hex'),kind=c=>c.type.endsWith('Habit')?'habit':'idea',toolName=c=>'shared_'+({createHabit:'create_habit',updateHabit:'update_habit',createIdea:'create_idea',updateIdea:'update_idea'}[c.type]);
export const hasEntityApi=core=>['createIdeaNote','updateIdeaNote','ideaFields','splitIdeaNote','readIdeaProperties'].every(k=>typeof core[k]==='function')&&!!core.migrationUtilities?.validateHabitTarget;
const rowsRevision=(core,db,id)=>core.recordRevision(db.checkins.filter(r=>r.habitId===id));
function habitInput(core,value){const input=copy(value);if(Object.hasOwn(input,'target'))input.target=core.migrationUtilities.validateHabitTarget(input.target??undefined);return input;}
function ideaBody(core,raw){const p=core.splitIdeaNote(raw),h=/^(\s*# +)([^\r\n]+)(\r?\n|$)/u.exec(p.body);return{...p,heading:h,content:h?p.body.slice(h[0].length):p.body};}
/** The editor changes the explicitly edited body, leaving raw properties and path intact. */
function contentEdit(core,raw,title,patch){const p=ideaBody(core,raw),name=(patch.title??title).trim(),head=p.heading,body=patch.body===undefined?p.content:patch.body.replace(/\r?\n/gu,p.newline);let next;
 if(patch.body===undefined&&head)next=head[1]+name+head[3]+body;
 else next=(head?.[1]??'# ')+name+p.newline+body;
 return raw.slice(0,raw.length-p.body.length)+next;
}
async function readableHabitDb(host,date){
 check(validEntityDate(date),'请选择有效的记录日期',400);const {core,store}=host,policy=core.contextDataPolicy(store),board=await store.getTaskDashboard(date,{forContext:true});check(core.dashboardContextData(board)?.habits.available,'习惯来源当前不可用');const db=await store.readHabitDb();check(policy===core.contextDataPolicy(store),'读取期间习惯来源权限已变化');return db;
}
export async function readEntityDetails(host,entityKind,id,date){
 check(hasEntityApi(host.core),'此同核包尚未接入新建和编辑入口',400);check(['habit','idea'].includes(entityKind)&&typeof id==='string','编辑对象无效',400);const {core,store}=host,policy=core.contextDataPolicy(store);let detail;
 if(entityKind==='habit'){const db=await readableHabitDb(host,date),h=db.habits.find(r=>r.id===id);check(h&&core.isManualHabitSource(h.source),'请选择当前可编辑的手动习惯');detail={kind:'habit',id:h.id,name:h.name,revision:core.recordRevision(h),checkinsRevision:rowsRevision(core,db,h.id),recordCount:db.checkins.filter(r=>r.habitId===id).length,hasNumericRecords:db.checkins.some(r=>r.habitId===id&&r.value!==undefined),fields:{name:h.name,frequencyUnit:h.frequencyUnit,frequencyInterval:h.frequencyInterval,targetCount:h.targetCount,target:h.target??null,startDate:h.startDate,color:h.color}};}
 else{const note=await core.findIdea(store,id),raw=await store.readPath(note.path);check(sha(raw)===note.revision,'读取期间想法原文已变化');detail={kind:'idea',id:note.ideaId,name:note.title,path:note.path,revision:note.revision,fields:{title:note.title,body:ideaBody(core,raw).content,nextAction:note.nextAction,nextReview:note.nextReview}};}
 check(policy===core.contextDataPolicy(store)&&!await core.hasPendingFactOperation(store),'编辑来源尚未稳定');return{fixtureOnly:true,...detail};
}
export async function prepareEntity(host,c,now){
 check(hasEntityApi(host.core),'此同核包尚未接入新建和编辑入口',400);const plan={kind:'activity',operationId:'shared:'+c.id,command:copy(c),policy:host.core.contextDataPolicy(host.store)};
 if(kind(c)==='habit'){
  if(c.type==='createHabit'){await readableHabitDb(host,c.input.startDate);try{habitInput(host.core,c.input);}catch(e){throw new CommandError(e.message,400);}}
  else{const detail=await readEntityDetails(host,'habit',c.habitId,new Date(now()).toISOString().slice(0,10));check(detail.name===c.habitName&&detail.revision===c.expectedHabitRevision&&detail.checkinsRevision===c.expectedCheckinsRevision,'习惯或打卡记录已变化，请核对后再编辑');try{habitInput(host.core,c.patch);}catch(e){throw new CommandError(e.message,400);}}
 }else if(c.type==='updateIdea'){const note=await host.core.findIdea(host.store,c.ideaId);check(note.title===c.ideaTitle&&note.revision===c.expectedRevision,'想法原文已变化，请核对后再编辑');plan.ideaPath=note.path;}
 return plan;
}
export async function executeEntity(host,plan,{readOnly,resultFor}){
 if(readOnly){const prior=await resultFor(plan.operationId);check(prior,'原新建／编辑请求尚无可核对回执，未重新执行',503);return prior;}
 const c=plan.command,{core}=host;return host.runtime.executeLocalOperation(toolName(c),{command:copy(c),...(plan.ideaPath?{ideaPath:plan.ideaPath}:{})},async store=>{
  if(c.type==='createHabit')await store.createHabit(habitInput(core,c.input));
  else if(c.type==='updateHabit'){const db=await store.readHabitDb(),h=db.habits.find(r=>r.id===c.habitId);check(h&&core.recordRevision(h)===c.expectedHabitRevision&&rowsRevision(core,db,h.id)===c.expectedCheckinsRevision,'保存前习惯或打卡记录已变化');check(core.isManualHabitSource(h.source),'自动来源习惯不能在此编辑');await store.updateHabitDetails(h.id,{name:h.name,frequencyUnit:h.frequencyUnit,frequencyInterval:h.frequencyInterval,targetCount:h.targetCount,...habitInput(core,c.patch)});}
  else if(c.type==='createIdea')await core.createIdeaNote(store,c.title,c.body,core.ideaFields(c.created,c.nextAction));
  else{let note=await core.findIdea(store,c.ideaId);check(note.path===plan.ideaPath&&note.revision===c.expectedRevision,'保存前想法原文已变化');const {title,body,...fields}=c.patch;
   if(title!==undefined||body!==undefined){const file=store.getFile(note.path);check(file,'想法原文已不存在');await store.app.vault.process(file,raw=>{check(sha(raw)===note.revision,'保存正文前想法原文已变化');const next=contentEdit(core,raw,note.title,c.patch),parsed=core.ideaNoteFromMarkdown(note.path,note.title,next);check(parsed?.ideaId===note.ideaId&&parsed.title===(title??note.title).trim(),'编辑后的想法身份或标题不一致',400);return next;});note=await core.findIdea(store,c.ideaId);}
   if(Object.keys(fields).length)await core.updateIdeaNote(store,note,fields);
  }
 },plan.operationId,{assertCurrent:()=>check(host.core.contextDataPolicy(host.store)===plan.policy,'新建／编辑来源权限已变化')});
}
function transactionEntity(core,store,c,undo){
 check(undo.kind==='restore_guarded_files','新建／编辑缺少原事务文件');let file,before,after;
 if(kind(c)==='habit'){
  file=undo.files.find(f=>f.path===store.habitDbPath());check(file&&typeof file.after==='string','习惯缺少原数据库快照');const b=file.before===null?{habits:[],checkins:[]}:JSON.parse(file.before),a=JSON.parse(file.after);
  if(c.type==='createHabit'){const ids=new Set(b.habits.map(r=>r.id)),added=a.habits.filter(r=>!ids.has(r.id));check(added.length===1,'新建习惯未取得唯一原编号');after=added[0];before=null;const input=habitInput(core,c.input);check(after.name===input.name.trim()&&['frequencyUnit','frequencyInterval','targetCount','startDate','color'].every(k=>after[k]===input[k])&&historyDigest(after.target??null)===historyDigest(input.target??null)&&core.isManualHabitSource(after.source),'新建习惯与原请求不同');}
  else{before=b.habits.find(r=>r.id===c.habitId);after=a.habits.find(r=>r.id===c.habitId);check(before&&after&&core.recordRevision(before)===c.expectedHabitRevision&&rowsRevision(core,b,c.habitId)===c.expectedCheckinsRevision,'编辑习惯的原依据不同');const patch=habitInput(core,c.patch);if(patch.name)patch.name=patch.name.trim();check(core.recordRevision({...before,...patch})===core.recordRevision(after),'习惯编辑超出明确修改字段');}
  return{file,kind:'habit',id:after.id,name:after.name,beforeRevision:before?core.recordRevision(before):null,afterRevision:core.recordRevision(after)};
 }
 if(c.type==='createIdea'){const added=undo.files.flatMap(f=>{if(f.before!==null||typeof f.after!=='string'||!f.path.startsWith(store.settings.folders.ideas+'/'))return[];const parsed=core.ideaNoteFromMarkdown(f.path,c.title,f.after);return parsed?[{file:f,idea:parsed}]:[];});check(added.length===1,'新建想法未取得唯一原编号');file=added[0].file;after=added[0].idea;before=null;check(after.title===c.title.trim()&&after.created===c.created&&after.status==='seed'&&after.nextAction===c.nextAction.trim()&&ideaBody(core,file.after).content.trim()===c.body.trim(),'新建想法与原请求不同');}
 else{const matches=undo.files.filter(f=>f.path.startsWith(store.settings.folders.ideas+'/')&&typeof f.before==='string'&&core.ideaNoteFromMarkdown(f.path,c.ideaTitle,f.before)?.ideaId===c.ideaId);check(matches.length===1,'编辑想法的原文不唯一');file=matches[0];check(file&&typeof file.after==='string','编辑想法缺少原文快照');before=core.ideaNoteFromMarkdown(file.path,c.ideaTitle,file.before);after=core.ideaNoteFromMarkdown(file.path,c.ideaTitle,file.after);check(before?.revision===c.expectedRevision&&after?.ideaId===c.ideaId&&after.title===(c.patch.title??before.title).trim()&&['nextAction','nextReview'].every(k=>after[k]===(c.patch[k]??before[k]))&&after.status===before.status,'想法编辑与原请求不同');const expected=c.patch.title!==undefined||c.patch.body!==undefined?contentEdit(core,file.before,before.title,c.patch):file.before;check(core.splitIdeaNote(file.after).body===core.splitIdeaNote(expected).body,'想法正文与明确编辑不同');const props=core.readIdeaProperties(file.before),fields=Object.fromEntries(Object.entries(c.patch).filter(([k])=>['nextAction','nextReview'].includes(k)));check(historyDigest(core.readIdeaProperties(file.after))===historyDigest({...props,ideaId:c.ideaId,...fields})&&core.splitIdeaNote(file.after).bom===core.splitIdeaNote(file.before).bom,'想法编辑改变了其他原属性');}
 return{file,kind:'idea',id:after.ideaId,name:after.title,path:file.path,beforeRevision:before?.revision??null,afterRevision:after.revision};
}
export async function finishEntity(host,plan,actual,info){
 check(actual.success,'原核心没有保存：'+actual.output,400);const details=transactionEntity(host.core,host.store,plan.command,originalUndo({result:actual})),{file,...activity}=details;
 if(activity.kind==='habit'){const h=(await host.store.readHabitDb()).habits.find(r=>r.id===activity.id);check(h&&host.core.recordRevision(h)===activity.afterRevision,'习惯实际读回与原事务不同');}
 else{const note=await host.core.findIdea(host.store,activity.id);check(note.path===activity.path&&note.revision===activity.afterRevision,'想法实际读回与原事务不同');}
 return{status:'saved',coreOperationId:plan.operationId,coreEngine:info,activityAction:plan.command.type,activity};
}
export function validateEntityReceipts(state,ledger,core,store){
 const rows=Object.entries(state.operations).filter(([,r])=>ENTITY_TYPES.has(r.receipt?.activityAction));if(!rows.length)return;check(state.executionEngine.activityEditorApiVersion===1&&hasEntityApi(core),'缺少新建／编辑协议');
 for(const[id,row]of rows){const r=row.receipt,record=ledger.records.find(x=>x.operationId===r.coreOperationId),c=record?.arguments?.command;check(record&&['verified','reverted'].includes(record.status)&&record.result?.success&&r.coreOperationId==='shared:'+id&&c.id===id&&createHash('sha256').update(JSON.stringify(c)).digest('hex')===row.digest&&r.activityAction===c.type&&record.toolName===toolName(c)&&historyDigest(r.coreEngine)===historyDigest(state.executionEngine),'新建／编辑回执没有对应原请求');validateEntityCommand(c);const {file,...activity}=transactionEntity(core,store,c,originalUndo(record));check(sha(file.before)===file.beforeHash&&sha(file.after)===file.afterHash&&historyDigest(activity)===historyDigest(r.activity),'新建／编辑回执与原事务不同');check(state.coreActivities&&(activity.kind==='habit'?Object.hasOwn(state.coreActivities.habits,activity.id):Object.hasOwn(state.coreActivities.ideas,activity.path)),'新建／编辑缺少当前事实指纹');}
}
