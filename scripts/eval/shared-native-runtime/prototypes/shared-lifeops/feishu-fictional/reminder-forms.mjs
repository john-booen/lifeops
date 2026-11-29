import{createHmac}from'node:crypto';
import{historyDigest}from'../history.mjs';import{boundReminder,reminderReference,reminderThread}from'./reminder-actions.mjs';
import{taskFormPlanView}from'../core-runtime/task-form-fields.mjs';
const check=(v,m,status=400)=>{if(!v)throw Object.assign(Error(m),{status});};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===[...keys].sort().join(',');
export const FORM_NOT_EXECUTED='这份表单没有保存。原任务、填写内容和请求保留；提醒已过期、对象或读取范围已变化，请核对当前记录后重新打开表单。';
export function validateFormTicket(ticket,core){
 check(exact(ticket,['version','id','kind','reference','actorId','chatId','expiresAt','policy','taskSnapshot','planLabel','deadlineLabel'])&&ticket.version===1&&/^[a-f0-9]{64}$/.test(ticket.id)&&['reschedule','journal'].includes(ticket.kind)&&[ticket.actorId,ticket.chatId].every(v=>typeof v==='string'&&v.startsWith('fictional-'))&&typeof ticket.policy==='string'&&ticket.policy.length<=16000&&ticket.expiresAt===ticket.reference?.expiresAt&&typeof ticket.planLabel==='string'&&typeof ticket.deadlineLabel==='string','Invalid persistent reminder form ticket');
 if(ticket.kind==='journal')check(ticket.reference.taskId===null&&ticket.taskSnapshot===null&&ticket.planLabel===''&&ticket.deadlineLabel==='','Journal form cannot target a task');
 else{check(ticket.taskSnapshot?.id===ticket.reference.taskId,'Reschedule form has another target');if(core){check(core.recordRevision(ticket.taskSnapshot)===ticket.reference.taskRevision,'Form snapshot differs from its canonical task');const view=taskFormPlanView(ticket.taskSnapshot,core.taskFormUtilities);check(view.corePlanLabel===ticket.planLabel&&view.coreDeadlineLabel===ticket.deadlineLabel,'Form preview differs from the canonical plan');}}
 return ticket;
}
export function formTicketId(event){return historyDigest({messageId:event.messageId,actorId:event.actorId,chatId:event.chatId,decision:event.value.decision});}
export function formCapability(ticket,key){validateFormTicket(ticket);check(Buffer.isBuffer(key)&&key.length>=32,'A private form signing key is required');return'lo_'+ticket.id.slice(0,32)+'_'+createHmac('sha256',key).update(historyDigest(ticket)).digest('hex').slice(0,32);}
function dateValue(value){
 check(typeof value==='string','Please select a valid calendar date');const match=value.match(/^(\d{4}-\d{2}-\d{2})(?: [+-](?:0\d|1[0-4])[0-5]\d)?$/);check(match&&Number.isFinite(Date.parse(match[1]+'T00:00:00Z'))&&new Date(match[1]+'T00:00:00Z').toISOString().slice(0,10)===match[1],'Please select a valid calendar date');return match[1];
}
/** Date-picker offsets describe the UI context. The selected civil date stays literal. */
export function normalizeFormFields(ticket,fields){
 try{
  validateFormTicket(ticket);if(ticket.kind==='reschedule'){check(exact(fields,['new_date']),'Please select the new task date');return{new_date:dateValue(fields.new_date)};}
  check(exact(fields,['journal_date','journal_period','journal_content'])&&['早','晚'].includes(fields.journal_period)&&typeof fields.journal_content==='string'&&fields.journal_content.trim()&&Array.from(fields.journal_content).length<=1000,'Please enter the journal date, period and up to 1000 characters');
  return{journal_date:dateValue(fields.journal_date),journal_period:fields.journal_period,journal_content:fields.journal_content};
 }catch(error){error.code='FORM_INPUT_INVALID';throw error;}
}
export function validateFormEvent(event){
 const v=event?.value;check(event?.kind==='reminder-form'&&event.client==='phone'&&exact(v,['version','ticket','formName','fields'])&&v.version===1&&typeof v.formName==='string'&&/^lo_[a-f0-9]{32}_[a-f0-9]{32}$/.test(v.formName),'Invalid typed form callback');validateFormTicket(v.ticket);
 check(event.actorId===v.ticket.actorId&&event.chatId===v.ticket.chatId&&event.messageId==='fictional-reminder-form-'+v.ticket.id,'Form sender or stable submission identity changed');check(historyDigest(normalizeFormFields(v.ticket,v.fields))===historyDigest(v.fields),'Form fields were not normalized');return event;
}
export function authorizeFormEvent(event,key){try{validateFormEvent(event);return event.value.formName===formCapability(event.value.ticket,key);}catch{return false;}}
export function normalizedFormCallback(data,header,actorId,chatId,key,queue){
 const formName=data.action.name,found=queue.inspect().events.filter(row=>row.result?.form&&formCapability(row.result.form,key)===formName);
 check(found.length===1,'This form has no matching persistent opening request',403);const ticket=found[0].result.form;
 check(ticket.actorId===actorId&&ticket.chatId===chatId,'This form belongs to another sender or chat',403);
 const fields=normalizeFormFields(ticket,data.action.form_value),event={kind:'reminder-form',eventId:header.event_id,messageId:'fictional-reminder-form-'+ticket.id,actorId,chatId,client:'phone',cardMessageId:data.context.open_message_id,value:{version:1,ticket:structuredClone(ticket),formName,fields},text:ticket.kind==='reschedule'?'提交任务改期表单':'提交日记表单'};
 check(authorizeFormEvent(event,key),'Form callback signature changed',403);return event;
}
export function validateOpenFormResult(state,event,result,core){
 check(result.receipt===undefined,'Opening a form cannot claim a canonical save');const t=validateFormTicket(result.form,core),ref=reminderReference(event.value);boundReminder(state,ref);
 check(t.id===formTicketId(event)&&t.kind===(event.value.decision==='open-journal'?'journal':'reschedule')&&historyDigest(t.reference)===historyDigest(ref)&&t.actorId===event.actorId&&t.chatId===event.chatId&&result.conversationId===reminderThread(ref)&&result.text===formOpenText(t),'Form opening differs from its durable signed request');
 return t;
}
export function formOpenText(ticket){return ticket.kind==='journal'?'请填写日记，点击保存后才写入原日记。':'请填写新的安排日期，点击保存后才改期；原跨度、时刻和独立硬截止保留。';}
const plain=content=>({tag:'plain_text',content}),escaped=t=>String(t).replace(/[\\`*_[\]<>]/g,c=>'\\'+c);
export function reminderFormCard(ticket,key){
 validateFormTicket(ticket);const reschedule=ticket.kind==='reschedule',date=ticket.reference.sourceId.slice(-10),elements=reschedule?[{tag:'markdown',content:'任务：'+escaped(ticket.taskSnapshot.title)+'\n原计划：'+escaped(ticket.planLabel)+'\n'+escaped(ticket.deadlineLabel||'没有独立硬截止。')+'\n请选择新的安排/开始日期：'},{tag:'date_picker',name:'new_date',required:true,initial_date:ticket.taskSnapshot.date||date}]:[{tag:'date_picker',name:'journal_date',required:true,initial_date:date},{tag:'select_static',name:'journal_period',required:true,initial_option:ticket.reference.sourceKind==='morning'?'早':'晚',options:['早','晚'].map(value=>({text:plain(value==='早'?'早间日记':'晚间日记'),value}))},{tag:'input',name:'journal_content',required:true,input_type:'multiline_text',max_length:1000,label:plain('日记正文'),placeholder:plain('写下要保存的原话，最多1000字。')}];
 elements.push({tag:'button',name:formCapability(ticket,key),form_action_type:'submit',type:'primary',text:plain(reschedule?'保存改期':'保存日记')});
 return{schema:'2.0',header:{template:'blue',title:plain(reschedule?'任务改期':'写日记')},body:{elements:[{tag:'markdown',content:formOpenText(ticket)},{tag:'form',name:'form_'+ticket.id.slice(0,24),elements}]}};
}
