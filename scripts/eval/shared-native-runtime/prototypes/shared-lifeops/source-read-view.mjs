/** A fictional transport display, built from canonical read receipts, never model claims. */
export function fictionalCoreReviewReply(context,proof){
  const sources=new Map();for(const call of proof.calls)for(const row of call.sources)sources.set(row.noteId,row);
  const {range,eligibleCount}=context,rows=[...sources.values()];
  let text=`虚构原文核对：${range.from}至${range.to}，当前允许引用${eligibleCount}篇，本轮工具实际返回${rows.length}篇的可读片段。`;
  if(!proof.calls.length)return text+'未取得本轮原文读取回执；允许引用不表示已经读过。旧回答不作为本次依据。';
  if(!rows.length)return text+(eligibleCount?'本轮未取得这些原文的可读片段；不能据此认定没有记录或没有做。':'当前没有符合日期且仍允许引用的原文；旧回答不作为本次依据。');
  if(rows.length<eligibleCount)text+=`另有${eligibleCount-rows.length}篇本轮没有返回可读片段。`;
  text+='以下仅为实际返回的片段；笔记日期不等于事件日期，历史记录不改写当前规则。';
  return text+rows.map(row=>`\n\n${row.sourceDate} · ${row.path}${row.truncated?'（片段已截断）':''}\n${row.excerpt}`).join('');
}
