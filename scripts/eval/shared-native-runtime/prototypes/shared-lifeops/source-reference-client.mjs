import {sourceReferenceUsable,validSourceDate} from './source-reference-view.mjs';

export function createSourceReferenceUI({getState,getQueue,enqueue,onError}){
  const host=document.getElementById('source-references'),drafts=new Map();let fingerprint;
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const action=(label,run)=>{const button=node('button',label);button.type='button';button.onclick=async()=>{button.disabled=true;try{await run();}catch(error){onError(error.message);}finally{button.disabled=false;}};return button;};
  function render(){
    const state=getState(),queue=getQueue(),next=JSON.stringify({notes:(state.notes??[]).map(row=>[row.id,row.version,row.sha256,row.deletedAt]),references:state.noteReferences,queue:queue.filter(row=>row.command.type==='setNoteReference')});if(fingerprint===next)return;fingerprint=next;host.replaceChildren();
    for(const note of (state.notes??[]).filter(row=>!row.deletedAt&&row.id)){
      const reference=state.noteReferences?.find(row=>row.noteId===note.id),version=reference?.version??0;
      const last=queue.filter(row=>row.command.type==='setNoteReference'&&row.command.noteId===note.id).at(-1);
      let draft=drafts.get(note.id);if(!draft){draft={value:reference?.sourceDate??'',version,dirty:false};drafts.set(note.id,draft);}else if(reference?.operationId===last?.id&&last?.status==='synced'&&draft.version!==version){draft.version=version;if(last.command.allowed){draft.value=reference.sourceDate;draft.dirty=false;}}else if(!draft.dirty&&draft.version!==version){draft.value=reference?.sourceDate??'';draft.version=version;}
      const stale=draft.dirty&&draft.version!==version,card=node('article');card.className='card';card.dataset.referenceNoteId=note.id;const usable=sourceReferenceUsable(note,reference),pending=queue.find(row=>row.status==='pending'&&row.command.type==='setNoteReference'&&row.command.noteId===note.id);
      card.append(node('h3',note.path),node('small','当前原文版本'+note.version+' · '+(usable?'已允许助手引用':reference?.allowed?'原文已变化，尚未允许当前版':'未允许助手引用')));
      const details=node('details'),summary=node('summary','查看本篇当前原文'),original=node('pre',note.content);original.className='note-preview';details.append(summary,original);card.append(details);
      const label=node('label','原文日期（填写实际属于哪一天）'),date=node('input');date.type='date';date.id='reference-date-'+note.id;date.value=draft.value;label.htmlFor=date.id;date.oninput=()=>{draft.value=date.value;draft.dirty=true;allow.disabled=!validSourceDate(date.value)||!!pending||stale;};card.append(label,date);
      const submit=allowed=>enqueue('setNoteReference',{noteId:note.id,notePath:note.path,sourceDate:allowed?draft.value:reference.sourceDate,allowed,expectedVersion:version,expectedNoteVersion:note.version,noteSha256:note.sha256});
      const allow=action('允许当前版供回顾',()=>submit(true));allow.disabled=!!pending||stale||!validSourceDate(draft.value);date.disabled=!!pending;card.append(allow);
      if(reference?.allowed){const stop=action('停止助手引用',()=>submit(false));stop.disabled=!!pending;card.append(stop);}
      if(pending)card.append(node('p','引用设置已存本机，待同步；共享端尚未改变。'));
      if(stale){const warning=node('p','另一端已改引用设置，输入保留；载入当前日期后再设置。');warning.className='error';card.append(warning,action('载入当前日期',()=>{drafts.delete(note.id);fingerprint=null;render();}));}
      if(last?.status==='failed'){const error=node('p',last.error??'引用设置未完成，原请求保留');error.className='error';card.append(error);}
      host.append(card);
    }
    if(!host.children.length)host.append(node('p','先保存一篇虚构共享笔记，再按本篇实际日期允许助手回顾。'));
  }
  return {render};
}
