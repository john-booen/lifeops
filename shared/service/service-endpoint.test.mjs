import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,stat,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:https';
import {randomUUID} from 'node:crypto';
import {fictionalServiceOrigin,fictionalListenHost} from './obsidian-lab/service-endpoint.mjs';
import {startFictionalServer} from './server.mjs';
import {prepareFictionalLab} from './obsidian-lab/prepare-lab.mjs';
import {createTlsFixture} from './helpers/tls-fixture.mjs';
import {loadFictionalTlsSettings} from './secure-transport.mjs';

async function fixture(t) {
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-fictional-endpoint-')));
  const material=await createTlsFixture(root,{dns:'lifeops.test'}),services=[];
  t.after(async()=>{for(const service of services)await service.close();await rm(root,{recursive:true,force:true});});
  return {root,material,services};
}
function call(service,path,{ca,token,method='GET',body,headers={},servername='lifeops.test'}={}) {
  return new Promise((resolve,reject)=>{
    const req=request(service.listenOrigin+path,{ca,servername,rejectUnauthorized:true,method,headers:{Host:new URL(service.origin).host,...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers}},response=>{
      let text='';response.setEncoding('utf8');response.on('data',chunk=>text+=chunk);response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,text}));response.on('error',reject);
    });req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('fixture timeout')));req.end(body?JSON.stringify(body):undefined);
  });
}
test('explicit experiment origins require canonical HTTPS outside the existing loopback mode',()=>{
  for(const origin of ['http://127.0.0.1:61999','https://127.0.0.1:61999','https://192.168.1.5:61999','https://10.0.0.2','https://172.16.0.2','https://lifeops.test','https://demo.lifeops.invalid:61999'])assert.equal(fictionalServiceOrigin(origin).origin,origin);
  for(const origin of ['http://192.168.1.5','http://lifeops.test','https://example.com','https://8.8.8.8','https://0.0.0.0','https://localhost','https://lifeops.test/','https://lifeops.test/path','https://lifeops.test?x=1','https://user:pass@lifeops.test','https://lifeops.test#x','https://LIFEOPS.test','https://lifeops.test:443','https://lifeops.test.evil.com','https://-bad.test','https://192.168.999.2','https://172.32.0.1'])assert.throws(()=>fictionalServiceOrigin(origin),/全虚构服务/);
  for(const host of ['127.0.0.1','10.0.0.2','172.31.255.254','192.168.1.5'])assert.equal(fictionalListenHost(host),host);
  for(const host of ['0.0.0.0','::','8.8.8.8','localhost','192.168.1.999','172.32.0.1'])assert.throws(()=>fictionalListenHost(host),/回环地址/);
});
test('named TLS origin enforces its real certificate, Host, Origin and current device identity',async t=>{
  const s=await fixture(t),tls=await loadFictionalTlsSettings(s.material.settings,'lifeops.test');
  const service=await startFictionalServer({...core.options(),folder:join(s.root,'service'),tls,serviceOrigin:'https://lifeops.test'});s.services.push(service);
  assert.equal(service.origin,'https://lifeops.test');assert(service.listenOrigin.startsWith('https://127.0.0.1:'));
  const ca=tls.cert,owner=await service.access.createOwner({client:'mac-a',label:'虚构固定入口'});
  assert.equal((await call(service,'/api/state',{ca})).status,401);
  assert.equal((await call(service,'/api/state',{ca,token:owner.token,headers:{Host:'evil.test'}})).status,403);
  assert.equal((await call(service,'/api/state',{ca,token:owner.token,headers:{Origin:'https://evil.test','X-Forwarded-Host':'lifeops.test'}})).status,403);
  await assert.rejects(call(service,'/api/state',{ca,token:owner.token,servername:'evil.test'}),error=>error.code==='ERR_TLS_CERT_ALTNAME_INVALID');
  const grant=await service.access.invite(service.access.authenticate(owner.token),{client:'phone',label:'虚构手机'});
  const joined=await call(service,'/api/access/enroll',{ca,method:'POST',headers:{Origin:service.origin},body:{code:grant.code,nonce:randomUUID(),client:'phone'}});assert.equal(joined.status,200);
  const cookie=joined.headers['set-cookie'][0];assert(cookie.includes('Secure')&&cookie.includes('HttpOnly')&&!cookie.includes('Domain='));
  const before=JSON.parse((await call(service,'/api/state',{ca,token:owner.token})).text);
  const command={id:'named-origin-capture',client:'phone',type:'capture',content:'虚构固定入口灵感'};
  const headers={Origin:service.origin,Cookie:cookie.split(';')[0],'X-LifeOps-Client':'phone','X-LifeOps-Space':before.serviceSpace,'X-LifeOps-Realm':before.serviceRealm};
  const saved=await call(service,'/api/commands',{ca,method:'POST',headers,body:command}),replayed=await call(service,'/api/commands',{ca,method:'POST',headers,body:command});
  assert.equal(saved.status,200);assert.equal(replayed.status,200);assert.equal(JSON.parse(replayed.text).receipt.replayed,true);
  const after=JSON.parse((await call(service,'/api/state',{ca,token:owner.token})).text);assert.equal(after.captures.length,1);assert.equal(after.captures[0].content,command.content);
  const backup=await call(service,'/api/backup',{ca,token:owner.token});assert(!backup.text.includes(owner.token)&&!backup.text.includes(tls.key));
});
test('invalid fixed/private configuration refuses before creating any business data',async t=>{
  const s=await fixture(t),folder=join(s.root,'untouched');
  for(const options of [{serviceOrigin:'https://lifeops.test'},{tls:s.material.tls,serviceOrigin:'http://127.0.0.1:61999'},{tls:s.material.tls,serviceOrigin:'https://example.com'},{tls:s.material.tls,serviceOrigin:'https://other.test'},{host:'192.168.1.5'},{host:'192.168.1.5',tls:s.material.tls,serviceOrigin:'https://lifeops.test',accessMode:'fixture-open'}])await assert.rejects(startFictionalServer({...core.options(),folder,...options}),/全虚构服务|必须启用|证书或私钥无效/);
  await assert.rejects(stat(folder),error=>error.code==='ENOENT');
});
test('the packaged Mac entry retains an explicit encrypted experiment origin and the same validator',async t=>{
  const s=await fixture(t),folder=join(s.root,'mac-b'),origin='https://192.168.1.5:61999';await prepareFictionalLab({folder,origin,client:'mac-b'});
  const plugin=join(folder,'.obsidian/plugins/lifeops-shared-fictional-lab'),settings=JSON.parse(await readFile(join(plugin,'data.json')));assert.equal(settings.origin,origin);assert.equal(settings.requireHttps,true);
  assert.equal(await readFile(join(plugin,'service-endpoint.mjs'),'utf8'),await readFile(new URL('./obsidian-lab/service-endpoint.mjs',import.meta.url),'utf8'));
});
