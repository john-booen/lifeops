import {mkdir,readdir,readFile,open,rename,realpath,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {claimCoreWriter} from '../core-runtime/writer-lock.mjs';
import {historyDigest} from '../history.mjs';
import {validateFictionalNotification} from './notifications.mjs';
import {validateProactiveReservations,reserveProactiveNotification} from './proactive-delivery.mjs';
import {proactiveWindow} from '../morning.mjs';
import {validateFormEvent} from './reminder-forms.mjs';
import {validateReminderEvent} from './reminder-actions.mjs';
import {validateCardEvent} from './card-actions.mjs';
import {apiUsageState,validateApiUsage,apiBudgetStatus,reserveApiBudget,validateApiBudgetSnapshot} from './api-budget.mjs';
import {validatePlatformDelivery} from './delivery-receipt.mjs';
import {validateDeliveryProgress,progressExtends}from'./delivery-progress.mjs';

const MARKER='LIFEOPS_FICTIONAL_FEISHU_QUEUE_V1\n';
const check=(value,message,status=400)=>{if(!value)throw Object.assign(Error(message),{status});};
async function durable(path,text){const file=await open(path,'wx',0o600);try{await file.writeFile(text);await file.sync();}finally{await file.close();}}
async function sync(folder){const file=await open(folder,'r');try{await file.sync();}finally{await file.close();}}
async function regularText(path){const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);try{const stat=await file.stat();check(stat.isFile()&&stat.nlink===1&&stat.size<=64_000_000,'Queue input must be a bounded regular file');return await file.readFile('utf8');}finally{await file.close();}}

export function validateFictionalQueueState(state){
  check(state?.fixtureOnly===true&&state.format===1&&Array.isArray(state.events)&&state.events.length<=2000&&state.bindings&&typeof state.bindings==='object'&&!Array.isArray(state.bindings)&&new Set(state.events.map(row=>row.eventId)).size===state.events.length&&new Set(state.events.map(row=>row.event?.messageId)).size===state.events.length,'Invalid fictional queue');
  validateApiUsage(state.apiUsage);
  check(Array.isArray(state.notifications)&&state.notifications.length<=2000&&new Set(state.notifications.map(row=>row.id)).size===state.notifications.length,'Invalid fictional notification outbox');
  state.notifications.forEach(row=>{validateFictionalNotification(row);if(row.apiUsage)validateApiBudgetSnapshot(row.apiUsage,state.apiUsage);});validateProactiveReservations(state.notifications);
  for(const row of state.notifications)if(row.deliveryReceipt!==undefined){check(row.status==='delivered','Pending notification cannot claim delivery');validatePlatformDelivery(row.deliveryReceipt,row.id);}
  for(const row of [...state.notifications,...state.events])if(row.deliveryProgress!==undefined){check(['outbox','delivered'].includes(row.status)&&row.firstPushAt!==undefined,'Unattempted delivery cannot claim progress');validateDeliveryProgress(row.deliveryProgress,row.pushId??row.id);}
  for(const row of state.events){
    const event=row.event;
    check(event&&typeof event.eventId==='string'&&event.eventId.length>0&&event.eventId.length<=128&&typeof event.messageId==='string'&&event.messageId.startsWith('fictional-')&&typeof event.chatId==='string'&&event.chatId.startsWith('fictional-')&&typeof event.actorId==='string'&&event.actorId.startsWith('fictional-')&&['phone','mac-a','mac-b'].includes(event.client)&&typeof event.text==='string'&&event.text.trim()&&event.text.length<=16000,'Invalid fictional queue event');
    if(event.kind!==undefined){check(['card-action','reminder-action','reminder-form'].includes(event.kind),'Unknown queue event kind');if(event.kind==='reminder-action')validateReminderEvent(event);else if(event.kind==='reminder-form')validateFormEvent(event);else validateCardEvent(event);}
    check(['queued','executing','outbox','delivered'].includes(row.status)&&row.digest===historyDigest(event)&&row.eventId===event.eventId&&row.pushId==='feishu-reply-'+event.eventId,'Queue event or outbox changed');
    if(row.firstPushAt!==undefined)check(['outbox','delivered'].includes(row.status)&&Number.isFinite(Date.parse(row.firstPushAt)),'Invalid first delivery attempt');
    if(['outbox','delivered'].includes(row.status))check(typeof row.result?.conversationId==='string'&&typeof row.result.text==='string','Queue outbox receipt missing');
    else check(row.result===undefined,'Pending event cannot claim an execution result');
    if(row.deliveryReceipt!==undefined){check(row.status==='delivered','Pending event cannot claim delivery');validatePlatformDelivery(row.deliveryReceipt,row.pushId);}
  }
  for(const [key,value]of Object.entries(state.bindings)){let pair;try{pair=JSON.parse(key);}catch{throw Error('Invalid queue conversation binding');}check(Array.isArray(pair)&&pair.length===2&&pair.every(part=>typeof part==='string'&&part.startsWith('fictional-'))&&typeof value==='string','Invalid queue conversation binding');}
  return state;
}

