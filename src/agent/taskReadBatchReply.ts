import type {AiToolCall,ChatMessage} from '../ai';
import type {ToolCallResult} from '../agentRuntime';
import {formatTaskListReply} from '../features/tasks/planTools';
import {completedTasksReply} from '../features/stats/completedTasksReply';
import {taskSummaryReply} from '../features/stats/taskSummaryReply';
import {taskMetricMeaning} from '../features/stats/taskMetricMeaning';

/** Retain the original top-N read after a count-only round. The caller must
 * still check the complete user request before ending the conversation. */
export function priorityReadContinuationReply(messages:readonly ChatMessage[],calls:readonly AiToolCall[],results:readonly ToolCallResult[],today:string):string|undefined{
 if(calls.length!==1||calls[0].name!=='list_tasks')return;
 const result=results.find(row=>row.callId===calls[0].id);if(!result?.success||result.receipt||result.actions.length)return;
 try{
  const facts=JSON.parse(result.output);if(facts.order!=='priority'||facts.projection==='counts'||facts.status!=='active'||facts.query||facts.dueStatus||facts.offset||!Array.isArray(facts.tasks))return;
  const outputs=new Map(messages.filter(m=>m.role==='tool').map(m=>[m.tool_call_id,m.content]));
  for(const message of messages)for(const call of message.tool_calls??[]){
   if(call.function.name!=='list_tasks'||!outputs.has(call.id))continue;
   const args=JSON.parse(call.function.arguments),count=JSON.parse(outputs.get(call.id)!);
   if(args.answerMode!=='counts'||args.order!=='priority'||args.offset||!Number.isSafeInteger(args.limit)||args.limit<1||args.limit>30
    ||count.projection!=='counts'||count.date!==facts.date||count.status!=='active'||count.query||count.dueStatus||count.scope!==facts.scope||facts.tasks.length<Math.min(args.limit,facts.count))continue;
   return formatTaskListReply(JSON.stringify({...facts,tasks:facts.tasks.slice(0,args.limit)}),today);
  }
 }catch{/* Failed or incompatible reads cannot supply a candidate. */}
}

/** Compose only model-declared factual reads. A write, an explanation, a
 * grouped result or an incomplete read must continue through the agent. */
export function taskReadBatchReply(calls:readonly AiToolCall[],results:readonly ToolCallResult[],today:string):string|undefined{
  if(calls.length<2||results.length!==calls.length)return;
  const blocks:string[]=[];
  for(const call of calls){
    const result=results.find(result=>result.callId===call.id);
    if(!result?.success||result.receipt||result.actions.length)return;
    const args=call.arguments;let text:string|undefined;
    if(call.name==='get_stats'&&args.domain==='tasks'&&args.groupBy===undefined){
      if(args.directReply==='completed_tasks')text=completedTasksReply(result.output,today);
      else if(args.directReply==='task_summary')text=taskSummaryReply(result.output,today);
      else if(args.directReply==='task_meaning')text=taskMetricMeaning(result.output);
    }else if(call.name==='list_tasks'&&['facts','counts'].includes(String(args.answerMode))&&args.directReply!==false){
      if(args.answerMode==='facts'&&typeof args.query==='string'&&args.query.trim())return;
      const body=formatTaskListReply(result.output,today);
      if(body)text=(args.answerMode==='counts'?'任务数量：\n':'任务清单：\n')+body;
    }
    if(!text)return;blocks.push(text);
  }
  return blocks.join('\n\n');
}
