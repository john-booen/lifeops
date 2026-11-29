import {ENTITY_TYPES,validEntityDate,validateEntityCommand} from './entity-commands.mjs';
export {ENTITY_TYPES};
const check=(v,m)=>{if(!v)throw Error(m);},hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v),uuid=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/u.test(v),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const entityFields=type=>type.endsWith('Habit')?['name','frequencyUnit','frequencyInterval','targetCount','mode','unit','perDay','perWeek','startDate','color']:type==='createIdea'?['title','body','nextAction','created']:['title','body','nextAction','nextReview'];
export function validateEntityValues(type,values){const names=entityFields(type);check(values&&Object.keys(values).length===names.length&&names.every(k=>Object.hasOwn(values,k)&&typeof values[k]==='string'&&values[k].length<=(['body','nextAction','name','title'].includes(k)?64000:1000)),'新建／编辑草稿字段无效');return values;}
export function validateEntityDraft(r){
 const b=r.basis,creation=b.type.startsWith('create'),habit=b.type.endsWith('Habit'),allowed=creation?['type','creationId','date']:habit?['type','habitId','habitName','expectedHabitRevision','expectedCheckinsRevision','date','original']:['type','ideaId','ideaTitle','expectedRevision','date','original'];
 check(ENTITY_TYPES.has(b.type)&&Object.keys(b).every(k=>allowed.includes(k))&&allowed.every(k=>Object.hasOwn(b,k))&&validEntityDate(b.date),'新建／编辑草稿目标无效');
 if(creation)check(uuid(b.creationId),'新建草稿缺少原编号');else{check(habit?typeof b.habitId==='string'&&typeof b.habitName==='string'&&hash(b.expectedHabitRevision)&&hash(b.expectedCheckinsRevision):typeof b.ideaId==='string'&&typeof b.ideaTitle==='string'&&hash(b.expectedRevision),'编辑草稿缺少原记录依据');validateEntityValues(b.type,b.original);}
 validateEntityValues(b.type,r.values);return r;
}
export function entityValues(type,fields){
 if(type.endsWith('Habit'))return{name:fields.name??'',frequencyUnit:fields.frequencyUnit??'day',frequencyInterval:String(fields.frequencyInterval??1),targetCount:String(fields.targetCount??1),mode:fields.target?.kind==='number'?'number':'boolean',unit:fields.target?.unit??'',perDay:fields.target?.perDay===undefined?'':String(fields.target.perDay),perWeek:fields.target?.perWeek===undefined?'':String(fields.target.perWeek),startDate:fields.startDate??'',color:fields.color??'#27ae60'};
 return Object.fromEntries(entityFields(type).map(k=>[k,String(fields[k]??'').replace(/\r\n/gu,'\n')]));
}
export function entityBasis(type,detail,date){
 if(type.startsWith('create'))return{type,creationId:crypto.randomUUID(),date};
 const original=entityValues(type,detail.fields);return type==='updateHabit'?{type,habitId:detail.id,habitName:detail.name,expectedHabitRevision:detail.revision,expectedCheckinsRevision:detail.checkinsRevision,date,original}:{type,ideaId:detail.id,ideaTitle:detail.name,expectedRevision:detail.revision,date,original};
}
export function entityDraftStale(draft,detail,scope){if(!same(draft.scope,scope))return true;const b=draft.basis;if(b.type.startsWith('create'))return false;if(!detail)return true;if(b.type==='updateHabit')return detail.id!==b.habitId||detail.revision!==b.expectedHabitRevision||detail.checkinsRevision!==b.expectedCheckinsRevision;return detail.id!==b.ideaId||detail.revision!==b.expectedRevision;}
export function rebaseEntityDraft(draft,detail,scope){
 validateEntityDraft(draft);check(!draft.basis.type.startsWith('create'),'新建草稿不需要替换编辑对象');check(detail?.kind===(draft.basis.type.endsWith('Habit')?'habit':'idea')&&detail.id===(draft.basis.habitId??draft.basis.ideaId),'不能把原输入改绑另一条记录');
 const next=structuredClone(draft),fresh=entityValues(draft.basis.type,detail.fields),changed=new Set(Object.keys(draft.values).filter(k=>draft.values[k]!==draft.basis.original[k]));
 if(draft.basis.type==='updateHabit')for(const group of [['mode','unit','perDay','perWeek','targetCount'],['frequencyUnit','frequencyInterval']])if(group.some(k=>changed.has(k)))for(const k of group)changed.add(k);
 next.values={...fresh,...Object.fromEntries([...changed].map(k=>[k,draft.values[k]]))};next.basis=entityBasis(draft.basis.type,detail,draft.basis.date);next.scope=structuredClone(scope);next.updatedAt=new Date().toISOString();return next;
}
export function entityPayload(draft){
 validateEntityDraft(draft);const b=draft.basis,v=draft.values;let command;
 if(b.type.endsWith('Habit')){
  check(['boolean','number'].includes(v.mode),'请选择有效的记录方式');const number=(s,label)=>{check(s.trim()&&Number.isFinite(Number(s)),label+'需要填写有效数值');return Number(s);},target=v.mode==='boolean'?{kind:'boolean'}:{kind:'number',unit:v.unit,...(v.perDay.trim()?{perDay:number(v.perDay,'每日目标')}:{}),...(v.perWeek.trim()?{perWeek:number(v.perWeek,'每周目标')}:{})},fields={name:v.name,frequencyUnit:v.frequencyUnit,frequencyInterval:number(v.frequencyInterval,'频率间隔'),targetCount:number(v.targetCount,'目标次数'),target,startDate:v.startDate,color:v.color};
  if(b.type==='createHabit')command={type:b.type,creationId:b.creationId,input:fields};
  else{const o=b.original,patch={};for(const k of ['name','frequencyUnit','startDate','color'])if(v[k]!==o[k])patch[k]=fields[k];for(const k of ['frequencyInterval','targetCount'])if(v[k]!==o[k])patch[k]=fields[k];if(['mode','unit','perDay','perWeek'].some(k=>v[k]!==o[k]))patch.target=target;if(!Object.keys(patch).length)return null;command={type:b.type,habitId:b.habitId,habitName:b.habitName,expectedHabitRevision:b.expectedHabitRevision,expectedCheckinsRevision:b.expectedCheckinsRevision,patch};}
 }else if(b.type==='createIdea')command={type:b.type,creationId:b.creationId,title:v.title,body:v.body,nextAction:v.nextAction,created:v.created};
 else{const patch=Object.fromEntries(Object.keys(v).filter(k=>v[k]!==b.original[k]).map(k=>[k,v[k]]));if(!Object.keys(patch).length)return null;command={type:b.type,ideaId:b.ideaId,ideaTitle:b.ideaTitle,expectedRevision:b.expectedRevision,patch};}
 const id=b.creationId??'validate-draft';validateEntityCommand({id,client:'phone',...command});return command;
}
export function entityDraftText(r){validateEntityDraft(r);const labels={name:'名称',frequencyUnit:'频率单位',frequencyInterval:'间隔',targetCount:'次数目标',mode:'记录方式',unit:'单位',perDay:'每日目标',perWeek:'每周目标',startDate:'开始日期',color:'颜色',title:'标题',body:'正文',nextAction:'下一步',nextReview:'复查日期',created:'记录日期'};return(r.basis.type.startsWith('create')?'新建':'编辑')+(r.basis.type.endsWith('Habit')?'习惯':'想法')+'\n'+Object.entries(r.values).map(([k,v])=>(labels[k]??k)+'：'+v).join('\n');}
