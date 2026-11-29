import {lstat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';
import {fictionalCoreExecutor} from '../feishu-fictional/ingress.mjs';
import {fictionalNotificationReady,startFictionalNotificationPump} from '../feishu-fictional/notifications.mjs';
import {authorizeReminderEvent} from '../feishu-fictional/reminder-actions.mjs';
import {authorizeFormEvent} from '../feishu-fictional/reminder-forms.mjs';
import {createFictionalSdkDispatcher,authorizeCardEvent} from './trial.mjs';
import {createSandboxSdkClient,sendSandboxSdkReply} from './outbound.mjs';
import {fictionalSdkConfiguration} from './runtime-settings.mjs';
import {createLoopbackSdkTransport} from './loopback-transport.mjs';
import {fictionalSdkBinding,retainFictionalSdkBinding} from './runtime-binding.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};

/** One owned queue, shared with backups; no real app, account or recipient. */
export async function startFictionalSdkRuntime(service,input,{signingKey,now=()=>new Date(),pollMs=60000,schedule=fn=>setImmediate(fn)}={}){
 const config=fictionalSdkConfiguration(input);check(Buffer.isBuffer(signingKey)&&signingKey.length===32,'An independent transport signing key is required');
 const key=Buffer.from(signingKey),folder=join(dirname(service.store.folder),'Queue'),transport=createLoopbackSdkTransport(config);
 const paired=(actorId,chatId)=>config.pairs.some(pair=>pair.actorId===actorId&&pair.chatId===chatId);
 const actors=Object.fromEntries(config.pairs.map(pair=>[pair.actorId,{client:pair.client}]));let queue,pump,client,closed=false,closing;
 const execute=fictionalCoreExecutor(service,{authorizeCard:event=>authorizeCardEvent(event,key),authorizeReminder:event=>authorizeReminderEvent(event,key),authorizeForm:event=>authorizeFormEvent(event,key),now});
 try{
  let create=false;try{await lstat(folder);}catch(error){if(error.code==='ENOENT')create=true;else throw error;}
  queue=await FictionalFeishuQueue.open({folder,create,fixtureOnly:true,monthlyApiBudget:config.monthlyApiBudget,now,
   notificationReady:fictionalNotificationReady(service,now),notificationPolicy:()=>service.store.snapshot().morningPolicy,
   execute:(event,conversationId)=>{check(paired(event.actorId,event.chatId),'Retained event is outside the configured sender/chat pairs');return execute(event,conversationId);},
   push:envelope=>{const target=envelope.notification?.target??envelope.event;check(paired(target?.actorId,target?.chatId),'Retained reply is outside the configured sender/chat pairs');return sendSandboxSdkReply(client,envelope,{signingKey:key,now:new Date(now())});}});
  const retained=queue.inspect();check(retained.events.every(row=>row.event.client==='phone'&&paired(row.event.actorId,row.event.chatId))&&retained.notifications.every(row=>paired(row.target.actorId,row.target.chatId)),'Retained queue has a sender/chat outside the configured SDK binding');
  await retainFictionalSdkBinding(folder,fictionalSdkBinding(config,key));
  client=createSandboxSdkClient(transport.httpInstance,queue);
  const {dispatcher}=createFictionalSdkDispatcher({queue,actors,signingKey:key,now,authorizeSource:paired,schedule:fn=>schedule(()=>{if(!closed)fn();})});
  await transport.connect(dispatcher);
  pump=startFictionalNotificationPump({service,queue,target:config.pairs[0],intervalMs:pollMs});await pump.ready.catch(()=>{});
  return{fixtureOnly:true,queue,status:()=>({...transport.status(),pending:queue.inspect().events.filter(row=>row.status!=='delivered').length,lastFailure:pump.lastFailure}),tick:()=>pump.tick(),
   close(){return closing??=(async()=>{closed=true;transport.close();await pump.close();await queue.close();key.fill(0);})();}};
 }catch(error){closed=true;transport.close();await pump?.close();await queue?.close();key.fill(0);throw error;}
}
