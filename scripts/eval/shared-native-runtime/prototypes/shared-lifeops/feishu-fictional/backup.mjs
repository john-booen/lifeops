import {mkdtemp,lstat,readdir,realpath,rename,rm,open} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {makeCoreFictionalBackup,verifyCoreFictionalBackup,restoreCoreFictionalBackup} from '../core-runtime/backup.mjs';
import {loadFictionalCore} from '../core-runtime/host.mjs';
import {historyDigest} from '../history.mjs';
import {fictionalCoreCommand} from './ingress.mjs';
import {validateFictionalQueueState,restoreFictionalQueue} from './queue.mjs';
import {validateFictionalNotification} from './notifications.mjs';
import {confirmationDescriptor,boundCard,CARD_NOT_EXECUTED,CARD_ALREADY_CANCELLED,CARD_ALREADY_SAVED,CARD_ALREADY_CONFIRMED} from './card-actions.mjs';
import {reminderReply,reminderThread,REMINDER_NOT_EXECUTED,boundReminder} from './reminder-actions.mjs';
import {FORM_NOT_EXECUTED,validateOpenFormResult} from './reminder-forms.mjs';
import {formSavedText} from '../core-runtime/reminder-forms.mjs';
import {loadFictionalSdkBinding,validateFictionalSdkBinding,retainFictionalSdkBinding} from '../feishu-sdk/runtime-binding.mjs';
import {validatePlatformDeliveryState} from './delivery-receipt.mjs';

const check=(value,message)=>{if(!value)throw Error(message);};
const withoutReplay=receipt=>{const {replayed,...original}=receipt??{};return original;};
const commandDigest=command=>createHash('sha256').update(JSON.stringify(command)).digest('hex');

export function verifyFictionalChannelBackup(backup,core){
  const hasSdkBinding=backup?.sdkBinding!==undefined;
  check((backup?.format==='lifeops-fictional-channel-backup-v1'&&!hasSdkBinding||backup?.format==='lifeops-fictional-channel-backup-v2'&&hasSdkBinding)&&backup.fixtureOnly===true,'Only a fictional channel backup can be restored; SDK identity requires format v2');
  const {payloadSha256,...payload}=backup;check(historyDigest(payload)===payloadSha256&&Number.isFinite(Date.parse(backup.createdAt)),'Channel backup changed');
  const {state}=verifyCoreFictionalBackup(backup.core,core),queue=validateFictionalQueueState(backup.queue),conversations=new Map(),bindings={},forms=new Map();
  if(backup.sdkBinding!==undefined){const binding=validateFictionalSdkBinding(backup.sdkBinding),paired=target=>binding.pairs.some(pair=>pair.actorId===target.actorId&&pair.chatId===target.chatId&&pair.client===target.client);check(queue.events.every(row=>paired(row.event))&&queue.notifications.every(row=>paired(row.target)),'SDK backup identity differs from retained messages or notifications');if(binding.format>=2)validatePlatformDeliveryState(queue,binding.platformIdentitySha256,{fragmented:binding.format>=3});}
  queue.notifications.forEach(row=>validateFictionalNotification(row,state));
  for(const row of queue.events){
    const key=JSON.stringify([row.event.actorId,row.event.chatId]),previous=conversations.get(key),command=fictionalCoreCommand(row.event,previous),operation=state.operations[command.id];
    if(operation)check(operation.digest===commandDigest(command),'Queued event differs from the canonical command');
    if(row.event.kind==='reminder-form'){
      const ticket=row.event.value.ticket;check(forms.has(ticket.id)&&historyDigest(forms.get(ticket.id))===historyDigest(ticket),'Submitted form has no matching persistent opening');
      if(!['outbox','delivered'].includes(row.status))continue;
      check(row.result.conversationId===reminderThread(ticket.reference),'Form reply target changed');
      if(row.result.outcome==='form-not-executed'){check(!operation&&row.result.receipt===undefined&&row.result.text===FORM_NOT_EXECUTED,'Rejected form cannot claim a save');continue;}
      check(operation&&operation.receipt.form&&historyDigest(operation.receipt.form.ticket)===historyDigest(ticket)&&historyDigest(operation.receipt.form.fields)===historyDigest(row.event.value.fields)&&historyDigest(withoutReplay(operation.receipt))===historyDigest(withoutReplay(row.result.receipt))&&row.result.text===formSavedText(operation.receipt),'Form reply differs from its original canonical receipt');continue;
    }
    if(row.event.kind==='reminder-action'){
      if(!['outbox','delivered'].includes(row.status))continue;
      check(row.result.conversationId===reminderThread(command.reminder),'Reminder outbox target differs');
      if(row.event.value.decision!=='complete-task'){
        check(!operation,'Opening a form cannot write canonical facts');
        if(row.result.outcome==='form-not-executed')check(row.result.receipt===undefined&&row.result.form===undefined&&row.result.text===FORM_NOT_EXECUTED,'Rejected opening cannot claim a form or save');
        else{const ticket=validateOpenFormResult(state,row.event,row.result,core);check(!forms.has(ticket.id),'Duplicate persistent form ticket');forms.set(ticket.id,ticket);}continue;
      }
      if(row.result.outcome==='reminder-not-executed'){check(!operation&&row.result.receipt===undefined&&row.result.text===REMINDER_NOT_EXECUTED,'Rejected reminder cannot claim a save');continue;}
      const{task}=boundReminder(state,command.reminder);
      check(operation&&operation.receipt.reminder&&historyDigest(operation.receipt.reminder.reference)===historyDigest(command.reminder)&&historyDigest(withoutReplay(operation.receipt))===historyDigest(withoutReplay(row.result.receipt))&&row.result.text===reminderReply(command.reminder,operation.receipt,task.title),'Reminder outbox differs from its original completion receipt');continue;
    }
    const cardEvent=row.event.kind==='card-action';
    const conversationId=cardEvent?row.event.value.conversationId:previous??'conversation-'+command.id;if(!cardEvent)conversations.set(key,conversationId);
    if(operation)check(operation.digest===commandDigest(command),'Queued event differs from the canonical command');
    if(!['outbox','delivered'].includes(row.status))continue;
    if(['already-cancelled','already-saved','already-confirmed'].includes(row.result.outcome)){
      const card=cardEvent?boundCard(state,row.event):null,result=row.result;
      check(card&&!operation&&result.receipt===undefined&&row.event.value.decision===(result.outcome==='already-confirmed'?'confirm':'cancel')&&result.conversationId===conversationId
        &&result.confirmationId===card.id,'Already-handled button cannot claim a new canonical save');
      check(result.outcome==='already-cancelled'
        ?card.status==='cancelled'&&result.text===CARD_ALREADY_CANCELLED&&result.sourceCommandId===card.cancelCommand.id
        :card.status==='saved'&&result.text===(result.outcome==='already-confirmed'?CARD_ALREADY_CONFIRMED:CARD_ALREADY_SAVED)&&result.sourceCoreOperationId===card.receipt.coreOperationId,'Already-handled button differs from its canonical decision');
      continue;
    }
    if(row.result.outcome==='not-executed'){
      check(cardEvent&&!operation&&row.result.receipt===undefined&&row.result.text===CARD_NOT_EXECUTED
        &&row.result.conversationId===conversationId&&row.result.confirmationId===row.event.value.confirmationId
        &&state.conversations.some(thread=>thread.id===conversationId),'Rejected card cannot claim a canonical save');
      continue;
    }
    check(operation&&row.result.conversationId===conversationId,'Outbox has no matching canonical operation');
    check(historyDigest(withoutReplay(operation.receipt))===historyDigest(withoutReplay(row.result.receipt)),'Outbox receipt differs from the canonical operation');
    const thread=state.conversations.find(item=>item.id===conversationId),answer=thread?.messages.find(item=>item.commandId===command.id&&item.role==='assistant');
    check(thread&&row.result.text===answer?.content,'Outbox answer differs from its original command');
    const expected=(operation.receipt.confirmationIds??[]).map(id=>confirmationDescriptor(state.confirmations.find(card=>card.id===id)));
    check(historyDigest(row.result.confirmations??[])===historyDigest(expected),'Outbox confirmations differ from original core cards');
    if(!cardEvent)bindings[key]=conversationId;
  }
  check(historyDigest(bindings)===historyDigest(queue.bindings),'Queue conversation bindings differ from confirmed receipts');
  return {state,queue};
}

