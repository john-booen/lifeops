import {verifyServiceRecovery,validServiceCheckpoint} from './recovery-proof.mjs';
const scopeError=message=>Object.assign(Error(message),{code:'DATA_SCOPE_CHANGED'});
/** A concurrent receipt must never turn an earlier valid prefix into a false fork. */
export async function readCoherentClientState({getSource,getRevision,getEpoch,request,readRecovery,checkScope}){
 for(let attempt=0;attempt<3;attempt++){
  const source=structuredClone(getSource()),sourceJson=JSON.stringify(source),revision=getRevision(),epoch=getEpoch();
  const changed=()=>epoch!==getEpoch()||sourceJson!==JSON.stringify(getSource())||revision!==getRevision();
  const response=await request();if(response.status===401)throw Object.assign(Error('请先接入当前设备'),{status:401});if(!response.ok){
    let body;try{body=await response.json();}catch{}
    if(changed())continue;
    if(response.status===503&&body?.code==='CORE_PENDING_ORIGINAL')throw Object.assign(Error('有一条原请求等待核对，原记录和待发已保留'),{status:503,code:body.code,pendingOriginal:body.pendingOriginal,pendingSource:body.pendingSource});
    throw Error('当前共享记录尚未核对');
  }let current=await response.json();if(changed())continue;checkScope(current);
  if(source?.serviceHistory&&current.serviceRealm&&current.revision>source.serviceHistory.revision){const target=await readRecovery(source.serviceHistory.revision);if(changed())continue;try{verifyServiceRecovery(source,target);}catch(error){throw scopeError(error.message);}current=target.state;checkScope(current);}return current;
 }throw Error('正在接收较新保存回执，请稍后同步；本机原话保留');
}

/** A blocked read may resume only the exact already-authorized local original. */
export async function pendingOriginalEntry({error,source,queue,subtle=crypto.subtle}){
 if(error?.status!==503||error.code!=='CORE_PENDING_ORIGINAL'||typeof source?.serviceSpace!=='string'||!validServiceCheckpoint(source.serviceHistory)||source.lastRevision!==source.serviceHistory.revision)return null;
 const hint=error.pendingOriginal,scope=error.pendingSource;
 if(!hint||!scope||scope.serviceSpace!==source.serviceSpace||(scope.serviceRealm??null)!==(source.serviceRealm??null)||!validServiceCheckpoint(scope.historyAt)||scope.historyAt.revision!==source.serviceHistory.revision||scope.historyAt.head!==source.serviceHistory.head||!Number.isSafeInteger(hint.baseRevision)||hint.baseRevision<source.lastRevision)return null;
 const matches=queue.filter(row=>row.status==='pending'&&row.id===hint.operationId&&row.command?.id===row.id&&row.command.client===hint.client);
 if(matches.length!==1||!/^[a-f0-9]{64}$/u.test(hint.commandSha256??''))return null;
 const row=matches[0],hash=[...new Uint8Array(await subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row.command))))].map(n=>n.toString(16).padStart(2,'0')).join('');
 return hash===hint.commandSha256?row:null;
}
