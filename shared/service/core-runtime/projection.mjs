import{taskFormPlanView}from'./task-form-fields.mjs';
/** Rebuild the protocol read model from canonical core records; never writes task facts. */
export function projectCoreTasks(state,tasks,recordRevision,taskFormUtilities){
  state.coreTaskVersions??={};state.coreTaskCaptures??={};
  const present=new Set(tasks.map(task=>task.id));
  for(const [id,row]of Object.entries(state.coreTaskVersions))if(row.present&&!present.has(id))state.coreTaskVersions[id]={...row,present:false,version:row.version+1};
  state.tasks=tasks.map(task=>{
    const hash=recordRevision(task),prior=state.coreTaskVersions[task.id],version=prior&&prior.present&&prior.hash===hash?prior.version:(prior?.version??0)+1;
    state.coreTaskVersions[task.id]={hash,version,present:true};
    return {...taskFormPlanView(task,taskFormUtilities),id:task.id,
      version,captureId:state.coreTaskCaptures[task.id]??null,createdAt:task.createdAt,updatedAt:task.updatedAt,
      dueDate:task.dueDate,dueTime:task.dueTime,completed:task.status==='completed',completedAt:task.status==='completed'?task.completedAt:null,
      priority:task.priority,quadrant:task.quadrant,category:task.category,project:task.project,note:task.note,
      repeatUnit:task.repeatUnit,repeatInterval:task.repeatInterval,repeatUntil:task.repeatUntil,sortOrder:task.sortOrder,
      status:task.status,...(task.ideaId?{ideaId:task.ideaId,sourceNotePath:task.sourceNotePath??''}:{}),coreRecordRevision:hash};
  });
  return state;
}

/** Memory display is also derived from canonical facts, including forgotten suppression records. */
export function projectCoreMemories(state,records,recordRevision){
  state.coreMemoryVersions??={};
  const present=new Set(records.map(record=>record.id));
  for(const[id,row]of Object.entries(state.coreMemoryVersions))if(row.present&&!present.has(id))state.coreMemoryVersions[id]={...row,present:false,version:row.version+1};
  state.memories=records.map(record=>{
    const hash=recordRevision(record),prior=state.coreMemoryVersions[record.id],version=prior?.present&&prior.hash===hash?prior.version:(prior?.version??0)+1;
    state.coreMemoryVersions[record.id]={hash,version,present:true};
    return{id:record.id,content:record.content,kind:record.kind,status:record.status,version,coreRecordRevision:hash,
      confirmedAt:record.confirmedAt??null,updatedAt:record.updatedAt,sourceBound:!!record.sourceBinding};
  });
  return state;
}
