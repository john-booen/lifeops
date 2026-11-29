import * as lark from '@larksuiteoapi/node-sdk';
import{configuredAppConfiguration,configuredAppSecret}from'./app-settings.mjs';import{configuredIdentity,platformMessageId}from'./app-identity.mjs';import{appLogger}from'./app-transport.mjs';
import{configuredDeliveryPlan,deliveryNeedsReview}from'./delivery-plan.mjs';import{reconcileOriginalCard}from'./delivery-reconcile.mjs';import{validateDeliveryProgress}from'../feishu-fictional/delivery-progress.mjs';
const clients=new WeakMap(),check=(v,m)=>{if(!v)throw Error(m);};
export function createConfiguredAppClient(input,secret,httpInstance){const c=configuredAppConfiguration(input),appSecret=configuredAppSecret(c,secret),cache=new lark.DefaultCache(),client=new lark.Client({appId:c.appId,appSecret,appType:lark.AppType.SelfBuild,domain:'https://open.feishu.cn',httpInstance,cache,logger:appLogger});clients.set(client,{c,cache,appSecret});return client;}
export function closeConfiguredAppClient(client){clients.get(client)?.cache.values.clear();clients.delete(client);}
export async function sendConfiguredAppReply(client,envelope,{signingKey,now=new Date(),getProgress,saveProgress}={}){
 const selected=clients.get(client);check(selected,'Only the configured self-built app client is accepted');const{c,appSecret}=selected,target=envelope.notification?.target??envelope.event,pair=c.pairs.find(row=>row.actorId===target?.actorId&&row.chatId===target?.chatId);check(pair,'Reply does not match a configured sender/chat pair');
 if(['card-action','reminder-form'].includes(envelope.event?.kind))check(platformMessageId(envelope.event.cardMessageId),'Invalid original platform card identity');
 check(typeof getProgress==='function'&&typeof saveProgress==='function','Configured app delivery requires durable fragment progress');
 let plan;try{plan=configuredDeliveryPlan(envelope,{signingKey,now,receiveId:pair.openChatId});check(!JSON.stringify(plan).includes(appSecret),'App secret cannot enter a reply');}catch{throw deliveryNeedsReview();}const identity=configuredIdentity(c);let progress=getProgress();
 if(progress){validateDeliveryProgress(progress,envelope.id);check(progress.platformIdentitySha256===identity&&progress.planSha256===plan.planSha256,'Retained delivery plan changed');}
 else{progress={version:1,platformIdentitySha256:identity,envelopeId:envelope.id,planSha256:plan.planSha256,parts:plan.parts.map(({index,method,requestSha256})=>({index,method,requestSha256}))};await saveProgress(progress);}
 for(const part of plan.parts){let saved=progress.parts[part.index];if(saved.receipt)continue;
  if(saved.firstAttemptAt===undefined){if(envelope.historyOnly)throw deliveryNeedsReview();saved.firstAttemptAt=now.toISOString();await saveProgress(progress);}
  const age=+now-Date.parse(saved.firstAttemptAt);check(age>=0,'Fragment attempt is in the future');let messageId;
  if(envelope.historyOnly||part.method==='create'&&age>=55*60*1000){if(saved.reconcileAfter&&+now<Date.parse(saved.reconcileAfter))throw deliveryNeedsReview();saved.reconcileAfter=new Date(+now+15*60000).toISOString();await saveProgress(progress);messageId=await reconcileOriginalCard(client,c,pair,part,saved.firstAttemptAt,now);}
  else{let response;try{response=await client.im.message[part.method](part.request);}catch{throw Error('Configured app delivery was not acknowledged; original outbox retained');}check(response?.code===0,'Configured app delivery was not acknowledged; original outbox retained');messageId=part.method==='patch'?part.request.path.message_id:response.data?.message_id;}
  check(platformMessageId(messageId),'Configured app delivery returned no valid message receipt');saved.receipt={index:part.index,messageId,method:part.method,requestSha256:part.requestSha256};await saveProgress(progress);
 }
 const parts=progress.parts.map(part=>part.receipt),last=parts.at(-1);return{version:2,provider:'feishu',platformIdentitySha256:identity,envelopeId:envelope.id,planSha256:plan.planSha256,parts,messageId:last.messageId,method:last.method,requestSha256:last.requestSha256};
}
