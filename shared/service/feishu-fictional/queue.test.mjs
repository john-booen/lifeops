import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,realpath,readFile,rm} from 'node:fs/promises';import{join}from'node:path';import{tmpdir}from'node:os';import{randomBytes}from'node:crypto';
import{FictionalFeishuQueue,fictionalMessageEvent}from'./queue.mjs';import{startFictionalIngress}from'./ingress.mjs';

export const actors={'fictional-owner':{client:'phone'}};
export const event=(id='first',text='虚构手机灵感')=>({schema:'2.0',header:{event_type:'im.message.receive_v1',event_id:id,app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:'fictional-owner'}},message:{message_id:'fictional-message-'+id,chat_id:'fictional-chat',message_type:'text',content:JSON.stringify({text})}}});
async function fixture(t,transports={}){
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-feishu-queue-'))),folder=join(root,'queue'),delivered=[];let queue=await FictionalFeishuQueue.open({folder,create:true,fixtureOnly:true,execute:async e=>({conversationId:'fictional-thread',text:e.text}),push:async m=>delivered.push(m),...transports}),ingress;
 t.after(async()=>{await ingress?.close();await queue.close();await rm(root,{recursive:true,force:true});});
 return{root,folder,delivered,get queue(){return queue;},async reopen(options){await queue.close();queue=await FictionalFeishuQueue.open({folder,fixtureOnly:true,...options});},async listen(){const token=randomBytes(32).toString('base64url');ingress=await startFictionalIngress({queue,actors,fixtureToken:token});return async(body,secret=token)=>fetch(ingress.origin+'/fictional-events',{method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify(body)});}};
}
test('the HTTP ACK follows durable enqueue and returns before a held executor completes',async t=>{
 let release;const gate=new Promise(r=>release=r);const f=await fixture(t,{execute:async e=>{await gate;return{conversationId:'fictional-thread',text:e.text};}}),send=await f.listen(),at=performance.now();
 try{const response=await send(event());assert.equal(response.status,200);assert(performance.now()-at<3000);const disk=JSON.parse(await readFile(join(f.folder,'Queue.json'),'utf8'));assert.equal(disk.events.length,1);assert.equal(disk.events[0].event.text,'虚构手机灵感');assert.equal(f.delivered.length,0);}finally{release();}
 await f.queue.drain();assert.equal(f.delivered.length,1);
});
test('event redelivery is one effect and conflicting content cannot overwrite the queued original',async t=>{
 let executed=0;const f=await fixture(t,{execute:async e=>{executed++;return{conversationId:'fictional-thread',text:e.text};}}),send=await f.listen();
 assert.equal((await send(event())).status,200);await f.queue.drain();assert.equal((await send(event())).status,200);assert.equal((await send(event('first','虚构冲突原话'))).status,409);await f.queue.drain();
 const anotherEnvelope=event('another-envelope');anotherEnvelope.event.message.message_id=event().event.message.message_id;assert.equal((await send(anotherEnvelope)).status,200);await f.queue.drain();
 const changedEnvelope=event('changed-envelope','虚构同消息编号篡改原话');changedEnvelope.event.message.message_id=event().event.message.message_id;assert.equal((await send(changedEnvelope)).status,409);
 assert.equal(executed,1);assert.equal(f.delivered.length,1);assert.equal(f.queue.inspect().events[0].event.text,'虚构手机灵感');
});
test('restart retains an acknowledged pending event without losing the original',async t=>{
 const f=await fixture(t);await f.queue.enqueue(fictionalMessageEvent(event(),actors));let executed=0,pushed=0;
 await f.reopen({execute:async e=>{executed++;return{conversationId:'fictional-thread',text:e.text};},push:async()=>{pushed++;}});await f.queue.drain();assert.equal(executed,1);assert.equal(pushed,1);assert.equal(f.queue.inspect().events[0].status,'delivered');
});
test('lost outbound acknowledgement retries only the same reply, not the business execution',async t=>{
 let executed=0;const seen=new Set();const f=await fixture(t,{execute:async e=>{executed++;return{conversationId:'fictional-thread',text:e.text};},push:async m=>{seen.add(m.id);throw Error('Fictional lost push acknowledgement');}});
 await f.queue.enqueue(fictionalMessageEvent(event(),actors));await assert.rejects(f.queue.drain(),/lost push/);assert.equal(f.queue.inspect().events[0].status,'outbox');
 await f.reopen({execute:async()=>{throw Error('Business must not replay');},push:async m=>{seen.add(m.id);}});await f.queue.drain();assert.equal(executed,1);assert.equal(seen.size,1);assert.equal(f.queue.inspect().events[0].status,'delivered');
});
test('unpaired senders, unauthenticated callbacks and real app identifiers are refused before enqueue',async t=>{
 const f=await fixture(t),send=await f.listen();assert.equal((await send(event(),'wrong')).status,401);
 const stranger=event();stranger.event.sender.sender_id.open_id='fictional-stranger';assert.equal((await send(stranger)).status,403);
 const actual=event();actual.header.app_id='real-app';assert.equal((await send(actual)).status,400);assert.equal(f.queue.inspect().events.length,0);
});
