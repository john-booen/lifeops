import * as lark from '@larksuiteoapi/node-sdk';
import {fictionalSdkConfiguration} from './runtime-settings.mjs';

const logger={debug(){},info(){},warn(){},error(){},trace(){}};
const check=(value,message)=>{if(!value)throw Error(message);};

/** Actual SDK socket and outbound requests, confined to the selected local fixture. */
export function createLoopbackSdkTransport(input){
 const config=fictionalSdkConfiguration(input),controllers=new Set();let closed=false;
 const request=async(path,data,method='POST')=>{
  check(!closed,'SDK transport is closed');const text=JSON.stringify(data??{});check(Buffer.byteLength(text)<=512000,'Fictional SDK request is too large');
  const controller=new AbortController();controllers.add(controller);
  try{
   const response=await fetch(config.origin+path,{method,headers:{'content-type':'application/json'},body:text,redirect:'manual',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)])});
   check(response.ok,'Fictional SDK endpoint did not acknowledge');let bytes=0;const chunks=[];
   for await(const chunk of response.body){bytes+=chunk.length;check(bytes<=512000,'Fictional SDK response is too large');chunks.push(chunk);}
   return JSON.parse(Buffer.concat(chunks).toString());
  }catch{throw Error('Fictional SDK transport did not finish; original queue retained');}finally{controllers.delete(controller);}
 };
 const httpInstance={request:async sdkRequest=>{
  let url;try{url=new URL(sdkRequest.url);}catch{throw Error('Invalid fictional SDK request');}
  check(url.origin==='https://fictional.invalid'&&!url.username&&!url.password&&!url.search&&!url.hash,'SDK request is outside the fixture');
  check(/^\/open-apis\/im\/v1\/messages(?:\/fictional-[A-Za-z0-9-]+)?$/u.test(url.pathname),'Unexpected fictional SDK API');
  const method=String(sdkRequest.method??'').toUpperCase();check(['POST','PATCH'].includes(method),'Unexpected fictional SDK method');
  if(sdkRequest.params!==undefined){const keys=Object.keys(sdkRequest.params);check(keys.length===0||keys.length===1&&sdkRequest.params.receive_id_type==='chat_id','Unexpected fictional SDK query');if(keys.length)url.searchParams.set('receive_id_type','chat_id');}
  return request(url.pathname+url.search,sdkRequest.data,method);
 }};
 let socket;
 return{fixtureOnly:true,httpInstance,
  async connect(dispatcher,{timeoutMs=6000}={}){
   check(!socket&&!closed,'SDK connection has already been used');check(Number.isSafeInteger(timeoutMs)&&timeoutMs>=1&&timeoutMs<=15000,'Invalid SDK startup timeout');
   let ready,reject,timer;const connected=new Promise((a,b)=>{ready=a;reject=b;});
   socket=new lark.WSClient({appId:'cli_0000000000000000',appSecret:'fictional-no-credentials',domain:'https://fictional.invalid',logger,autoReconnect:true,handshakeTimeoutMs:5000,
    httpInstance:{request:async sdkRequest=>{
     check(sdkRequest.url==='https://fictional.invalid/callback/ws/endpoint','Unexpected fictional SDK discovery path');
     const result=await request('/callback/ws/endpoint',sdkRequest.data);
     check(result?.code===0&&result.data?.URL&&result.data.ClientConfig,'Invalid fictional SDK discovery reply');
     const url=new URL(result.data.URL),base=new URL(config.origin);
     check(url.protocol==='ws:'&&url.hostname==='127.0.0.1'&&url.port===base.port&&url.pathname==='/fictional-ws'&&!url.username&&!url.password&&!url.hash,'SDK discovery cannot redirect outside its loopback fixture');
     return{code:0,data:{URL:url.href,ClientConfig:{PingInterval:60,ReconnectCount:3,ReconnectInterval:1,ReconnectNonce:0}}};
    }},onReady:()=>ready(),onError:()=>reject(Error('Fictional SDK socket could not start; original queue retained'))});
   timer=setTimeout(()=>reject(Error('Fictional SDK socket startup timed out; original queue retained')),timeoutMs);
   try{await socket.start({eventDispatcher:dispatcher});await connected;return{fixtureOnly:true,connected:true};}catch(error){socket.close({force:true});throw error;}finally{clearTimeout(timer);}
  },
  status:()=>({fixtureOnly:true,connection:closed?'closed':socket?.getConnectionStatus().state??'idle'}),
  close(){if(closed)return;closed=true;socket?.close({force:true});for(const controller of controllers)controller.abort();}
 };
}
