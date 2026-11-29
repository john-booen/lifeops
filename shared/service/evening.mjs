import {proactiveWindow} from './morning.mjs';
import {historyDigest} from './history.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const count=v=>Number.isSafeInteger(v)&&v>=0;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
export const eveningOperationId=date=>'lifeops-system-evening-'+date;
export function eveningWindow(policy,instant){
 const w=proactiveWindow(policy,instant);if(!w.eligible)return w;
 return{...w,eligible:w.minute>=21*60&&w.minute<23*60,reason:w.minute>=21*60&&w.minute<23*60?'ready':'outside-window'};
}
export function validateEveningFacts(facts,core){
 check(exact(facts,['date','coreSource','sourceRevision','tasksAvailable','habitsAvailable','taskScopeFiltered','text','debt','debtText','sourceDigest','actionableTasks']),'Evening facts fields differ from the original source');
 check(typeof facts.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(facts.date)&&new Date(facts.date+'T00:00:00Z').toISOString().slice(0,10)===facts.date&&/^[a-f0-9]{40}$/.test(facts.coreSource)&&count(facts.sourceRevision)&&hex(facts.sourceDigest),'Invalid evening source identity');
 check(['tasksAvailable','habitsAvailable','taskScopeFiltered'].every(k=>typeof facts[k]==='boolean')&&typeof facts.text==='string'&&facts.text.length<=16000&&typeof facts.debtText==='string'&&facts.debtText.length<=2000,'Invalid original evening text');
 check(Array.isArray(facts.actionableTasks)&&facts.actionableTasks.length<=3&&new Set(facts.actionableTasks.map(t=>t.id)).size===facts.actionableTasks.length&&facts.actionableTasks.every(t=>exact(t,['id','title','version','coreRecordRevision'])&&typeof t.id==='string'&&typeof t.title==='string'&&Number.isSafeInteger(t.version)&&t.version>0&&hex(t.coreRecordRevision)),'Invalid original evening task references');
 if(!facts.tasksAvailable)check(facts.actionableTasks.length===0,'Unavailable tasks cannot expose buttons');
 if(!facts.tasksAvailable)check(facts.debt===null&&facts.debtText==='补偿欠账暂时无法核对。','Unavailable debt cannot become zero');
 else{
  const d=facts.debt;check(exact(d,['count','maxDays','due','reflection','exercise','saved'])&&count(d.count)&&count(d.maxDays)&&count(d.reflection)&&exact(d.exercise,['公里','分钟']),'Invalid original compensation snapshot');
  for(const amounts of [d.due,d.saved])check(amounts&&typeof amounts==='object'&&!Array.isArray(amounts)&&Object.entries(amounts).every(([k,v])=>['CNY','USD','SGD'].includes(k)&&typeof v==='number'&&Number.isFinite(v)&&v>=0),'Invalid original compensation amount');
  check(Object.values(d.exercise).every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0),'Invalid original exercise total');
  if(core)check(facts.debtText===core.compensationSummaryLine(d),'Evening debt text differs from its original core formatter');
 }
 return facts;
}
export function validateEveningReport(row,core){
 check(exact(row,['id','date','generatedAt','timeZone','policyVersion','facts','factsDigest'])&&row.id==='evening-'+row.date,'Invalid evening report');
 validateEveningFacts(row.facts,core);check(row.date===row.facts.date&&row.factsDigest===historyDigest(row.facts)&&count(row.policyVersion)&&row.policyVersion>0,'Evening report differs from its frozen facts');
 const at=new Date(row.generatedAt);check(Number.isFinite(+at)&&at.toISOString()===row.generatedAt,'Invalid evening generation time');
 const w=eveningWindow({enabled:true,timeZone:row.timeZone,quietStart:'23:00',quietEnd:'07:00'},at);check(w.eligible&&w.date===row.date,'Evening report is outside its original local window');return row;
}
export function validateEveningState(state,core){
 check(state.eveningProtocolVersion===1&&Array.isArray(state.eveningReports),'Missing evening report protocol');const dates=new Set();
 for(const row of state.eveningReports){
  validateEveningReport(row,core);check(!dates.has(row.date),'Duplicate daily evening report');dates.add(row.date);
  const op=state.operations?.[eveningOperationId(row.date)],receipt=op?.receipt;
  check(row.facts.coreSource===state.executionEngine.sourceCommit&&row.policyVersion<=state.morningPolicy?.version&&receipt?.status==='saved'&&receipt.persisted===true&&receipt.eveningId===row.id&&receipt.eveningDate===row.date&&receipt.factsDigest===row.factsDigest&&receipt.revision===row.facts.sourceRevision+1,'Evening report has no matching saved receipt');
 }
 check(Object.values(state.operations??{}).filter(op=>op.receipt.eveningId).length===state.eveningReports.length,'Evening receipts and reports differ');return state;
}
