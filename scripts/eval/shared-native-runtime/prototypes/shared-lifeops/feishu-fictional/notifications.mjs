import {validateMorningPush,fictionalMorningReady,publishFictionalMorning,assertFictional} from './morning-push.mjs';
import {validateAccessExpiry,accessExpiryCurrent,publishFictionalAccessExpiry} from './access-expiry.mjs';
import {validateEveningPush,fictionalEveningReady,publishFictionalEvening} from './evening-push.mjs';
export function validateFictionalNotification(row,state){
 if(row?.kind==='morning')return validateMorningPush(row,state);
 if(row?.kind==='access-expiry')return validateAccessExpiry(row);
 if(row?.kind==='evening')return validateEveningPush(row,state);
 throw Error('Unknown fictional notification source');
}
export function fictionalNotificationReady(service,now=()=>new Date()){
 const morning=fictionalMorningReady(service,now),evening=fictionalEveningReady(service,now);
 return async row=>row.kind==='morning'?morning(row):row.kind==='evening'?evening(row):accessExpiryCurrent(service,row);
}

/** One coalesced local scheduler; publication never means transport delivery. */
export function startFictionalNotificationPump({service,queue,target,intervalMs=60000}){
 assertFictional(service);if(!queue||typeof queue.drain!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<0)throw Error('Invalid fictional notification scheduler');
 let closed=false,inFlight=null,lastFailure=null;
 const tick=()=>{
  if(closed)return Promise.reject(Error('Notification scheduler is closed'));if(inFlight)return inFlight;
  inFlight=(async()=>{try{const result={fixtureOnly:true},failed=[];for(const[name,publish]of [['morning',publishFictionalMorning],['evening',publishFictionalEvening],['expiry',publishFictionalAccessExpiry]])try{result[name]=await publish(service,queue,target);}catch{failed.push(name);result[name]={queued:false,reason:'source-check-unavailable'};}await queue.drain();if(failed.length)throw Error('A report source could not be checked; original queue retained');lastFailure=null;return result;}catch(error){lastFailure='Notification check did not finish; original queue retained';throw error;}})().finally(()=>{inFlight=null;});return inFlight;
 };
 const timer=intervalMs?setInterval(()=>void tick().catch(()=>{}),intervalMs):null;timer?.unref();const ready=tick();void ready.catch(()=>{});
 return{fixtureOnly:true,ready,tick,get lastFailure(){return lastFailure;},async close(){closed=true;if(timer)clearInterval(timer);await inFlight?.catch(()=>{});}};
}
