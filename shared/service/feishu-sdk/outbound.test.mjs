import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {FictionalFeishuQueue} from '../feishu-fictional/queue.mjs';
import {createSandboxSdkClient,sendSandboxSdkReply} from './outbound.mjs';
const firstAttemptAt='2026-11-26T00:00:00Z',now=new Date(firstAttemptAt),key=randomBytes(32);
const envelope={id:'fictional-outgoing-1',firstAttemptAt,event:{actorId:'fictional-owner',chatId:'fictional-chat',client:'phone'},result:{text:'虚构原话与回执。'}};
async function fixture(t,{monthlyApiBudget=10000,fail=false}={}){const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-sdk-meter-'))),requests=[];let instant=new Date(now);const queue=await FictionalFeishuQueue.open({folder,create:true,fixtureOnly:true,execute:async()=>{},push:async()=>{},now:()=>instant,monthlyApiBudget});t.after(async()=>{await queue.close();await rm(folder,{recursive:true,force:true});});const client=createSandboxSdkClient({request:async request=>{const {paramsSerializer,...stored}=request;requests.push(structuredClone(stored));if(fail)throw Error('Fictional wire failure');return {code:0,data:{message_id:'fictional-sent-sdk-1'}};}},queue);return {client,requests,queue,folder,set time(value){instant=new Date(value);}};}
test('actual SDK encodes one deterministic message UUID and content on a lost-ack retry',async t=>{
  const f=await fixture(t);const one=await sendSandboxSdkReply(f.client,envelope,{signingKey:key,now});
  const two=await sendSandboxSdkReply(f.client,envelope,{signingKey:key,now:new Date(+now+120000)});
  assert.equal(one.uuid,two.uuid);assert.equal(one.requestSha256,two.requestSha256);assert.equal(f.requests.length,2);
  assert(f.requests.every(row=>row.url==='https://fictional.invalid/open-apis/im/v1/messages'&&row.method==='POST'));
  assert.equal(f.requests[0].data.msg_type,'text');assert.equal(JSON.parse(f.requests[0].data.content).text,envelope.result.text);
});
test('the actual SDK sends a v2 confirmation card, then patches its original message without creating a second card',async t=>{
  const f=await fixture(t),descriptor={id:'confirmation-fictional',conversationId:'fictional-conversation',actionSha256:'a'.repeat(64),targetsSha256:'b'.repeat(64),title:'确认虚构纸样',content:'虚构待核对原文'};
  const initial={...envelope,result:{...envelope.result,confirmations:[descriptor]}};
  await sendSandboxSdkReply(f.client,initial,{signingKey:key,now});const card=JSON.parse(f.requests[0].data.content);
  assert.equal(card.schema,'2.0');assert.equal(card.body.elements[1].columns[0].elements[0].behaviors[0].value.confirmationId,descriptor.id);
  await sendSandboxSdkReply(f.client,{...envelope,event:{...envelope.event,kind:'card-action',cardMessageId:'fictional-original-card'},result:{text:'已保存虚构任务。'}},{signingKey:key,now:new Date(+now+7200000)});
  assert.equal(f.requests[1].method,'PATCH');assert(f.requests[1].url.endsWith('/im/v1/messages/fictional-original-card'));
  assert.equal(JSON.parse(f.requests[1].data.content).body.elements.length,1);
});
test('uncertain delivery beyond the SDK deduplication window holds its original request instead of sending again',async t=>{
  const f=await fixture(t);await assert.rejects(sendSandboxSdkReply(f.client,envelope,{signingKey:key,now:new Date(+now+55*60000)}),/needs reconciliation/);
  assert.equal(f.requests.length,0);
  assert.equal(f.queue.apiUsage().attempts,0);
});
test('actual SDK requests persist their reservation before the HTTP boundary and retries consume another attempt',async t=>{
 const f=await fixture(t,{monthlyApiBudget:2});let beforeWire=0;const client=createSandboxSdkClient({request:async()=>{const disk=JSON.parse(await readFile(join(f.folder,'Queue.json')));beforeWire++;assert.equal(disk.apiUsage.months['2026-11'],beforeWire);return{code:0,data:{message_id:'fictional-metered'}};}},f.queue);
 for(let i=0;i<3;i++)await sendSandboxSdkReply(client,envelope,{now});assert.equal(beforeWire,3);assert.equal(f.queue.apiUsage().attempts,3);assert.equal(f.queue.apiUsage().budget,2,'Advisory budgets must not silently cut off an active reply');
 const raw=await readFile(join(f.folder,'Queue.json'),'utf8');for(const text of ['fictional-no-network-token','虚构原话与回执','Authorization','signingKey'])assert(!raw.includes(text));
});
test('failed wire requests remain counted and a following month starts its own durable aggregate',async t=>{
 const f=await fixture(t,{fail:true});await assert.rejects(sendSandboxSdkReply(f.client,envelope,{now}),/not acknowledged/);assert.equal(f.queue.apiUsage().attempts,1);const next=new Date('2026-12-01T00:00:00+08:00');f.time=next;await assert.rejects(sendSandboxSdkReply(f.client,{...envelope,id:'fictional-next-month',firstAttemptAt:next.toISOString()},{now:next}),/not acknowledged/);assert.deepEqual(f.queue.inspect().apiUsage.months,{'2026-11':1,'2026-12':1});
});
test('an SDK client cannot bypass persistent counting with a missing or ad hoc meter',()=>{
 for(const queue of[undefined,{reserveApiCall:async()=>{}}])assert.throws(()=>createSandboxSdkClient({request:async()=>{}},queue),/persistent fictional API counter/);
});
