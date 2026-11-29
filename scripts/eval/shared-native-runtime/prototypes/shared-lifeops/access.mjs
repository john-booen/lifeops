import {CORE_MARKER,CORE_AUTH_MARKER,CORE_MARKERS} from './core-markers.mjs';
import {readFile,open,rename,realpath,lstat,unlink} from 'node:fs/promises';import {join,resolve} from 'node:path';import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
const clients=new Set(['mac-a','mac-b','phone']),DAY=86400000,secret=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/u.test(value),sha=value=>createHash('sha256').update(value).digest('hex');
const publicDevice=row=>({id:row.id,client:row.client,label:row.label,role:row.role,createdAt:row.createdAt,expiresAt:row.expiresAt,revokedAt:row.revokedAt??null});
export class AccessError extends Error{constructor(message,status=401){super(message);this.status=status;}}
function check(value,message,status){if(!value)throw new AccessError(message,status);}
async function regular(path){const stat=await lstat(path);check(stat.isFile()&&!stat.isSymbolicLink()&&await realpath(path)===path,'接入资料路径无效',500);return readFile(path,'utf8');}
async function directorySync(path){const file=await open(path,'r');try{await file.sync();}finally{await file.close();}}
async function atomic(path,body,folder){const temp=path+'.'+randomUUID();let file;try{file=await open(temp,'wx',0o600);await file.writeFile(body);await file.sync();await file.close();file=null;await rename(temp,path);await directorySync(folder);}finally{if(file)await file.close();await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}}

