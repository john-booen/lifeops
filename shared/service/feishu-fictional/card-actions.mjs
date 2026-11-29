import {historyDigest} from '../history.mjs';

const check=(value,message,status=409)=>{if(!value)throw Object.assign(Error(message),{status});};
export const CARD_NOT_EXECUTED='这次按钮没有执行。原任务与请求保留，请核对当前记录后重新准备确认。';
export const CARD_ALREADY_CANCELLED='这份确认已经取消，无需再次处理。原任务与聊天保留。';
export const CARD_ALREADY_SAVED='这份确认已经处理。取消按钮没有再次执行，也没有撤销原操作；原处理回执保留。';
export const CARD_ALREADY_CONFIRMED='这份确认已经处理，没有再次保存。原处理回执保留。';
export function confirmationDescriptor(card){
  check(card?.kind==='core-agent'&&card.actionSha256===historyDigest(card.action),'Invalid original core card');
  return {id:card.id,conversationId:card.conversationId,actionSha256:card.actionSha256,targetsSha256:historyDigest(card.targets),
    title:card.action.title,content:card.action.content,support:card.support};
}
export function validateCardEvent(event){
  const v=event?.value;
  check(event?.kind==='card-action'&&event.client==='phone'&&['confirm','cancel'].includes(v?.decision)
    &&v.version===1&&typeof v.confirmationId==='string'&&typeof v.conversationId==='string'
    &&/^[a-f0-9]{64}$/.test(v.actionSha256??'')&&/^[a-f0-9]{64}$/.test(v.targetsSha256??'')
    &&/^[a-f0-9]{64}$/.test(v.signature??'')&&typeof v.actorId==='string'&&v.actorId===event.actorId
    &&typeof v.chatId==='string'&&v.chatId===event.chatId&&typeof v.expiresAt==='string'
    &&Number.isFinite(Date.parse(v.expiresAt)),'Invalid typed card request',400);
  return event;
}
/** A known rejected button has no canonical operation. Unknown write failures
 * remain executing in the queue and are recovered by the original core. */
export function boundCard(state,event){
  validateCardEvent(event);
  const card=state.confirmations.find(row=>row.id===event.value.confirmationId);
  if(!card||card.kind!=='core-agent')return;
  const expected=confirmationDescriptor(card),value=event.value;
  if(expected.conversationId!==value.conversationId||expected.actionSha256!==value.actionSha256||expected.targetsSha256!==value.targetsSha256)return;
  return card;
}
export function cardRequestCurrent(state,event){
  const card=boundCard(state,event);if(!card)return false;
  if(event.value.decision==='cancel')return ['pending','blocked','cancelled'].includes(card.status);
  if(card.status==='saved')return true;
  if(card.status!=='pending')return false;
  return card.targets.every(target=>{
    const row=target.taskId?state.tasks.find(row=>row.id===target.taskId):state.memories.find(row=>row.id===target.memoryId);
    return row&&row.version===target.baseVersion&&row.coreRecordRevision===target.coreRecordRevision;
  });
}
