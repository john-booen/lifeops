import{createHash}from'node:crypto';
import{historyDigest}from'../history.mjs';
import{fictionalCoreReviewReply}from'../source-read-view.mjs';
import{sharedOriginalPath}from'./shared-originals.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const sha=v=>createHash('sha256').update(v).digest('hex');
export const sourceContextSha=context=>sha(JSON.stringify(context));
export function emptySourceRead(context){return{version:1,contextSha256:sourceContextSha(context),eligibleCount:context.eligibleCount,selectedCount:context.sources.length,omittedCount:context.omittedCount,calls:[]};}
export function sourceReadCall(call,result,sources){return{callId:call.id,toolName:call.name,argumentsSha256:historyDigest(call.arguments),outputSha256:sha(result.output),success:result.success,sources:structuredClone(sources)};}

/** Match the host-owned report with the original durable tool result, including exact excerpts. */
export function validateCoreSourceReads(state,mailbox,settings){
  const reviews=state.conversations.flatMap(thread=>thread.messages.filter(m=>m.coreSourceRead!==undefined).map(message=>({thread,message})));
  for(const{thread,message}of reviews){
    const context=message.reviewContext,proof=message.coreSourceRead,receipt=state.operations[message.commandId]?.receipt;
    check(state.coreProtocolVersion===1&&context&&proof&&historyDigest({...proof,calls:[]})===historyDigest(emptySourceRead(context))&&Array.isArray(proof.calls),'原文读取回执与所选范围不一致');
    check(message.content===fictionalCoreReviewReply(context,proof)&&receipt?.coreSourceReadSha256===historyDigest(proof),'原文读取展示缺少相同实际回执');
    const job=mailbox.jobs.find(j=>j.request.id==='shared-'+message.commandId);
    check(job?.status==='complete'&&job.sourceRead&&job.request.conversationId===thread.id&&historyDigest(job.sourceRead)===historyDigest(proof),'原文读取回执缺少核心信箱证据');
    const calls=job.calls.filter(c=>c.name==='get_summaries');
    check(calls.length===proof.calls.length&&new Set(proof.calls.map(c=>c.callId)).size===proof.calls.length,'原文读取回执缺少对应工具调用');
    for(const call of proof.calls){
      const original=calls.find(c=>c.id===call.callId);
      check(original?.result&&Object.keys(call).length===6&&call.toolName==='get_summaries'&&call.argumentsSha256===historyDigest(original.arguments)&&call.outputSha256===sha(original.result.output)&&call.success===original.result.success&&Array.isArray(call.sources),'原文读取回执与核心工具结果不同');
      let notes=[];try{notes=JSON.parse(original.result.output).originalEvidence?.notes??[];}catch{}
      check(new Set(call.sources.map(s=>s.noteId)).size===call.sources.length,'原文读取来源重复');
      for(const row of call.sources){
        const selected=context.sources.find(s=>s.noteId===row.noteId),note=notes.find(n=>n.path===row.virtualPath);
        check(selected&&note&&settings&&row.virtualPath===sharedOriginalPath(settings,selected)&&call.success===true&&typeof note.text==='string'&&note.text===row.excerpt&&note.truncated===row.truncated&&note.date===row.sourceDate,'原文读取片段与实际工具结果不同');
        const{content,...identity}=selected;
        check(historyDigest({...row,virtualPath:undefined,excerpt:undefined,truncated:undefined})===historyDigest(identity),'原文读取版本或引用身份不匹配');
      }
    }
  }
  for(const thread of state.conversations)for(const message of thread.messages)if(message.reviewContext)check(message.coreSourceRead,'同核原文回顾缺少实际读取回执');
  return state;
}
