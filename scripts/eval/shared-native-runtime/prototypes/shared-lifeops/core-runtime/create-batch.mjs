import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {historyDigest} from '../history.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
export function creationBatch(action){
  const calls=action?.type==='tool_batch'?action.toolBatch:null;
  return Array.isArray(calls)&&calls.length>=2&&calls.length<=20&&calls.every(call=>call?.name==='create_task'&&typeof call.arguments?.title==='string'&&call.arguments.title.trim())?calls:null;
}
export const creationBatchOperationId=action=>'confirmed:'+action.id+':create-batch';
export const creationSource=(actionId,index)=>'lifeops-agent-tool:confirmed:'+actionId+':'+index;

/** Original create handlers share one original Runtime fact transaction. */
export function executeCreationBatch(plan,host){
  return host.runtime.executeLocalOperation('shared_confirm_create_batch',{sourceActionId:plan.sourceActionId,toolBatch:plan.calls},async store=>{
    const tool=host.core.getLifeOpsTool('create_task');check(tool?.safety==='direct-write'&&store.runFactOperation,'Original guarded task creation is required');
    for(const [index,call]of plan.calls.entries()){
      const result=await tool.execute(structuredClone(call.arguments),{store,refreshViews:async()=>{}},{operationId:'confirmed:'+plan.sourceActionId+':'+index,source:'system',userMessage:''});
      check(result.success&&!result.actions.length,'整批新建未保存：'+result.output);
    }
  },plan.operationId);
}

export function originalUndo(record){
  if(record.result?.undo)return record.result.undo;
  const archive=record.archivedRevertedUndo;check(archive?.encoding==='gzip-base64-v1'&&Number.isSafeInteger(archive.utf8Bytes)&&archive.utf8Bytes>0&&archive.utf8Bytes<=32_000_000,'整批新建缺少原始事务快照');
  const bytes=Buffer.from(archive.data,'base64');check(bytes.toString('base64')===archive.data,'整批新建事务归档无效');
  const text=gunzipSync(bytes,{maxOutputLength:archive.utf8Bytes});check(text.length===archive.utf8Bytes&&createHash('sha256').update(text).digest('hex')===archive.sha256,'整批新建事务归档校验失败');return JSON.parse(text.toString('utf8'));
}

/** Saved IDs come from the authoritative transaction, not copied display text. */
export function validateCreationBatchReceipts(state,ledger,taskDbPath){
  for(const card of state.confirmations.filter(row=>row.support==='task-create-batch'&&row.status==='saved')){
    const calls=creationBatch(card.action),record=ledger.records?.find(row=>row.operationId===creationBatchOperationId(card.action));
    check(calls&&record&&['verified','reverted'].includes(record.status)&&record.toolName==='shared_confirm_create_batch'&&record.result?.success,'整批新建缺少已核对的核心事务');
    check(record.arguments.sourceActionId===card.sourceActionId&&historyDigest(record.arguments.toolBatch)===historyDigest(calls),'整批新建事务与原卡不一致');
    const undo=originalUndo(record),snapshot=undo.kind==='restore_guarded_files'&&undo.files.find(row=>row.path===taskDbPath)?.after;
    check(typeof snapshot==='string','整批新建缺少原任务快照');const tasks=JSON.parse(snapshot).tasks;
    const ids=calls.map((_,index)=>{const rows=tasks.filter(task=>task.source===creationSource(card.sourceActionId,index));check(rows.length===1,'整批新建原始任务不唯一');return rows[0].id;});
    check(historyDigest(ids)===historyDigest(card.receipt?.taskIds),'整批新建回执任务与核心事务不同');
  }
}
