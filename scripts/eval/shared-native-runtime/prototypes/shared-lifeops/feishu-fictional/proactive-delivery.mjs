import {proactiveWindow} from '../morning.mjs';
const check=(value,message)=>{if(!value)throw Error(message);};
export const DAILY_PROACTIVE_LIMIT=3;
export function localDeliveryDay(instant,timeZone){
 check(instant instanceof Date&&Number.isFinite(+instant)&&typeof timeZone==='string'&&timeZone.length<=80,'Invalid proactive delivery clock');
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(instant).map(row=>[row.type,row.value]));return p.year+'-'+p.month+'-'+p.day;
}
export function validateProactiveReservations(notifications){
 const dates=new Map();
 for(const row of notifications){
  if(row.firstPushAt===undefined){check(row.status==='outbox'&&row.deliveryReservations===undefined,'Unattempted notification cannot claim delivery slots');continue;}
  const first=new Date(row.firstPushAt);check(Number.isFinite(+first)&&first.toISOString()===row.firstPushAt&&Array.isArray(row.deliveryReservations)&&row.deliveryReservations.length>0&&row.deliveryReservations.length<=8,'Notification is missing durable proactive reservations');
  check(row.deliveryReservations[0].at===row.firstPushAt,'Notification first attempt differs from its reservation');const seen=new Set();let previous=+first;
  for(const entry of row.deliveryReservations){
   check(entry&&Object.keys(entry).sort().join(',')==='at,date,timeZone'&&typeof entry.at==='string'&&Number.isFinite(Date.parse(entry.at))&&new Date(entry.at).toISOString()===entry.at,'Invalid proactive reservation');const at=new Date(entry.at);
   check(+at>=previous&&+at-+first<55*60*1000&&localDeliveryDay(at,entry.timeZone)===entry.date,'Proactive reservation date differs from its dispatch');previous=+at;
   const key=entry.timeZone+'\0'+entry.date;check(!seen.has(key),'Duplicate proactive day reservation');seen.add(key);const ids=dates.get(key)??new Set();ids.add(row.id);dates.set(key,ids);check(ids.size<=DAILY_PROACTIVE_LIMIT,'Daily proactive reservation limit exceeded');
  }
 }
}
/** Reserve before transport; retries reuse the current day's slot, including uncertain sends. */
export function reserveProactiveNotification(row,notifications,policy,instant){
 const window=proactiveWindow(policy,instant);if(!window.eligible)return null;
 if(row.firstPushAt!==undefined){const age=+instant-Date.parse(row.firstPushAt);if(age<0||age>=55*60*1000)return null;}
 const attemptedToday=item=>item.deliveryReservations?.some(entry=>localDeliveryDay(new Date(entry.at),window.timeZone)===window.date);
 if(attemptedToday(row))return {row:structuredClone(row),changed:false};
 const protectMorning=row.kind!=='morning'&&window.minute<11*60&&!notifications.some(item=>item.kind==='morning'&&attemptedToday(item));
 const protectEvening=row.kind!=='evening'&&window.minute<23*60&&!notifications.some(item=>item.kind==='evening'&&attemptedToday(item));
 if(notifications.filter(attemptedToday).length>=DAILY_PROACTIVE_LIMIT-Number(protectMorning)-Number(protectEvening))return null;
 const next=structuredClone(row),at=instant.toISOString();next.firstPushAt??=at;next.deliveryReservations??=[];next.deliveryReservations.push({at,date:window.date,timeZone:window.timeZone});return{row:next,changed:true};
}
