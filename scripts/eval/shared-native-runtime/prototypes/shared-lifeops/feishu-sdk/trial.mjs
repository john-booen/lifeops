import {authorizeReminderEvent,signReminderValue,reminderTasks,reminderMessageId} from '../feishu-fictional/reminder-actions.mjs';
import {normalizedFormCallback} from '../feishu-fictional/reminder-forms.mjs';
import * as lark from '@larksuiteoapi/node-sdk';
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {fictionalMessageEvent} from '../feishu-fictional/queue.mjs';
import {validateCardEvent} from '../feishu-fictional/card-actions.mjs';
import {historyDigest} from '../history.mjs';

export const SDK_VERSION='1.77.0';
const silentLogger={debug(){},info(){},warn(){},error(){},trace(){}};
const check=(value,message)=>{if(!value)throw Error(message);};
const fields=['version','decision','confirmationId','conversationId','actionSha256','targetsSha256','actorId','chatId','expiresAt'];
function secret(key){check(Buffer.isBuffer(key)&&key.length>=32,'A private transport signing key is required');return key;}
function signature(payload,key){return createHmac('sha256',secret(key)).update(historyDigest(payload)).digest('hex');}
export function signCardValue(descriptor,decision,target,key,now=new Date()){
  check(['confirm','cancel'].includes(decision)&&target.client==='phone','Unsupported card decision or target');
  const payload={version:1,decision,confirmationId:descriptor.id,conversationId:descriptor.conversationId,
    actionSha256:descriptor.actionSha256,targetsSha256:descriptor.targetsSha256,actorId:target.actorId,chatId:target.chatId,
    expiresAt:new Date(+now+24*60*60*1000).toISOString()};
  return {...payload,signature:signature(payload,key)};
}
export function authorizeCardEvent(event,key,{now=new Date(),checkExpiry=false}={}){
  try{
    validateCardEvent(event);const {signature:received,...payload}=event.value;
    if(Object.keys(payload).length!==fields.length||Object.keys(payload).some(key=>!fields.includes(key)))return false;
    const expected=signature(payload,key);
    return timingSafeEqual(Buffer.from(received,'hex'),Buffer.from(expected,'hex'))
      &&(!checkExpiry||Date.parse(payload.expiresAt)>+now);
  }catch{return false;}
}
function sdkHeader(data,type){
  check(data?.schema==='2.0'&&data.app_id==='fictional-lifeops'&&data.tenant_key==='fictional-tenant'
    &&data.event_type===type&&typeof data.event_id==='string'&&data.event_id.length>0&&data.event_id.length<=128,'Only the dedicated fictional SDK contract is enabled');
  return {event_type:type,event_id:data.event_id,app_id:data.app_id,tenant_key:data.tenant_key};
}
export function normalizedCardEvent(data,actors,key,now=new Date(),queue){
  const header=sdkHeader(data,'card.action.trigger'),actorId=data.operator?.open_id,actor=actors[actorId],chatId=data.context?.open_chat_id;
  check(typeof actorId==='string'&&actorId.startsWith('fictional-')&&actor?.client==='phone'
    &&typeof chatId==='string'&&chatId.startsWith('fictional-')&&data.action?.tag==='button'
    &&typeof data.context?.open_message_id==='string','Unpaired or invalid fictional card callback');
  if(data.action.name?.startsWith('lo_'))return normalizedFormCallback(data,header,actorId,chatId,key,queue);
  if(['complete-task','open-reschedule','open-journal'].includes(data.action.value?.decision)){
    const value=structuredClone(data.action.value),event={kind:'reminder-action',eventId:header.event_id,messageId:reminderMessageId(header.event_id,value),actorId,chatId,client:'phone',cardMessageId:data.context.open_message_id,value,text:value.decision==='complete-task'?'完成提醒中的指定任务':value.decision==='open-reschedule'?'打开指定任务的改期表单':'打开日记表单'};
    check(authorizeReminderEvent(event,key),'Reminder callback changed');return event;
  }
  const event={kind:'card-action',eventId:header.event_id,messageId:'fictional-card-action-'+createHash('sha256').update(header.event_id).digest('hex'),
    actorId,chatId,client:'phone',cardMessageId:data.context.open_message_id,value:structuredClone(data.action.value),
    text:data.action.value?.decision==='cancel'?'取消这份确认':'确认这份安排'};
  check(authorizeCardEvent(event,key,{now,checkExpiry:true}),'Card callback changed or expired');return event;
}
/** Actual official Dispatcher, but no HTTP listener or live WS connection. */
export function createFictionalSdkDispatcher({queue,actors,signingKey,now=()=>new Date(),schedule=fn=>setImmediate(fn),audit=()=>{},authorizeSource=()=>true,normalizeData=data=>data,ignoreMessage=()=>false}){
  secret(signingKey);
  const later=()=>schedule(()=>void queue.drain().catch(()=>audit({kind:'worker-pending'})));
  const dispatcher=new lark.EventDispatcher({logger:silentLogger}).register({
    'im.message.receive_v1':async data=>{
      if(ignoreMessage(data)===true)return{};data=normalizeData(data);
      const header=sdkHeader(data,'im.message.receive_v1');
      check(authorizeSource(data.sender?.sender_id?.open_id,data.message?.chat_id)===true,'SDK sender and chat are not paired');
      const event=fictionalMessageEvent({schema:'2.0',header,event:{sender:data.sender,message:data.message}},actors);
      await queue.enqueue(event);later();return {};
    },
    'card.action.trigger':async data=>{
      data=normalizeData(data);
      check(authorizeSource(data.operator?.open_id,data.context?.open_chat_id)===true,'SDK sender and chat are not paired');
      let event;try{event=normalizedCardEvent(data,actors,signingKey,new Date(now()),queue);}catch(error){if(error.code==='FORM_INPUT_INVALID')return{toast:{type:'error',content:'请填写有效日期、日记时段和正文后再保存；当前表单未提交。'}};throw error;}
      await queue.enqueue(event);later();
      return {toast:{type:'info',content:'已收到，正在核对；保存结果稍后更新。'}};
    }
  });
  return {dispatcher,fixtureOnly:true,sdkVersion:SDK_VERSION};
}
const escaped=text=>String(text).replace(/[\\`*_[\]<>]/g,char=>'\\'+char);
export function confirmationCard(descriptor,target,key,now=new Date()){
  return {schema:'2.0',config:{update_multi:true},header:{template:'blue',title:{tag:'plain_text',content:descriptor.title}},
    body:{elements:[{tag:'markdown',content:escaped(descriptor.content)},
      {tag:'column_set',columns:['confirm','cancel'].map(decision=>({tag:'column',width:'weighted',weight:1,
        elements:[{tag:'button',type:decision==='confirm'?'primary':'default',text:{tag:'plain_text',content:decision==='confirm'?'确认':'取消'},
          behaviors:[{type:'callback',value:signCardValue(descriptor,decision,target,key,now)}]}]}))}]}};
}

/** Standalone v2 buttons bind a canonical ID/revision, never a generated title. */
export function reminderCard(notification,key){
 const tasks=reminderTasks(notification).filter(task=>/^[a-f0-9]{64}$/.test(task.coreRecordRevision??''));
 const buttons=tasks.flatMap((task,index)=>['complete-task','open-reschedule'].map(decision=>({tag:'button',type:decision==='complete-task'&&index===0?'primary':'default',text:{tag:'plain_text',content:(decision==='complete-task'?'完成 ':'改期 ')+(index+1)+'：'+Array.from(task.title).slice(0,88).join('')+(Array.from(task.title).length>88?'…':'')},behaviors:[{type:'callback',value:signReminderValue(notification,task,key,decision)}]})));
 buttons.push({tag:'button',type:'default',text:{tag:'plain_text',content:'写日记'},behaviors:[{type:'callback',value:signReminderValue(notification,null,key,'open-journal')}]});
 return{schema:'2.0',header:{template:'blue',title:{tag:'plain_text',content:notification.kind==='morning'?'LifeOps 晨报':'LifeOps 晚间检查'}},body:{elements:[{tag:'markdown',content:escaped(notification.text)},...buttons]}};
}
