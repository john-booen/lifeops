import type {ChatMessage} from '../ai';
import type {ToolCallResult} from '../agentRuntime';
import {journalOriginalText} from '../features/journal/entry';
const literal=(text:string)=>text.replace(/[&<>]/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]!).replace(/[\\`*_{}\[\]()#+.!|~$=-]/gu,'\\$&');
/** A candidate literal quotation, never a preference inference or write claim.
 * The caller revalidates the original source token and the full user request. */
export function authorOriginalReply(messages:readonly ChatMessage[],results:ReadonlyMap<string,ToolCallResult>):{reply:string;sourceOutput:string}|undefined{
 const calls=new Map(messages.flatMap(m=>m.tool_calls??[]).map(c=>[c.id,c.function.name]));
 for(const message of [...messages].reverse()){
  if(message.role!=='tool'||calls.get(message.tool_call_id??'')!=='inspect_note_understanding_source')continue;
  const result=results.get(message.tool_call_id??'');if(!result?.success||result.actions.length||result.receipt||result.output!==message.content)continue;
  try{const data=JSON.parse(result.output);if(typeof data.sourceToken!=='string'||typeof data.path!=='string'||typeof data.text!=='string')continue;
   const original=journalOriginalText(data.text).trim();if(!original||original.length>1600)return;
   return{sourceOutput:result.output,reply:'笔记日期：'+(data.documentDate??'未标注')+'；来源：'+literal(data.path)+'\n本人原话：\n> '+literal(original).replace(/\r?\n/gu,'\n> ')};
  }catch{/* No source result means no original-word candidate. */}
 }
}
