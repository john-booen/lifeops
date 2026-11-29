import {ENTITY_TYPES,validateEntityDraft,entityDraftText} from './entity-drafts.mjs';
import {validateActivityCommand,activityStatusLabel} from './activity-commands.mjs';
const check=(v,m)=>{if(!v)throw Error(m);},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),id=v=>typeof v==='string'&&/^[A-Za-z0-9-]{1,100}$/u.test(v);
export const activityDraftKey=b=>JSON.stringify([b.type,b.habitId??b.ideaId??b.creationId,b.date??'']);
export function validateActivityDrafts(rows){
 check(Array.isArray(rows)&&rows.length<=2000&&new Set(rows.map(r=>r.id)).size===rows.length,'习惯/想法草稿清单无效');
 for(const r of rows){check(r&&Object.keys(r).every(k=>['id','key','basis','values','scope','updatedAt'].includes(k))&&id(r.id)&&r.key===activityDraftKey(r.basis)&&Number.isFinite(Date.parse(r.updatedAt)),'习惯/想法草稿身份无效');if(ENTITY_TYPES.has(r.basis.type))validateEntityDraft(r);else{check(!Object.hasOwn(r.basis,'id')&&!Object.hasOwn(r.basis,'client'),'习惯/想法草稿不能预设发送身份');validateActivityCommand({id:'draft',client:'phone',...r.basis});check(r.values&&Object.keys(r.values).every(k=>['value','note','status'].includes(k))&&typeof r.values.value==='string'&&r.values.value.length<=100&&typeof r.values.note==='string'&&r.values.note.length<=2000&&typeof r.values.status==='string'&&r.values.status.length<=80,'习惯/想法草稿内容无效');}check(r.scope&&Object.keys(r.scope).every(k=>['serviceSpace','serviceRealm'].includes(k))&&typeof r.scope.serviceSpace==='string'&&/^[a-f0-9-]{36}$/u.test(r.scope.serviceSpace)&&(r.scope.serviceRealm===null||typeof r.scope.serviceRealm==='string'&&/^[a-f0-9-]{36}$/u.test(r.scope.serviceRealm)),'习惯/想法草稿缺少原资料范围');}return rows;
}
export function mergeActivityDrafts(current,incoming,fingerprint){validateActivityDrafts(current);validateActivityDrafts(incoming);const drafts=structuredClone(current);let added=0,copies=0;
 for(const r of incoming){const prior=drafts.find(x=>x.id===r.id);if(!prior){drafts.push(structuredClone(r));added++;continue;}if(same(prior,r))continue;const base='recovered-'+fingerprint.slice(0,16)+'-'+r.id.slice(-48);let copy,existing;for(let i=0;i<=drafts.length;i++){copy={...structuredClone(r),id:base+(i?'-'+i:'')};existing=drafts.find(x=>x.id===copy.id);if(!existing||same(existing,copy))break;}if(!existing){drafts.push(copy);added++;copies++;}}
 validateActivityDrafts(drafts);return{drafts,added,copies};
}
export function activityDraftText(r){validateActivityDrafts([r]);if(ENTITY_TYPES.has(r.basis.type))return entityDraftText(r);return(r.basis.type==='recordHabit'?'习惯：'+r.basis.habitName+' · '+r.basis.date:'想法：'+r.basis.ideaTitle)+'\n状态：'+activityStatusLabel({...r.basis,status:r.values.status})+(r.values.value?'\n实际量：'+r.values.value+' '+(r.basis.unit??''):'')+(r.values.note?'\n备注：'+r.values.note:'');}
/** Three-way local edits preserve changes from another page sharing this DB. */
export function mergeActivityEdits(current,base,edited,newId=()=>crypto.randomUUID()){
 validateActivityDrafts(current);validateActivityDrafts(base);validateActivityDrafts(edited);const rows=new Map(current.map(r=>[r.id,structuredClone(r)])),before=new Map(base.map(r=>[r.id,r])),after=new Map(edited.map(r=>[r.id,r])),aliases={};
 for(const b of base)if(!after.has(b.id)&&same(rows.get(b.id),b))rows.delete(b.id);
 for(const e of edited){const b=before.get(e.id),c=rows.get(e.id);if(same(e,b))continue;if(!c||same(c,b)||same(c,e)){rows.set(e.id,structuredClone(e));continue;}const copy={...structuredClone(e),id:newId()};check(id(copy.id)&&!rows.has(copy.id),'本机草稿副本编号冲突');rows.set(copy.id,copy);aliases[e.id]=copy.id;}
 const ordered=[...edited.map(r=>aliases[r.id]??r.id),...rows.keys()],seen=new Set(),drafts=[];for(const key of ordered)if(rows.has(key)&&!seen.has(key)){drafts.push(rows.get(key));seen.add(key);}validateActivityDrafts(drafts);return{drafts,aliases};
}
