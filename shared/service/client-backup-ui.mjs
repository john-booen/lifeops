import {taskDraftText} from './task-drafts.mjs';
import {activityDraftText} from './activity-drafts.mjs';
import {commandOriginalText} from './client-backup.mjs';
import {makeClientBackup,verifyClientBackup,mergeClientBackup,readClientSnapshot,restoreClientBackup} from './client-backup.mjs';
export function createLocalBackupUI({db,client,withMaintenance,onRestored,prepareImport}){
 const $=id=>document.getElementById(id);let shown=null;const status=text=>{$('local-backup-status').textContent=text;};
 $('local-backup-export').onclick=async()=>{try{await withMaintenance(async()=>{const snapshot=await readClientSnapshot(db,client),backup=await makeClientBackup(snapshot),link=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'}));link.href=url;link.download='lifeops-fictional-local-'+client+'-'+new Date().toISOString().replaceAll(':','-')+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status('本机备份已准备下载：'+snapshot.queue.filter(row=>row.status==='pending').length+'条待发、'+snapshot.drafts.length+'篇笔记草稿、'+(snapshot.captureDrafts?.length??0)+'条未提交灵感、'+(snapshot.chatDrafts?.length??0)+'段未发会话、'+(snapshot.activityDrafts?.length??0)+'份习惯或想法输入、'+(snapshot.taskDrafts?.length??0)+'份任务输入。请保管下载文件，其中含原话，不含设备登录。');});}catch(error){status(error.message);}};
 $('local-backup-file').onchange=async()=>{
  shown=null;const file=$('local-backup-file').files[0];if(!file)return;
  try{if(file.size>40*1024*1024+1024)throw Error('文件超过本机备份首版限制，现有内容保留');let verified=await verifyClientBackup(await file.text());const current=await readClientSnapshot(db,client);if(prepareImport)verified=await prepareImport(verified,current);const preview=mergeClientBackup(current,verified);shown=verified;
   $('local-backup-preview').replaceChildren();for(const row of verified.snapshot.queue.filter(row=>row.status==='pending')){const block=document.createElement('pre');block.className='note-preview';block.textContent=commandOriginalText(row.command);$('local-backup-preview').append(block);}
   for(const draft of verified.snapshot.drafts){const block=document.createElement('pre');block.className='note-preview';block.textContent=(draft.path||'未命名笔记草稿')+'\n'+draft.content;$('local-backup-preview').append(block);}
   for(const draft of verified.snapshot.captureDrafts??[]){const block=document.createElement('pre');block.className='note-preview';block.textContent='未提交的本机灵感草稿\n'+draft.content;$('local-backup-preview').append(block);}
   for(const draft of verified.snapshot.chatDrafts??[]){const block=document.createElement('pre');block.className='note-preview';block.textContent='未发送的会话草稿（仍属于原会话）\n'+draft.content;$('local-backup-preview').append(block);}
   for(const draft of verified.snapshot.activityDrafts??[]){const block=document.createElement('pre');block.className='note-preview';block.textContent='未提交的习惯或想法输入\n'+activityDraftText(draft);$('local-backup-preview').append(block);}
   for(const draft of verified.snapshot.taskDrafts??[]){const block=document.createElement('pre');block.className='note-preview';block.textContent='未提交的任务输入\n'+taskDraftText(draft);$('local-backup-preview').append(block);}
   $('local-backup-summary').textContent='将补入'+preview.stats.newPending+'条待发、'+preview.stats.newDrafts+'篇笔记草稿、'+(preview.stats.newCaptureDrafts??0)+'条未提交灵感、'+(preview.stats.newChatDrafts??0)+'段未发会话、'+(preview.stats.newActivityDrafts??0)+'份习惯或想法输入、'+(preview.stats.newTaskDrafts??0)+'份任务输入；'+preview.stats.existingOperations+'条已有操作跳过。不同草稿保留双方，不替换当前稿。';$('local-backup-error').textContent='';$('local-backup-dialog').showModal();
  }catch(error){status(error.message);}finally{$('local-backup-file').value='';}
 };
 $('local-backup-cancel').onclick=()=>{shown=null;$('local-backup-dialog').close();};
 $('local-backup-apply').onclick=async()=>{const verified=shown;if(!verified)return;try{await withMaintenance(async()=>{const result=await restoreClientBackup(db,client,verified);shown=null;$('local-backup-dialog').close();await onRestored(result);status('已恢复到本机：'+result.stats.newPending+'条待发、'+result.stats.newDrafts+'篇笔记草稿、'+(result.stats.newCaptureDrafts??0)+'条未提交灵感、'+(result.stats.newChatDrafts??0)+'段未发会话、'+(result.stats.newActivityDrafts??0)+'份习惯或想法输入、'+(result.stats.newTaskDrafts??0)+'份任务输入。现有稿保留；请点“同步”重新核对接入后继续。');},true);}catch(error){$('local-backup-error').textContent='恢复未完成：'+error.message;}};
}
