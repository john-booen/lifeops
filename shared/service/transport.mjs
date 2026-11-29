/** Standalone pages use HttpOnly cookies; embedded pages ask their trusted native host. */
export function createClientTransport({client,parentOrigin}){
 const embedded=parent!==window&&['app://obsidian.md','capacitor://localhost'].includes(parentOrigin),pending=new Map(),listeners=new Set();let stopped=false;
 const onMessage=event=>{
  if(!embedded||event.source!==parent||event.origin!==parentOrigin)return;const data=event.data;
  if(data?.kind==='lifeops-shared-fictional-response'){
   const row=pending.get(data.id);if(!row)return;pending.delete(data.id);clearTimeout(row.timer);
   if(!Number.isInteger(data.status)||data.status<100||data.status>599||typeof data.body!=='string'||data.body.length>32*1024*1024){row.reject(Error('桌面连接返回无效，本机原话保留'));return;}
   row.resolve({ok:data.status>=200&&data.status<300,status:data.status,text:async()=>data.body,json:async()=>JSON.parse(data.body)});
  }else if(data?.kind==='lifeops-shared-fictional-server-version')for(const listener of listeners)listener({type:'change',revision:data.revision});
  else if(data?.kind==='lifeops-shared-fictional-access-revoked')for(const listener of listeners)listener({type:'access-revoked'});
 };
 window.addEventListener('message',onMessage);
 const request=(path,options={})=>{
  if(stopped)return Promise.reject(Error('此入口已关闭'));
  if(!embedded)return fetch(path,{...options,headers:{...options.headers,'X-LifeOps-Client':client}});
  return new Promise((resolve,reject)=>{const id=crypto.randomUUID(),timer=setTimeout(()=>{pending.delete(id);reject(Error('桌面连接尚未完成，本机待发保留'));},8000);pending.set(id,{resolve,reject,timer});const headers={};for(const key of ['X-LifeOps-Space','X-LifeOps-Realm'])if(options.headers?.[key])headers[key]=options.headers[key];parent.postMessage({kind:'lifeops-shared-fictional-request',id,path,method:options.method??'GET',body:options.body??null,headers},parentOrigin);});
 };
 return {embedded,request,subscribe(listener){if(embedded){listeners.add(listener);return()=>listeners.delete(listener);}const events=new EventSource('/api/events?client='+client);events.addEventListener('change',event=>{let value;try{value=JSON.parse(event.data);}catch{return;}listener({type:'change',revision:value.revision});});events.addEventListener('access-revoked',()=>{events.close();listener({type:'access-revoked'});});events.onerror=()=>listener({type:'offline'});return()=>events.close();},close(){stopped=true;window.removeEventListener('message',onMessage);for(const row of pending.values()){clearTimeout(row.timer);row.reject(Error('入口已关闭，本机原话保留'));}pending.clear();listeners.clear();}};
}
