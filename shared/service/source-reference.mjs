import {noteStableId,notePaths,noteDigest} from './notes.mjs';
import {validSourceDate,validReviewRange,sourceReferenceUsable} from './source-reference-view.mjs';
import {fictionalCoreReviewReply} from './source-read-view.mjs';
export class SourceReferenceError extends Error{constructor(message,status=400){super(message);this.status=status;}}
const check=(value,message,status)=>{if(!value)throw new SourceReferenceError(message,status);};
const refKeys=['noteId','version','allowed','sourceDate','noteVersion','noteSha256','operationId','updatedAt'];
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const equal=(a,b,keys)=>keys.every(key=>a?.[key]===b?.[key]);
const byId=(state,id)=>(state.notes??[]).find(note=>noteStableId(note)===id);
const initialize=state=>{state.referenceProtocolVersion=1;state.noteReferences??=[];};

export function applyNoteReference(state,c,at){
  check(Object.keys(c).every(key=>['id','client','type','noteId','notePath','sourceDate','allowed','expectedVersion','expectedNoteVersion','noteSha256'].includes(key))&&typeof c.allowed==='boolean'&&validSourceDate(c.sourceDate),'引用设置或原文日期无效');
  const note=byId(state,c.noteId);check(note&&!note.deletedAt,'原文不存在或已经删除',404);
  check(c.expectedNoteVersion===note.version&&c.noteSha256===note.sha256&&noteDigest(note.content)===note.sha256&&(c.notePath===undefined||c.notePath===note.path),'原文已更新，请先查看当前原文再设置引用',409);
  const prior=state.noteReferences?.find(row=>row.noteId===c.noteId);check(Number.isSafeInteger(c.expectedVersion)&&c.expectedVersion===(prior?.version??0),'引用设置已在另一端变化，请核对当前设置',409);
  initialize(state);const row={noteId:c.noteId,version:(prior?.version??0)+1,allowed:c.allowed,sourceDate:c.sourceDate,noteVersion:note.version,noteSha256:note.sha256,operationId:c.id,updatedAt:at};
  if(prior)state.noteReferences[state.noteReferences.indexOf(prior)]=row;else state.noteReferences.push(row);
  return {status:'saved',referenceAction:'setNoteReference',reference:structuredClone(row)};
}

export function prepareReviewContext(state,thread,requested,basis){
  if(requested!==undefined)check(validReviewRange(requested),'请选择有效起止日期，单次回顾最多366天');
  const previous=[...thread.messages].reverse().find(row=>row.role==='assistant'&&row.reviewContext);
  let selected=previous;if(requested===undefined&&basis!==undefined){check(typeof basis==='string'&&/^[a-zA-Z0-9-]{1,80}$/u.test(basis),'回顾范围依据无效');selected=thread.messages.find(row=>row.role==='assistant'&&row.commandId===basis&&row.reviewContext);check(selected,'所依据的回顾不在当前会话，请核对当前范围',409);}
  const range=requested??selected?.reviewContext.range;if(!range)return null;
  check(validReviewRange(range),'请选择有效起止日期，单次回顾最多366天');initialize(state);
  const eligible=state.noteReferences.map(reference=>({reference,note:byId(state,reference.noteId)})).filter(({reference,note})=>sourceReferenceUsable(note,reference)&&reference.sourceDate>=range.from&&reference.sourceDate<=range.to).sort((a,b)=>a.reference.sourceDate.localeCompare(b.reference.sourceDate)||a.reference.noteId.localeCompare(b.reference.noteId));
  const sources=[];let bytes=0;for(const {reference,note}of eligible){check(noteDigest(note.content)===note.sha256,'当前原文校验失败，旧内容未用于本次回顾');const size=Buffer.byteLength(note.content,'utf8');if(sources.length>=12||bytes+size>24000)continue;bytes+=size;sources.push({noteId:reference.noteId,path:note.path,noteVersion:note.version,sha256:note.sha256,sourceDate:reference.sourceDate,referenceVersion:reference.version,referenceOperationId:reference.operationId,content:note.content});}
  return {range:structuredClone(range),rangeBasis:requested!==undefined?null:selected?.commandId??null,sourceRevision:state.revision,eligibleCount:eligible.length,omittedCount:eligible.length-sources.length,sources};
}
export function reviewContextCurrent(state,context){return context.sources.every(source=>sourceReferenceUsable(byId(state,source.noteId),state.noteReferences?.find(row=>row.noteId===source.noteId),source));}

