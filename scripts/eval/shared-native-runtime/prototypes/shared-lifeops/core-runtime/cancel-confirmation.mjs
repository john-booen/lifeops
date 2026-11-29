import {createHash} from 'node:crypto';
import {CommandError} from '../store.mjs';
import {historyDigest} from '../history.mjs';
const check=(v,m,status=409)=>{if(!v)throw new CommandError(m,status);};
const allowed=['id','client','type','confirmationId'];
const chatAllowed=['id','client','type','conversationId','content'];
const reply='已取消这份确认，没有执行提案。原提案和聊天仍保留。';
const cancelReply=card=>card.taskPlanProgress?'已停止剩余安排，已经保存的'+card.taskPlanProgress.taskIds.length+'项任务保留。原提案和聊天仍保留。':reply;
const alreadySaved='这份确认已经保存。取消没有撤销原操作；如需撤销，请另行提出。';

/** Reuse the original desktop literal protocol, bound to one immediately preceding card. */
export function adjacentAgentCancellation(state,command,isLiteral){
  if(command.type!=='chat'||typeof command.content!=='string'||command.reviewRange!==undefined||command.reviewBasis!==undefined||!isLiteral?.(command.content))return null;
  const thread=state.conversations.find(row=>row.id===command.conversationId),last=thread?.messages.at(-1),ids=last?.coreConfirmationIds??[];
  if(last?.role!=='assistant'||!ids.length)return null;
  check(Object.keys(command).every(key=>chatAllowed.includes(key)),'取消请求包含不支持的字段',400);
  if(ids.length!==1)return null;
  const card=state.confirmations.find(row=>row.id===ids[0]);
  check(card?.kind==='core-agent'&&card.conversationId===thread.id,'原确认与当前会话不符');return card;
}
function appendCancellationChat(thread,command,card,text,at){
  thread.messages.push({id:'cancel-user-'+command.id,commandId:command.id,role:'user',content:command.type==='chat'?command.content:'取消这份确认',client:command.client,at},
    {id:'cancel-assistant-'+command.id,commandId:command.id,role:'assistant',content:text,client:command.client,at,coreReceipts:[],coreConfirmationIds:[card.id]});
}

/** Cancels a frozen proposal, never a fact operation or an already saved change. */
export function cancelAgentConfirmation(state,command,at,isLiteral){
  const viaChat=command.type==='chat';
  check(Object.keys(command).every(key=>(viaChat?chatAllowed:allowed).includes(key)),'取消请求包含不支持的字段',400);
  const card=viaChat?adjacentAgentCancellation(state,command,isLiteral):state.confirmations.find(row=>row.id===command.confirmationId);
  check(card?.kind==='core-agent','此入口没有可取消的核心确认',404);
  const thread=state.conversations.find(row=>row.id===card.conversationId);check(thread,'原会话不存在');
  if(card.status==='cancelled'){
    if(viaChat)appendCancellationChat(thread,command,card,cancelReply(card),at);
    return {...structuredClone(card.cancelReceipt),replayed:true};
  }
  if(viaChat&&card.status==='saved'){
    appendCancellationChat(thread,command,card,alreadySaved,at);
    return{status:'saved',confirmationId:card.id,confirmationDecision:'already-saved',conversationId:thread.id,sourceActionId:card.sourceActionId,actionSha256:card.actionSha256};
  }
  check(['pending','blocked'].includes(card.status),'这份确认已经保存；若要撤销，请另行撤销原操作');
  const receipt={status:'saved',confirmationId:card.id,confirmationDecision:'cancelled',conversationId:thread.id,sourceActionId:card.sourceActionId,actionSha256:card.actionSha256};
  card.status='cancelled';card.cancelCommand=structuredClone(command);card.cancelReceipt=structuredClone(receipt);
  appendCancellationChat(thread,command,card,cancelReply(card),at);
  return receipt;
}

export function validateCancelledConfirmation(state,card,isLiteral){
  if(card.status!=='cancelled')return;
  const c=card.cancelCommand,receipt=c&&state.operations[c.id]?.receipt,viaChat=c?.type==='chat';
  check(c&&Object.keys(c).every(key=>(viaChat?chatAllowed:allowed).includes(key))
    &&(viaChat?c.conversationId===card.conversationId&&typeof c.content==='string'&&isLiteral?.(c.content)===true:c.type==='cancelConfirmation'&&c.confirmationId===card.id),'取消确认缺少原请求');
  check(createHash('sha256').update(JSON.stringify(c)).digest('hex')===state.operations[c.id]?.digest,'取消确认原请求不同');
  const expected={status:'saved',confirmationId:card.id,confirmationDecision:'cancelled',conversationId:card.conversationId,sourceActionId:card.sourceActionId,actionSha256:card.actionSha256};
  check(historyDigest(card.cancelReceipt)===historyDigest(expected)&&receipt?.confirmationDecision==='cancelled'&&Object.entries(expected).every(([key,value])=>receipt[key]===value)&&!receipt.coreOperationId,'取消确认缺少原回执');
  const messages=state.conversations.find(row=>row.id===card.conversationId)?.messages??[],user=messages.find(row=>row.id==='cancel-user-'+c.id),answer=messages.find(row=>row.id==='cancel-assistant-'+c.id);
  check(user?.commandId===c.id&&user.role==='user'&&user.client===c.client&&user.content===(viaChat?c.content:'取消这份确认')&&answer?.commandId===c.id&&answer.role==='assistant'&&answer.client===c.client&&answer.content===cancelReply(card)&&historyDigest(answer.coreConfirmationIds)===historyDigest([card.id])&&historyDigest(answer.coreReceipts)===historyDigest([]),'取消确认会话证据不同');
  if(viaChat){const prior=messages[messages.indexOf(user)-1];check(prior?.role==='assistant'&&Array.isArray(prior.coreConfirmationIds)&&historyDigest(prior.coreConfirmationIds)===historyDigest([card.id]),'取消确认没有紧邻的唯一原卡');}
}
