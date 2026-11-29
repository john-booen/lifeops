import {request} from 'node:https';
import {X509Certificate} from 'node:crypto';
import {serverProviderConfiguration,serverModelApiKey} from './server-provider-config.mjs';
const check=(value,message)=>{if(!value)throw Error(message);};
export function serverProviderContext(input){
 check(input&&Object.keys(input).every(key=>['configuration','apiKey','fixtureCa'].includes(key)),'Unknown server provider context');
 const configuration=serverProviderConfiguration(input.configuration),apiKey=serverModelApiKey(input.apiKey);
 check(!configuration.endpoint.includes(apiKey)&&!configuration.model.includes(apiKey),'Credential cannot appear in model identity');
 if(configuration.loopbackCertificate){check(typeof input.fixtureCa==='string'&&input.fixtureCa.length<=65536,'An explicit fixture certificate is required');try{new X509Certificate(input.fixtureCa);}catch{throw Error('Fixture certificate is invalid');}}else check(input.fixtureCa===undefined,'Custom trust is limited to the loopback fixture');
 return{configuration,apiKey,...(input.fixtureCa?{fixtureCa:input.fixtureCa}:{})};
}
/** Scoped finite TLS transport. Peer/hostname checks stay enabled, including fixtures. */
export async function serverProviderFetch(input,init,context){
 const{configuration,apiKey,fixtureCa}=context,url=typeof input==='string'?input:input instanceof URL?input.href:null,headers=new Headers(init.headers);
 check(url===configuration.endpoint&&(init.method??'GET')==='POST'&&typeof init.body==='string'&&Buffer.byteLength(init.body)<=512000&&!init.body.includes(apiKey),'Server model request is outside its selected scope');
 check(headers.get('authorization')==='Bearer '+apiKey&&!headers.has('cookie')&&[...headers.keys()].every(key=>['authorization','content-type'].includes(key)),'Server model headers do not match the selected credential');
 const signal=AbortSignal.any([context.signal,init.signal].filter(Boolean));signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  let done=false,timer;const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);error?reject(error):resolve(value);};
  const safeError=()=>Error('Server HTTPS model request did not finish; original request retained');
  const req=request(configuration.endpoint,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+apiKey,'content-length':String(Buffer.byteLength(init.body))},agent:false,minVersion:'TLSv1.2',rejectUnauthorized:true,...(fixtureCa?{ca:fixtureCa}:{})},res=>{
   const status=res.statusCode??0;if(status>=300&&status<400){res.resume();finish(Error('Server HTTPS model redirects are refused'));req.destroy();return;}
   const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>2000000){finish(Error('Server HTTPS model response exceeds the bounded size'));req.destroy();res.destroy();}else chunks.push(Buffer.from(chunk));});
   res.on('error',()=>finish(safeError()));res.on('aborted',()=>finish(safeError()));res.on('end',()=>{if(!res.complete){finish(safeError());return;}const body=Buffer.concat(chunks);if(body.toString().includes(apiKey)){finish(Error('Server model response contains a credential; no output or tools were accepted'));return;}try{finish(null,new Response(body,{status,headers:{'content-type':res.headers['content-type']??'application/json'}}));}catch{finish(safeError());}});
  });
  const abort=()=>{const error=Error('Server model request cancelled');error.name='AbortError';finish(error);req.destroy();};
  timer=setTimeout(()=>{finish(Error('Server HTTPS model request timed out; original request retained'));req.destroy();},configuration.timeoutMs);
  req.on('error',()=>finish(safeError()));signal.addEventListener('abort',abort,{once:true});if(signal.aborted){abort();return;}req.end(init.body);
 });
}
