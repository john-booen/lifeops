import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startFictionalServer} from './server.mjs';
import {createAccessUI} from './access-client.mjs';

const DAY=86400000,HOUR=3600000;
async function fixture(t){
  const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-access-activity-'))),start=Date.UTC(2026,10,1);let clock=start,offline=false,ready=0,denied=0;
  const service=await startFictionalServer({...core.options(),folder:join(root,'service'),accessNow:()=>clock,morningIntervalMs:0}),owner=await service.access.createOwner({client:'mac-a',label:'虚构长开窗口'}),quiet=await service.access.createOwner({client:'mac-b',label:'虚构闲置窗口'}),calls=[];
  const priorDocument=globalThis.document,priorChannel=globalThis.BroadcastChannel,nodes=new Map(),listeners=new Map();
  const document={getElementById(id){if(!nodes.has(id))nodes.set(id,{hidden:false,open:false,textContent:'',scrollIntoView(){}});return nodes.get(id);},addEventListener(type,fn){const rows=listeners.get(type)??new Set();rows.add(fn);listeners.set(type,rows);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);},async emit(type,isTrusted=true){await Promise.all([...(listeners.get(type)??[])].map(fn=>fn({type,isTrusted})));}};
  globalThis.document=document;globalThis.BroadcastChannel=undefined;
  const transport={async request(path,options={}){calls.push(path);if(offline)throw Error('虚构网络离线');return fetch(service.origin+path,{...options,headers:{...options.headers,Authorization:'Bearer '+owner.token}});}};
  const ui=await createAccessUI({transport,client:'mac-a',now:()=>clock,onReady(){ready++;},onDenied(){denied++;}});
  t.after(async()=>{ui.close();globalThis.document=priorDocument;globalThis.BroadcastChannel=priorChannel;await service.close();await rm(root,{recursive:true,force:true});});
  assert(await ui.session());
  const status=token=>fetch(service.origin+'/api/state',{headers:{Authorization:'Bearer '+token}}).then(response=>response.status);
  return {root,start,service,owner,quiet,ui,document,calls,nodes,status,get ready(){return ready;},get denied(){return denied;},get clock(){return clock;},set clock(value){clock=value;},set offline(value){offline=value;}};
}

test('one continuously open access UI renews from trusted interaction for 31 days without reloading data; idle reads and synthetic events do not renew',async t=>{
  const f=await fixture(t);
  for(let day=1;day<=31;day++){
    f.clock=f.start+day*DAY;
    await Promise.all([f.document.emit('pointerdown'),f.document.emit('keydown'),f.document.emit('keydown')]);
    assert.equal(await f.status(f.owner.token),200,'An active continuously open window must remain authorized on day '+day);
    await f.status(f.quiet.token);await f.document.emit('keydown',false);
  }
  assert.equal(f.ready,1,'Renewal must not invoke data reload or replace the input');assert.equal(f.denied,0);assert.equal(f.calls.filter(path=>path==='/api/access/renew').length,1);assert.equal(f.calls.filter(path=>path==='/api/access/session').length,32);
  assert.equal(await f.status(f.quiet.token),401);assert.equal(f.ui.device.id,f.owner.device.id);assert.equal(f.ui.device.role,'owner');
  const access=JSON.parse(await readFile(join(f.root,'service/ACCESS.json'),'utf8'));assert.equal(access.audit.filter(row=>row.type==='device-renewed').length,1);assert(!JSON.stringify(access).includes(f.owner.token));
  assert.equal((await fetch(f.service.origin+'/access-activity.mjs')).status,200,'The actual browser dependency must be served');
});

test('offline interaction is throttled, retries on later activity, and never renews a revoked device',async t=>{
  const f=await fixture(t);f.clock=f.start+24*DAY;f.offline=true;await f.document.emit('keydown');const failed=f.calls.length;
  await f.document.emit('pointerdown');assert.equal(f.calls.length,failed);assert.equal(f.ui.state,'ready');assert.equal(f.ready,1);assert.equal(f.denied,0);
  f.offline=false;f.clock+=HOUR+1;await f.document.emit('keydown');assert.equal(f.calls.filter(path=>path==='/api/access/renew').length,1);assert.equal(f.ui.device.id,f.owner.device.id);
  await f.service.access.revoke(f.service.access.authenticate(f.owner.token),f.owner.device.id,{self:true});f.clock+=HOUR+1;await f.document.emit('pointerdown');assert.equal(f.ui.state,'denied');assert.equal(f.denied,1);assert.equal(f.ui.device,null);
  const stopped=f.calls.length;f.clock+=DAY;await f.document.emit('keydown');assert.equal(f.calls.length,stopped);assert(f.nodes.get('access-status').textContent.includes('保留'));
});

test('closing the access UI removes activity listeners and never prolongs an idle session',async t=>{
  const f=await fixture(t),calls=f.calls.length;f.ui.close();f.clock=f.start+31*DAY;await f.document.emit('pointerdown');await f.document.emit('keydown');assert.equal(f.calls.length,calls);assert.equal(await f.status(f.owner.token),401);
});
