import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLoopbackSdkTransport} from './loopback-transport.mjs';
import {startLoopbackSdkFixture} from './loopback-fixture.mjs';

const configuration=origin=>({fixtureOnly:true,enabled:true,origin,pairs:[{actorId:'fictional-wire-owner',chatId:'fictional-wire-chat',client:'phone'}],monthlyApiBudget:10000});
for(const url of['wss://fictional.invalid/fictional-ws','ws://127.0.0.1:1/fictional-ws','ws://fictional-user:fictional-password@127.0.0.1:1/fictional-ws'])test('official SDK discovery refuses a changed endpoint before opening a socket: '+new URL(url).host,async t=>{
 const wire=await startLoopbackSdkFixture(),transport=createLoopbackSdkTransport(configuration(wire.origin));t.after(async()=>{transport.close();await wire.close();});wire.discoveryUrl=url;
 await assert.rejects(transport.connect({invoke:async()=>({})},{timeoutMs:150}),/timed out|could not start/);assert.equal(wire.connections.length,0);assert(wire.requests.length>=1);assert(wire.requests.every(row=>row.path==='/callback/ws/endpoint'));
});
test('unapproved SDK API paths and query parameters fail before the loopback HTTP boundary',async t=>{
 const wire=await startLoopbackSdkFixture(),transport=createLoopbackSdkTransport(configuration(wire.origin));t.after(async()=>{transport.close();await wire.close();});
 for(const request of[{url:'https://open.feishu.cn/open-apis/im/v1/messages',method:'POST',data:{}},{url:'https://fictional.invalid/open-apis/auth/tenant_access_token/internal',method:'POST',data:{}},{url:'https://fictional.invalid/open-apis/im/v1/messages',method:'POST',data:{},params:{receive_id_type:'open_id'}}])await assert.rejects(transport.httpInstance.request(request));
 assert.equal(wire.requests.length,0);
});