export async function makeFictionalChannelBackup(service,queue){
  return queue.withSnapshot(async snapshot=>{
    // Freeze queue transitions while the core's own snapshot barrier waits for
    // in-flight commits. An executing event may be absent or committed in the
    // core snapshot; its stable command ID makes either state replayable.
    const core=await makeCoreFictionalBackup(service.store),sdkBinding=await loadFictionalSdkBinding(queue.folder),payload={format:sdkBinding?'lifeops-fictional-channel-backup-v2':'lifeops-fictional-channel-backup-v1',fixtureOnly:true,createdAt:new Date().toISOString(),core,queue:snapshot,...(sdkBinding?{sdkBinding}:{})};
    const backup={...payload,payloadSha256:historyDigest(payload)};verifyFictionalChannelBackup(backup,service.store.backend.host.core);return backup;
  });
}

export async function restoreFictionalChannelBackup(destination,backup,{bundleDirectory,localHttpProvider,serverProvider}={}){
  const {core}=await loadFictionalCore(bundleDirectory);verifyFictionalChannelBackup(backup,core);
  destination=resolve(destination);const parent=dirname(destination);check(await realpath(parent)===parent,'Restore parent cannot be a symbolic link');
  try{const stat=await lstat(destination);check(stat.isDirectory()&&!stat.isSymbolicLink()&&(await readdir(destination)).length===0,'Restore requires an empty independent destination');}catch(error){if(error.code!=='ENOENT')throw error;}
  const stage=await mkdtemp(join(parent,'.lifeops-channel-restore-'));let published=false;
  try{
    await restoreCoreFictionalBackup(join(stage,'Core'),backup.core,{bundleDirectory,localHttpProvider,serverProvider});await restoreFictionalQueue(join(stage,'Queue'),backup.queue);
    if(backup.sdkBinding!==undefined)await retainFictionalSdkBinding(join(stage,'Queue'),backup.sdkBinding);
    const staged=await open(stage,'r');try{await staged.sync();}finally{await staged.close();}
    await rename(stage,destination);published=true;const file=await open(parent,'r');try{await file.sync();}finally{await file.close();}
    return {fixtureOnly:true,path:destination,revision:backup.core.revision,events:backup.queue.events.length,verified:true};
  }finally{if(!published)await rm(stage,{recursive:true,force:true});}
}
