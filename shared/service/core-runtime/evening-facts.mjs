import {assertFictional} from '../feishu-fictional/morning-push.mjs';
import {historyDigest} from '../history.mjs';
import {assertFictionalModelHost} from './local-http-provider.mjs';

/** Read-only source for the future evening outbox. No assessment or task write. */
export async function readFictionalEveningFacts(service,date){
 assertFictional(service);
 return service.store.withSnapshot(snapshot=>readCoreEveningFacts(service.store.backend.host,date,snapshot.revision,snapshot.tasks));
}
/** Internal caller already owns the shared writer/snapshot barrier. */
export async function readCoreEveningFacts(host,date,sourceRevision,projectedTasks=[]){
 assertFictionalModelHost(host);
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw Error('Invalid evening source date');
 const core=host.core,store=host.store;
 for(const name of ['eveningReason','eveningTaskCandidates','dashboardContextData','contextDataPolicy','advanceCompensationDebt','summarizeCompensationDebt','compensationSummaryLine'])if(typeof core[name]!=='function')throw Error('The canonical core is missing its original evening source');
  const policy=core.contextDataPolicy(store);
  const read=async()=>{
   const board=await store.getTaskDashboard(date,{forContext:true}),context=core.dashboardContextData(board);
   if(!context||context.policy!==policy||core.contextDataPolicy(store)!==policy||await core.hasPendingFactOperation(store))throw Error('Evening sources changed or are unavailable for a stable read');
   const debt=context.tasks.available?core.summarizeCompensationDebt(core.advanceCompensationDebt(board.tasks,board.habits.map(row=>row.habit),date,store.settings.habitCompensation),date):null;
   const source={date,coreSource:host.manifest.coreCommit,sourceRevision,
    tasksAvailable:context.tasks.available,habitsAvailable:context.habits.available,taskScopeFiltered:!!context.tasks.filtered,
    actionableTasks:context.tasks.available?core.eveningTaskCandidates(board).slice(0,3).map(task=>{const row=projectedTasks.find(row=>row.id===task.id);if(!row||row.coreRecordRevision!==core.recordRevision(task))throw Error('Evening task version differs from its canonical source');return{id:task.id,title:task.title,version:row.version,coreRecordRevision:row.coreRecordRevision};}):[],
    text:core.eveningReason(board),debt,debtText:debt?core.compensationSummaryLine(debt):'补偿欠账暂时无法核对。'};
   return{...source,sourceDigest:historyDigest({source,board,policy})};
  };
  const first=await read(),second=await read();
  if(historyDigest(first)!==historyDigest(second))throw Error('Evening sources changed; no notification was published');
  return first;
}
