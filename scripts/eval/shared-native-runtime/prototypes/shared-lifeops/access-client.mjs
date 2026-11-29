import {observeAccessActivity} from './access-activity.mjs';

export async function createAccessUI({transport,client,onReady,onDenied,now=Date.now}){
 const $=id=>document.getElementById(id);let device=null,state='unknown',lastCode=null,nonce=null,revokeTarget=null,openFixture=false,sessionPending=null,realmId=null,closed=false;
 const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('lifeops-fictional-access-'+client):null;
 const setStatus=text=>{$('access-status').textContent=text;};
 const json=async(path,options={})=>{const response=await transport.request(path,{...options,headers:{'Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(8000)}),data=await response.json();if(!response.ok)throw Object.assign(Error(data.error??'设备接入暂未完成'),{status:response.status});return data;};
 function show(){
  const connected=state==='ready'||state==='paused';$('access-login').hidden=connected||state==='offline';$('access-logout').hidden=!connected||!device;$('access-admin').hidden=!connected||device?.role!=='owner';
  $('access-summary').textContent=connected?device?'设备与接入 · '+device.label:openFixture?'设备与接入 · 独立虚构夹具':'设备与接入 · 待核对接入':state==='offline'?'设备与接入 · 暂时离线':'设备与接入 · 尚待连接';
  if(!connected)$('access-panel').open=true;
 }
 function denied(message='此入口尚未接入、已撤销或到期。本机原话与待发仍保留。'){
  state='denied';device=null;onDenied();setStatus(message);show();
 }
 function pause(message){state='paused';onDenied();show();$('access-panel').open=true;setStatus(message+'。本机原话与待发保留。');}
 async function runSession(options){
  try{const info=await json('/api/access/session');if(info.renewalRecommended===true&&options.renew!==false){const renewed=await json('/api/access/renew',{method:'POST',body:'{}'});info.device=renewed.device;}device=info.device;realmId=info.realmId;openFixture=info.authentication==='fixture-open';state='ready';show();setStatus(device?'此入口已接入；其他端接续同一份记录。':'此处为不带身份层的独立业务测试夹具。');try{await onReady(info,options);return true;}catch(error){if(error.status===401||error.status===403)denied(error.message);else if(error.code==='CORE_PENDING_ORIGINAL'){state='offline';onDenied();show();setStatus('有原请求等待其入口核对，原话保留；核对后会自动恢复连接。');}else pause(error.message);return false;}}
  catch(error){if(error.status===401||error.status===403)denied(error.message+'。本机原话与待发保留。');else{state='offline';onDenied();show();setStatus('暂时连不上共享服务。仍可在本机记录，恢复连接后会核对原接入并继续同步。');}return false;}
 }
 async function session(options={}){if(sessionPending){await sessionPending;return session(options);}sessionPending=runSession(options);try{return await sessionPending;}finally{sessionPending=null;}}
 $('access-toggle').onclick=()=>{$('access-panel').open=!$('access-panel').open;if($('access-panel').open)$('access-panel').scrollIntoView({block:'nearest'});};
 $('access-login').onsubmit=async event=>{
  event.preventDefault();const button=$('access-connect');button.disabled=true;
  try{const code=$('access-code').value.trim();if(code!==lastCode){nonce=crypto.randomUUID();lastCode=code;}await json('/api/access/enroll',{method:'POST',body:JSON.stringify({code,nonce,client})});$('access-code').value='';lastCode=null;nonce=null;await session();channel?.postMessage({type:'changed'});}
  catch(error){setStatus(error.message+'；原话和待发仍在本机。');}finally{button.disabled=false;}
 };
 $('access-logout').onclick=async()=>{try{await json('/api/access/logout',{method:'POST',body:'{}'});denied('已退出此入口，本机原话与待发保留。');channel?.postMessage({type:'changed'});}catch(error){setStatus(error.message);}};
 async function devices(){
  const result=await json('/api/access/devices');$('access-devices').replaceChildren();
  for(const row of result.devices){const card=document.createElement('article');card.className='card';card.dataset.accessDeviceId=row.id;const text=document.createElement('p');text.textContent=row.label+' · '+row.client+(row.revokedAt!==null?' · 已撤销':row.id===device?.id?' · 当前入口':' · 已接入');card.append(text);
   if(row.revokedAt===null){const button=document.createElement('button');button.type='button';button.textContent='撤销此入口';button.onclick=()=>{revokeTarget=row;$('access-revoke-name').textContent=row.label+'（'+row.client+'）';$('access-revoke-error').textContent='';$('access-revoke-dialog').showModal();};card.append(button);}$('access-devices').append(card);
  }
 }
 $('access-devices-refresh').onclick=()=>void devices().catch(error=>setStatus(error.message));
 $('access-invite-form').onsubmit=async event=>{
  event.preventDefault();const button=$('access-invite-submit');button.disabled=true;
  try{const result=await json('/api/access/invite',{method:'POST',body:JSON.stringify({client:$('access-target').value,label:$('access-label').value})});$('access-invite-code').value=result.invite.code;$('access-invite-result').hidden=false;$('access-invite-expiry').textContent='仅供 '+result.invite.client+' 使用，10分钟内有效。';}
  catch(error){setStatus(error.message);}finally{button.disabled=false;}
 };
 $('access-invite-copy').onclick=async()=>{try{await navigator.clipboard.writeText($('access-invite-code').value);setStatus('一次性接入码已复制，发给你要接入的那一端。');}catch{setStatus('复制未完成；可选中接入码后手动复制。');}};
 $('access-invite-hide').onclick=()=>{$('access-invite-code').value='';$('access-invite-result').hidden=true;};
 $('access-revoke-cancel').onclick=()=>$('access-revoke-dialog').close();
 $('access-revoke-confirm').onclick=async()=>{
  const shown=revokeTarget,button=$('access-revoke-confirm');button.disabled=true;
  try{await json('/api/access/revoke',{method:'POST',body:JSON.stringify({deviceId:shown.id})});$('access-revoke-dialog').close();if(shown.id===device?.id)denied('当前入口已撤销，本机原话与待发保留。');else{await devices();setStatus('已撤销 '+shown.label+'。其他入口继续使用。');}channel?.postMessage({type:'changed'});}
  catch(error){$('access-revoke-error').textContent=error.message;}finally{button.disabled=false;}
 };
 const activity=observeAccessActivity({target:document,now,canCheck:()=>!closed&&!sessionPending&&!!device&&['ready','paused'].includes(state),async check(){
  const expected=device.id,realm=realmId,info=await json('/api/access/session');
  if(closed||device?.id!==expected)return;
  if(info.realmId!==realm||info.device?.id!==expected||info.device.client!==client){pause('当前接入发生变化，请点同步重新核对');return;}
  if(!info.renewalRecommended)return;
  const renewed=await json('/api/access/renew',{method:'POST',body:'{}'});
  if(!closed&&device?.id===expected)device=renewed.device;
 },failed(error){if(error.status===401||error.status===403)denied(error.message+'。本机原话与待发保留。');else setStatus('暂未核对设备续期，稍后使用时会重试。本机原话与待发保留。');}});
 channel&&(channel.onmessage=()=>void session({renew:false}));show();return {session,denied,pause,notifyChanged(){channel?.postMessage({type:'changed'});},get state(){return state;},get device(){return device;},close(){closed=true;activity.close();channel?.close();}};
}
