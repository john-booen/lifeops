import {morningWindow,morningOperationId,validateMorningState} from '../morning.mjs';
import {historyDigest} from '../history.mjs';
import {validateApiBudgetSnapshot,apiBudgetWarning} from './api-budget.mjs';
import {assertFictionalModelHost} from '../core-runtime/local-http-provider.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
export const morningPushId=date=>'feishu-morning-'+date;
export function morningPushText(briefing,apiUsage){
  const c=briefing.counts;
  return `${briefing.date} 晨报\n今日固定安排 ${c.fixedToday} 项；进行中的期间任务 ${c.periodCurrent} 项；固定安排已过 ${c.fixedPast} 项；期间计划结束已过 ${c.periodPast} 项。`
    +(briefing.priorities.length?'\n\n优先核对：\n'+briefing.priorities.map((task,index)=>`${index+1}. ${task.title}（${task.date} → ${task.endDate}）`).join('\n'):'')
    +(apiUsage?apiBudgetWarning(apiUsage):'');
}
export function validateMorningPush(row,state){
  const date=row?.briefing?.date;
  check(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)
    &&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date,'Invalid morning date');
  check(row?.kind==='morning'&&row.id===morningPushId(row.briefing?.date)
    &&typeof row.target?.actorId==='string'&&row.target.actorId.startsWith('fictional-')
    &&typeof row.target.chatId==='string'&&row.target.chatId.startsWith('fictional-')
    &&row.target.client==='phone'&&['outbox','delivered'].includes(row.status),'Invalid fictional morning push');
  check(Object.keys(row).every(key=>['id','kind','target','briefing','receipt','sourceDigest','text','status','firstPushAt','apiUsage','deliveryReservations','deliveryReceipt','deliveryProgress'].includes(key))
    &&Object.keys(row.target).length===3&&row.target.actorId.length<=128&&row.target.chatId.length<=128
    &&row.receipt?.operationId===morningOperationId(date)&&row.receipt.briefingId===row.briefing.id
    &&row.receipt.briefingDate===date&&row.receipt.persisted===true&&row.receipt.status==='saved'
    &&Number.isSafeInteger(row.briefing.sourceRevision)&&row.receipt.revision===row.briefing.sourceRevision+1
    &&row.briefing.counts&&Object.keys(row.briefing.counts).sort().join(',')==='fixedPast,fixedToday,future,periodCurrent,periodPast'
    &&Object.values(row.briefing.counts).every(value=>Number.isSafeInteger(value)&&value>=0)
    &&Array.isArray(row.briefing.priorities)&&row.briefing.priorities.length<=3,'Invalid frozen morning receipt');
  if(row.firstPushAt!==undefined)check(Number.isFinite(Date.parse(row.firstPushAt)),'Invalid first morning delivery attempt');
  if(row.apiUsage){validateApiBudgetSnapshot(row.apiUsage);check(row.apiUsage.warning&&row.apiUsage.month===date.slice(0,7),'API warning differs from its briefing month');}
  check(row.sourceDigest===historyDigest({briefing:row.briefing,receipt:row.receipt,...(row.apiUsage?{apiUsage:row.apiUsage}:{})})
    &&row.text===morningPushText(row.briefing,row.apiUsage),'Morning push content differs from its frozen source');
  if(state){
    validateMorningState(state);
    const briefing=state.morningBriefings?.find(item=>item.id===row.briefing.id),receipt=state.operations[morningOperationId(row.briefing.date)]?.receipt;
    check(briefing&&historyDigest({briefing,receipt})===historyDigest({briefing:row.briefing,receipt:row.receipt}),'Morning push has no matching canonical source');
  }
  return row;
}
export function assertFictional(service){assertFictionalModelHost(service.store.backend?.host,service.store.snapshot().executionEngine);}
export function fictionalMorningReady(service,now=()=>new Date()){
  assertFictional(service);
  return row=>{
    validateMorningPush(row,service.store.snapshot());
    const window=morningWindow(service.store.snapshot().morningPolicy,new Date(now()));
    return window.eligible&&window.date===row.briefing.date;
  };
}
/** Publication, outbox persistence and transport delivery are separate stages. */
export async function publishFictionalMorning(service,queue,target){
  assertFictional(service);
  const publication=await service.tickMorning();
  if(!publication.receipt)return {queued:false,reason:publication.reason};
  const state=service.store.snapshot(),briefing=state.morningBriefings.find(row=>row.id===publication.receipt.briefingId);
  const receipt=state.operations[morningOperationId(briefing.date)].receipt;
  const previous=queue.inspect().notifications.find(row=>row.id===morningPushId(briefing.date));
  const usage=previous?previous.apiUsage:queue.apiUsage(),apiUsage=usage?.warning?usage:undefined;
  const row={id:morningPushId(briefing.date),kind:'morning',target:structuredClone(target),briefing:structuredClone(briefing),receipt:structuredClone(receipt),
    ...(apiUsage?{apiUsage:structuredClone(apiUsage)}:{}),sourceDigest:historyDigest({briefing,receipt,...(apiUsage?{apiUsage}:{})}),text:morningPushText(briefing,apiUsage),status:'outbox'};
  validateMorningPush(row,state);
  const queued=await queue.enqueueNotification(row);
  return {queued:true,replayed:queued.replayed,id:row.id,briefingId:briefing.id};
}
