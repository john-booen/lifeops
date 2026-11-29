import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lark from '@larksuiteoapi/node-sdk';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';
import {createFictionalSdkDispatcher,signCardValue} from './trial.mjs';

const actorId='fictional-ws-owner',chatId='fictional-ws-chat',logger={debug(){},info(){},warn(){},error(){},trace(){}};
const frame=(payload,{id='fictional-ws-frame',sum=1,seq=0}={})=>({headers:[{key:'message_id',value:id},{key:'sum',value:String(sum)},{key:'seq',value:String(seq)},{key:'type',value:'event'},{key:'trace_id',value:'fictional-ws-trace'}],payload});
async function fixture(t){
  const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-ws-'))),acks=[],scheduled=[];let executed=0,network=0;
  const queue=await FictionalFeishuQueue.open({folder,create:true,fixtureOnly:true,execute:async()=>{executed++;return {conversationId:'fictional-conversation',text:'fictional'};},push:async()=>{}}),key=randomBytes(32);
  const {dispatcher}=createFictionalSdkDispatcher({queue,actors:{[actorId]:{client:'phone'}},signingKey:key,now:()=>new Date('2026-11-26T08:00:00+08:00'),schedule:fn=>scheduled.push(fn)});
  const ws=new lark.WSClient({appId:'fictional-lifeops',appSecret:'fictional-no-credentials',domain:'https://fictional.invalid',logger,httpInstance:{request:async()=>{network++;throw Error('Network is disabled');}}});
  ws.eventDispatcher=dispatcher;ws.sendMessage=message=>acks.push(structuredClone(message));
  t.after(async()=>{ws.close({force:true});await queue.close();await rm(folder,{recursive:true,force:true});});
  return {ws,queue,key,acks,scheduled,folder,get executed(){return executed;},get network(){return network;}};
}
test('actual WSClient frame reassembly acknowledges a message only after durable queueing, without running its worker',async t=>{
  const f=await fixture(t),body={schema:'2.0',header:{event_id:'fictional-fragmented-message',event_type:'im.message.receive_v1',app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{sender:{sender_id:{open_id:actorId}},message:{message_id:'fictional-ws-message',chat_id:chatId,message_type:'text',content:JSON.stringify({text:'虚构分片原话'})}}};
  const bytes=Buffer.from(JSON.stringify(body)),middle=Math.floor(bytes.length/2);
  await f.ws.handleEventData(frame(bytes.subarray(0,middle),{sum:2,seq:0}));assert.equal(f.acks.length,0);assert.equal(f.queue.inspect().events.length,0);
  await f.ws.handleEventData(frame(bytes.subarray(middle),{sum:2,seq:1}));assert.equal(f.acks.length,1);assert.equal(JSON.parse(Buffer.from(f.acks[0].payload).toString()).code,200);
  const disk=JSON.parse(await readFile(join(f.folder,'Queue.json'),'utf8'));assert.equal(disk.events[0].status,'queued');assert.equal(disk.events[0].event.text,'虚构分片原话');
  assert.equal(f.executed,0);assert.equal(f.scheduled.length,1);assert.equal(f.network,0);
});
test('actual WSClient encodes the new callback toast only after its signed card request is persistent',async t=>{
  const f=await fixture(t),descriptor={id:'confirmation-fictional-ws',conversationId:'fictional-conversation',actionSha256:'a'.repeat(64),targetsSha256:'b'.repeat(64)};
  const value=signCardValue(descriptor,'confirm',{actorId,chatId,client:'phone'},f.key,new Date('2026-11-26T08:00:00+08:00'));
  const body={schema:'2.0',header:{event_id:'fictional-ws-card',event_type:'card.action.trigger',app_id:'fictional-lifeops',tenant_key:'fictional-tenant'},event:{operator:{open_id:actorId},action:{tag:'button',value},context:{open_message_id:'fictional-ws-card-message',open_chat_id:chatId}}};
  await f.ws.handleEventData(frame(Buffer.from(JSON.stringify(body))));const response=JSON.parse(Buffer.from(f.acks[0].payload).toString());
  assert.equal(response.code,200);assert.equal(JSON.parse(Buffer.from(response.data,'base64')).toast.type,'info');assert.equal(f.queue.inspect().events[0].event.kind,'card-action');
  assert.equal(f.executed,0);assert.equal(f.network,0);
});
