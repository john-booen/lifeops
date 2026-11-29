/** Shared fictional morning reports. Times and counts come from code, without a model. */
export const DEFAULT_MORNING_POLICY={version:0,enabled:false,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00'};
const check=(v,m)=>{if(!v)throw Error(m);};
const minute=value=>{check(typeof value==='string'&&/^\d{2}:\d{2}$/u.test(value),'安静时段需要有效时刻');const [h,m]=value.split(':').map(Number);check(h<24&&m<60,'安静时段需要有效时刻');return h*60+m;};
export function normalizeMorningPolicy(input,version){
 check(input&&typeof input==='object'&&typeof input.enabled==='boolean'&&typeof input.timeZone==='string'&&input.timeZone.length<=80,'晨报设置无效');
 let timeZone;try{timeZone=new Intl.DateTimeFormat('en',{timeZone:input.timeZone}).resolvedOptions().timeZone;}catch{throw Error('晨报时区无效');}
 const from=minute(input.quietStart),to=minute(input.quietEnd);check(from!==to,'全天安静请关闭共享晨报，起止时刻不能相同');
 return {version,enabled:input.enabled,timeZone,quietStart:input.quietStart,quietEnd:input.quietEnd};
}
function localClock(policy,instant){
 check(instant instanceof Date&&Number.isFinite(+instant),'晨报检查时刻无效');if(!policy?.enabled)return null;
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:policy.timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant).map(row=>[row.type,row.value])),date=parts.year+'-'+parts.month+'-'+parts.day,now=Number(parts.hour)*60+Number(parts.minute),from=minute(policy.quietStart),to=minute(policy.quietEnd);
 return {date,minute:now,timeZone:policy.timeZone,quiet:from<to?now>=from&&now<to:now>=from||now<to};
}
export function proactiveWindow(policy,instant){
 const clock=localClock(policy,instant);if(!clock)return {eligible:false,reason:'disabled'};
 return {date:clock.date,timeZone:clock.timeZone,minute:clock.minute,eligible:!clock.quiet,reason:clock.quiet?'quiet':'ready'};
}
export function morningWindow(policy,instant){
 const clock=localClock(policy,instant);if(!clock)return {eligible:false,reason:'disabled'};const {date,minute:now,quiet}=clock;
 if(now<7*60||now>=11*60)return {date,eligible:false,reason:'outside-window'};
 if(quiet)return {date,eligible:false,reason:'quiet'};
 return {date,eligible:true,reason:'ready'};
}
export const morningOperationId=date=>'lifeops-system-morning-'+date;
export function buildMorningBriefing(state,date,instant){
 const categories={fixedToday:[],periodCurrent:[],fixedPast:[],periodPast:[],future:[]};
 for(const task of state.tasks){if(task.completed===true)continue;const key=task.scheduleMode==='window'?(task.endDate<date?'periodPast':task.date<=date?'periodCurrent':'future'):(task.date<date?'fixedPast':task.date===date?'fixedToday':'future');categories[key].push(task);}
 const priorities=['fixedPast','periodPast','fixedToday','periodCurrent'].flatMap(key=>[...categories[key]].sort((a,b)=>a.endDate.localeCompare(b.endDate)||a.id.localeCompare(b.id))).slice(0,3).map(row=>({id:row.id,title:row.title,date:row.date,endDate:row.endDate,scheduleMode:row.scheduleMode,version:row.version,...(row.coreRecordRevision?{coreRecordRevision:row.coreRecordRevision}:{})})),counts=Object.fromEntries(Object.entries(categories).map(([key,rows])=>[key,rows.length]));
 return {id:'morning-'+date,date,generatedAt:instant.toISOString(),timeZone:state.morningPolicy.timeZone,policyVersion:state.morningPolicy.version,sourceRevision:state.revision,counts,priorities};
}
export function validateMorningState(state){
 if(state.morningProtocolVersion===undefined){check(state.morningPolicy===undefined&&state.morningBriefings===undefined&&!Object.values(state.operations??{}).some(row=>row.receipt.morningPolicyVersion||row.receipt.briefingId),'晨报清单缺少协议标记');return;}
 check(state.morningProtocolVersion===1,'晨报协议高于此版本');const p=state.morningPolicy;check(Number.isSafeInteger(p?.version)&&p.version>=1&&Object.keys(p).length===5&&Object.entries(normalizeMorningPolicy(p,p.version)).every(([key,value])=>p[key]===value),'晨报设置或版本无效');
 const policies=Object.values(state.operations??{}).filter(row=>row.receipt.morningPolicyVersion).sort((a,b)=>a.receipt.morningPolicyVersion-b.receipt.morningPolicyVersion);check(policies.length===p.version&&policies.every((row,index)=>row.receipt.morningPolicyVersion===index+1),'晨报设置缺少连续实际回执');check(Array.isArray(state.morningBriefings),'晨报清单缺失');const dates=new Set();for(const row of state.morningBriefings){
  check(typeof row.date==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(row.date)&&row.id==='morning-'+row.date&&!dates.has(row.date),'晨报日期重复或无效');dates.add(row.date);
  check(Number.isSafeInteger(row.sourceRevision)&&row.sourceRevision>=0&&row.sourceRevision<state.revision&&Number.isSafeInteger(row.policyVersion)&&row.policyVersion>=1&&row.policyVersion<=p.version&&Number.isFinite(Date.parse(row.generatedAt))&&typeof row.timeZone==='string','晨报依据无效');
  const receipt=state.operations?.[morningOperationId(row.date)]?.receipt;check(receipt?.status==='saved'&&receipt.briefingId===row.id&&receipt.briefingDate===row.date&&receipt.revision===row.sourceRevision+1,'晨报缺少实际保存回执');
  check(row.counts&&Object.keys(row.counts).sort().join(',')==='fixedPast,fixedToday,future,periodCurrent,periodPast'&&Object.values(row.counts).every(v=>Number.isSafeInteger(v)&&v>=0)&&Array.isArray(row.priorities)&&row.priorities.length<=3,'晨报数字无效');
  check(new Set(row.priorities.map(task=>task.id)).size===row.priorities.length&&row.priorities.every(task=>typeof task.id==='string'&&typeof task.title==='string'&&Number.isSafeInteger(task.version)&&task.version>=1&&['fixed','window'].includes(task.scheduleMode)&&typeof task.date==='string'&&typeof task.endDate==='string'&&(state.executionEngine?.kind!=='lifeops-core'||/^[a-f0-9]{64}$/.test(task.coreRecordRevision??''))),'晨报安排快照无效');
 }
 const jobs=Object.entries(state.operations??{}).filter(([,op])=>op.receipt.briefingId);check(jobs.length===state.morningBriefings.length,'晨报回执与清单数量不一致');
}
export function morningMarkdown(state){const quote=text=>{const fence='`'.repeat(Math.max(3,...(text.match(/`+/gu)??[]).map(run=>run.length+1)));return fence+'text\n'+text+'\n'+fence;};return '# 虚构共享晨报\n\n'+(state.morningBriefings??[]).map(row=>`## ${row.date}\n\n生成于 ${row.generatedAt}，时区 ${row.timeZone}。\n\n固定今日 ${row.counts.fixedToday} 项；进行中期间安排 ${row.counts.periodCurrent} 项；固定安排已过 ${row.counts.fixedPast} 项；期间计划结束已过 ${row.counts.periodPast} 项。\n\n`+row.priorities.map((task,index)=>`${index+1}. ${task.date} → ${task.endDate}\n\n${quote(task.title)}`).join('\n\n')+'\n').join('\n');}
