import type {ChatMessage} from '../ai';
import type {ToolCallResult} from '../agentRuntime';
import {journalOriginalText} from '../features/journal/entry';
import {normalizeJournalDate} from '../date';
const literal=(text:string)=>text.replace(/[&<>]/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]!).replace(/[\\`*_{}\[\]()#+.!|~$=-]/gu,'\\$&');
/** A candidate literal quotation, never a preference inference or write claim.
 * The caller revalidates the original source token and the full user request. */
export function authorOriginalReply(messages:readonly ChatMessage[],results:ReadonlyMap<string,ToolCallResult>,allowQuery=false):{reply:string;sourceOutput:string;sourceKind:'inspect'|'query'}|undefined{
 const calls=new Map(messages.flatMap(m=>m.tool_calls??[]).map(c=>[c.id,c.function]));
 for(const message of [...messages].reverse()){
  if(message.role!=='tool')continue;const call=calls.get(message.tool_call_id??'');if(!call)continue;
  const result=results.get(message.tool_call_id??'');if(!result?.success||result.actions.length||result.receipt||result.output!==message.content)continue;
  if(allowQuery&&['query_vault','get_summaries'].includes(call.name)){
   if(call.name!=='query_vault')return;
   try{const args=JSON.parse(call.arguments);if(args.domain!=='journal'||!['get','search'].includes(args.operation))return;
    const text=result.output,end=text.indexOf('\n\n');if(!text.startsWith('### Journal Source\n')||end<0||text.includes('\n### Journal Source\n'))return;
    const header=text.slice(0,end),date=header.match(/^- date: (\d{4}-\d{2}-\d{2})$/mu)?.[1],path=header.match(/^- path: (.+)$/mu)?.[1];
    if(!date||normalizeJournalDate(date)!==date||!path||!header.includes('- source: vault')||/protectedTextPage:|bodyStatus:/u.test(header))return;
    const body=text.slice(end+2);if(/前文已省略|内容已截断|已省略的内容/u.test(body))return;
    const original=journalOriginalText(body).trim();if(!original||original.length>1600)return;
    return{sourceOutput:result.output,sourceKind:'query',reply:'笔记日期：'+date+'；来源：'+literal(path)+'\n本人原话：\n> '+literal(original).replace(/\r?\n/gu,'\n> ')};
   }catch{return;}
  }
  if(call.name!=='inspect_note_understanding_source')continue;
  try{const data=JSON.parse(result.output);if(typeof data.sourceToken!=='string'||typeof data.path!=='string'||typeof data.text!=='string')continue;
   const original=journalOriginalText(data.text).trim();if(!original||original.length>1600)return;
   return{sourceOutput:result.output,sourceKind:'inspect',reply:'笔记日期：'+(data.documentDate??'未标注')+'；来源：'+literal(data.path)+'\n本人原话：\n> '+literal(original).replace(/\r?\n/gu,'\n> ')};
  }catch{/* No source result means no original-word candidate. */}
 }
}
