import {AsyncLocalStorage} from 'node:async_hooks';
import {localProviderConfiguration} from './local-provider-config.mjs';
import {serverProviderContext,serverProviderFetch} from './server-provider-transport.mjs';
export * from './sdk-port.mjs';

const active=new AsyncLocalStorage(),MAX_REQUEST=512000,MAX_RESPONSE=2000000;
export const SERVER_HTTPS_PROVIDER_API_VERSION=1;
export function withServerProviderContext(input,{signal,audit}={},operation){const selected=serverProviderContext(input);if(typeof operation!=='function'||audit!==undefined&&typeof audit!=='function')throw Error('Invalid scoped server model operation');return active.run({...selected,serverHttps:true,signal,audit},operation);}
export function withLocalProviderContext(config,{signal,audit}={},operation){
 const validated=localProviderConfiguration(config);
 if(typeof operation!=='function'||audit!==undefined&&typeof audit!=='function')throw Error('本机虚构提供方上下文无效');
 return active.run({...validated,signal,audit},operation);
}
export function localProviderEgress(record){return active.getStore()?.audit?.(structuredClone(record));}

/** Injected into the original AI bundle only. It never changes global fetch. */
export async function scopedProviderFetch(input,init={}){
 const context=active.getStore(),url=typeof input==='string'?input:input instanceof URL?input.href:null;
 if(context?.serverHttps)return serverProviderFetch(input,init,context);
 if(!context||url!==context.endpoint||(init.method??'GET')!=='POST'||typeof init.body!=='string'||Buffer.byteLength(init.body)>MAX_REQUEST)throw Error('本机虚构HTTP请求不在已核对范围');
 const headers=new Headers(init.headers);if(headers.has('authorization')||headers.has('cookie'))throw Error('虚构HTTP入口不接收真实凭证');
 const signals=[context.signal,init.signal].filter(Boolean),signal=AbortSignal.any([...signals,AbortSignal.timeout(30000)]);
 const response=await globalThis.fetch(context.endpoint,{...init,headers,redirect:'manual',signal});
 if(response.status>=300&&response.status<400){await response.body?.cancel();throw Error('虚构HTTP入口拒绝重定向');}
 if(!response.body)return response;
 const reader=response.body.getReader();let size=0;
 const body=new ReadableStream({async pull(controller){
  try{const {done,value}=await reader.read();if(done){controller.close();return;}size+=value.byteLength;if(size>MAX_RESPONSE){await reader.cancel();controller.error(Error('虚构HTTP响应超过上限'));return;}controller.enqueue(value);}catch(error){controller.error(error);}
 },cancel(reason){return reader.cancel(reason);}});
 return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
}
/** Obsidian's finite transport shape, backed by the same scoped local port. */
export async function requestUrl(input){
 let response;
 try{response=await scopedProviderFetch(input.url,{method:input.method,headers:input.headers,body:input.body});}
 catch{throw Error('本机虚构HTTP请求未完成');}
 const bytes=await response.arrayBuffer(),text=new TextDecoder().decode(bytes);let json=null;try{json=JSON.parse(text);}catch{}
 return{status:response.status,headers:Object.fromEntries(response.headers),text,json,arrayBuffer:bytes};
}
