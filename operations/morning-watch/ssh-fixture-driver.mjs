import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,writeFile,readFile,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {startFictionalServer} from '../../shared/service/server.mjs';
import {startConfiguredFeishuRuntime} from '../../shared/service/feishu-sdk/app-runtime.mjs';
import {startLoopbackSdkFixture} from '../../shared/service/feishu-sdk/loopback-fixture.mjs';
import {configuredIdentity} from '../../shared/service/feishu-sdk/app-identity.mjs';
assert(process.argv[2]==='--fictional'&&process.getuid()===10001);
const root='/data/Server',now=()=>new Date('2026-11-28T07:30:00+08:00');let models=0,enabled=false;
const service=await startFictionalServer({folder:join(root,'Core'),accessMode:'fixture-open',morningNow:now,morningIntervalMs:0,coreRuntime:{bundleDirectory:'/app/Runtime/core',fixtureResponses:()=>{models++;throw Error('No model may run for this fixture');}}});
await service.store.submit({id:'fictional-ssh-original',client:'phone',type:'capture',content:'虚构SSH私有原话：FICTIONAL_BODY_MUST_STAY_ON_SERVER'});
const wire=await startLoopbackSdkFixture({configuredApp:true}),config={fixtureOnly:true,enabled:true,transport:'loopback',origin:wire.origin,externalProcessingAccepted:false,appId:'cli_4444444444444444',tenantKey:'fictional_ssh_watch_tenant',pairs:[{actorId:'fictional-ssh-owner',chatId:'fictional-ssh-chat',client:'phone',openId:'ou_fictional_ssh_owner',openChatId:'oc_fictional_ssh_chat'}],monthlyApiBudget:10000};
const runtime=await startConfiguredFeishuRuntime(service,config,{appSecret:'fictional-ssh-watch-app-secret',signingKey:randomBytes(32),now,pollMs:0});
async function inventory(){const rows=[];async function walk(p,prefix=''){for(const n of(await readdir(p)).sort()){const path=join(p,n),s=await stat(path);if(s.isDirectory())await walk(path,prefix+n+'/');else rows.push({path:prefix+n,sha256:createHash('sha256').update(await readFile(path)).digest('hex'),mtime:s.mtimeMs});}}await walk(root);return rows;}
const control=createServer(async(req,res)=>{try{let raw='';for await(const b of req){raw+=b;assert(raw.length<16000);}const c=JSON.parse(raw||'{}');if(c.kind==='queue'){assert(!enabled);enabled=true;await service.store.submit({id:'fictional-ssh-enable',client:'mac-a',type:'configureMorning',enabled:true,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00',expectedVersion:0});wire.failCreates=1;await assert.rejects(runtime.tick());}else if(c.kind==='deliver')await runtime.tick();else assert(c.kind==='snapshot');const row=runtime.queue.inspect().notifications.find(r=>r.kind==='morning');res.end(JSON.stringify({fixtureOnly:true,models,source:await inventory(),phase:row?.status??'not-queued',platformMessages:wire.messages.size,uid:process.getuid(),platformIdentitySha256:configuredIdentity(config),serviceSpace:service.store.lineage.spaceId}));}catch{res.statusCode=500;res.end(JSON.stringify({fixtureOnly:true,error:'fixture control failed'}));}});await new Promise(r=>control.listen(18080,'127.0.0.1',r));
await writeFile('/data/READY.json',JSON.stringify({fixtureOnly:true,uid:process.getuid(),serviceSpace:service.store.lineage.spaceId,platformIdentitySha256:configuredIdentity(config)}),{mode:0o600});
let closing=false;const close=async()=>{if(closing)return;closing=true;control.closeAllConnections();await new Promise(r=>control.close(r));await runtime.close();await service.close();await wire.close();};process.once('SIGTERM',close);process.once('SIGINT',close);