/** Replay the metadata timeline so a backup cannot silently revive a withdrawn source or rewrite a read range. */
export function validateReferenceState(state){
  const rows=Object.entries(state.operations??{}).map(([id,row])=>({...row.receipt,id})).sort((a,b)=>a.revision-b.revision),messages=(state.conversations??[]).flatMap(thread=>thread.messages.filter(row=>row.reviewContext!==undefined).map(message=>({threadId:thread.id,message})));
  if(state.referenceProtocolVersion===undefined){check(state.noteReferences===undefined&&!rows.some(row=>row.referenceAction!==undefined||row.reviewContextVersion!==undefined)&&!messages.length,'原文引用状态缺少协议标记');return state;}
  check(state.referenceProtocolVersion===1&&Array.isArray(state.noteReferences),'原文引用协议或清单无效');
  const contexts=new Map();for(const {threadId,message}of messages){const context=message.reviewContext;check(message.role==='assistant'&&!contexts.has(message.commandId)&&object(context)&&[5,6].includes(Object.keys(context).length)&&Object.keys(context).every(key=>['range','rangeBasis','sourceRevision','eligibleCount','omittedCount','sources'].includes(key))&&['range','sourceRevision','eligibleCount','omittedCount','sources'].every(key=>Object.hasOwn(context,key))&&(context.rangeBasis===undefined||context.rangeBasis===null||typeof context.rangeBasis==='string')&&validReviewRange(context.range)&&Number.isSafeInteger(context.sourceRevision)&&context.sourceRevision>=0&&Array.isArray(context.sources)&&context.sources.length<=12&&Number.isSafeInteger(context.eligibleCount)&&context.eligibleCount>=context.sources.length&&context.omittedCount===context.eligibleCount-context.sources.length&&(message.coreSourceRead&&message.content===fictionalCoreReviewReply(context,message.coreSourceRead)),'原文实际读取范围或数量无效');contexts.set(message.commandId,{threadId,context});}
  const notes=new Map(),references=new Map(),used=new Set();
  for(const row of rows){
    if(row.referenceAction!==undefined){
      const reference=row.reference,note=notes.get(reference?.noteId),prior=references.get(reference?.noteId);
      check(row.referenceAction==='setNoteReference'&&row.status==='saved'&&object(reference)&&Object.keys(reference).length===refKeys.length&&refKeys.every(key=>Object.hasOwn(reference,key))&&reference.operationId===row.id&&reference.version===(prior?.version??0)+1&&typeof reference.allowed==='boolean'&&validSourceDate(reference.sourceDate)&&typeof reference.updatedAt==='string'&&Number.isFinite(Date.parse(reference.updatedAt))&&note&&!note.deleted&&reference.noteVersion===note.version&&reference.noteSha256===note.sha256,'原文引用设置缺少连续实际回执');references.set(reference.noteId,reference);
    }
    const selected=contexts.get(row.id);
    if(row.reviewContextVersion!==undefined||selected){
      const context=selected?.context;check(row.reviewContextVersion===1&&selected&&row.status==='saved'&&row.conversationId===selected.threadId&&row.revision===context.sourceRevision+1&&equal(row.reviewRange,context.range,['from','to'])&&row.sourceContextSha256===noteDigest(JSON.stringify(context)),'原文读取范围缺少对应实际回执');used.add(row.id);
      check(row.reviewBasis===context.rangeBasis,'回顾日期依据与实际回执不符');if(context.rangeBasis){const prior=contexts.get(context.rangeBasis),receipt=state.operations[context.rangeBasis]?.receipt;check(prior&&prior.threadId===selected.threadId&&receipt?.revision<row.revision&&equal(prior.context.range,context.range,['from','to']),'回顾日期没有同会话的先前实际读取依据');}
      const eligible=[...references.values()].filter(reference=>{const note=notes.get(reference.noteId);return reference.allowed&&note&&!note.deleted&&note.version===reference.noteVersion&&note.sha256===reference.noteSha256&&reference.sourceDate>=context.range.from&&reference.sourceDate<=context.range.to;});
      check(eligible.length===context.eligibleCount&&new Set(context.sources.map(source=>source.noteId)).size===context.sources.length&&context.sources.reduce((total,source)=>total+Buffer.byteLength(source.content??'','utf8'),0)<=24000,'原文读取数量与当时引用范围不符');
      for(const source of context.sources){const reference=eligible.find(ref=>ref.noteId===source.noteId),note=notes.get(source.noteId);check(object(source)&&Object.keys(source).length===8&&['noteId','path','noteVersion','sha256','sourceDate','referenceVersion','referenceOperationId','content'].every(key=>Object.hasOwn(source,key))&&reference&&typeof source.content==='string'&&noteDigest(source.content)===source.sha256&&source.sha256===note.sha256&&source.noteVersion===note.version&&source.path===note.path&&source.referenceVersion===reference.version&&source.referenceOperationId===reference.operationId&&source.sourceDate===reference.sourceDate,'原文引用与当时版本或许可不符');}
    }
    if(row.status==='saved'&&Number.isSafeInteger(row.noteVersion)&&row.notePath){const id=row.noteId??noteStableId((state.notes??[]).find(note=>notePaths(note).includes(row.notePath)));notes.set(id,{version:row.noteVersion,sha256:row.sha256,path:row.notePath,deleted:row.deleted===true||row.noteAction==='deleteNote'});}
  }
  check(used.size===contexts.size&&state.noteReferences.length===references.size&&new Set(state.noteReferences.map(row=>row.noteId)).size===references.size&&state.noteReferences.every(row=>object(row)&&Object.keys(row).length===refKeys.length&&equal(row,references.get(row.noteId),refKeys)),'原文当前引用清单与实际回执不符');return state;
}
