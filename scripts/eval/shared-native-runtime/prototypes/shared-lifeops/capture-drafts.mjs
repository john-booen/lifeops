const id=value=>typeof value==='string'&&/^[a-zA-Z0-9-]{1,100}$/u.test(value);
const check=(value,message)=>{if(!value)throw Error(message+'；本机原话保留');};
const validText=value=>typeof value==='string'&&value.length<=16000&&new TextEncoder().encode(value).length<=64000;
export function validateCaptureDrafts(rows){
  check(Array.isArray(rows)&&rows.length<=200,'本机灵感草稿清单过大或无效');const ids=new Set();
  for(const row of rows){
    check(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===4&&['id','version','content','updatedAt'].every(k=>Object.hasOwn(row,k))&&id(row.id)&&!ids.has(row.id)&&Number.isSafeInteger(row.version)&&row.version>=1&&validText(row.content)&&row.content.length>0&&typeof row.updatedAt==='string'&&Number.isFinite(Date.parse(row.updatedAt)),'本机灵感草稿格式无效');ids.add(row.id);
  }return rows;
}

/** Compare-and-swap; another page's newer text becomes a separate draft rather than being overwritten. */
export function reviseCaptureDrafts(rows,{active,content,updatedAt,newId}){
  validateCaptureDrafts(rows);check(validText(content),'灵感超过本机草稿长度限制');check(typeof updatedAt==='string'&&Number.isFinite(Date.parse(updatedAt)),'本机草稿时间无效');
  const next=structuredClone(rows),index=active?next.findIndex(row=>row.id===active.id):-1,current=next[index];
  const matches=!!current&&current.version===active.version;
  if(content===''){
    if(matches)next.splice(index,1);
    return{drafts:next,active:null,removed:matches?current.id:null,forked:false};
  }
  if(matches&&current.content===content)return{drafts:next,active:current,removed:null,forked:false};
  if(matches){check(current.version<Number.MAX_SAFE_INTEGER,'本机草稿版本已达上限');const saved={...current,content,version:current.version+1,updatedAt};next[index]=saved;return{drafts:next,active:saved,removed:null,forked:false};}
  check(id(newId)&&!next.some(row=>row.id===newId),'本机新草稿编号无效');check(next.length<200,'本机灵感草稿已满，请先整理已有稿');
  const saved={id:newId,version:1,content,updatedAt};next.push(saved);return{drafts:next,active:saved,removed:null,forked:!!active};
}

/** Called inside the same IndexedDB transaction that stores the explicit capture request. */
export function submittedCaptureDrafts(rows,snapshot){
  validateCaptureDrafts(rows);
  check(snapshot&&validText(snapshot.content)&&(snapshot.version===null||Number.isSafeInteger(snapshot.version)&&snapshot.version>=1&&id(snapshot.id)),'待提交本机草稿依据无效');
  return rows.filter(row=>!(row.id===snapshot.id&&row.version===snapshot.version&&row.content===snapshot.content));
}

/** Imports preserve both originals and make repeated imports idempotent. */
export function mergeCaptureDrafts(current,incoming,fingerprint){
  validateCaptureDrafts(current);validateCaptureDrafts(incoming);check(typeof fingerprint==='string'&&/^[a-f0-9]{64}$/u.test(fingerprint),'本机草稿备份依据无效');
  const drafts=structuredClone(current);let added=0,copies=0;
  for(const row of incoming){
    const existing=drafts.find(item=>item.id===row.id);
    if(!existing){drafts.push(structuredClone(row));added++;continue;}
    if(existing.content===row.content)continue;
    const prefix='capture-restored-'+fingerprint.slice(0,16)+'-'+row.id.slice(-40);let saved,prior;
    for(let index=0;index<=drafts.length;index++){saved={...structuredClone(row),id:prefix+(index?'-'+index:'')};prior=drafts.find(item=>item.id===saved.id);if(!prior||prior.content===row.content)break;}
    if(!prior){drafts.push(saved);added++;copies++;}
  }
  validateCaptureDrafts(drafts);return{drafts,added,copies};
}

const hasStore=db=>db.objectStoreNames?.contains('captureDrafts')===true;
export function readCaptureDraftState(db){return new Promise((resolve,reject)=>{
  if(!hasStore(db)){reject(Error('请重开新版入口升级本机草稿存储，原话保留'));return;}
  const tx=db.transaction(['cache','captureDrafts'],'readonly'),drafts=tx.objectStore('captureDrafts').getAll(),active=tx.objectStore('cache').get('activeCaptureDraft');
  tx.oncomplete=()=>{try{const rows=validateCaptureDrafts(drafts.result);resolve({drafts:rows,active:rows.find(row=>row.id===active.result?.value)??null});}catch(error){reject(error);}};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??Error('本机草稿尚未读回'));
});}
/** One draft record per write: typing never rewrites the full collection. */
export function saveCaptureDraft(db,options){return new Promise((resolve,reject)=>{
  if(!hasStore(db)){reject(Error('请重开新版入口升级本机草稿存储，输入保留'));return;}
  const tx=db.transaction(['cache','captureDrafts'],'readwrite'),cache=tx.objectStore('cache'),store=tx.objectStore('captureDrafts'),current=options.active?.id?store.get(options.active.id):null,fresh=store.get(options.newId),count=store.count(),pointer=cache.get('activeCaptureDraft'),requests=[current,fresh,count,pointer].filter(Boolean);let result,error,applied=false;
  const apply=()=>{if(applied||requests.some(request=>request.readyState!=='done'))return;applied=true;try{
    const observed=current?.result;result=reviseCaptureDrafts(observed?[observed]:[],options);
    const added=result.active&&result.active.id!==observed?.id;
    if(added){check(!fresh.result,'本机新草稿编号已经使用');check(count.result<200,'本机灵感草稿已满，请先整理已有稿');}
    if(result.active){if(result.active.version!==observed?.version||result.active.id!==observed?.id)store.put(result.active);if(pointer.result?.value!==result.active.id)cache.put({name:'activeCaptureDraft',value:result.active.id});}
    else if(result.removed){store.delete(result.removed);if(pointer.result?.value===result.removed)cache.delete('activeCaptureDraft');}
    result={active:result.active,removed:result.removed,forked:result.forked,observed:observed??null,totalCount:count.result+(added?1:0)-(result.removed?1:0)};
  }catch(cause){error=cause;tx.abort();}};
  for(const request of requests)request.onsuccess=apply;tx.oncomplete=()=>resolve(result);tx.onerror=()=>{error??=tx.error;};tx.onabort=()=>reject(error??tx.error??Error('本机草稿未保存，输入保留'));
});}
export function selectCaptureDraft(db,id){return new Promise((resolve,reject)=>{
 const tx=db.transaction(['cache','captureDrafts'],'readwrite'),read=tx.objectStore('captureDrafts').get(id);let chosen,error;
 read.onsuccess=()=>{try{check(read.result,'这份本机草稿已经变化');validateCaptureDrafts([read.result]);chosen=read.result;tx.objectStore('cache').put({name:'activeCaptureDraft',value:chosen.id});}catch(cause){error=cause;tx.abort();}};
 tx.oncomplete=()=>resolve(chosen);tx.onerror=()=>{error??=tx.error;};tx.onabort=()=>reject(error??tx.error??Error('尚未打开本机草稿'));
});}