/** Caller publishes a new dedicated parent only after its core has also restored. */
export async function restoreFictionalQueue(folder,state){
  validateFictionalQueueState(state);folder=resolve(folder);await mkdir(folder,{mode:0o700});check(await realpath(folder)===folder,'Queue restore cannot be a symbolic link');
  await durable(join(folder,'FICTIONAL_ONLY'),MARKER);await durable(join(folder,'Queue.json'),JSON.stringify(state)+'\n');await sync(folder);
}

/** Local fixture queue, deliberately unable to ingest a real app/tenant/user. */
export function fictionalMessageEvent(body,actors){
  check(body?.schema==='2.0'&&body.header?.event_type==='im.message.receive_v1'&&body.header?.app_id==='fictional-lifeops'&&body.header?.tenant_key==='fictional-tenant','Only the fictional Feishu contract is enabled');
  const eventId=body.header.event_id,message=body.event?.message,actorId=body.event?.sender?.sender_id?.open_id;
  check(typeof eventId==='string'&&eventId.length>0&&eventId.length<=128&&typeof message?.message_id==='string'&&message.message_id.startsWith('fictional-'),'Invalid fictional event identity');
  check(typeof message.chat_id==='string'&&message.chat_id.startsWith('fictional-')&&message.message_type==='text'&&typeof message.content==='string','Only fictional text messages are enabled');
  const actor=actors[actorId];check(typeof actorId==='string'&&actorId.startsWith('fictional-')&&actor&&['phone','mac-a','mac-b'].includes(actor.client),'Fictional sender is not paired',403);
  const text=JSON.parse(message.content).text;check(typeof text==='string'&&text.trim()&&text.length<=16000,'Text must contain one bounded fictional message');
  return {eventId,messageId:message.message_id,chatId:message.chat_id,actorId,client:actor.client,text};
}

