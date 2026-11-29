import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,realpath,readFile,writeFile,rm,mkdir,symlink} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import {request as httpRequest} from 'node:http';
import {startFictionalServer} from './server.mjs';import {canonicalCoreFixture} from './helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import {FictionalNotesFileClient} from './file-client.mjs';import {LAB_MARKER} from './obsidian-lab/mirror.mjs';
const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {resolve,promise};};
async function fixture(t,options={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-access-'))),folder=join(root,'service'),service=await startFictionalServer({...core.options(),folder,...options}),controllers=[],cleanup=[];
 t.after(async()=>{for(const controller of controllers)controller.abort();for(const close of cleanup)await close();await service.close();await rm(root,{recursive:true,force:true});});
 assert.equal(service.store.snapshot().executionEngine.kind,'lifeops-core');
 const owner=await service.access.createOwner({client:'mac-a',label:'虚构管理Mac'});
 const call=async(path,{token,method='GET',payload,headers={}}={})=>{const response=await fetch(service.origin+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(payload!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(payload!==undefined?{body:JSON.stringify(payload)}:{})});return {status:response.status,headers:response.headers,body:await response.json()};};
 const enroll=async(client='phone')=>{const actor=service.access.authenticate(owner.token),grant=await service.access.invite(actor,{client,label:'虚构'+client}),nonce=randomUUID(),result=await service.access.enroll({code:grant.code,nonce,client});return {...result,grant,nonce};};
 return {root,folder,service,owner,call,enroll,controllers,cleanup};
}

test('active devices renew near expiry without another pairing, role change or duplicate audit after a lost response',async t=>{
 let clock=Date.UTC(2026,10,1);const s=await fixture(t,{accessNow:()=>clock}),phone=await s.enroll(),before=s.service.store.snapshot();
 clock+=24*86400000;const session=await s.call('/api/access/session',{token:phone.token});assert(session.body.renewalRecommended);
 const first=await s.call('/api/access/renew',{token:phone.token,method:'POST',payload:{}});assert.equal(first.status,200);assert(first.body.renewed);assert.equal(first.body.device.id,phone.device.id);assert.equal(first.body.device.role,'device');assert(first.body.device.expiresAt>phone.device.expiresAt);
 const retry=await s.call('/api/access/renew',{token:phone.token,method:'POST',payload:{}});assert.equal(retry.status,200);assert.equal(retry.body.renewed,false);assert.equal(retry.body.device.expiresAt,first.body.device.expiresAt);
 assert.equal((await s.call('/api/access/renew',{token:phone.token,method:'POST',payload:{deviceId:s.owner.device.id,role:'owner'}})).status,400);
 assert.equal((await s.call('/api/access/invite',{token:phone.token,method:'POST',payload:{client:'mac-b',label:'虚构'}})).status,403);assert.deepEqual(s.service.store.snapshot(),before);
 const access=JSON.parse(await readFile(join(s.folder,'ACCESS.json'),'utf8'));assert.equal(access.audit.filter(row=>row.type==='device-renewed').length,1);assert(!JSON.stringify(access).includes(phone.token));
 clock=first.body.device.expiresAt+1;assert.equal((await s.call('/api/access/renew',{token:phone.token,method:'POST',payload:{}})).status,401);
});

test('local owner recovery revokes old owners and invitations, keeps the realm/data and cannot be called by a remote device',async t=>{
 const s=await fixture(t),phone=await s.enroll(),oldGrant=await s.service.access.createLocalOwnerGrant({client:'mac-b',label:'虚构旧管理员码'}),oldDeviceGrant=await s.service.access.invite(s.service.access.authenticate(s.owner.token),{client:'phone',label:'虚构旧未使用接入码'});
 await s.call('/api/commands',{token:phone.token,method:'POST',payload:{id:'owner-recovery-original',client:'phone',type:'capture',content:'虚构管理员丢失也保留的灵感'}});
 const before=s.service.store.snapshot(),realm=s.service.access.realmId;
 const owner=await s.service.access.recoverLocalOwner({client:'mac-b',label:'虚构恢复管理员'},{reason:'虚构：原管理端接入丢失'});
 assert.equal(s.service.access.realmId,realm);assert.deepEqual(s.service.store.snapshot(),before);assert.equal((await s.call('/api/state',{token:s.owner.token})).status,401);
 assert.equal((await s.call('/api/state',{token:phone.token})).status,200);assert.equal((await s.call('/api/access/devices',{token:owner.token})).status,200);
 await assert.rejects(s.service.access.enroll({code:oldGrant.code,nonce:randomUUID(),client:'mac-b'}));
 await assert.rejects(s.service.access.enroll({code:oldDeviceGrant.code,nonce:randomUUID(),client:'phone'}));
 assert.equal((await s.call('/api/access/recover-owner',{token:phone.token,method:'POST',payload:{}})).status,404);
 const access=JSON.parse(await readFile(join(s.folder,'ACCESS.json'),'utf8'));assert.equal(access.audit.filter(row=>row.type==='owner-recovered').length,1);assert(!JSON.stringify(access).includes(owner.token));
});

test('a failed local credential preparation leaves original access and invitations intact',async t=>{
 const s=await fixture(t),actor=s.service.access.authenticate(s.owner.token),grant=await s.service.access.invite(actor,{client:'phone',label:'虚构恢复前未使用接入码'}),before=await readFile(join(s.folder,'ACCESS.json'));
 await assert.rejects(s.service.access.recoverLocalOwner({client:'mac-b',label:'虚构失败恢复'},{reason:'虚构测试无法保存新入口',prepareCredential:async()=>{throw Error('Fictional credential write failed');}}),/credential write failed/);
 assert((await readFile(join(s.folder,'ACCESS.json'))).equals(before));assert.equal((await s.call('/api/state',{token:s.owner.token})).status,200);
 const phone=await s.service.access.enroll({code:grant.code,nonce:randomUUID(),client:'phone'});assert.equal((await s.call('/api/state',{token:phone.token})).status,200);
});

test('browser renewal refreshes the same HttpOnly cookie without returning a credential in JSON',async t=>{
 let clock=Date.UTC(2026,10,1);const s=await fixture(t,{accessNow:()=>clock}),grant=await s.service.access.createLocalOwnerGrant({client:'phone',label:'虚构浏览器续期'});
 const enrolled=await s.call('/api/access/enroll',{method:'POST',payload:{code:grant.code,nonce:randomUUID(),client:'phone'},headers:{Origin:s.service.origin}}),cookie=enrolled.headers.get('set-cookie').split(';')[0];
 clock+=24*86400000;
 const renewed=await s.call('/api/access/renew',{method:'POST',payload:{},headers:{Cookie:cookie,Origin:s.service.origin,'X-LifeOps-Client':'phone'}});assert.equal(renewed.status,200);assert(renewed.body.renewed);assert.equal(renewed.headers.get('set-cookie').split(';')[0],cookie);assert(renewed.headers.get('set-cookie').includes('HttpOnly'));assert(renewed.headers.get('set-cookie').includes('Max-Age=2592000'));assert.equal(renewed.body.token,undefined);assert.equal(renewed.body.deviceToken,undefined);
 assert.equal((await s.call('/api/access/renew',{method:'POST',payload:{},headers:{Cookie:cookie,Origin:'https://fictional.invalid','X-LifeOps-Client':'phone'}})).status,403);
});
test('new servers protect every business read and write by default while exposing only a public shell and health flag',async t=>{
 const s=await fixture(t);for(const path of ['/api/state','/api/export','/api/notes','/api/backup','/api/events','/exports/State.json'])assert.equal((await s.call(path)).status,401);
 assert.equal((await s.call('/api/commands',{method:'POST',payload:{id:'unauth',client:'phone',type:'capture',content:'虚构'}})).status,401);assert.equal(s.service.store.snapshot().revision,0);
 const health=await s.call('/health');assert.equal(health.body.authentication,'required');assert.equal(health.body.revision,undefined);assert.equal((await fetch(s.service.origin)).status,200);
});
test('three authorized devices retain the complete capture conversation task and confirmation chain',async t=>{
 const s=await fixture(t),phone=await s.enroll('phone'),b=await s.enroll('mac-b'),send=(token,payload)=>s.call('/api/commands',{token,method:'POST',payload});
 const capture=await send(phone.token,{id:'p-capture',client:'phone',type:'capture',content:'虚构手机灵感：蓝纸索引'});assert.equal(capture.status,200);
 assert.equal((await send(b.token,{id:'b-chat',client:'mac-b',type:'chat',conversationId:capture.body.receipt.conversationId,content:'接着整理'})).status,200);
 const task=await send(b.token,{id:'b-task',client:'mac-b',type:'createTask',captureId:capture.body.receipt.captureId,title:'虚构索引',date:'2026-11-24',endDate:'2026-12-01',scheduleMode:'window'});
 const proposed=await send(phone.token,{id:'p-propose',client:'phone',type:'proposeTaskEdit',taskId:task.body.receipt.taskId,expectedVersion:1,patch:{title:'虚构蓝纸索引'}});const saved=await send(phone.token,{id:'p-confirm',client:'phone',type:'confirm',confirmationId:proposed.body.receipt.confirmationId});assert.equal(saved.body.receipt.taskVersion,2);
 const a=await s.call('/api/state',{token:s.owner.token});assert.equal(a.body.tasks[0].title,'虚构蓝纸索引');assert.equal(a.body.conversations[0].messages.filter(message=>!message.coreTaskFormEvent).length,3);await core.assertFormEvents(s.service);assert.equal(a.body.operations,undefined);
});
test('a device credential cannot impersonate another logical client or manage other device access',async t=>{
 const s=await fixture(t),phone=await s.enroll();assert.equal((await s.call('/api/commands',{token:phone.token,method:'POST',payload:{id:'spoof',client:'mac-b',type:'capture',content:'虚构'}})).status,403);
 assert.equal((await s.call('/api/state',{token:phone.token,headers:{'X-LifeOps-Client':'mac-b'}})).status,403);assert.equal((await s.call('/api/access/devices',{token:phone.token})).status,403);assert.equal((await s.call('/api/access/invite',{token:phone.token,method:'POST',payload:{client:'mac-b',label:'虚构'}})).status,403);assert.equal(s.service.store.snapshot().revision,0);
});
test('enrollment retries the same nonce once but rejects a different claimant and never extends the original session',async t=>{
 const s=await fixture(t),phone=await s.enroll(),again=await s.service.access.enroll({code:phone.grant.code,nonce:phone.nonce,client:'phone'});assert(again.replayed);assert.equal(again.device.id,phone.device.id);assert.equal(again.device.expiresAt,phone.device.expiresAt);
 await assert.rejects(s.service.access.enroll({code:phone.grant.code,nonce:randomUUID(),client:'phone'}),error=>error.status===401);assert.equal((await s.service.access.list(s.service.access.authenticate(s.owner.token))).length,2);
});
test('registry logs and business exports contain no raw device credentials enrollment codes or nonces',async t=>{
 const s=await fixture(t),phone=await s.enroll(),registry=await readFile(join(s.folder,'ACCESS.json'),'utf8');for(const value of [s.owner.token,phone.token,phone.grant.code,phone.nonce])assert(!registry.includes(value),'Raw credential must not be persisted in server registry');
 const listed=await s.call('/api/access/devices',{token:s.owner.token});const publicJson=JSON.stringify(listed.body);assert(!publicJson.includes('credentialHash'));assert(!publicJson.includes('codeHash'));assert(!publicJson.includes(phone.token));
 const backup=await s.call('/api/backup',{token:s.owner.token});assert(!backup.body.stateJson.includes('credentialHash'));assert(!backup.body.stateJson.includes('ACCESS'));assert(!backup.body.stateJson.includes(phone.token));
});
test('cookie enrollment uses an HttpOnly strict same-site cookie and never returns the session credential in JSON',async t=>{
 const s=await fixture(t),grant=await s.service.access.createLocalOwnerGrant({client:'phone',label:'虚构手机管理入口'}),result=await s.call('/api/access/enroll',{method:'POST',payload:{code:grant.code,nonce:randomUUID(),client:'phone'},headers:{Origin:s.service.origin}});assert.equal(result.status,200);assert.equal(result.body.deviceToken,undefined);assert.equal(result.body.token,undefined);
 const cookie=result.headers.get('set-cookie');assert(cookie.includes('HttpOnly')&&cookie.includes('SameSite=Strict')&&cookie.includes('Path=/'));const headers={Cookie:cookie.split(';')[0],'X-LifeOps-Client':'phone'};assert.equal((await s.call('/api/state',{headers})).status,200);
 assert.equal((await s.call('/api/commands',{method:'POST',headers,payload:{id:'cookie-without-origin',client:'phone',type:'capture',content:'虚构'}})).status,403);
 assert.equal((await s.call('/api/commands',{method:'POST',headers:{...headers,Origin:s.service.origin},payload:{id:'cookie-capture',client:'phone',type:'capture',content:'虚构'}})).status,200);
});
test('browser callers cannot use the native credential return channel even with a valid enrollment code',async t=>{
 const s=await fixture(t),grant=await s.service.access.invite(s.service.access.authenticate(s.owner.token),{client:'phone',label:'虚构手机'}),payload={code:grant.code,nonce:randomUUID(),client:'phone'};assert.equal((await s.call('/api/access/enroll-native',{method:'POST',headers:{Origin:s.service.origin},payload})).status,403);assert.equal((await s.call('/api/access/enroll',{method:'POST',headers:{Origin:s.service.origin},payload})).status,200);
});
test('revoking one device denies reads writes exports and replayed enrollment while leaving the other device active',async t=>{
 const s=await fixture(t),phone=await s.enroll(),b=await s.enroll('mac-b');assert.equal((await s.call('/api/access/revoke',{token:s.owner.token,method:'POST',payload:{deviceId:phone.device.id}})).status,200);
 for(const path of ['/api/state','/api/export','/api/notes','/api/backup','/exports/State.json'])assert.equal((await s.call(path,{token:phone.token})).status,401);
 assert.equal((await s.call('/api/commands',{token:phone.token,method:'POST',payload:{id:'revoked-write',client:'phone',type:'capture',content:'虚构'}})).status,401);await assert.rejects(s.service.access.enroll({code:phone.grant.code,nonce:phone.nonce,client:'phone'}),error=>error.status===401);assert.equal((await s.call('/api/state',{token:b.token})).status,200);assert.equal(s.service.store.snapshot().revision,0);
});
test('revocation closes an existing event stream before another business version can be sent',async t=>{
 const s=await fixture(t),phone=await s.enroll(),controller=new AbortController();s.controllers.push(controller);const response=await fetch(s.service.origin+'/api/events?client=phone',{headers:{Authorization:'Bearer '+phone.token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])}),reader=response.body.getReader(),decoder=new TextDecoder();assert(decoder.decode((await reader.read()).value).includes('"revision":0'));
 await s.service.access.revoke(s.service.access.authenticate(s.owner.token),phone.device.id);const ending=decoder.decode((await reader.read()).value);assert(ending.includes('access-revoked'));assert(!ending.includes('revision'));assert((await reader.read()).done);
});
test('revocation is serialized with commits so a previously checked but later queued command cannot slip through',async t=>{
 const s=await fixture(t),phone=await s.enroll(),actor=s.service.access.authenticate(phone.token),owner=s.service.access.authenticate(s.owner.token),entered=gate(),release=gate();let first;
 try{first=s.service.access.withSession(actor,async()=>{entered.resolve();await release.promise;return s.service.store.submit({id:'before-revoke',client:'phone',type:'capture',content:'虚构先提交'});});await entered.promise;const revoked=s.service.access.revoke(owner,phone.device.id),late=s.service.access.withSession(actor,()=>s.service.store.submit({id:'after-revoke',client:'phone',type:'capture',content:'虚构应拒绝'}));release.resolve();await first;await revoked;await assert.rejects(late,error=>error.status===401);assert.equal(s.service.store.snapshot().captures.length,1);}finally{release.resolve();}
});
test('a slow request body that finishes after revocation is rechecked at the actual commit boundary',async t=>{
 const s=await fixture(t),phone=await s.enroll(),payload=JSON.stringify({id:'slow-body',client:'phone',type:'capture',content:'虚构应拒绝'});let request;
 const finished=new Promise((resolve,reject)=>{request=httpRequest(s.service.origin+'/api/commands',{method:'POST',headers:{Authorization:'Bearer '+phone.token,'Content-Type':'application/json'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});request.on('error',reject);request.write(payload.slice(0,20));});
 await s.service.access.revoke(s.service.access.authenticate(s.owner.token),phone.device.id);request.end(payload.slice(20));assert.equal(await finished,401);assert.equal(s.service.store.snapshot().revision,0);
});
test('service restart preserves a revocation and refuses opening the protected directory in open-fixture mode',async t=>{
 const s=await fixture(t),phone=await s.enroll();await s.service.access.revoke(s.service.access.authenticate(s.owner.token),phone.device.id);await s.service.close();await assert.rejects(startFictionalServer({...core.options(),folder:s.folder,accessMode:'fixture-open'}),error=>error.status===403);const restarted=await startFictionalServer({...core.options(),folder:s.folder});try{const response=await fetch(restarted.origin+'/api/state',{headers:{Authorization:'Bearer '+phone.token}});assert.equal(response.status,401);assert.equal((await fetch(restarted.origin+'/api/state',{headers:{Authorization:'Bearer '+s.owner.token}})).status,200);}finally{await restarted.close();}
});
test('expiry rejects credentials and invitations without extending their deadlines',async t=>{
 let now=Date.now();const s=await fixture(t,{accessNow:()=>now}),phone=await s.enroll(),owner=s.service.access.authenticate(s.owner.token),grant=await s.service.access.invite(owner,{client:'mac-b',label:'虚构过期码'});now+=11*60000;await assert.rejects(s.service.access.enroll({code:grant.code,nonce:randomUUID(),client:'mac-b'}),error=>error.status===401);now+=31*86400000;assert.equal((await s.call('/api/state',{token:phone.token})).status,401);
});
test('business backup restore requires fresh device authorization and cannot revive a revoked credential',async t=>{
 const s=await fixture(t),phone=await s.enroll();await s.call('/api/commands',{token:phone.token,method:'POST',payload:{id:'capture',client:'phone',type:'capture',content:'虚构应恢复原话'}});await s.service.access.revoke(s.service.access.authenticate(s.owner.token),phone.device.id);const backup=await core.backup(s.service.store),folder=join(s.root,'restored');await core.restore(folder,backup);const restored=await startFictionalServer({...core.options(),folder});try{assert.equal((await fetch(restored.origin+'/api/state',{headers:{Authorization:'Bearer '+phone.token}})).status,401);const owner=await restored.access.createOwner({client:'mac-b',label:'虚构恢复管理端'});const response=await fetch(restored.origin+'/api/state',{headers:{Authorization:'Bearer '+owner.token}});assert.equal(response.status,200);assert.equal((await response.json()).captures[0].content,'虚构应恢复原话');}finally{await restored.close();}
});
test('an access registry symlink is refused without reading or changing its external target',async t=>{
 const s=await fixture(t);await s.service.close();const file=join(s.folder,'ACCESS.json'),outside=join(s.root,'keep.json'),original=await readFile(file);await rm(file);await import('node:fs/promises').then(fs=>fs.writeFile(outside,original));await symlink(outside,file);await assert.rejects(startFictionalServer({...core.options(),folder:s.folder}),/接入资料路径无效/);assert((await readFile(outside)).equals(original));
});
test('a file client preserves its pending original when a restored service has fresh valid credentials but a different realm',async t=>{
 const s=await fixture(t),vault=join(s.root,'lab');await mkdir(vault);await writeFile(join(vault,'FICTIONAL_LAB_ONLY'),LAB_MARKER);
 let current=s.service,token=s.owner.token,offline=false;
 const request=async(path,command)=>{if(offline)throw Error('fictional offline');const response=await fetch(current.origin+path,{headers:{Authorization:'Bearer '+token,'X-LifeOps-Client':'mac-a',...(command?{'Content-Type':'application/json'}:{})},...(command?{method:'POST',body:JSON.stringify(command)}:{})});assert.equal(response.status,200);return response.json();};
 const client=await FictionalNotesFileClient.open({vault,client:'mac-a',transport:{snapshot:()=>request('/api/notes'),send:command=>request('/api/commands',command)},processLocal:async(path,change)=>{const file=join(vault,'共享笔记',path),body=await readFile(file,'utf8');await writeFile(file,change(body));return true;}});s.cleanup.push(()=>client.close());
 const file=join(client.editable,'虚构原话.md');await writeFile(file,'虚构已同步原话');await client.sync();const originalRealm=client.snapshot().serviceRealm;assert.equal(originalRealm,s.service.access.realmId);
 offline=true;await writeFile(file,'  虚构恢复前未上传的新稿\n');await assert.rejects(client.sync(),/offline/);const pending=client.snapshot().pending[0],backup=await core.backup(s.service.store);await s.service.close();
 const restoredFolder=join(s.root,'restored');await core.restore(restoredFolder,backup);const restored=await startFictionalServer({...core.options(),folder:restoredFolder});s.cleanup.push(()=>restored.close());current=restored;token=(await restored.access.createOwner({client:'mac-a',label:'虚构恢复后已重新接入'})).token;offline=false;
 const before=restored.store.snapshot();assert.notEqual(restored.access.realmId,originalRealm);assert.equal((await request('/api/notes')).revision,before.revision);await assert.rejects(client.sync(),/恢复或更换/);assert.deepEqual(restored.store.snapshot(),before);assert.equal(await readFile(file,'utf8'),'  虚构恢复前未上传的新稿\n');assert.equal(client.snapshot().pending[0].command.id,pending.command.id);assert.equal(client.snapshot().serviceRealm,originalRealm);
});
test('a valid device session cannot commit a browser command scoped to another service realm or business space',async t=>{
 const s=await fixture(t),phone=await s.enroll(),state=(await s.call('/api/state',{token:phone.token})).body,command={id:'scope-preserved',client:'phone',type:'capture',content:'虚构旧队列原话'};
 for(const headers of [{'X-LifeOps-Realm':randomUUID(),'X-LifeOps-Space':state.serviceSpace},{'X-LifeOps-Realm':state.serviceRealm,'X-LifeOps-Space':randomUUID()}]){
  const result=await s.call('/api/commands',{token:phone.token,method:'POST',payload:command,headers});assert.equal(result.status,409);assert.equal(result.body.code,'SERVICE_SCOPE_CHANGED');assert.equal(s.service.store.snapshot().revision,0);
 }
 const result=await s.call('/api/commands',{token:phone.token,method:'POST',payload:command,headers:{'X-LifeOps-Realm':state.serviceRealm,'X-LifeOps-Space':state.serviceSpace}});assert.equal(result.status,200);assert.equal(result.body.receipt.operationId,command.id);assert.equal(s.service.store.snapshot().captures.length,1);
});
test('the browser recovery checkpoint includes one coherent authenticated business cache and prefix rather than a second racing read',async t=>{
 const s=await fixture(t),phone=await s.enroll();await s.call('/api/commands',{token:phone.token,method:'POST',payload:{id:'recovery-read',client:'phone',type:'capture',content:'虚构已知原话'}});
 assert.equal((await s.call('/api/recovery?revision=0')).status,401);const {body}=await s.call('/api/recovery?revision=0',{token:phone.token});assert.equal(body.revision,1);assert.equal(body.historyAt.revision,0);assert.equal(body.state.revision,body.revision);assert.equal(body.state.serviceRealm,body.serviceRealm);assert.equal(body.state.serviceSpace,body.serviceSpace);assert.deepEqual(body.state.serviceHistory,body.serviceHistory);assert.equal(body.state.operations,undefined);assert(!JSON.stringify(body).includes(phone.token));
});
