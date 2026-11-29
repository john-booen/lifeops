import * as lark from '@larksuiteoapi/node-sdk';
import {createHash} from 'node:crypto';
import {confirmationCard,reminderCard,SDK_VERSION} from './trial.mjs';
import {reminderFormCard} from '../feishu-fictional/reminder-forms.mjs';
import {historyDigest} from '../history.mjs';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';

const clients=new WeakSet(),check=(value,message)=>{if(!value)throw Error(message);};
const logger={debug(){},info(){},warn(){},error(){},trace(){}};
export function createSandboxSdkClient(httpInstance,queue){
  check(httpInstance&&typeof httpInstance.request==='function','An explicit offline HTTP fixture is required');
  check(queue instanceof FictionalFeishuQueue,'SDK dispatch requires its persistent fictional API counter');
  const fixtureHttp={request:async request=>{await queue.reserveApiCall();return httpInstance.request(request);},post:async url=>{
    check(url.startsWith('https://fictional.invalid/open-apis/auth/'),'Unexpected fixture authentication endpoint');
    return {code:0,expire:7200,app_access_token:'fictional-app-token',tenant_access_token:'fictional-tenant-token'};
  }};
  const client=new lark.Client({appId:'fictional-lifeops',appSecret:'fictional-no-credentials',appType:lark.AppType.SelfBuild,
    domain:'https://fictional.invalid',httpInstance:fixtureHttp,logger});
  clients.add(client);return client;
}
const options=()=>lark.withTenantToken('fictional-no-network-token');
export function completedCard(text){return {schema:'2.0',header:{template:'grey',title:{tag:'plain_text',content:'LifeOps 处理结果'}},body:{elements:[{tag:'markdown',content:text.replace(/[\\`*_[\]<>]/g,char=>'\\'+char)}]}};}

/** Uses the actual SDK request builders with a non-routable fixture domain.
 * A live transport and its independent delivery reconciliation remain separate. */
export function sdkReplyRequest(envelope,{signingKey,now=new Date(),receiveId,cardMessageId,renderForReconciliation=false}={}){
 const at=new Date(envelope.firstAttemptAt);check(Number.isFinite(+at)&&at<=now,'First delivery attempt must already be durable');
 if(envelope.event?.kind==='card-action'||envelope.event?.kind==='reminder-form'){
  const messageId=cardMessageId??envelope.event.cardMessageId,pending=envelope.result.confirmations??[];
  const updated=pending.length===1?confirmationCard(pending[0],{actorId:envelope.event.actorId,chatId:envelope.event.chatId,client:'phone'},signingKey,at):completedCard(envelope.result.text);
  if(pending.length===1)updated.body.elements.unshift(completedCard(envelope.result.text).body.elements[0]);
  return{kind:'updated',messageId,method:'patch',request:{path:{message_id:messageId},data:{content:JSON.stringify(updated)}}};
 }
 check(renderForReconciliation||+now-+at<55*60*1000,'Delivery needs reconciliation after the provider deduplication window; original outbox retained');
 const target=envelope.notification?.target??envelope.event;check(target&&typeof target.chatId==='string','The source recipient is missing');
 const confirmations=envelope.result?.confirmations??[],cards=confirmations.map(row=>confirmationCard(row,{...target,client:'phone'},signingKey,at));
 const reminder=envelope.notification&&signingKey&&['morning','evening'].includes(envelope.notification.kind)?reminderCard(envelope.notification,signingKey):undefined;
 const form=envelope.result?.form?reminderFormCard(envelope.result.form,signingKey):undefined;
 const card=form??reminder??(cards.length===1?cards[0]:cards.length?{schema:'2.0',header:{template:'blue',title:{tag:'plain_text',content:'请核对以下安排'}},body:{elements:cards.flatMap(row=>row.body.elements)}}:undefined),text=envelope.notification?.text??envelope.result?.text;
 check(typeof text==='string','The source reply is missing');const uuid='lifeops-'+createHash('sha256').update(envelope.id).digest('hex').slice(0,40);
 return{kind:'created',uuid,method:'create',request:{params:{receive_id_type:'chat_id'},data:{receive_id:receiveId??target.chatId,msg_type:card?'interactive':'text',content:JSON.stringify(card??{text}),uuid}}};
}
export async function sendSandboxSdkReply(client,envelope,{signingKey,now=new Date()}={}){
 check(clients.has(client),'Only the no-network SDK client is accepted');
 try{
  if(envelope.event?.kind==='card-action'||envelope.event?.kind==='reminder-form')check(typeof envelope.event.cardMessageId==='string'&&envelope.event.cardMessageId.startsWith('fictional-'),'Only a fictional card can be updated');
  else check((envelope.notification?.target??envelope.event)?.chatId?.startsWith('fictional-'),'Only a fictional recipient is accepted');
  const built=sdkReplyRequest(envelope,{signingKey,now}),response=await client.im.message[built.method](built.request,options());check(response?.code===0,'SDK message not acknowledged');
  const messageId=built.method==='patch'?built.messageId:response.data?.message_id;check(typeof messageId==='string','Message delivery not acknowledged');
  return{fixtureOnly:true,sdkVersion:SDK_VERSION,kind:built.kind,messageId,...(built.uuid?{uuid:built.uuid}:{}),requestSha256:historyDigest(built.request)};
 }catch(error){if(error.message?.startsWith('Delivery needs reconciliation'))throw error;throw Error('SDK delivery was not acknowledged; original outbox retained');}
}
