import type { AiChatResult, AiToolDefinition, ChatMessage } from "../ai";
import { startsReadOnlyLookup } from "./readOnlyTaskLookup";

/** An explicit lookup inside memory needs a real read, not the shortened prompt. */
export function requestedMemoryLookup(message: string): boolean {
  return startsReadOnlyLookup(message) && (message.includes("记忆里") || message.includes("记忆中"));
}

export function memoryLookupTool(tool: AiToolDefinition): AiToolDefinition {
  return { ...tool, description: "按本轮明确对象读取当前个人记忆；用对象关键词查询，初始上下文省略不表示不存在。",
    parameters: { type:'object',additionalProperties:false,properties: {
      domain: { type: "string", enum: ["memory"] }, operation: { type: "string", enum: ["get"] },
      query: { type: "string", minLength: 1, maxLength: 120, description: "本轮点名对象的关键词，不填整句问题。" }
    }, required: ["domain", "operation", "query"] }
  };
}

/** Invalid scoped lookup frames are never reads or mutation authority. */
export function requiredMemoryRepairMessages(messages:ChatMessage[],response:AiChatResult):ChatMessage[]{
  const calls=response.toolCalls.map((call,index)=>({id:`unexecuted-memory-${index}`,type:'function' as const,function:{name:call.name,arguments:JSON.stringify(call.arguments)}}));
  return [...messages,{role:'assistant',content:response.content,...(calls.length?{tool_calls:calls}:{})},
    ...calls.map(call=>({role:'tool' as const,tool_call_id:call.id,content:JSON.stringify({success:false,executed:false,error:'当前只允许query_vault读取memory/get；只传domain、operation、对象关键词query，不传range、path、日期或其他领域字段。没有读取或保存任何资料。'})})),
    {role:'system',content:'本轮要求查询点名的已有个人记忆。刚才的回复未按所给工具合同执行，不能认定记录不存在。只修正调用一次query_vault({domain:"memory",operation:"get",query:对象关键词})，不查询其他领域，不写入；不能从初始截短的上下文猜结果。'}];
}
