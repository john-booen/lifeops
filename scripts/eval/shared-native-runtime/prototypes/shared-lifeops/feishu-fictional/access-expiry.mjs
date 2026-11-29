import {historyDigest} from '../history.mjs';
import {assertFictional} from './morning-push.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const keys=['id','client','label','role','createdAt','expiresAt','revokedAt'];
export function accessExpiryText(source){
 const date=value=>new Intl.DateTimeFormat('zh-CN',{timeZone:source.timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
 return '设备接入将在三天内到期（'+source.timeZone+'）：\n'+source.devices.map(row=>`${row.label}：${date(row.expiresAt)}`).join('\n')+'\n请在对应设备正常打开并使用以续期；本提醒不会自动延长或重新授权设备。';
}
export function makeAccessExpiryNotification(snapshot,target,timeZone='Asia/Shanghai'){
 const source={realmId:snapshot.realmId,timeZone,devices:structuredClone(snapshot.devices).sort((a,b)=>a.id.localeCompare(b.id))},sourceDigest=historyDigest(source);
 const row={id:'feishu-access-expiry-'+sourceDigest,kind:'access-expiry',target:structuredClone(target),source,sourceDigest,text:accessExpiryText(source),status:'outbox'};validateAccessExpiry(row);return row;
}
export function validateAccessExpiry(row){
 check(row?.kind==='access-expiry'&&['outbox','delivered'].includes(row.status)&&Object.keys(row).every(key=>['id','kind','target','source','sourceDigest','text','status','firstPushAt','deliveryReservations','deliveryReceipt','deliveryProgress'].includes(key)),'Invalid fictional access-expiry notification');
 const s=row.source;check(s&&Object.keys(s).sort().join(',')==='devices,realmId,timeZone'&&typeof s.realmId==='string'&&/^[a-f0-9-]{36}$/.test(s.realmId)&&typeof s.timeZone==='string','Invalid expiry source');new Intl.DateTimeFormat('en',{timeZone:s.timeZone});
 check(Array.isArray(s.devices)&&s.devices.length>0&&s.devices.length<=100&&new Set(s.devices.map(row=>row.id)).size===s.devices.length,'Invalid expiry device set');
 for(const d of s.devices)check(Object.keys(d).length===keys.length&&Object.keys(d).every(key=>keys.includes(key))&&typeof d.id==='string'&&/^[a-f0-9-]{36}$/.test(d.id)&&['mac-a','mac-b','phone'].includes(d.client)&&['owner','device'].includes(d.role)&&typeof d.label==='string'&&d.label.length<=80&&Number.isSafeInteger(d.createdAt)&&Number.isSafeInteger(d.expiresAt)&&Number.isFinite(+new Date(d.expiresAt))&&d.expiresAt>d.createdAt&&d.revokedAt===null,'Invalid public expiry device');
 check(row.target&&Object.keys(row.target).sort().join(',')==='actorId,chatId,client'&&row.target.client==='phone'&&[row.target.actorId,row.target.chatId].every(value=>typeof value==='string'&&value.startsWith('fictional-')&&value.length<=128),'Invalid fictional expiry recipient');
 check(row.sourceDigest===historyDigest(s)&&row.id==='feishu-access-expiry-'+row.sourceDigest&&row.text===accessExpiryText(s),'Expiry content differs from its frozen source');return row;
}
export async function accessExpiryCurrent(service,row){
 validateAccessExpiry(row);const current=await service.access?.expiringSnapshot();return !!current&&current.realmId===row.source.realmId&&row.source.devices.every(device=>current.devices.some(now=>historyDigest(now)===historyDigest(device)));
}
export async function publishFictionalAccessExpiry(service,queue,target){
 assertFictional(service);if(!service.access)return {queued:false,reason:'no-device-authentication'};
 const snapshot=await service.access.expiringSnapshot(),notifications=queue.inspect().notifications;
 snapshot.devices=snapshot.devices.filter(device=>!notifications.some(row=>row.kind==='access-expiry'&&row.source.realmId===snapshot.realmId&&(row.status==='delivered'||row.firstPushAt!==undefined)&&row.source.devices.some(prior=>prior.id===device.id&&prior.expiresAt===device.expiresAt)));
 if(!snapshot.devices.length)return{queued:false,reason:'no-unannounced-expiry'};
 const previous=notifications.find(row=>row.kind==='access-expiry'&&row.source.realmId===snapshot.realmId&&historyDigest(row.source.devices)===historyDigest([...snapshot.devices].sort((a,b)=>a.id.localeCompare(b.id)))),row=previous?{...structuredClone(previous),status:'outbox'}:makeAccessExpiryNotification(snapshot,target,service.store.snapshot().morningPolicy?.timeZone??'Asia/Shanghai');
 if(previous){check(historyDigest(previous.target)===historyDigest(target),'Same expiry notification has a different recipient');delete row.firstPushAt;delete row.deliveryReservations;delete row.deliveryReceipt;delete row.deliveryProgress;}
 const receipt=await queue.enqueueNotification(row);return{queued:true,id:row.id,replayed:receipt.replayed};
}
