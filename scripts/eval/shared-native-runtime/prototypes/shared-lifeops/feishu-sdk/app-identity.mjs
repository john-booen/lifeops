import{createHash}from'node:crypto';import{configuredAppConfiguration}from'./app-settings.mjs';import{historyDigest}from'../history.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
export const platformMessageId=value=>typeof value==='string'&&/^om_[A-Za-z0-9_-]{1,160}$/u.test(value);
export function configuredIdentity(input){const c=configuredAppConfiguration(input);return historyDigest({transport:c.transport,...(c.origin?{origin:c.origin}:{}),appId:c.appId,tenantKey:c.tenantKey,pairs:c.pairs,...(c.pairingReceipt?{pairingReceipt:c.pairingReceipt}:{})});}
export function configuredCanonicalPairs(input){return configuredAppConfiguration(input).pairs.map(({actorId,chatId,client})=>({actorId,chatId,client}));}
export function normalizeConfiguredEvent(data,input){
 const config=configuredAppConfiguration(input),type=data?.event_type;check(data?.schema==='2.0'&&data.app_id===config.appId&&data.tenant_key===config.tenantKey&&['im.message.receive_v1','card.action.trigger'].includes(type)&&typeof data.event_id==='string'&&data.event_id.length>0&&data.event_id.length<=128,'Platform event does not match the configured app and tenant');
 const message=type==='im.message.receive_v1',openId=message?data.sender?.sender_id?.open_id:data.operator?.open_id,openChatId=message?data.message?.chat_id:data.context?.open_chat_id,pair=config.pairs.find(row=>row.openId===openId&&row.openChatId===openChatId);check(pair,'Platform sender and chat are not paired');
 const digest=value=>createHash('sha256').update(config.appId+'\n'+config.tenantKey+'\n'+value).digest('hex'),normalized={...structuredClone(data),app_id:'fictional-lifeops',tenant_key:'fictional-tenant',event_id:'feishu-event-'+digest(data.event_id)};
 if(message){check(data.sender.sender_type==='user'&&data.message.chat_type==='p2p'&&platformMessageId(data.message.message_id)&&data.message.message_type==='text','Configured personal entry currently accepts user text in its paired private chat');normalized.sender={sender_id:{open_id:pair.actorId}};normalized.message={...normalized.message,message_id:'fictional-platform-'+digest(data.message.message_id),chat_id:pair.chatId};}
 else{check(platformMessageId(data.context?.open_message_id),'Invalid platform card identity');normalized.operator={...normalized.operator,open_id:pair.actorId};normalized.context={...normalized.context,open_chat_id:pair.chatId};}
 return normalized;
}
