import {createHash} from 'node:crypto';

export class NoteError extends Error {
  constructor(message,status=400){super(message);this.status=status;}
}
function check(value,message,status){if(!value)throw new NoteError(message,status);}
export function canonicalNotePath(value){
  check(typeof value==='string'&&value.length<=240,'笔记路径无效');
  const path=value.normalize('NFC'),parts=path.split('/');
  check(parts.length<=8&&parts.every(part=>part&&part!=='.'&&part!=='..'&&!part.startsWith('.')&&!/[\\:\u0000-\u001f]/u.test(part))&&/\.md$/iu.test(path),'只同步共享笔记目录内的Markdown笔记');
  return path;
}
export const noteDigest=content=>createHash('sha256').update(content).digest('hex');
export const noteIdentity=path=>canonicalNotePath(path).toLowerCase();
export const noteStableId=note=>{check(typeof note?.id==='string'&&/^note-[a-zA-Z0-9-]{1,100}$/u.test(note.id),'笔记稳定编号无效');return note.id;};
export const notePaths=note=>{check(Array.isArray(note.pathHistory)&&note.pathHistory.length>0,'笔记名称历史无效');return note.pathHistory;};
const owner=(notes,path)=>notes.find(note=>notePaths(note).some(prior=>noteIdentity(prior)===noteIdentity(path)));
function available(notes,path,except){
  const key=noteIdentity(path);
  for(const note of notes){if(note===except)continue;for(const prior of notePaths(note)){
    const reserved=noteIdentity(prior);check(key!==reserved&&!key.startsWith(reserved+'/')&&!reserved.startsWith(key+'/'),'目标名称已使用或保留在历史中，请换一个名称',409);
  }}
}

/** A rename keeps one stable record; deletion retains a tombstone and its original bytes. */
export function applyNoteLifecycle(state,command){
  const path=canonicalNotePath(command.path),current=owner(state.notes??[],path);
  check(current,'笔记不存在，未改变共享记录',404);
  check(noteIdentity(current.path)===noteIdentity(path),'笔记已经改名，请重新查看当前名称',409);
  check(Number.isSafeInteger(command.expectedVersion)&&command.expectedVersion===current.version&&command.expectedSha256===current.sha256,'笔记已更新，请重新核对当前原文后操作',409);
  const at=new Date().toISOString(),next={...current,id:noteStableId(current),pathHistory:[...notePaths(current)],version:current.version+1,client:command.client,updatedAt:at};
  if(command.type==='renameNote'){
    check(!current.deletedAt,'笔记已删除，请先恢复',409);
    const target=canonicalNotePath(command.toPath);check(target!==current.path,'名称没有改变',409);
    available(state.notes,target,current);
    check(!notePaths(current).some(prior=>noteIdentity(target).startsWith(noteIdentity(prior)+'/')||noteIdentity(prior).startsWith(noteIdentity(target)+'/')),'笔记名称不能与历史文件形成目录冲突',409);
    // An old alias is reserved, including for this record; only spelling changes are allowed.
    check(noteIdentity(target)===noteIdentity(current.path)||!notePaths(current).some(prior=>noteIdentity(prior)===noteIdentity(target)),'原名称保留在历史中，请选择新名称',409);
    next.path=target;next.pathHistory.push(target);
  }else if(command.type==='deleteNote'){
    check(!current.deletedAt,'笔记已经删除，原文仍可恢复',409);next.deletedAt=at;
  }else if(command.type==='restoreNote'){
    check(current.deletedAt,'笔记未删除，无需恢复',409);delete next.deletedAt;
  }else throw new NoteError('不支持的笔记操作');
  state.notes[state.notes.indexOf(current)]=next;state.noteLifecycleVersion=1;
  return {status:'saved',noteId:next.id,notePath:next.path,noteVersion:next.version,sha256:next.sha256,noteAction:command.type,
    ...(command.type==='renameNote'?{previousPath:current.path}:{}),deleted:!!next.deletedAt,originalPreserved:true};
}

/** Preserve an overlapping original as a durable conflict; never silently choose the last writer. */
export function applyNoteCommand(state,command){
  const requestedPath=canonicalNotePath(command.path);
  check(typeof command.content==='string'&&Buffer.byteLength(command.content,'utf8')<=16000,'笔记内容超过首版16KB限制');
  check(Number.isSafeInteger(command.expectedVersion)&&command.expectedVersion>=0,'必须提供实际读取的笔记版本');
  state.notes??=[];state.noteConflicts??=[];
  const current=owner(state.notes,requestedPath);
  const path=current?.path??requestedPath,version=current?.version??0,at=new Date().toISOString();
  if(command.expectedVersion!==version||current?.deletedAt||(current&&noteIdentity(current.path)!==noteIdentity(requestedPath))){
    const conflict={id:'note-conflict-'+command.id,path,client:command.client,content:command.content,
      expectedVersion:command.expectedVersion,currentVersion:version,at,originalPreserved:true,
      ...(current?{noteId:noteStableId(current)}:{}),requestedPath,reason:current?.deletedAt?'deleted':current&&noteIdentity(current.path)!==noteIdentity(requestedPath)?'renamed':'version'};
    state.noteConflicts.push(conflict);
    return {status:'conflict',notePath:path,noteVersion:version,conflictId:conflict.id,originalPreserved:true};
  }
  if(!current)available(state.notes,requestedPath);
  const next={id:current?noteStableId(current):'note-'+command.id,path,pathHistory:current?[...notePaths(current)]:[path],content:command.content,version:version+1,sha256:noteDigest(command.content),client:command.client,updatedAt:at};
  if(current)state.notes[state.notes.indexOf(current)]=next;else state.notes.push(next);
  return {status:'saved',noteId:next.id,notePath:path,noteVersion:next.version,sha256:next.sha256,noteAction:'putNote'};
}

export function sharedNotesSnapshot(state){
  return {fixtureOnly:true,revision:state.revision,noteLifecycleVersion:state.noteLifecycleVersion??0,
    notes:structuredClone((state.notes??[]).filter(note=>!note.deletedAt)),deletedNotes:structuredClone((state.notes??[]).filter(note=>note.deletedAt)),conflicts:structuredClone(state.noteConflicts??[])};
}
