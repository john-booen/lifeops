import {submittedTaskDrafts} from './task-drafts.mjs';
import {createTaskMoveUI} from './task-move-ui.mjs';
import {renderDirectTaskConfirmation} from './task-confirmation-ui.mjs';
import {readCoherentClientState,pendingOriginalEntry} from './client-history.mjs';
import {createNotesUI} from './note-client.mjs';
import {createClientTransport} from './transport.mjs';
import {createAccessUI} from './access-client.mjs';
import {createLocalBackupUI} from './client-backup-ui.mjs';
import {readClientSnapshot,clientSource,commandOriginalText,validateClientCommand} from './client-backup.mjs';
import {ACTIVITY_TYPES} from './activity-commands.mjs';
import {ENTITY_TYPES} from './entity-commands.mjs';
import {createActivitiesUI} from './activities-client.mjs';
import {createClientRecoveryUI,planClientRecovery,applyClientRecovery} from './client-recovery.mjs';
import {validServiceCheckpoint,verifyServiceRecovery} from './recovery-proof.mjs';
import {createSourceReferenceUI} from './source-reference-client.mjs';
import {sourceReferenceUsable,validReviewRange} from './source-reference-view.mjs';
import {taskPlanText} from './task-display.mjs';
import {createTaskEditorUI} from './task-editor-ui.mjs';
import {createCaptureDraftUI} from './capture-draft-ui.mjs';
import {submittedCaptureDrafts} from './capture-drafts.mjs';
import {createChatDraftUI} from './chat-draft-ui.mjs';
import {submittedChatDrafts,chatDraftPointer} from './chat-drafts.mjs';
const $=id=>document.getElementById(id),names={'mac-a':'Mac A','mac-b':'Mac B',phone:'手机'};
const client=new URL(location.href).searchParams.get('client')??'phone';
const requestedParent=new URL(location.href).searchParams.get('parentOrigin');
const parentOrigin=requestedParent&&['app://obsidian.md','capacitor://localhost'].includes(requestedParent)?requestedParent:location.origin;
let lastParentRevision=-1;const notifyParent=()=>{if(state.revision<=lastParentRevision)return;lastParentRevision=state.revision;parent.postMessage({kind:'lifeops-shared-fictional-version',revision:state.revision},parentOrigin);};
if(!names[client])throw Error('虚构入口无效');$('device').textContent=names[client];
let db,noteUi,captureUi,chatUi,sourceUi,accessUi,recoveryUi,activityUi,state={fixtureOnly:true,revision:0,captures:[],conversations:[],tasks:[],confirmations:[]},queue=[],activeThread=null,threadLoaded=false,connected=false,syncing=false,dialogContext,accessReady=false,unsubscribe,serviceRealm,maintenance=false,localWrites=0,knownSource,localRestoreHold,scopeEpoch=0;
const startupControls=[...document.querySelectorAll('input,textarea,button,select')].map(node=>({node,disabled:node.disabled}));for(const {node}of startupControls)node.disabled=true;
const transport=createClientTransport({client,parentOrigin});
let taskEditor;
const taskMoveUI=createTaskMoveUI({document,getState:()=>state,enqueue,taskPlanText});
const requestValue=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
async function transaction(stores,action){return new Promise((resolve,reject)=>{const tx=db.transaction(stores,'readwrite');let error;const guard=callback=>(...args)=>{try{return callback(...args);}catch(cause){error=cause;tx.abort();}};try{action(tx,guard);}catch(cause){error=cause;tx.abort();}tx.oncomplete=resolve;tx.onerror=()=>{error??=tx.error;};tx.onabort=()=>reject(error??tx.error??Error('本机保存未完成'));});}
async function loadLocal(){const snapshot=await readClientSnapshot(db,client,{includeCaptureDrafts:false});queue=snapshot.queue;queue.sort((a,b)=>a.sequence-b.sequence);serviceRealm=snapshot.serviceRealm??undefined;knownSource=clientSource(snapshot);const cached=await requestValue(db.transaction('cache').objectStore('cache').get('state'));if(cached)state=cached.value;localRestoreHold=(await requestValue(db.transaction('cache').objectStore('cache').get('localRestoreHold')))?.value;if(!threadLoaded){activeThread=(await requestValue(db.transaction('cache').objectStore('cache').get('activeThread')))?.value??null;threadLoaded=true;}}
function node(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;}
function button(text,action){const el=node('button',text);el.type='button';el.onclick=async()=>{el.disabled=true;try{await action();}catch(e){status(e.message,true);}finally{el.disabled=false;}};return el;}
let lastRefreshError=null;
function status(text,error=false){lastRefreshError=null;$('save-status').textContent=text;$('save-status').classList.toggle('error',error);}
async function enqueue(type,payload,local={}){
  if(!db||maintenance)throw Error('本机存储尚未就绪或恢复正在完成，输入内容保留，请稍后继续');localWrites++;try{
  let reused;const command={id:crypto.randomUUID(),client,type,...payload},entry={id:command.id,command,status:'pending',at:new Date().toISOString(),...(local.noteDraftId?{noteDraftId:local.noteDraftId}:{})};
  validateClientCommand(command,client);
  await transaction(['queue','cache',...(local.captureDraft?['captureDrafts']:[]),...(local.chatDraft?['chatDrafts']:[])],(tx,guard)=>{
    const cache=tx.objectStore('cache'),sequence=cache.get('sequence'),draft=local.captureDraft?.id?tx.objectStore('captureDrafts').get(local.captureDraft.id):null,pointer=local.captureDraft?cache.get('activeCaptureDraft'):null,chatDraft=local.chatDraft?.id?tx.objectStore('chatDrafts').get(local.chatDraft.id):null,chatPointer=local.chatDraft?cache.get(chatDraftPointer(local.chatDraft.conversationId)):null,taskDrafts=local.taskDraft?cache.get('taskDrafts'):null,prior=tx.objectStore('queue').get(command.id),reads=[sequence,draft,pointer,chatDraft,chatPointer,taskDrafts,prior].filter(Boolean);let applied=false;
    const apply=guard(()=>{if(applied||reads.some(read=>read.readyState!=='done'))return;applied=true;
      if(local.taskDraft){if(command.id!==local.taskDraft.id)throw Error('任务草稿与原请求编号不同');cache.put({name:'taskDrafts',value:submittedTaskDrafts(taskDrafts.result?.value??[],local.taskDraft)});}
      if(prior.result){if(JSON.stringify(prior.result.command)!==JSON.stringify(command))throw Error('同一本机编号已有不同原输入，原请求保留；请另开一份输入');if(prior.result.status==='failed')throw Error('这份原请求未完成，核对后请作为一份新输入继续');reused=prior.result.status;return;}
      entry.sequence=(sequence.result?.value??0)+1;cache.put({name:'sequence',value:entry.sequence});tx.objectStore('queue').put(entry);
      if(local.captureDraft){const current=draft?.result,kept=submittedCaptureDrafts(current?[current]:[],local.captureDraft);if(current&&!kept.length){tx.objectStore('captureDrafts').delete(current.id);if(pointer.result?.value===current.id)cache.delete('activeCaptureDraft');}}
      if(local.chatDraft){if(command.conversationId!==local.chatDraft.conversationId)throw Error('待发目标与原会话不一致');const current=chatDraft?.result,kept=submittedChatDrafts(current?[current]:[],local.chatDraft);if(current&&!kept.length){tx.objectStore('chatDrafts').delete(current.id);if(chatPointer.result?.value===current.id)cache.delete(chatDraftPointer(current.conversationId));}}
      if(type==='capture')cache.put({name:'activeThread',value:'conversation-'+command.id});
    });for(const read of reads)read.onsuccess=apply;
  });
  await loadLocal();render();status(reused==='synced'?'这份操作已有保存回执，没有重复提交。':reused?'原操作已在本机，继续按原编号同步。':'已存本机，待同步。');void flush();return command;
  }finally{localWrites--;}
}
async function acknowledge(entry,result){
  if(result.receipt?.persisted!==true||result.receipt.operationId!==entry.id)throw Error('实际保存回执尚未核对，原请求保留');scopeCheck(result.state,{allowOlder:true});await cacheIncoming(result.state,entry,result.receipt);
  await loadLocal();render();notifyParent();
}
const scopeError=message=>Object.assign(Error(message),{code:'DATA_SCOPE_CHANGED'});
function scopeCheck(incoming,{allowOlder=false}={}){if(incoming.fixtureOnly!==true||serviceRealm&&incoming.serviceRealm!==serviceRealm||knownSource?.serviceSpace&&incoming.serviceSpace!==knownSource.serviceSpace||!allowOlder&&incoming.revision<Math.max(state.revision,knownSource?.serviceHistory?.revision??0)||knownSource?.serviceHistory&&(!validServiceCheckpoint(incoming.serviceHistory)||incoming.serviceHistory.revision!==incoming.revision||incoming.revision===knownSource.serviceHistory.revision&&incoming.serviceHistory.head!==knownSource.serviceHistory.head))throw scopeError('共享服务版本、资料历史或身份范围变化，请先核对恢复');}
function readCurrentState(){return readCoherentClientState({getSource:()=>knownSource,getRevision:()=>state.revision,getEpoch:()=>scopeEpoch,request:()=>transport.request('/api/state?knownRevision='+encodeURIComponent(knownSource?.serviceHistory?.revision??state.revision),{cache:'no-store',signal:AbortSignal.timeout(8000)}),readRecovery:revision=>recoveryUi.json('/api/recovery?revision='+revision),checkScope:scopeCheck});}
function cacheIncoming(incoming,entry,receipt){return new Promise((resolve,reject)=>{const tx=db.transaction(['cache','queue'],'readwrite'),cache=tx.objectStore('cache'),requests=[cache.get('serviceRealm'),cache.get('state'),...(entry?[tx.objectStore('queue').get(entry.id)]:[])];let applied=false,error;for(const request of requests)request.onsuccess=()=>{if(applied||requests.some(row=>row.readyState!=='done'))return;applied=true;try{const realm=requests[0].result?.value,prior=requests[1].result?.value;if(realm&&incoming.serviceRealm!==realm)throw scopeError('本机已切换服务，迟到结果未替换当前记录');if(entry){const live=requests[2].result;if(!live||JSON.stringify(live.command)!==JSON.stringify(entry.command))throw Error('原请求已变化，迟到回执未替换');if(live.status==='pending')tx.objectStore('queue').put({...live,status:receipt.status==='conflict'?'conflict':'synced',receipt});}if(!prior||incoming.revision>=prior.revision)cache.put({name:'state',value:incoming});}catch(cause){error=cause;tx.abort();}};tx.oncomplete=resolve;tx.onerror=()=>{error??=tx.error;};tx.onabort=()=>reject(error??tx.error??Error('本机缓存未更新，原话保留'));});}
function pauseRecovery(message){recoveryUi?.setPending(true);accessUi.pause(message);}
async function refresh(){if(!accessReady||maintenance)return;const epoch=scopeEpoch;try{const incoming=await readCurrentState();if(epoch!==scopeEpoch||!accessReady||maintenance)return;await cacheIncoming(incoming);connected=true;await loadLocal();render();notifyParent();if(lastRefreshError&&$('save-status').textContent===lastRefreshError)status('已恢复连接，共享记录已更新。');}catch(error){connected=false;if(error.status===401)accessUi.denied();else if(error.code==='DATA_SCOPE_CHANGED')pauseRecovery(error.message);status(error.message,true);lastRefreshError=error.message;renderConnection();}}
async function requestQueuedCommand(entry){
  const response=await transport.request('/api/commands',{method:'POST',headers:{'Content-Type':'application/json',...(knownSource?.serviceSpace?{'X-LifeOps-Space':knownSource.serviceSpace}:{}),...(serviceRealm?{'X-LifeOps-Realm':serviceRealm}:{})},body:JSON.stringify(entry.command),signal:AbortSignal.timeout(8000)});
  return{response,result:await response.json()};
}
async function flush(){
  if(syncing||!accessReady||maintenance)return;syncing=true;
  try{await loadLocal();if(!queue.some(row=>row.status==='pending'))return;const epoch=scopeEpoch;let original;
    try{await readCurrentState();}catch(error){original=await pendingOriginalEntry({error,source:knownSource,queue});if(!original)throw error;}
    const pending=queue.filter(row=>row.status==='pending'),entries=original?[original,...pending.filter(row=>row.id!==original.id)]:pending;
    for(const entry of entries){
    if(!accessReady||maintenance||epoch!==scopeEpoch)break;let response,result;try{({response,result}=await requestQueuedCommand(entry));}catch{connected=false;break;}
    connected=true;
    if(response.status===401){accessUi.denied();break;}if(result.code==='SERVICE_SCOPE_CHANGED'){pauseRecovery(result.error);break;}if(response.status>=500||response.status===429){connected=false;status('共享暂未完成，本机待发保留。',true);break;}if(epoch!==scopeEpoch||maintenance)break;
    if(!response.ok){await transaction(['queue'],tx=>tx.objectStore('queue').put({...entry,status:'failed',error:result.error}));status(result.error,true);continue;}
    await acknowledge(entry,result);status(result.receipt.status==='conflict'?'笔记出现冲突，两份原话均已保留。':'已同步，操作已按回执保存。',result.receipt.status==='conflict');
  }}catch(error){connected=false;if(error.status===401)accessUi.denied();else if(error.code==='DATA_SCOPE_CHANGED')pauseRecovery(error.message);status('本机待发内容保留：'+error.message,true);}finally{syncing=false;await loadLocal();render();}
}
function renderConnection(){const pending=queue.filter(r=>r.status==='pending').length;$('connection').textContent=(!accessReady?accessUi?.state==='offline'?'离线记录':accessUi?.state==='paused'?'恢复待核对':'尚待接入':connected?'已连接':'等待连接')+' · 共享版本 '+state.revision+(pending?' · '+pending+'条待同步':'');$('pending-count').textContent=pending?'待同步 '+pending+' 条':'本机待发队列为空';}
let captureRenderSignature=null,taskRenderSignature=null;
function renderCaptures(){
  const signature=JSON.stringify([state.captures,queue.filter(row=>row.status==='pending'&&row.command.type==='capture'),activeThread]);if(signature===captureRenderSignature)return;captureRenderSignature=signature;
  const rows=[...state.captures,...queue.filter(r=>r.status==='pending'&&r.command.type==='capture'&&!state.captures.some(c=>c.id==='capture-'+r.id)).map(r=>({id:'capture-'+r.id,conversationId:'conversation-'+r.id,content:r.command.content,client,local:true}))];
  $('captures').replaceChildren();$('capture-count').textContent=rows.length+' 条';
  for(const row of [...rows].reverse()){const card=node('article',undefined,'card'+(row.conversationId===activeThread?' active':''));card.dataset.captureId=row.id;card.append(node('p',row.content),node('small',names[row.client]+' · '+(row.local?'已存本机，待同步':'已同步')));
    card.append(button('接着聊',async()=>{await chatUi.activate(row.conversationId);$('chat-input').focus();}));
    card.append(button('建为任务',()=>openTask({capture:row})));$('captures').append(card);}
  if(!rows.length)$('captures').append(node('p','先记一条虚构灵感，其他入口就能接着看。','empty'));
}
let renderedThread;
function renderMessages(){
  const selected=state.captures.find(row=>row.conversationId===activeThread)??queue.find(row=>row.command.type==='capture'&&'conversation-'+row.id===activeThread)?.command;$('chat-context').textContent=activeThread?'正在继续：'+(selected?.content?.slice(0,60)??'本机原会话，记录尚未载入'):'先选择一条灵感，再接着聊。';chatUi?.syncControls();
  const list=$('messages'),sameThread=renderedThread===activeThread,priorTop=list.scrollTop,atBottom=list.scrollHeight-list.clientHeight-priorTop<=48;
  const thread=state.conversations.find(r=>r.id===activeThread),pendingCapture=queue.find(r=>r.status==='pending'&&r.command.type==='capture'&&'conversation-'+r.id===activeThread);
  const messages=[...(thread?.messages??(pendingCapture?[{role:'user',content:pendingCapture.command.content,client}]:[])),...queue.filter(r=>r.status==='pending'&&r.command.type==='chat'&&r.command.conversationId===activeThread&&!thread?.messages.some(m=>m.role==='user'&&m.commandId===r.id)).map(r=>({role:'user',content:r.command.content,client,local:true}))];
  $('messages').replaceChildren();for(const message of messages){const block=node('div',undefined,'message '+message.role);block.append(node('strong',(message.role==='assistant'?'虚构助手':names[message.client]??'我')+(message.local?' · 待同步':'')),node('div',message.content));if(message.reviewContext&&!message.reviewContext.sources.every(source=>sourceReferenceUsable(state.notes?.find(note=>note.id===source.noteId),state.noteReferences?.find(row=>row.noteId===source.noteId),source)))block.append(node('p','历史引用现已停用或更新；后续回答会重新核对原文。','error'));$('messages').append(block);}
  if(!messages.length)$('messages').append(node('p','选择一条灵感，继续同一段会话。','empty'));
  list.scrollTop=!sameThread||atBottom?list.scrollHeight:priorTop;renderedThread=activeThread;
  const last=[...(thread?.messages??[])].reverse().find(row=>row.reviewContext)?.reviewContext;$('review-range-status').textContent=last?'上次实际核对：'+last.range.from+' 至 '+last.range.to+'。普通续问会按当前引用设置重读这段范围。':'可选择一段日期，回顾当前允许引用的共享原文。';
}
function openTask(context){return taskEditor.open(context);}
function renderTasks(){
  taskMoveUI.render(state);
  const signature=JSON.stringify([state.tasks,state.confirmations,queue.filter(row=>row.command.type==='setTaskCompletion')]);if(signature===taskRenderSignature)return;taskRenderSignature=signature;
  $('tasks').replaceChildren();for(const task of state.tasks){
    const card=node('article',undefined,'card');card.dataset.taskId=task.id;card.dataset.completed=String(task.completed===true);
    card.append(node('h3',task.title),node('small',`${taskPlanText(task)} · 版本${task.version}`),node('p',task.completed?'已完成 · '+new Date(task.completedAt).toLocaleString('zh-CN'):'未完成'));
    const pending=queue.find(row=>row.status==='pending'&&row.command.type==='setTaskCompletion'&&row.command.taskId===task.id),toggle=button(task.completed?'恢复未完成':'标记完成',()=>enqueue('setTaskCompletion',{taskId:task.id,expectedVersion:task.version,completed:task.completed!==true}));
    toggle.disabled=!!pending;card.append(toggle,button('修改',()=>openTask({task})));if(pending)card.append(node('small',(pending.command.completed?'完成':'恢复未完成')+'已存本机，待同步；尚未记作共享结果。'));
    const lastCompletion=queue.filter(row=>row.command.type==='setTaskCompletion'&&row.command.taskId===task.id).at(-1);if(lastCompletion?.status==='failed')card.append(node('p',(lastCompletion.error??'此前完成操作未成功')+'；原操作保留。查看当前内容后，可重新点任务按钮。','error'));$('tasks').append(card);
  }if(!state.tasks.length)$('tasks').append(node('p','可从灵感或已登记的想法创建任务。','empty'));
  $('confirmations').replaceChildren();for(const row of state.confirmations.filter(r=>r.status==='pending'||r.status==='blocked')){
    const card=node('article',undefined,'card');card.dataset.confirmationId=row.id;
    if(renderDirectTaskConfirmation({row,state,card,node,button,enqueue,taskPlanText})){$('confirmations').append(card);continue;}
    if(row.kind==='core-agent'){
      card.append(node('h3',row.action.title),node('p',row.action.content));
      const memoryCard=row.support==='memory-review',deleteCard=row.support==='task-delete',planCard=row.support==='task-plan';
      if(planCard){if(row.taskPlanProgress)card.append(node('p',`已核对保存 ${row.taskPlanProgress.taskIds.length}/${row.taskPlanReview.job.steps.length} 项；确认将继续剩余安排，停止会保留已保存项。`));card.append(node('small','此确认卡有效至 '+new Date(row.taskPlanReview.job.deadlineAt).toLocaleString()));}
      if(memoryCard){const current=state.memories?.find(memory=>memory.id===row.action.memoryId);if(current)card.append(node('p','当前记忆：'+current.content));card.append(node('small',row.action.description));}
      const stale=row.targets.some(target=>{const item=memoryCard?state.memories?.find(memory=>memory.id===target.memoryId):state.tasks.find(task=>task.id===target.taskId);return !item||item.version!==target.baseVersion||item.coreRecordRevision!==target.coreRecordRevision;});
      if(row.status==='blocked')card.append(node('p','当前虚构共享端尚未支持此确认类型，原提案已保留。','error'));
      else if(stale)card.append(node('p',memoryCard?'这份记忆确认已过期：记忆已在另一端更新。当前内容保留，请重新准备。':deleteCard?'这份删除确认已过期：任务已在另一端更新。当前任务保留，请重新准备。':'这份整批确认已过期：有任务在另一端更新。全部当前任务保留，请重新准备。','error'));
      else card.append(button(memoryCard?(row.action.memoryDecision==='forget'?'确认遗忘记忆':row.action.memoryDecision==='correct'?'确认更正记忆':'确认此记忆'):deleteCard?'确认删除任务':planCard?(row.taskPlanProgress?'继续保存剩余安排':'确认保存整份安排'):row.support==='task-mixed-batch'?'确认全部新增和修改':row.support==='task-create'?'确认新建任务':row.support==='task-create-batch'?'确认新建'+row.action.toolBatch.length+'项任务':'确认整批修改',()=>enqueue('confirm',{confirmationId:row.id})));
      card.append(button(planCard&&row.taskPlanProgress?'停止剩余安排':'取消这份确认',()=>enqueue('cancelConfirmation',{confirmationId:row.id})));$('confirmations').append(card);continue;
    }
    card.append(node('p',row.before.title+' → '+row.after.title),node('small','原安排：'+taskPlanText(row.before)),node('small','新安排：'+taskPlanText(row.after)));
    if(state.tasks.find(task=>task.id===row.taskId)?.version!==row.baseVersion)card.append(node('small','此确认已过期：另一端已更新任务。请查看当前内容后再修改。','error'));
    else card.append(button('确认修改',()=>enqueue('confirm',{confirmationId:row.id})));
    $('confirmations').append(card);
  }if(!$('confirmations').children.length)$('confirmations').append(node('p','没有待确认修改。','empty'));
}
function renderMemories(){
  const host=$('memories');host.replaceChildren();
  host.closest('section').hidden=state.executionEngine?.kind!=='lifeops-core';
  const rows=state.memories??[];
  for(const memory of rows.filter(row=>row.status!=='forgotten')){
    const card=node('article',undefined,'card');card.dataset.memoryId=memory.id;
    card.append(node('p',memory.content),node('small',(memory.status==='candidate'?'候选，尚未确认':memory.confirmedAt?'已确认记忆':'已保存，尚未本人确认')+' · 版本'+memory.version));host.append(card);
  }
  if(!host.children.length)host.append(node('p','尚无可用的共同记忆。可在会话中明确说明希望记住什么。','empty'));
  const forgotten=rows.filter(row=>row.status==='forgotten').length;if(forgotten)host.append(node('p',`已停止使用${forgotten}条记忆；原日记和历史记录保留。`,'muted'));
}
function renderQueue(){
  $('queue').replaceChildren();for(const row of [...queue].reverse().slice(0,12)){const card=node('article',undefined,'card'),label={configureMorning:'共享晨报设置',capture:'灵感原话',chat:'会话原话',createTask:'创建任务',createIdeaTask:'从想法创建任务',createHabit:'新建习惯',updateHabit:'编辑习惯',createIdea:'新建想法',updateIdea:'编辑想法',recordHabit:'习惯打卡',setIdeaStatus:'想法进展',proposeTaskEdit:'准备修改',proposeTaskMove:'整批改期预览',confirm:'确认修改',cancelConfirmation:'取消确认',setTaskCompletion:row.command.completed?'完成任务':'恢复未完成',setNoteReference:'原文引用设置',putNote:'笔记',renameNote:'笔记改名',deleteNote:'删除笔记',restoreNote:'恢复笔记'}[row.command.type];card.append(node('small',label+' · '+({pending:'已存本机，待同步',synced:'已同步',conflict:'发生冲突，原请求保留',failed:'未完成，原请求保留'}[row.status])),node('p',ACTIVITY_TYPES.has(row.command.type)||['proposeTaskMove','createIdeaTask'].includes(row.command.type)?commandOriginalText(row.command):row.command.content??row.command.title??row.command.patch?.title??(row.command.type==='setNoteReference'?(row.command.allowed?'允许引用：':'停止引用：')+(state.notes?.find(note=>note.id===row.command.noteId)?.path??row.command.noteId):row.command.path?row.command.path+(row.command.toPath?' → '+row.command.toPath:''):(row.command.type==='configureMorning'?(row.command.enabled?'开启':'暂停')+'共享晨报':state.tasks.find(task=>task.id===row.command.taskId)?.title??'任务操作'))));if(row.error)card.append(node('small',row.error,'error'));if(ENTITY_TYPES.has(row.command.type)&&row.status==='failed')card.append(button('用原输入继续编辑',()=>activityUi.openEntityCommand(row.command)));if(row.receipt?.effectId)card.append(node('small','已保存同一份确认结果'));$('queue').append(card);}if(!queue.length)$('queue').append(node('p','保存后，这里会显示本机状态与实际回执。','empty'));
}
let shownMorningPolicy=-1,morningPolicyDirty=false;
const morningDraft=()=>({enabled:$('morning-enabled').checked,timeZone:$('morning-zone').value,quietStart:$('morning-quiet-start').value,quietEnd:$('morning-quiet-end').value});
for(const id of ['morning-enabled','morning-zone','morning-quiet-start','morning-quiet-end'])$(id).addEventListener('input',()=>{morningPolicyDirty=true;});
$('morning-policy-reload').onclick=()=>{morningPolicyDirty=false;shownMorningPolicy=-1;renderMorning();};
function renderMorning(){
 const policy=state.morningPolicy??{version:0,enabled:false,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00'},reports=state.morningBriefings??[];
 $('morning-status').textContent=(policy.enabled?'已开启':'已暂停')+' · '+reports.length+'份已生成';$('morning-policy-status').textContent='已保存设置：'+(policy.enabled?'开启':'暂停')+'，时区 '+policy.timeZone+'，安静 '+policy.quietStart+'–'+policy.quietEnd+'。'+(accessUi?.device?.role==='owner'?'':'设备管理入口可修改设置。');
 $('morning-settings').hidden=!!accessUi?.device&&accessUi.device.role!=='owner';if(shownMorningPolicy!==policy.version&&(!morningPolicyDirty||Object.entries(morningDraft()).every(([key,value])=>policy[key]===value))){morningPolicyDirty=false;shownMorningPolicy=policy.version;$('morning-enabled').checked=policy.enabled;if(![...$('morning-zone').options].some(row=>row.value===policy.timeZone)){const option=node('option',policy.timeZone);option.value=policy.timeZone;$('morning-zone').append(option);}$('morning-zone').value=policy.timeZone;$('morning-quiet-start').value=policy.quietStart;$('morning-quiet-end').value=policy.quietEnd;}if(shownMorningPolicy!==policy.version)$('morning-policy-status').textContent+=' 另一端已改设置，你的输入保留；载入当前设置后再修改。';
 $('morning-reports').replaceChildren();for(const row of [...reports].reverse().slice(0,7)){const card=node('article',undefined,'card');card.dataset.morningId=row.id;card.append(node('h3',row.date+' 晨报'),node('small','生成于 '+new Date(row.generatedAt).toLocaleString('zh-CN',{timeZone:row.timeZone})+' · '+row.timeZone),node('p','固定今日 '+row.counts.fixedToday+' 项；进行中期间安排 '+row.counts.periodCurrent+' 项；固定安排已过 '+row.counts.fixedPast+' 项；期间计划结束已过 '+row.counts.periodPast+' 项。'));if(row.priorities.length){const list=node('ol');for(const task of row.priorities)list.append(node('li',task.title+'（'+task.date+' → '+task.endDate+'）'));card.append(list);}else card.append(node('p','这份共享记录里没有需要优先列出的安排。'));$('morning-reports').append(card);}if(!reports.length)$('morning-reports').append(node('p',policy.enabled?'到早间窗口且不在安静时段时生成；重开页面不会多生成一份。':'共享晨报尚未生成。','empty'));
}
function render(){if($('engine-status'))$('engine-status').textContent=state.executionEngine?'日用同一核心 '+state.executionEngine.version+' · '+(state.executionEngine.model==='fictional-local-http'?'虚构本机HTTP模型':'虚构脚本模型'):'演示回复由虚构适配器生成';renderMorning();renderConnection();renderCaptures();renderMessages();renderTasks();renderMemories();renderQueue();sourceUi?.render();activityUi?.render();void noteUi?.refresh();}
function bindForm(id,handler){let submitting=false;$(id).onsubmit=async event=>{event.preventDefault();if(submitting)return;submitting=true;const submit=$(id).querySelector('button[type="submit"]');submit.disabled=true;try{await handler();}catch(error){status(error.message,true);}finally{submitting=false;submit.disabled=false;}};}
bindForm('morning-form',async()=>{if(accessUi?.device&&accessUi.device.role!=='owner')throw Error('请从设备管理入口修改共享晨报');await enqueue('configureMorning',{enabled:$('morning-enabled').checked,timeZone:$('morning-zone').value,quietStart:$('morning-quiet-start').value,quietEnd:$('morning-quiet-end').value,expectedVersion:Math.max(0,shownMorningPolicy)});});
bindForm('capture-form',async()=>{if(!captureUi)throw Error('本机草稿尚未就绪，输入保留');const draft=await captureUi.prepareSubmission();if(!draft)return;const saved=await enqueue('capture',{content:draft.content.trim()},{captureDraft:draft});await captureUi.afterSubmission(draft);await chatUi.activate('conversation-'+saved.id);});
bindForm('chat-form',async()=>{if(!chatUi)throw Error('本机会话草稿尚未就绪，输入保留');const draft=await chatUi.prepareSubmission();if(!draft)return;const basis=[...(state.conversations.find(row=>row.id===draft.conversationId)?.messages??[])].reverse().find(row=>row.role==='assistant'&&row.reviewContext)?.commandId;await enqueue('chat',{conversationId:draft.conversationId,content:draft.content.trim(),...(basis?{reviewBasis:basis}:{})},{chatDraft:draft});await chatUi.afterSubmission(draft);});
bindForm('review-form',async()=>{if(!activeThread)throw Error('先选择一条灵感会话，再回顾所选日期的原文。');const reviewRange={from:$('review-from').value,to:$('review-to').value};if(!validReviewRange(reviewRange))throw Error('请选择有效起止日期，单次回顾最多366天；输入保留。');await enqueue('chat',{conversationId:activeThread,content:'按所选日期回顾当前允许引用的原文。',reviewRange});});
$('chat-input').onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&!event.repeat){event.preventDefault();$('chat-form').requestSubmit();}};
bindForm('task-form',async()=>{try{const draft=await taskEditor.prepare(),local={taskDraft:draft.localDraft},id=draft.localDraft.id;if(draft.context.task){if(!Object.keys(draft.fields).length){taskEditor.close();return;}await enqueue('proposeTaskEdit',{id,taskId:draft.context.task.id,expectedVersion:draft.context.task.version,...(draft.details?{taskTitle:draft.context.task.title}:{}),patch:draft.fields},local);}else if(draft.context.idea){const idea=draft.context.idea;await enqueue('createIdeaTask',{id,ideaId:idea.id,ideaTitle:idea.title,expectedIdeaRevision:idea.revision,input:draft.fields},local);}else await enqueue('createTask',{id,captureId:draft.context.capture.id,...draft.fields},local);await taskEditor.afterSubmission();}catch(error){taskEditor.showError(error.message);throw error;}});
$('sync').onclick=async()=>{if(!accessReady)await accessUi?.session({manualSync:true});await flush();await refresh();};
async function withMaintenance(action,restoring=false){
  if(maintenance||syncing||localWrites)throw Error('本机正在保存或同步，请完成后再备份/恢复');maintenance=true;const controls=[...document.querySelectorAll('input,textarea,button,select')].map(node=>({node,disabled:node.disabled}));for(const {node}of controls)node.disabled=true;
  try{await captureUi?.settle();await chatUi?.settle();await activityUi?.settle();await taskEditor?.settle();await noteUi.settle();for(const {node}of controls)node.disabled=true;if(restoring)accessUi.pause('本机恢复后，请点同步重新核对接入');return await action();}finally{maintenance=false;for(const {node,disabled}of controls)node.disabled=disabled;chatUi?.syncControls();activityUi?.render();await noteUi.refresh();}
}
try{
  const opening=indexedDB.open('lifeops-fictional-core-'+client,3);opening.onblocked=()=>status('另一个旧实验页面还开着，请关闭旧页面后继续；本机原话保留。',true);opening.onupgradeneeded=()=>{for(const[name,keyPath]of [['queue','id'],['cache','name'],['captureDrafts','id'],['chatDrafts','id']])if(!opening.result.objectStoreNames.contains(name))opening.result.createObjectStore(name,{keyPath});};db=await requestValue(opening);db.onversionchange=()=>{db.close();accessUi?.pause('实验入口已更新，请重开页面继续');};await loadLocal();taskEditor=await createTaskEditorUI({db,usesCoreDetails:()=>!!state.executionEngine?.taskFormUtilitiesSha256,getScope:()=>({serviceSpace:state.serviceSpace,serviceRealm:state.serviceRealm??null}),getState:()=>state,isPaused:()=>maintenance,onError:message=>status(message,true)});captureUi=await createCaptureDraftUI({db,input:$('capture-input'),status:$('capture-draft-status'),host:$('capture-drafts'),summary:$('capture-draft-summary'),isPaused:()=>maintenance,onError:message=>status(message,true),onRecovered:message=>{if($('save-status').textContent===message)status('本机草稿状态已恢复。');}});chatUi=await createChatDraftUI({db,input:$('chat-input'),status:$('chat-draft-status'),host:$('chat-drafts'),summary:$('chat-draft-summary'),initialThread:activeThread,onThreadChange:id=>{activeThread=id;renderMessages();},isPaused:()=>maintenance,onError:message=>status(message,true),onRecovered:message=>{if($('save-status').textContent===message)status('本机会话草稿状态已恢复。');}});noteUi=await createNotesUI({db,getState:()=>state,getQueue:()=>queue,enqueue});sourceUi=createSourceReferenceUI({getState:()=>state,getQueue:()=>queue,enqueue,onError:message=>status(message,true)});activityUi=await createActivitiesUI({db,transport,getState:()=>state,getQueue:()=>queue,canSend:()=>accessReady&&!maintenance,isPaused:()=>maintenance,enqueue,onDenied:()=>accessUi?.denied(),onCreateIdeaTask:idea=>taskEditor.open({idea})});render();
  accessUi=await createAccessUI({transport,client,onDenied(){scopeEpoch++;accessReady=false;connected=false;unsubscribe?.();unsubscribe=null;renderConnection();activityUi?.render();},async onReady(info,options){
    await loadLocal();if(maintenance)throw Error('本机恢复正在完成，请稍后同步');
    if(serviceRealm&&serviceRealm!==info.realmId){recoveryUi.setPending(true);throw scopeError('共享服务已恢复或更换，需先核对原资料历史');}
    const native=await recoveryUi.nativeStatus();if(native.needsRecovery){recoveryUi.setPending(true);throw Error('桌面工作副本等待恢复核对，请核对后统一接续');}
    let current;try{current=await readCurrentState();}catch(error){
      if(error.code==='DATA_SCOPE_CHANGED'){recoveryUi.setPending(true);throw error;}
      if(localRestoreHold?.status==='pending')throw Error('本机备份已恢复并保持暂停，请先核对恢复；原请求未上传');
      const epoch=scopeEpoch,source=JSON.stringify(knownSource),original=await pendingOriginalEntry({error,source:knownSource,queue});
      if(!original||epoch!==scopeEpoch||maintenance||source!==JSON.stringify(knownSource))throw error;
      const{response,result}=await requestQueuedCommand(original);
      if(!response.ok)throw Object.assign(Error(result.error??'原请求尚未核对，待发保留'),{status:response.status});
      if(epoch!==scopeEpoch||maintenance)throw Error('核对期间连接范围变化，原待发保留');
      await acknowledge(original,result);current=await readCurrentState();
    }if(info.realmId&&current.serviceRealm!==info.realmId)throw scopeError('接入身份与当前记录范围不一致');
    if(localRestoreHold?.status==='pending'){
      if(!options.manualSync){recoveryUi.setPending(!!knownSource?.serviceHistory);throw Error('本机备份已恢复并保持暂停，请点同步重新核对后继续');}
      if(knownSource?.serviceHistory&&current.serviceRealm){const target=await recoveryUi.json('/api/recovery?revision='+knownSource.serviceHistory.revision),plan=await planClientRecovery(await readClientSnapshot(db,client),target);await applyClientRecovery(db,client,plan,target);await loadLocal();current=target.state;}
      else await transaction(['cache'],tx=>tx.objectStore('cache').put({name:'localRestoreHold',value:{status:'accepted',legacySameService:true,acceptedAt:new Date().toISOString()}}));
    }
    if(info.realmId){serviceRealm=info.realmId;await transaction(['cache'],tx=>tx.objectStore('cache').put({name:'serviceRealm',value:serviceRealm}));}await cacheIncoming(current);await loadLocal();recoveryUi.setPending(false);accessReady=true;connected=true;unsubscribe?.();unsubscribe=transport.subscribe(event=>{if(event.type==='access-revoked')accessUi.denied();else if(event.type==='offline'){connected=false;renderConnection();}else void refresh();});render();notifyParent();void flush();
  }});
  recoveryUi=createClientRecoveryUI({db,client,transport,withMaintenance,async onApplied(){await loadLocal();await noteUi.refresh();render();await accessUi.session();accessUi.notifyChanged();}});
  createLocalBackupUI({db,client,withMaintenance,async prepareImport(verified,current){if(current.serviceRealm&&verified.snapshot.serviceRealm&&current.serviceRealm!==verified.snapshot.serviceRealm&&current.serviceHistory&&verified.snapshot.serviceHistory){const incoming=await recoveryUi.json('/api/recovery?revision='+verified.snapshot.serviceHistory.revision),existing=await recoveryUi.json('/api/recovery?revision='+current.serviceHistory.revision);return {...verified,recovery:{incoming,current:existing}};}return verified;},async onRestored(){await loadLocal();recoveryUi.setPending(!!knownSource?.serviceHistory);await noteUi.refresh();await captureUi.refresh();await chatUi.refresh();await activityUi.reload();await taskEditor.reload();render();}});
  for(const {node,disabled}of startupControls)node.disabled=disabled;chatUi.syncControls();await noteUi.refresh();
  await accessUi.session();
  window.addEventListener('online',()=>void accessUi.session({renew:false}));window.addEventListener('offline',()=>{connected=false;renderConnection();});setInterval(()=>{if(navigator.onLine){if(accessReady){void refresh();void flush();}else if(accessUi.state==='unknown'||accessUi.state==='offline')void accessUi.session({renew:false});}},10000);
  if(transport.embedded)for(const anchor of document.querySelectorAll('a[download]'))anchor.onclick=async event=>{event.preventDefault();try{const response=await transport.request(new URL(anchor.href).pathname);if(response.status===401){accessUi.denied();return;}if(!response.ok)throw Error('导出暂未完成');const url=URL.createObjectURL(new Blob([await response.text()],{type:'application/octet-stream'})),link=document.createElement('a');link.href=url;link.download=anchor.getAttribute('href').endsWith('/backup')?'lifeops-fictional-backup.json':'State.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(error){status(error.message,true);}};
  window.addEventListener('pagehide',event=>{unsubscribe?.();unsubscribe=null;if(!event.persisted){transport.close();accessUi.close();}});window.addEventListener('pageshow',event=>{if(event.persisted)void accessUi.session();});
  if('serviceWorker'in navigator)await navigator.serviceWorker.register('/sw.js').catch(()=>status('离线页面尚未准备好；已存本机的内容保留。',true));
}catch(error){status('本机存储未就绪，尚未保存：'+error.message,true);}