/** Credentials never enter the business export. Caller holds the service's single-writer lock. */
export class FictionalAccess {
 #state;#tail=Promise.resolve();#closed=false;#listeners=new Set();
 constructor(folder,state,now){this.folder=folder;this.#state=state;this.now=now;}
 static async open(folder,{now=Date.now}={}){
  folder=resolve(folder);check(await realpath(folder)===folder,'接入目录不能是符号链接',500);const marker=await regular(join(folder,'FICTIONAL_ONLY'));check(CORE_MARKERS.includes(marker),'接入只允许全虚构服务',500);
  let state;try{state=JSON.parse(await regular(join(folder,'ACCESS.json')));}catch(error){if(error.code!=='ENOENT')throw error;}
  state??={format:1,fixtureOnly:true,realmId:randomUUID(),devices:[],grants:[],audit:[]};check(state.format===1&&state.fixtureOnly===true&&typeof state.realmId==='string'&&/^[a-f0-9-]{36}$/u.test(state.realmId)&&Array.isArray(state.devices)&&Array.isArray(state.grants)&&Array.isArray(state.audit),'接入资料格式无效',500);
  const ids=new Set(),hashes=new Set();for(const row of state.devices){check(typeof row.id==='string'&&!ids.has(row.id)&&clients.has(row.client)&&['owner','device'].includes(row.role)&&typeof row.label==='string'&&/^[a-f0-9]{64}$/u.test(row.credentialHash)&&!hashes.has(row.credentialHash)&&Number.isSafeInteger(row.createdAt)&&row.expiresAt>row.createdAt&&(row.revokedAt===undefined||Number.isSafeInteger(row.revokedAt)),'设备接入资料无效',500);ids.add(row.id);hashes.add(row.credentialHash);}
  for(const row of state.grants)check(typeof row.id==='string'&&clients.has(row.client)&&['owner','device'].includes(row.role)&&/^[a-f0-9]{64}$/u.test(row.codeHash)&&Number.isSafeInteger(row.createdAt)&&row.expiresAt>row.createdAt&&(!row.deviceId||ids.has(row.deviceId)),'一次性接入资料无效',500);
  const result=new FictionalAccess(folder,state,now);await result.#persist(state);const nextMarker=marker===CORE_MARKER?CORE_AUTH_MARKER:marker;if(marker!==nextMarker)await atomic(join(folder,'FICTIONAL_ONLY'),nextMarker,folder);return result;
 }
 #serial(task){if(this.#closed)return Promise.reject(new AccessError('接入服务已关闭',503));const run=this.#tail.then(task);this.#tail=run.catch(()=>{});return run;}
 async #persist(next){await atomic(join(this.folder,'ACCESS.json'),JSON.stringify(next,null,2)+'\n',this.folder);this.#state=next;}
 #validateSpec(spec){check(spec&&clients.has(spec.client)&&typeof spec.label==='string'&&spec.label.trim().length>0&&spec.label.length<=80,'入口和设备名称无效',400);return {client:spec.client,label:spec.label.trim()};}
 get realmId(){return this.#state.realmId;}
 /** Local scheduler read only; never exposed through a client HTTP route. */
 expiringSnapshot(){return this.#serial(()=>{const at=this.now();return{realmId:this.#state.realmId,devices:this.#state.devices.filter(row=>row.revokedAt===undefined&&row.expiresAt>at&&row.expiresAt-at<=3*DAY).map(publicDevice)};});}
 #active(actor){const row=this.#state.devices.find(row=>row.id===actor?.deviceId&&row.credentialHash===actor?.credentialHash);check(row&&row.revokedAt===undefined&&row.expiresAt>this.now(),'此入口未接入、已撤销或已到期');return row;}
 authenticate(token,client){check(secret(token),'请先接入此设备');const hash=sha(token),row=this.#state.devices.find(row=>row.credentialHash===hash);const actor={deviceId:row?.id,credentialHash:hash};const active=this.#active(actor);check(!client||client===active.client,'此凭证不属于所选入口',403);return actor;}
 isActive(actor){try{this.#active(actor);return !this.#closed;}catch{return false;}}
 withSession(actor,task){return this.#serial(()=>task(publicDevice(this.#active(actor))));}
 subscribeRevocations(listener){this.#listeners.add(listener);return()=>this.#listeners.delete(listener);}
 createOwner(spec){return this.#serial(async()=>{const value=this.#validateSpec(spec),token=randomBytes(32).toString('base64url'),at=this.now(),device={id:randomUUID(),...value,role:'owner',credentialHash:sha(token),createdAt:at,expiresAt:at+30*DAY},next=structuredClone(this.#state);next.devices.push(device);next.audit.push({type:'owner-created',deviceId:device.id,at});await this.#persist(next);return {device:publicDevice(device),token};});}
 #grant(spec,role,next){const value=this.#validateSpec(spec),code=randomBytes(32).toString('base64url'),at=this.now(),row={id:randomUUID(),...value,role,codeHash:sha(code),createdAt:at,expiresAt:at+10*60000};next.grants.push(row);next.audit.push({type:'invite-created',grantId:row.id,client:row.client,at});return {id:row.id,client:row.client,label:row.label,expiresAt:row.expiresAt,code};}
 createLocalOwnerGrant(spec){return this.#serial(async()=>{const next=structuredClone(this.#state),grant=this.#grant(spec,'owner',next);await this.#persist(next);return grant;});}
 invite(actor,spec){return this.#serial(async()=>{check(this.#active(actor).role==='owner','只有设备管理入口可添加设备',403);check(Object.keys(spec??{}).every(key=>['client','label'].includes(key)),'接入参数包含不支持的字段',400);const next=structuredClone(this.#state),grant=this.#grant(spec,'device',next);await this.#persist(next);return grant;});}
 enroll({code,nonce,client}){return this.#serial(async()=>{
  check(secret(code)&&typeof nonce==='string'&&/^[a-f0-9-]{36}$/u.test(nonce)&&clients.has(client),'接入码或入口无效',400);const row=this.#state.grants.find(row=>row.codeHash===sha(code));check(row&&row.client===client&&row.expiresAt>this.now(),'接入码无效、已到期或不属于此入口');
  const token=createHmac('sha256',code).update('lifeops-fictional-enroll-v1\0'+nonce).digest('base64url');
  if(row.deviceId){check(row.nonceHash===sha(nonce),'此接入码已经使用');const actor=this.authenticate(token,client);check(actor.deviceId===row.deviceId,'接入回执不匹配');return {device:publicDevice(this.#active(actor)),token,replayed:true};}
  const at=this.now(),device={id:randomUUID(),client:row.client,label:row.label,role:row.role,credentialHash:sha(token),createdAt:at,expiresAt:at+30*DAY},next=structuredClone(this.#state),grant=next.grants.find(grant=>grant.id===row.id);grant.deviceId=device.id;grant.nonceHash=sha(nonce);grant.usedAt=at;next.devices.push(device);next.audit.push({type:'device-enrolled',deviceId:device.id,grantId:row.id,at});await this.#persist(next);return {device:publicDevice(device),token,replayed:false};
 });}
 list(actor){return this.withSession(actor,device=>{check(device.role==='owner','只有设备管理入口可查看接入设备',403);return this.#state.devices.map(publicDevice);});}
 revoke(actor,id,{self=false}={}){return this.#serial(async()=>{const current=this.#active(actor);check(self?id===current.id:current.role==='owner','没有撤销此入口的权限',403);const row=this.#state.devices.find(row=>row.id===id);check(row,'入口不存在',404);if(row.revokedAt!==undefined)return {device:publicDevice(row),replayed:true};const next=structuredClone(this.#state),device=next.devices.find(row=>row.id===id);device.revokedAt=this.now();next.audit.push({type:self?'device-logout':'device-revoked',deviceId:id,by:current.id,at:device.revokedAt});await this.#persist(next);for(const listener of this.#listeners)listener(id);return {device:publicDevice(device),replayed:false};});}
 logout(actor){return this.revoke(actor,actor.deviceId,{self:true});}
 renew(actor,input={}){return this.#serial(async()=>{
  check(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===0,'续期只能作用于当前入口',400);
  const current=this.#active(actor),at=this.now();
  if(current.expiresAt-at>7*DAY)return{device:publicDevice(current),renewed:false};
  const next=structuredClone(this.#state),device=next.devices.find(row=>row.id===current.id);device.expiresAt=at+30*DAY;
  next.audit.push({type:'device-renewed',deviceId:device.id,at,previousExpiry:current.expiresAt,expiresAt:device.expiresAt});
  await this.#persist(next);return{device:publicDevice(device),renewed:true};
 });}
 /** Local server operator only; no HTTP endpoint accepts this operation. */
 recoverLocalOwner(spec,{reason,prepareCredential}={}){return this.#serial(async()=>{
  const value=this.#validateSpec(spec);check(typeof reason==='string'&&reason.trim().length>=4&&reason.length<=200,'管理员恢复须注明原因',400);
  check(prepareCredential===undefined||typeof prepareCredential==='function','本地凭证保存步骤无效',400);
  const token=randomBytes(32).toString('base64url'),at=this.now(),next=structuredClone(this.#state),revoked=[];
  for(const row of next.devices)if(row.role==='owner'&&row.revokedAt===undefined){row.revokedAt=at;revoked.push(row.id);}
  // Unused invitations from a lost administrator cannot acquire new access.
  const revokedGrantIds=next.grants.filter(row=>!row.deviceId).map(row=>row.id);
  next.grants=next.grants.filter(row=>row.deviceId);
  const device={id:randomUUID(),...value,role:'owner',credentialHash:sha(token),createdAt:at,expiresAt:at+30*DAY};next.devices.push(device);
  next.audit.push({type:'owner-recovered',deviceId:device.id,revokedOwnerIds:revoked,revokedGrantIds,reason:reason.trim(),at});
  // Keep old access active until the local operator has saved the replacement.
  if(prepareCredential)await prepareCredential({device:publicDevice(device),token});
  await this.#persist(next);
  for(const id of revoked)for(const listener of this.#listeners)listener(id);
  return{device:publicDevice(device),token};
 });}
 async close(){this.#closed=true;await this.#tail;this.#listeners.clear();}
}
