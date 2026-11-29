/** Browser-only note editor. Every draft and queued operation stays local until acknowledged. */
export async function createNotesUI({db,getState,getQueue,enqueue}){
  const $=id=>document.getElementById(id),names={'mac-a':'Mac A','mac-b':'Mac B',phone:'手机'};
  const value=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  let drafts=[],activeId=null,writes=Promise.resolve(),pendingWrites=0,saveError=null,lifecycleContext,switching=0,switches=Promise.resolve(),initializing=true;
  const element=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
  function button(text,action){const node=element('button',text);node.type='button';node.onclick=()=>void action().catch(error=>{$('note-status').textContent=error.message;});return node;}
  async function editCache(update){
    await new Promise((resolve,reject)=>{const tx=db.transaction('cache','readwrite'),cache=tx.objectStore('cache'),read=cache.get('noteDrafts');let error;
      read.onsuccess=()=>{try{const current=read.result?.value??[];cache.put({name:'noteDrafts',value:update(current)});}catch(cause){error=cause;tx.abort();}};
      tx.oncomplete=resolve;tx.onerror=()=>{error??=tx.error;};tx.onabort=()=>reject(error??tx.error??Error('笔记草稿尚未保存'));});
  }
  async function load(){drafts=(await value(db.transaction('cache').objectStore('cache').get('noteDrafts')))?.value??[];}
  function effective(draft){
    let version=draft.openedPath===draft.path?draft.openedVersion:0,saved=null,conflict=null,failed=null,pending=false;
    for(const row of getQueue().filter(row=>row.noteDraftId===draft.id)){
      if(row.command.path!==draft.path)continue;
      if(row.status==='pending')pending=true;
      if(row.status==='synced'&&row.receipt?.status==='saved'&&row.command.expectedVersion===version){version=row.receipt.noteVersion;saved=row;conflict=null;}
      if(row.status==='conflict')conflict=row;
      if(row.status==='failed')failed=row;
    }
    return {version,saved,conflict,failed,pending};
  }
  function status(){
    const draft=drafts.find(d=>d.id===activeId);if(!draft)return;
    const current=effective(draft),unchanged=current.saved&&current.saved.command.content===draft.content;
    $('note-base').textContent=draft.openedPath===draft.path||current.saved?'你正在编辑已读版本 '+current.version:'按新笔记保存；同名已存在时保留双方。';
    const shared=getState().notes?.find(note=>(note.pathHistory??[note.path]).includes(draft.path)),retired=shared?.deletedAt?'原笔记已删除，本机草稿保留；可先从已删除列表恢复。':shared&&shared.path!==draft.path?'原笔记已改名为“'+shared.path+'”，本机草稿保留；请打开当前笔记接续。':null;
    $('note-status').textContent=switching?'正在打开本机笔记…':pendingWrites?'正在保存本机草稿…':saveError?'草稿尚未保存：'+saveError:current.pending?'已存本机，笔记待同步。':current.conflict?'与另一端发生冲突，两份原话都保留；可在下方对比。':current.failed?'共享未完成，原话保留：'+current.failed.error:retired??(unchanged?'已保存到共享版本 '+current.saved.receipt.noteVersion+'。':'草稿已存本机，尚未提交共享。');
    $('note-save').disabled=!!switching||current.pending;
  }
  function switchEditor(task){
    switching++;for(const id of ['note-path','note-content','note-save','new-note'])$(id).disabled=true;
    const run=switches.catch(()=>{}).then(task);switches=run;
    return run.finally(()=>{switching--;for(const id of ['note-path','note-content','new-note'])$(id).disabled=!!switching;status();if(!switching&&!initializing)$('note-content').focus();});
  }
  async function activateNow(id){
    await writes;await load();activeId=id;const draft=drafts.find(d=>d.id===id);if(!draft)return;
    $('note-path').value=draft.path;$('note-content').value=draft.content;
    await new Promise((resolve,reject)=>{const tx=db.transaction('cache','readwrite');tx.objectStore('cache').put({name:'activeNoteDraft',value:id});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
    render();
  }
  const activate=id=>switchEditor(()=>activateNow(id));
  function open(note,{fresh=false}={}){return switchEditor(async()=>{
    await writes;await load();
    const existing=!fresh&&drafts.find(d=>{const local=effective(d);return d.path===note?.path&&d.content===note?.content&&local.version===note?.version&&!local.pending&&!local.conflict;});
    if(existing)return activateNow(existing.id);
    const draft={id:crypto.randomUUID(),path:note?.path??'',content:note?.content??'',openedPath:note?.path??null,openedVersion:note?.version??0};
    await editCache(rows=>[...rows,draft]);await activateNow(draft.id);
  });}
  function input(){
    if(!activeId||switching)return;
    const id=activeId,path=$('note-path').value,content=$('note-content').value;
    pendingWrites++;$('note-status').textContent='正在保存本机草稿…';
    writes=writes.catch(()=>{}).then(()=>editCache(rows=>rows.map(d=>d.id===id?{...d,path,content}:d))).then(async()=>{await load();saveError=null;}).catch(error=>{saveError=error.message;throw error;}).finally(()=>{pendingWrites--;render();});
    void writes.catch(error=>{$('note-status').textContent='草稿尚未保存：'+error.message;});
  }
  function render(){
    const state=getState();$('notes').replaceChildren();
    for(const note of (state.notes??[]).filter(note=>!note.deletedAt)){const card=element('article',undefined,'card');card.dataset.notePath=note.path;
      card.append(element('h3',note.path),element('small','版本 '+note.version+' · '+names[note.client]),element('pre',note.content,'note-preview'),button('打开编辑',()=>open(note)),button('改名',async()=>openLifecycle('renameNote',note)),button('删除',async()=>openLifecycle('deleteNote',note)));
      $('notes').append(card);
    }
    if(!$('notes').children.length)$('notes').append(element('p','新建一篇虚构笔记，其他入口即可接着编辑。','empty'));
    $('deleted-notes').replaceChildren();
    for(const note of (state.notes??[]).filter(note=>note.deletedAt)){const card=element('article',undefined,'card');card.dataset.deletedNotePath=note.path;
      card.append(element('h3',note.path),element('small','已删除，完整原文仍在，可恢复。'),element('pre',note.content,'note-preview'),button('恢复这篇笔记',()=>enqueue('restoreNote',proof(note))));$('deleted-notes').append(card);
    }
    if(!$('deleted-notes').children.length)$('deleted-notes').append(element('p','没有已删除笔记。','empty'));
    $('note-drafts').replaceChildren();
    for(const draft of [...drafts].reverse()){const card=element('article',undefined,'card'),local=effective(draft);card.dataset.draftId=draft.id;
      const label=local.pending?'待同步':local.conflict?'发生冲突，原文保留':local.saved?.command.content===draft.content?'已收到保存回执':'本机草稿';
      card.append(element('small',draft.path||'未命名本机草稿'),element('small',label+' · 基于版本 '+local.version),element('pre',draft.content.slice(0,120),'note-preview'),button(draft.id===activeId?'正在编辑':'继续本机草稿',()=>activate(draft.id)));$('note-drafts').append(card);
    }
    $('note-conflicts').replaceChildren();
    for(const conflict of state.noteConflicts??[]){const current=state.notes?.find(note=>conflict.noteId?note.id===conflict.noteId:note.path===conflict.path),card=element('article',undefined,'card note-conflict');
      card.append(element('h3',current?.path??conflict.path),element('small','两份原话均已保留；没有覆盖当前共享版本。'),element('strong',current?.deletedAt?'已删除笔记的可恢复原文':'当前共享版 '+(current?.version??0)),element('pre',current?.content??'当前没有共享正文','note-preview'),element('strong',names[conflict.client]+'提交的另一份'),element('pre',conflict.content,'note-preview'));
      card.append(button('把另一份另存为新笔记',()=>open({path:conflict.path.replace(/\.md$/iu,'')+'-冲突副本-'+conflict.id.slice(-8)+'.md',content:conflict.content,version:0},{fresh:true})));
      if(current&&!current.deletedAt)card.append(button('基于当前共享版重新编辑',()=>open(current,{fresh:true})));
      $('note-conflicts').append(card);
    }
    if(!$('note-conflicts').children.length)$('note-conflicts').append(element('p','没有笔记冲突。','empty'));
    status();
  }
  function proof(note){return {path:note.path,expectedVersion:note.version,expectedSha256:note.sha256};}
  function openLifecycle(type,note){
    lifecycleContext={type,note:structuredClone(note)};const rename=type==='renameNote';
    $('note-action-title').textContent=rename?'修改笔记名称':'删除共享笔记';$('note-action-source').textContent=note.path;$('note-action-preview').textContent=note.content;
    $('note-action-help').textContent=rename?'名称改变，原文保留。旧名称的离线修改会保留供核对，不会重新创建一篇。':'删除后移入可恢复列表，完整原文保留。另一端的旧离线稿不会把它重新传回来。';
    $('note-action-name-group').hidden=!rename;$('note-action-name').required=rename;$('note-action-name').value=note.path;
    $('note-action-submit').textContent=rename?'保存新名称':'删除并保留恢复副本';$('note-action-error').textContent='';$('note-action-dialog').showModal();
  }
  $('note-action-cancel').onclick=()=>$('note-action-dialog').close();
  $('note-action-form').onsubmit=async event=>{
    event.preventDefault();const submit=$('note-action-submit');submit.disabled=true;
    try{const shown=lifecycleContext;if(!shown)throw Error('请重新打开笔记操作。');await enqueue(shown.type,{...proof(shown.note),...(shown.type==='renameNote'?{toPath:$('note-action-name').value}:{})});$('note-action-dialog').close();}
    catch(error){$('note-action-error').textContent=error.message;}finally{submit.disabled=false;}
  };
  $('note-path').oninput=input;$('note-content').oninput=input;
  $('new-note').onclick=()=>void open().catch(error=>{$('note-status').textContent=error.message;});
  $('note-form').onsubmit=async event=>{
    event.preventDefault();$('note-save').disabled=true;
    try{
      await writes;await load();const draft=drafts.find(d=>d.id===activeId);if(!draft)throw Error('请先新建或打开笔记。');
      if(!draft.path.trim())throw Error('填写笔记名称，例如“虚构目录/蓝纸.md”。');
      if(new TextEncoder().encode(draft.content).length>16000)throw Error('首版每篇最多16KB；原话仍保留在本机草稿。');
      const current=effective(draft);if(current.pending)throw Error('这份笔记正在等待回执。');
      const expectedVersion=current.version;
      await enqueue('putNote',{path:draft.path,content:draft.content,expectedVersion},{noteDraftId:draft.id});
      await load();render();
    }catch(error){$('note-status').textContent=error.message;}finally{const draft=drafts.find(d=>d.id===activeId);$('note-save').disabled=!!switching||!!(draft&&effective(draft).pending);}
  };
  await load();activeId=(await value(db.transaction('cache').objectStore('cache').get('activeNoteDraft')))?.value;
  if(activeId&&drafts.some(d=>d.id===activeId))await activate(activeId);else await open();
  initializing=false;
  return {async refresh(){await load();render();},async settle(){await switches;await writes;if(saveError)throw Error('笔记草稿尚未保存，请先处理后再备份');}};
}