export class FictionalFeishuQueue {
  #state;#tail=Promise.resolve();#draining;#closed=false;
  constructor(folder,state,release,{execute,push,notificationReady,notificationPolicy,now}){this.folder=folder;this.#state=state;this.release=release;this.execute=execute;this.push=push;this.notificationReady=notificationReady;this.notificationPolicy=notificationPolicy;this.now=now;}
  static async open({folder,create=false,fixtureOnly,execute,push,notificationReady=()=>false,notificationPolicy=()=>null,now=()=>new Date(),monthlyApiBudget}){
    check(fixtureOnly===true&&typeof execute==='function'&&typeof push==='function','Explicit fictional scope and transports are required');
    folder=resolve(folder);await mkdir(folder,{recursive:true,mode:0o700});check(await realpath(folder)===folder,'Queue cannot be a symbolic link');
    if(create){check((await readdir(folder)).length===0,'Only an empty dedicated queue may be initialized');await durable(join(folder,'FICTIONAL_ONLY'),MARKER);await sync(folder);}
    check(await regularText(join(folder,'FICTIONAL_ONLY'))===MARKER,'Missing fictional queue marker');
    const release=await claimCoreWriter(folder);
    try{
      let state;try{state=JSON.parse(await regularText(join(folder,'Queue.json')));}catch(error){if(error.code!=='ENOENT')throw error;}
      state??={fixtureOnly:true,format:1,events:[],bindings:{},notifications:[],apiUsage:apiUsageState(monthlyApiBudget??10000)};
      validateFictionalQueueState(state);
      check(monthlyApiBudget===undefined||monthlyApiBudget===state.apiUsage.monthlyBudget,'API budget differs from the retained queue configuration');
      check(typeof notificationReady==='function'&&typeof notificationPolicy==='function'&&typeof now==='function','Notification policy and clock must be explicit');
      return new FictionalFeishuQueue(folder,state,release,{execute,push,notificationReady,notificationPolicy,now});
    }catch(error){await release();throw error;}
  }
  #serial(task){check(!this.#closed,'Queue is closed',503);const run=this.#tail.then(task);this.#tail=run.catch(()=>{});return run;}
  async #save(next){const path=join(this.folder,'.queue-'+randomUUID());try{await durable(path,JSON.stringify(next)+'\n');await rename(path,join(this.folder,'Queue.json'));await sync(this.folder);this.#state=next;}finally{await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error;});}}
  inspect(){return structuredClone(this.#state);}
  apiUsage(){return apiBudgetStatus(this.#state.apiUsage,new Date(this.now()));}
  reserveApiCall(){return this.#serial(async()=>{const next=this.inspect(),receipt=reserveApiBudget(next.apiUsage,new Date(this.now()));await this.#save(next);return receipt;});}
  deliveryProgress(id){const row=this.#state.events.find(row=>row.pushId===id)??this.#state.notifications.find(row=>row.id===id);return row?.deliveryProgress?structuredClone(row.deliveryProgress):undefined;}
  recordDeliveryProgress(id,progress){return this.#serial(async()=>{const p=validateDeliveryProgress(progress,id),next=this.inspect(),row=next.events.find(row=>row.pushId===id)??next.notifications.find(row=>row.id===id);check(row?.status==='outbox'&&row.firstPushAt!==undefined&&progressExtends(row.deliveryProgress,p),'Delivery progress cannot replace an original attempt');row.deliveryProgress=p;await this.#save(next);});}
  withSnapshot(consume){return this.#serial(()=>consume(this.inspect()));}
  enqueueNotification(notification){return this.#serial(async()=>{
    validateFictionalNotification(notification);if(notification.apiUsage)validateApiBudgetSnapshot(notification.apiUsage,this.#state.apiUsage);check(notification.status==='outbox'&&notification.firstPushAt===undefined&&notification.deliveryReservations===undefined&&notification.deliveryReceipt===undefined&&notification.deliveryProgress===undefined,'Only an unsent notification can enter the outbox');
    const old=this.#state.notifications.find(row=>row.id===notification.id);
    if(old){const {status,firstPushAt,deliveryReservations,deliveryReceipt,deliveryProgress,...original}=old,{status:newStatus,...submitted}=notification;check(historyDigest(original)===historyDigest(submitted),'Same notification ID has different content',409);return {persisted:true,replayed:true,id:old.id};}
    check(this.#state.notifications.length<2000,'Fictional notification limit reached',503);
    const next=this.inspect();next.notifications.push(structuredClone(notification));await this.#save(next);
    return {persisted:true,replayed:false,id:notification.id};
  });}
  enqueue(event){return this.#serial(async()=>{
    validateFictionalQueueState({...this.#state,events:[{eventId:event.eventId,event:structuredClone(event),digest:historyDigest(event),status:'queued',pushId:'feishu-reply-'+event.eventId}]});
    const digest=historyDigest(event),old=this.#state.events.find(row=>row.eventId===event.eventId);
    if(old){check(old.digest===digest,'Same event ID has different content',409);return {persisted:true,replayed:true,eventId:event.eventId};}
    const sameMessage=this.#state.events.find(row=>row.event.messageId===event.messageId);
    if(sameMessage){check(sameMessage.digest===historyDigest({...event,eventId:sameMessage.eventId}),'Same message ID has different content',409);return {persisted:true,replayed:true,eventId:event.eventId};}
    check(this.#state.events.length<2000,'Fictional queue limit reached',503);
    const next=structuredClone(this.#state);next.events.push({eventId:event.eventId,event:structuredClone(event),digest,status:'queued',pushId:'feishu-reply-'+event.eventId});await this.#save(next);
    return {persisted:true,replayed:false,eventId:event.eventId};
  });}
  drain(){
    if(this.#draining)return this.#draining;
    this.#draining=(async()=>{
      const reviews=[],heldEvents=new Set(),heldNotifications=new Set();
      while(!this.#closed){
        const row=this.#state.events.find(row=>row.status!=='delivered'&&!heldEvents.has(row.eventId));
        if(!row){
          let notification;
          for(const candidate of this.#state.notifications.filter(row=>row.status==='outbox'&&!heldNotifications.has(row.id)).sort((a,b)=>({morning:0,evening:1,'access-expiry':2}[a.kind])-({morning:0,evening:1,'access-expiry':2}[b.kind]))){
            notification=await this.#serial(async()=>{if(this.#state.events.some(row=>row.status!=='delivered'&&!heldEvents.has(row.eventId)))return null;const next=this.inspect(),index=next.notifications.findIndex(row=>row.id===candidate.id),current=next.notifications[index];
              const ready=await this.notificationReady(structuredClone(current))===true,historyOnly=!!current.deliveryProgress&&(!ready||!proactiveWindow(this.notificationPolicy(),new Date(this.now())).eligible||+new Date(this.now())-Date.parse(current.firstPushAt)>=55*60*1000);
              if(current.status!=='outbox')return null;if(historyOnly)return{row:current,previous:current,historyOnly:true};if(!ready)return null;
              const reservation=reserveProactiveNotification(current,next.notifications,this.notificationPolicy(),new Date(this.now()));if(!reservation)return null;
              if(reservation.changed){next.notifications[index]=reservation.row;validateProactiveReservations(next.notifications);await this.#save(next);}return{row:reservation.row,previous:current};});
            if(notification)break;
          }
          if(!notification){if(this.#state.events.some(row=>row.status!=='delivered'&&!heldEvents.has(row.eventId)))continue;if(reviews.length)throw reviews[0];return;}
          const claimed=notification.row;
          if(!notification.historyOnly&&(await this.notificationReady(structuredClone(claimed))!==true||!proactiveWindow(this.notificationPolicy(),new Date(this.now())).eligible)){
            await this.#serial(async()=>{const next=this.inspect(),current=next.notifications.find(row=>row.id===claimed.id);
              if(current.status==='outbox'&&historyDigest({at:current.firstPushAt,slots:current.deliveryReservations})===historyDigest({at:claimed.firstPushAt,slots:claimed.deliveryReservations})){
                delete current.firstPushAt;delete current.deliveryReservations;if(notification.previous.firstPushAt!==undefined){current.firstPushAt=notification.previous.firstPushAt;current.deliveryReservations=structuredClone(notification.previous.deliveryReservations);}await this.#save(next);}});
            continue;
          }
          let receipt;try{receipt=await this.push({id:claimed.id,firstAttemptAt:claimed.firstPushAt,notification:structuredClone(claimed),historyOnly:notification.historyOnly===true});}catch(error){if(error.code!=='DELIVERY_RECONCILIATION_PENDING')throw error;reviews.push(error);heldNotifications.add(claimed.id);continue;}
          await this.#serial(async()=>{const next=this.inspect(),current=next.notifications.find(row=>row.id===claimed.id);current.status='delivered';if(receipt?.provider==='feishu')current.deliveryReceipt=validatePlatformDelivery(receipt,claimed.id);await this.#save(next);});
          continue;
        }
        if(row.status==='queued'||row.status==='executing'){
          await this.#serial(async()=>{const next=this.inspect();next.events.find(item=>item.eventId===row.eventId).status='executing';await this.#save(next);});
          const key=JSON.stringify([row.event.actorId,row.event.chatId]),result=await this.execute(structuredClone(row.event),this.#state.bindings[key]);
          check(typeof result?.conversationId==='string'&&typeof result.text==='string','Worker did not return a checked conversation receipt',503);
          await this.#serial(async()=>{const next=this.inspect(),item=next.events.find(item=>item.eventId===row.eventId);item.status='outbox';item.result=structuredClone(result);if(!['card-action','reminder-action','reminder-form'].includes(row.event.kind))next.bindings[key]=result.conversationId;await this.#save(next);});
        }
        const pending=this.#state.events.find(item=>item.eventId===row.eventId);
        if(pending.firstPushAt===undefined)await this.#serial(async()=>{const next=this.inspect();next.events.find(item=>item.eventId===row.eventId).firstPushAt=new Date(this.now()).toISOString();await this.#save(next);});
        const current=this.#state.events.find(item=>item.eventId===row.eventId);
        let receipt;try{receipt=await this.push({id:pending.pushId,firstAttemptAt:current.firstPushAt,event:structuredClone(pending.event),result:structuredClone(pending.result)});}catch(error){if(error.code!=='DELIVERY_RECONCILIATION_PENDING')throw error;reviews.push(error);heldEvents.add(row.eventId);continue;}
        await this.#serial(async()=>{const next=this.inspect(),item=next.events.find(item=>item.eventId===row.eventId);item.status='delivered';if(receipt?.provider==='feishu')item.deliveryReceipt=validatePlatformDelivery(receipt,pending.pushId);await this.#save(next);});
      }
    })().finally(()=>{this.#draining=undefined;});return this.#draining;
  }
  async close(){if(this.#closed)return;await this.#draining?.catch(()=>{});await this.#tail;this.#closed=true;await this.release();}
}
