import{createHash,timingSafeEqual}from'node:crypto';
const check=(v,m)=>{if(!v)throw Error(m);};export const PAIRING_ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function pairingCommand(text){if(typeof text!=='string'||text.length>80||!text.trim().startsWith('配对 '))return null;const code=text.trim().slice(3).replace(/[- ]/g,'').toUpperCase();return code.length===12&&Array.from(code).every(c=>PAIRING_ALPHABET.includes(c))?code:null;}
export const pairingCodeDigest=code=>createHash('sha256').update(code).digest('hex');
export function validatePairingReceipt(r){check(r&&Object.keys(r).sort().join(',')==='challengeSha256,messageId,version'&&r.version===1&&/^om_[A-Za-z0-9_-]{1,160}$/.test(r.messageId??'')&&/^[a-f0-9]{64}$/.test(r.challengeSha256??''),'Invalid pairing receipt');return structuredClone(r);}
export function isConsumedPairingMessage(data,c){
 if(!c.pairingReceipt||data?.schema!=='2.0'||data.event_type!=='im.message.receive_v1'||data.app_id!==c.appId||data.tenant_key!==c.tenantKey||data.sender?.sender_type!=='user'||data.message?.chat_type!=='p2p'||data.message.message_type!=='text'||!c.pairs.some(p=>p.openId===data.sender.sender_id?.open_id&&p.openChatId===data.message.chat_id))return false;
 if(data.message.message_id===c.pairingReceipt.messageId)return true;
 if(typeof data.message.content!=='string'||data.message.content.length>1024)return false;try{const code=pairingCommand(JSON.parse(data.message.content).text);return !!code&&timingSafeEqual(Buffer.from(pairingCodeDigest(code),'hex'),Buffer.from(c.pairingReceipt.challengeSha256,'hex'));}catch{return false;}
}
