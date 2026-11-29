import{request}from'node:https';import{privateBytes,privateJson,atomicJson}from'./private.mjs';import{credentialsValid}from'./settings.mjs';
export class DriveFailure extends Error{constructor(kind,status=0){super('Drive请求未完成，原密文和请求保留。');this.kind=kind;this.status=status;}}
export function driveHttp(settings,now){
 const{configuration:c,root,ca}=settings;
 const raw=(path,{method='GET',headers={},body=Buffer.alloc(0),limit=200000}={})=>new Promise((resolve,reject)=>{
  if(typeof path!=='string'||!/^\/(?:drive\/v3\/files(?:[/?]|$)|upload\/drive\/v3\/files(?:[/?]|$)|token$)/.test(path)){reject(new DriveFailure('invalid-path'));return;}
  let done=false,timer;const end=(e,v)=>{if(done)return;done=true;clearTimeout(timer);e?reject(e):resolve(v);};
  const req=request(c.origin+path,{method,agent:false,ca,rejectUnauthorized:true,minVersion:'TLSv1.2',headers:{...headers,...(body.length?{'content-length':String(body.length)}:{})}},res=>{let size=0;const chunks=[];res.on('data',b=>{size+=b.length;if(size>limit){end(new DriveFailure('response-limit'));req.destroy();res.destroy();}else chunks.push(b);});res.on('error',()=>end(new DriveFailure('interrupted')));res.on('aborted',()=>end(new DriveFailure('interrupted')));res.on('end',()=>res.complete?end(null,{status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks)}):end(new DriveFailure('interrupted')));});
  req.on('error',()=>end(new DriveFailure('network')));timer=setTimeout(()=>{end(new DriveFailure('timeout'));req.destroy();},5000);req.end(body);
 });
 const refresh=async()=>{
  const old=credentialsValid(await privateJson(root+'/credentials.json',16384)),body=Buffer.from(new URLSearchParams({grant_type:'refresh_token',refresh_token:old.refreshToken,client_id:old.clientId,client_secret:old.clientSecret}).toString()),r=await raw('/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body});
  if(r.status!==200)throw new DriveFailure('needs-auth',r.status);let v;try{v=JSON.parse(r.bytes);}catch{throw new DriveFailure('invalid-token-response');}
  if(typeof v.access_token!=='string'||!/^fictional-[A-Za-z0-9_-]{8,200}$/.test(v.access_token)||v.token_type!=='Bearer'||!Number.isSafeInteger(v.expires_in)||v.expires_in<60||v.expires_in>86400||v.refresh_token!==undefined&&!/^fictional-[A-Za-z0-9_-]{8,200}$/.test(v.refresh_token))throw new DriveFailure('invalid-token-response');
  const next=credentialsValid({...old,accessToken:v.access_token,refreshToken:v.refresh_token??old.refreshToken,expiresAt:new Date(+new Date(now())+v.expires_in*1000).toISOString()});await atomicJson(root+'/credentials.json',next);return next;
 };
 return{async call(path,options={}){let token=credentialsValid(await privateJson(root+'/credentials.json',16384));if(Date.parse(token.expiresAt)<=+new Date(now())+60000)token=await refresh();let r=await raw(path,{...options,headers:{...options.headers,authorization:'Bearer '+token.accessToken}});if(r.status===401){token=await refresh();r=await raw(path,{...options,headers:{...options.headers,authorization:'Bearer '+token.accessToken}});}if(r.status===401||r.status===403){let reason;try{reason=JSON.parse(r.bytes).error?.errors?.[0]?.reason;}catch{}throw new DriveFailure(r.status===401?'needs-auth':['rateLimitExceeded','userRateLimitExceeded','storageQuotaExceeded'].includes(reason)?'quota':'permission',r.status);}if(r.status===429||r.status>=500)throw new DriveFailure(r.status===429?'quota':'retry',r.status);if(r.status>=300&&r.status<400&&r.status!==308)throw new DriveFailure('redirect',r.status);return r;}};
}
