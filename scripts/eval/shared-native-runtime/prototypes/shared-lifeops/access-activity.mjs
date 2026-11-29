/** Interaction schedules one asynchronous check; no timers, polling or input changes. */
export function observeAccessActivity({target,canCheck,check,failed,now=Date.now,intervalMs=3600000}){
  let closed=false,pending=null,lastCheck=null;
  const activity=event=>{
    if(closed||event.isTrusted!==true||!canCheck())return;
    if(pending)return pending;
    const at=now();
    if(lastCheck!==null&&at>=lastCheck&&at-lastCheck<intervalMs)return;
    lastCheck=at;
    pending=Promise.resolve().then(()=>closed?undefined:check()).catch(error=>{if(!closed)failed(error);}).finally(()=>{pending=null;});
    return pending;
  };
  for(const type of ['pointerdown','keydown'])target.addEventListener(type,activity,{capture:true,passive:true});
  return {close(){closed=true;for(const type of ['pointerdown','keydown'])target.removeEventListener(type,activity,{capture:true});}};
}
