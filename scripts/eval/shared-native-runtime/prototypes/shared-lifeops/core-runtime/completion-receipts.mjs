import {createHash} from 'node:crypto';
import {originalUndo} from './create-batch.mjs';

const check=(value,message)=>{if(!value)throw Error('完成回执'+message);};
const sha=value=>value===null?'absent':createHash('sha256').update(value).digest('hex');

/** Reconcile display receipts with the original completion transaction, not another task engine. */
export function validateCompletionReceipts(state,ledger,taskDbPath,core,currentTasks){
  const records=new Map((ledger.records??[]).map(row=>[row.operationId,row]));
  const completions=Object.entries(state.operations).flatMap(([id,row])=>{
    const record=records.get('shared:'+id);
    return record?.toolName==='shared_set_task_completion'||row.receipt?.taskAction==='setCompletion'?[{id,receipt:row.receipt,record}]:[];
  });
  if(!completions.length)return;
  check(completions.every(({record})=>record?.toolName==='shared_set_task_completion'),'缺少原完成操作');
  const wanted=new Set(completions.map(({record})=>record.arguments.expectedRevision)),revisions=new Map(),snapshots=new Map();
  const index=tasks=>{for(const task of tasks){const revision=core.recordRevision(task);if(wanted.has(revision))revisions.set(task.id+':'+revision,task);}};
  index(currentTasks);
  for(const record of records.values()){
    if(!record.result?.undo&&!record.archivedRevertedUndo)continue;
    const undo=originalUndo(record),file=undo.kind==='restore_guarded_files'&&undo.files.find(row=>row.path===taskDbPath);
    if(!file)continue;
    check((file.before===null||typeof file.before==='string')&&(file.after===null||typeof file.after==='string')&&sha(file.before)===file.beforeHash&&sha(file.after)===file.afterHash,'原任务快照无效');
    const before=file.before===null?[]:JSON.parse(file.before).tasks,after=file.after===null?[]:JSON.parse(file.after).tasks;
    check(Array.isArray(before)&&Array.isArray(after),'原任务快照缺少记录');index(before);index(after);snapshots.set(record.operationId,{before,after});
  }
  for(const{id,receipt,record}of completions){
    const args=record.arguments;
    if(receipt.reminder)check(args.expectedRevision===receipt.reminder.reference.taskRevision&&args.taskId===receipt.reminder.reference.taskId,'提醒与原完成操作的版本不同');
    check(['verified','reverted'].includes(record.status)&&record.result?.success&&receipt.status==='saved'
      &&receipt.coreOperationId==='shared:'+id&&receipt.taskAction==='setCompletion'&&receipt.taskId===args.taskId
      &&typeof args.completed==='boolean'&&receipt.completed===args.completed&&typeof receipt.changed==='boolean'
      &&Number.isSafeInteger(receipt.taskVersion)&&receipt.taskVersion>0,'与原完成操作不同');
    const snapshot=snapshots.get(record.operationId),before=revisions.get(args.taskId+':'+args.expectedRevision);
    check(before,'缺少原任务版本依据');
    const after=snapshot?snapshot.after.find(task=>task.id===args.taskId):before;
    check(after&&(!snapshot||snapshot.before.some(task=>task.id===args.taskId&&core.recordRevision(task)===args.expectedRevision)),'与原任务版本不同');
    check(receipt.changed===(core.recordRevision(after)!==args.expectedRevision),'变更标记与原事务不同');
    check((after.status==='completed')===receipt.completed&&receipt.completedAt===(receipt.completed?after.completedAt:null),'完成状态或时间与原事务不同');
  }
}
