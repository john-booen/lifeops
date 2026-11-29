import {canonicalNotePath,noteDigest,noteIdentity,noteStableId,notePaths} from './notes.mjs';
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const id=value=>typeof value==='string'&&value.length>0;
function check(value,message){if(!value)throw Error(message);}
function unique(rows,key,label){const values=rows.map(row=>row?.[key]);check(values.every(id)&&new Set(values).size===values.length,label+'编号重复或缺失');}

/** Shared protocol relationships only; canonical tasks stay with the original core. */
export function validateProtocolRecords(state){
  check(object(state)&&state.fixtureOnly===true&&Number.isSafeInteger(state.revision)&&state.revision>=0,'备份不是有效的虚构服务状态');
  for(const name of ['captures','conversations','tasks','confirmations'])check(Array.isArray(state[name]),'备份缺少记录清单：'+name);
  check(Array.isArray(state.notes??[])&&Array.isArray(state.noteConflicts??[]),'备份笔记清单无效');
  check(object(state.operations)&&Object.keys(state.operations).length===state.revision,'备份缺少完整操作去重记录，不能用可读镜像恢复');
  const revisions=new Set();
  for(const [operationId,row]of Object.entries(state.operations)){
    check(/^[a-zA-Z0-9-]{1,80}$/u.test(operationId)&&object(row)&&/^[a-f0-9]{64}$/u.test(row.digest),'操作去重校验无效');
    const receipt=row.receipt;check(object(receipt)&&receipt.persisted===true&&receipt.operationId===operationId&&Number.isSafeInteger(receipt.revision)&&receipt.revision>=1&&receipt.revision<=state.revision&&!revisions.has(receipt.revision)&&['saved','pending','conflict'].includes(receipt.status),'操作保存回执无效');revisions.add(receipt.revision);
  }
  for(const [name,label]of [['captures','灵感'],['conversations','会话'],['tasks','任务'],['confirmations','确认']])unique(state[name],'id',label);
  const threads=new Set(state.conversations.map(row=>row.id));
  check(state.conversations.length===state.captures.length&&new Set(state.captures.map(row=>row.conversationId)).size===state.captures.length,'灵感与会话数量不一致');
  for(const capture of state.captures){
    const thread=state.conversations.find(row=>row.id===capture.conversationId),receipt=state.operations[capture.id.slice('capture-'.length)]?.receipt;
    check(capture.id.startsWith('capture-')&&typeof capture.content==='string'&&threads.has(capture.conversationId)&&thread?.messages?.[0]?.role==='user'&&thread.messages[0].content===capture.content&&receipt?.captureId===capture.id&&receipt.conversationId===capture.conversationId,'灵感原话、会话或保存回执缺失');
  }
  for(const thread of state.conversations)check(Array.isArray(thread.messages)&&thread.messages.every(m=>object(m)&&['user','assistant'].includes(m.role)&&typeof m.content==='string'&&['phone','mac-a','mac-b'].includes(m.client)),'会话原话缺失');
  return state;
}

export function validateNoteRecords(state){
  check([0,1].includes(state.noteLifecycleVersion??0),'不支持的备份笔记协议');
  const reservedPaths=new Map(),noteIds=new Set();
  for(const note of state.notes??[]){
    const stableId=noteStableId(note),history=notePaths(note);
    check(canonicalNotePath(note.path)===note.path&&typeof note.content==='string'&&noteDigest(note.content)===note.sha256&&Number.isSafeInteger(note.version)&&note.version>=1,'笔记原文、路径或版本无效');
    check(/^note-[a-zA-Z0-9-]{1,100}$/u.test(stableId)&&!noteIds.has(stableId)&&Array.isArray(history)&&history.length>0&&history.at(-1)===note.path,'笔记稳定编号或名称历史无效');noteIds.add(stableId);
    for(const path of history){check(canonicalNotePath(path)===path,'笔记历史路径无效');const key=noteIdentity(path);check(!reservedPaths.has(key)||reservedPaths.get(key)===stableId,'笔记历史名称冲突');reservedPaths.set(key,stableId);}
    const saved=Object.values(state.operations).map(row=>row.receipt).filter(receipt=>receipt.status==='saved'&&(receipt.noteId?receipt.noteId===stableId:history.includes(receipt.notePath))).sort((a,b)=>a.noteVersion-b.noteVersion);
    check(saved.length===note.version&&saved.every((receipt,index)=>receipt.noteVersion===index+1),'笔记版本与保存回执不一致');
    let deleted=false,path=history[0];const observedPaths=[path];
    for(const receipt of saved){
      const action=receipt.noteAction??'putNote';check(['putNote','renameNote','deleteNote','restoreNote'].includes(action),'笔记操作类型无效');
      if(action==='renameNote'){check(!deleted&&receipt.previousPath===path&&receipt.notePath!==path&&receipt.originalPreserved===true,'笔记改名链不完整');path=receipt.notePath;observedPaths.push(path);}
      else if(action==='deleteNote'){check(!deleted&&receipt.originalPreserved===true,'笔记删除链不完整');deleted=true;}
      else if(action==='restoreNote'){check(deleted&&receipt.originalPreserved===true,'笔记恢复链不完整');deleted=false;}
      else check(!deleted,'删除后的笔记未经恢复就被修改');
      check(receipt.notePath===path,'笔记回执名称与历史不一致');
    }
    check(path===note.path&&JSON.stringify(observedPaths)===JSON.stringify(history)&&deleted===!!note.deletedAt&&saved.at(-1).sha256===note.sha256,'笔记最终名称、删除状态或校验与回执不一致');
    if(saved.some(receipt=>receipt.noteAction&&receipt.noteAction!=='putNote'))check(state.noteLifecycleVersion===1,'缺少笔记生命周期协议');
  }
  const allReserved=[...reservedPaths.keys()];for(const path of allReserved)check(!allReserved.some(other=>other!==path&&(path.startsWith(other+'/')||other.startsWith(path+'/'))),'备份笔记路径存在文件/目录冲突');
  unique(state.noteConflicts??[],'id','笔记冲突');
  for(const conflict of state.noteConflicts??[]){
    const receipt=state.operations[conflict.id.slice('note-conflict-'.length)]?.receipt;
    check(conflict.id.startsWith('note-conflict-')&&typeof conflict.content==='string'&&conflict.originalPreserved===true&&receipt?.status==='conflict'&&receipt.conflictId===conflict.id&&receipt.notePath===conflict.path,'竞争原话或冲突回执缺失');
  }
  return state;
}

export function validateSharedProtocolState(state){validateProtocolRecords(state);validateNoteRecords(state);return state;}
