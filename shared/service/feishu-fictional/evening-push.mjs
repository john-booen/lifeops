import {eveningWindow,eveningOperationId,validateEveningReport} from '../evening.mjs';
import {historyDigest} from '../history.mjs';
import {assertFictional} from './morning-push.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
export const eveningPushId=date=>'feishu-evening-'+date;
export function eveningPushText(report){
 const localTime=new Intl.DateTimeFormat('zh-CN',{timeZone:report.timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'}).format(new Date(report.generatedAt));
 return `${report.date} 晚间检查\n快照生成于 ${localTime}，后续完成情况以当前记录为准。\n\n${report.facts.text}`
  +(report.facts.debtText?'\n补偿汇总：'+report.facts.debtText:'');
}
export function validateEveningPush(row,state){
 check(row?.kind==='evening'&&['outbox','delivered'].includes(row.status)&&Object.keys(row).every(k=>['id','kind','target','report','receipt','sourceDigest','text','status','firstPushAt','deliveryReservations','deliveryReceipt','deliveryProgress'].includes(k)),'Invalid evening outbox');
 validateEveningReport(row.report);const target=row.target;
 check(target&&Object.keys(target).sort().join(',')==='actorId,chatId,client'&&target.client==='phone'&&[target.actorId,target.chatId].every(v=>typeof v==='string'&&v.startsWith('fictional-')&&v.length<=128),'Invalid fictional evening recipient');
 check(row.id===eveningPushId(row.report.date)&&row.receipt?.operationId===eveningOperationId(row.report.date)&&row.receipt.eveningId===row.report.id&&row.receipt.eveningDate===row.report.date&&row.receipt.factsDigest===row.report.factsDigest&&row.receipt.revision===row.report.facts.sourceRevision+1&&row.receipt.persisted===true&&row.receipt.status==='saved','Evening push is missing its saved source receipt');
 check(row.sourceDigest===historyDigest({report:row.report,receipt:row.receipt})&&row.text===eveningPushText(row.report),'Evening push differs from its frozen report');
 if(state){const report=state.eveningReports?.find(r=>r.id===row.report.id),receipt=state.operations?.[eveningOperationId(row.report.date)]?.receipt;check(report&&historyDigest({report,receipt})===row.sourceDigest,'Evening push has no matching saved report');}return row;
}
export function fictionalEveningReady(service,now=()=>new Date()){
 assertFictional(service);return row=>{validateEveningPush(row,service.store.snapshot());const window=eveningWindow(service.store.snapshot().morningPolicy,new Date(now()));return window.eligible&&window.date===row.report.date&&window.timeZone===row.report.timeZone;};
}
export async function publishFictionalEvening(service,queue,target){
 assertFictional(service);const publication=await service.tickEvening();if(!publication.receipt)return{queued:false,reason:publication.reason};
 const state=service.store.snapshot(),report=state.eveningReports.find(row=>row.id===publication.receipt.eveningId),receipt=state.operations[eveningOperationId(report.date)].receipt;
 const row={id:eveningPushId(report.date),kind:'evening',target:structuredClone(target),report:structuredClone(report),receipt:structuredClone(receipt),sourceDigest:historyDigest({report,receipt}),text:eveningPushText(report),status:'outbox'};validateEveningPush(row,state);
 const queued=await queue.enqueueNotification(row);return{queued:true,replayed:queued.replayed,id:row.id,eveningId:report.id};
}
