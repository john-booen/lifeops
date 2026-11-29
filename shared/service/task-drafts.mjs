import {TASK_FORM_FIELDS} from './task-editor.mjs';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const check=(ok,message)=>{if(!ok)throw Error(message+'；任务原输入保留');};
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const text=(v,max=1000)=>typeof v==='string'&&v.length<=max;
const id=v=>text(v,100)&&/^[A-Za-z0-9-]+$/u.test(v);
const keys=(v,allowed)=>object(v)&&Object.keys(v).every(k=>allowed.includes(k));
export function taskDraftContext(context){
 if(context.task){const t=context.task;return {task:{id:t.id,version:t.version,...Object.fromEntries(TASK_FORM_FIELDS.filter(k=>typeof t[k]==='string').map(k=>[k,t[k]]))}};}
 if(context.idea)return {idea:{id:context.idea.id,title:context.idea.title,revision:context.idea.revision}};
 return {capture:{id:context.capture.id,content:context.capture.content}};
}
export const taskDraftKey=context=>{const kind=['task','idea','capture'].find(k=>context[k]);return JSON.stringify([kind,context[kind]?.id]);};
export function validateTaskDrafts(rows){
 check(Array.isArray(rows)&&rows.length<=200&&new Set(rows.map(r=>r?.id)).size===rows.length,'本机任务草稿清单无效');
 for(const r of rows){
  check(keys(r,['id','context','details','values','dirty','scope','updatedAt'])&&id(r.id)&&typeof r.details==='boolean'&&text(r.updatedAt,80)&&Number.isFinite(Date.parse(r.updatedAt)),'本机任务草稿身份无效');
  const c=r.context;check(keys(c,['task','idea','capture'])&&Object.keys(c).length===1,'本机任务草稿目标无效');
  if(c.task){const t=c.task;check(keys(t,['id','version',...TASK_FORM_FIELDS])&&text(t.id)&&t.id&&Number.isSafeInteger(t.version)&&t.version>0&&text(t.title)&&TASK_FORM_FIELDS.every(k=>!Object.hasOwn(t,k)||text(t[k])),'任务草稿缺少原任务及版本');}
  else if(c.idea){const i=c.idea;check(keys(i,['id','title','revision'])&&Object.keys(i).length===3&&text(i.id)&&i.id&&text(i.title,64000)&&i.title&&/^[a-f0-9]{64}$/u.test(i.revision),'任务草稿缺少原想法及版本');}
  else check(keys(c.capture,['id','content'])&&Object.keys(c.capture).length===2&&text(c.capture.id)&&c.capture.id&&text(c.capture.content,64000),'任务草稿缺少原灵感');
  check(keys(r.values,TASK_FORM_FIELDS)&&Object.keys(r.values).length===TASK_FORM_FIELDS.length&&TASK_FORM_FIELDS.every(k=>text(r.values[k]))&&Array.isArray(r.dirty)&&new Set(r.dirty).size===r.dirty.length&&r.dirty.every(k=>TASK_FORM_FIELDS.includes(k)),'本机任务草稿字段无效');
  check(keys(r.scope,['serviceSpace','serviceRealm'])&&Object.keys(r.scope).length===2&&/^[a-f0-9-]{36}$/u.test(r.scope.serviceSpace)&&(r.scope.serviceRealm===null||/^[a-f0-9-]{36}$/u.test(r.scope.serviceRealm)),'任务草稿缺少原资料范围');
 }
 return rows;
}
export function taskDraftText(row){validateTaskDrafts([row]);return(row.context.task?'修改任务':row.context.idea?'从想法创建任务':'从灵感创建任务')+'「'+(row.context.task?.title??row.context.idea?.title??row.context.capture.content)+'」\n'+Object.entries(row.values).map(([k,v])=>({title:'任务内容',date:'可开始日期',endDate:'计划完成日期',scheduleMode:'安排方式',time:'原有单点时刻',startTime:'计划开始',endTime:'计划结束',dueDate:'必须截止日期',dueTime:'必须截止时刻'}[k])+'：'+(k==='scheduleMode'?({window:'期间完成',fixed:'固定安排',auto:'按日期与时刻判断',keep:'保留当前方式'}[v]??v):v)).join('\n');}
/** Original versions are never silently rebound to current records. */
export function taskDraftStale(row,currentContext,scope){
 validateTaskDrafts([row]);if(!same(row.scope,scope))return true;
 const original=row.context.task??row.context.idea??row.context.capture,current=currentContext&&(currentContext.task??currentContext.idea??currentContext.capture);
 return !current||taskDraftKey(row.context)!==taskDraftKey(currentContext)||(row.context.task?current.version!==original.version:row.context.idea?current.revision!==original.revision:current.content!==original.content);
}
/** Three-way edits: another tab's different original becomes a separate draft. */
export function mergeTaskDraftEdits(current,base,edited,newId=()=>crypto.randomUUID()){
 validateTaskDrafts(current);validateTaskDrafts(base);validateTaskDrafts(edited);
 const rows=new Map(current.map(r=>[r.id,structuredClone(r)])),before=new Map(base.map(r=>[r.id,r])),after=new Map(edited.map(r=>[r.id,r])),aliases={};
 for(const r of base)if(!after.has(r.id)&&same(rows.get(r.id),r))rows.delete(r.id);
 for(const r of edited){const b=before.get(r.id),c=rows.get(r.id);if(same(r,b))continue;if(!c||same(c,b)||same(c,r)){rows.set(r.id,structuredClone(r));continue;}const copy={...structuredClone(r),id:newId()};check(id(copy.id)&&!rows.has(copy.id),'本机任务副本编号冲突');rows.set(copy.id,copy);aliases[r.id]=copy.id;}
 const seen=new Set(),drafts=[];for(const key of [...edited.map(r=>aliases[r.id]??r.id),...rows.keys()])if(rows.has(key)&&!seen.has(key)){seen.add(key);drafts.push(rows.get(key));}
 return{drafts:validateTaskDrafts(drafts),aliases};
}
export function mergeTaskDrafts(current,incoming,fingerprint){
 validateTaskDrafts(current);validateTaskDrafts(incoming);check(/^[a-f0-9]{64}$/u.test(fingerprint),'任务草稿备份依据无效');
 const drafts=structuredClone(current);let added=0,copies=0;
 for(const row of incoming){const prior=drafts.find(r=>r.id===row.id);if(!prior){drafts.push(structuredClone(row));added++;continue;}if(same(prior,row))continue;const prefix='task-restored-'+fingerprint.slice(0,16)+'-'+row.id.slice(-40);let copy,existing;for(let i=0;i<=drafts.length;i++){copy={...structuredClone(row),id:prefix+(i?'-'+i:'')};existing=drafts.find(r=>r.id===copy.id);if(!existing||same(existing,copy))break;}if(!existing){drafts.push(copy);added++;copies++;}}
 return{drafts:validateTaskDrafts(drafts),added,copies};
}
/** Removal is conditional and used in the same transaction as the queued operation. */
export function submittedTaskDrafts(rows,snapshot){validateTaskDrafts(rows);validateTaskDrafts([snapshot]);return rows.filter(r=>!same(r,snapshot));}
export function readTaskDrafts(db){return new Promise((resolve,reject)=>{const tx=db.transaction('cache','readonly'),read=tx.objectStore('cache').get('taskDrafts');tx.oncomplete=()=>{try{resolve(validateTaskDrafts(read.result?.value??[]));}catch(e){reject(e);}};tx.onabort=()=>reject(tx.error??Error('任务草稿尚未读回'));tx.onerror=()=>reject(tx.error);});}
export function saveTaskDraftEdits(db,base,edited){return new Promise((resolve,reject)=>{const tx=db.transaction('cache','readwrite'),cache=tx.objectStore('cache'),read=cache.get('taskDrafts');let result,error;read.onsuccess=()=>{try{result=mergeTaskDraftEdits(read.result?.value??[],base,edited);cache.put({name:'taskDrafts',value:result.drafts});}catch(e){error=e;tx.abort();}};tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(error??tx.error??Error('任务输入尚未保存'));tx.onerror=()=>{error??=tx.error;};});}
