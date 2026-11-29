import {reminderReference,reminderReply,reminderThread,REMINDER_NOT_EXECUTED} from './reminder-actions.mjs';
import {FORM_NOT_EXECUTED,formOpenText} from './reminder-forms.mjs';
import {openReminderForm,formSavedText} from '../core-runtime/reminder-forms.mjs';
import {createServer} from 'node:http';
import {fictionalMessageEvent} from './queue.mjs';
import {createHash} from 'node:crypto';
import {assertFictionalModelHost} from '../core-runtime/local-http-provider.mjs';
import {confirmationDescriptor,cardRequestCurrent,boundCard,CARD_NOT_EXECUTED,CARD_ALREADY_CANCELLED,CARD_ALREADY_SAVED,CARD_ALREADY_CONFIRMED} from './card-actions.mjs';

/** Loopback contract harness; not a public Feishu subscription endpoint. */
export async function startFictionalIngress({queue,actors,fixtureToken}){
  if(typeof fixtureToken!=='string'||fixtureToken.length<24)throw Error('A private fictional transport token is required');
  const server=createServer(async(request,response)=>{
    const json=(status,value)=>{response.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});response.end(JSON.stringify(value));};
    try{
      if(request.method!=='POST'||request.url!=='/fictional-events')return json(404,{error:'Not found'});
      if(request.headers.authorization!=='Bearer '+fixtureToken)return json(401,{error:'Fictional callback not authorized'});
      let bytes=0,body='';for await(const chunk of request){bytes+=chunk.length;if(bytes>80000)throw Object.assign(Error('Event too large'),{status:413});body+=chunk;}
      const event=fictionalMessageEvent(JSON.parse(body),actors);await queue.enqueue(event);
      json(200,{code:0}); // Durable queue first, ACK second, asynchronous execution last.
      setImmediate(()=>void queue.drain().catch(()=>{}));
    }catch(error){json(error.status??400,{error:error.message});}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {fixtureOnly:true,origin:'http://127.0.0.1:'+server.address().port,async close(){await new Promise((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeIdleConnections();});}};
}

export function fictionalCoreExecutor(service,{authorizeCard,authorizeReminder,authorizeForm,now=()=>new Date()}={}){
  const host=service.store.backend?.host;
  assertFictionalModelHost(host,service.store.snapshot().executionEngine);
  return async(event,conversationId)=>{
    const command=fictionalCoreCommand(event,conversationId),id=command.id;
    if(event.kind==='reminder-form'){
      if(typeof authorizeForm!=='function'||authorizeForm(event)!==true)throw Error('Form requires its independently held signed capability');
      let receipt;try{receipt=await service.store.submit(command);}catch(error){if(![400,404,409].includes(error.status)||service.store.snapshot().operations[id])throw error;await service.store.backend.assertSettled();return{conversationId:reminderThread(event.value.ticket.reference),text:FORM_NOT_EXECUTED,outcome:'form-not-executed'};}
      return{conversationId:reminderThread(event.value.ticket.reference),text:formSavedText(receipt),receipt};
    }
    if(event.kind==='reminder-action'){
      if(typeof authorizeReminder!=='function'||authorizeReminder(event)!==true)throw Error('Reminder requires its independently held transport signature');
      if(event.value.decision!=='complete-task'){
        try{const form=await service.store.withSnapshot(state=>openReminderForm(state,event,host,now));return{conversationId:reminderThread(form.reference),text:formOpenText(form),form};}catch(error){if(![400,404,409].includes(error.status))throw error;await service.store.backend.assertSettled();return{conversationId:reminderThread(command.reminder),text:FORM_NOT_EXECUTED,outcome:'form-not-executed'};}
      }
      const reference=command.reminder;let receipt;
      try{receipt=await service.store.submit(command);}catch(error){
        if(![400,404,409].includes(error.status)||service.store.snapshot().operations[id])throw error;
        await service.store.backend.assertSettled();
        return{conversationId:reminderThread(reference),text:REMINDER_NOT_EXECUTED,outcome:'reminder-not-executed'};
      }
      return{conversationId:reminderThread(reference),text:reminderReply(reference,receipt,receipt.reminder.title),receipt};
    }
    if(event.kind==='card-action'){
      if(typeof authorizeCard!=='function'||authorizeCard(event)!==true)throw Error('Card request requires its independently held transport signature');
      const before=service.store.snapshot();
      if(!before.operations[id]){
        await service.store.backend.assertSettled();
        const card=boundCard(before,event);
        if(event.value.decision==='confirm'&&card?.status==='saved')return {conversationId:card.conversationId,text:CARD_ALREADY_CONFIRMED,
          outcome:'already-confirmed',confirmationId:card.id,sourceCoreOperationId:card.receipt.coreOperationId};
        if(event.value.decision==='cancel'&&card?.status==='cancelled')return {conversationId:card.conversationId,text:CARD_ALREADY_CANCELLED,
          outcome:'already-cancelled',confirmationId:card.id,sourceCommandId:card.cancelCommand.id};
        if(event.value.decision==='cancel'&&card?.status==='saved')return {conversationId:card.conversationId,text:CARD_ALREADY_SAVED,
          outcome:'already-saved',confirmationId:card.id,sourceCoreOperationId:card.receipt.coreOperationId};
        if(!cardRequestCurrent(before,event)||event.value.decision==='confirm'&&card&&await service.store.backend.preflightConfirmation?.(card)===false)return {conversationId:event.value.conversationId,text:CARD_NOT_EXECUTED,
          outcome:'not-executed',confirmationId:event.value.confirmationId};
      }
    }
    const receipt=await service.store.submit(command),state=service.store.snapshot(),thread=state.conversations.find(row=>row.id===(conversationId??receipt.conversationId));
    const actualThread=event.kind==='card-action'?state.conversations.find(row=>row.id===event.value.conversationId):thread;
    const answer=actualThread?.messages.find(row=>row.commandId===id&&row.role==='assistant');
    if(!actualThread||!answer)throw Error('The fictional command has no matching conversation receipt');
    const confirmationIds=receipt.confirmationIds??[];
    const confirmations=confirmationIds.map(id=>confirmationDescriptor(state.confirmations.find(card=>card.id===id)));
    return {conversationId:actualThread.id,text:answer.content,receipt,...(confirmations.length?{confirmations}:{} )};
  };
}

export function fictionalCoreCommand(event,conversationId){
  const id='feishu-'+createHash('sha256').update(event.messageId).digest('hex');
  if(event.kind==='reminder-form')return{id,client:event.client,type:'submitReminderForm',ticket:structuredClone(event.value.ticket),fields:structuredClone(event.value.fields)};
  if(event.kind==='reminder-action')return{id,client:event.client,type:event.value.decision==='complete-task'?'completeReminderTask':'openReminderForm',reminder:reminderReference(event.value),...(event.value.decision==='complete-task'?{}:{formAction:event.value.decision})};
  if(event.kind==='card-action')return {id,client:event.client,type:event.value.decision==='confirm'?'confirm':'cancelConfirmation',confirmationId:event.value.confirmationId};
  return conversationId?{id,client:event.client,type:'chat',conversationId,content:event.text}:{id,client:event.client,type:'startChat',content:event.text};
}
