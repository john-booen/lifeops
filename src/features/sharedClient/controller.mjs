import {Component,ItemView,Modal,TFile,TFolder,Notice,requestUrl} from 'obsidian';
import * as nativeRuntime from './native-runtime.mjs';
import {readSharedClientPackage,prepareSharedClientStage,requireNewRestoreDestination} from './prepare-vault.mjs';
import {join,resolve} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {lstatSync} from 'node:fs';
import {randomUUID,webcrypto} from 'node:crypto';
// All entry points use the existing LifeOps view, not a second installed plugin.
const CLOSING=Symbol.for('lifeops.fictional-notes-closing.v1');
globalThis[CLOSING]??=new Map();

class NoteConflictModal extends Modal {
  constructor(plugin,path){super(plugin.app);this.plugin=plugin;this.path=path;}
  async onOpen(){
    try{
      const shown=await this.plugin.notes.inspectConflict(this.path);if(this.closed)return;
      this.titleEl.setText('核对这篇笔记');this.contentEl.createEl('p',{text:shown.path});
      if(shown.sharedPath!==shown.path)this.contentEl.createEl('p',{text:'共享名称已改为：'+shown.sharedPath});
      if(shown.sharedDeleted)this.contentEl.createEl('p',{text:'共享笔记已删除。可另存本机稿，或采用删除结果并保留本机恢复副本。'});
      for(const [label,body]of [['本机原话',shown.localContent],['共享版本 '+shown.sharedVersion,shown.sharedContent]]){
        this.contentEl.createEl('h3',{text:label});const pre=this.contentEl.createEl('pre',{text:body});pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto';
      }
      const actions=this.contentEl.createDiv(),status=this.contentEl.createEl('p');
      const choices=shown.sharedDeleted?[['另存本机稿，保留原删除状态','keep-copy'],['采用共享删除，保留本机副本','use-shared']]:[['以核对的本机稿为准','keep-local'],['采用共享稿，保留本机副本','use-shared']];
      for(const [label,choice]of choices){
        const button=actions.createEl('button',{text:label});button.onclick=async()=>{
          for(const node of actions.querySelectorAll('button'))node.disabled=true;
          try{await this.plugin.notes.resolveConflict(shown,choice);await this.plugin.syncMirror();this.close();}
          catch(error){status.textContent=error.message;}
          finally{for(const node of actions.querySelectorAll('button'))node.disabled=false;}
        };
      }
    }catch(error){if(!this.closed)this.contentEl.createEl('p',{text:error.message});}
  }
  onClose(){this.closed=true;}
}
class LocalLifecycleModal extends Modal {
  constructor(plugin,id){super(plugin.app);this.plugin=plugin;this.operationId=id;}
  async onOpen(){
    try{
      const shown=await this.plugin.notes.inspectLocalLifecycle(this.operationId);if(this.closed)return;
      this.titleEl.setText('核对未完成的文件操作');this.contentEl.createEl('p',{text:shown.event.type==='renameNote'?shown.event.path+' → '+shown.event.toPath:'删除 '+shown.event.path});
      this.contentEl.createEl('p',{text:shown.error});this.contentEl.createEl('h3',{text:'当前共享稿：'+shown.shared.path+(shown.shared.deleted?'（已删除）':'')});
      const preview=text=>{const pre=this.contentEl.createEl('pre',{text});pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto';};preview(shown.shared.content);
      for(const row of shown.locals.filter(row=>row.content!==null)){this.contentEl.createEl('h3',{text:'本机稿：'+row.path});preview(row.content);}
      const actions=this.contentEl.createDiv(),status=this.contentEl.createEl('p');
      const choices=[...(shown.shared.deleted?[]:[[shown.event.type==='renameNote'?'按核对的本机稿重试改名':'按已核对的共享稿重试删除','retry']]),['采用共享结果，保留本机恢复稿','adopt']];
      for(const [label,choice]of choices){const button=actions.createEl('button',{text:label});button.onclick=async()=>{
        for(const node of actions.querySelectorAll('button'))node.disabled=true;let reopen=false;
        try{const result=await this.plugin.notes.resolveLocalLifecycle(shown,choice);if(result.blockedLifecycle.some(row=>row.event.retryOf===this.operationId)){status.textContent='共享记录又有变化，原操作仍保留。请关闭后重新核对。';return;}await this.plugin.syncMirror();this.close();}
        catch(error){reopen=error.code!=='STALE_REVIEW'&&this.plugin.notes.snapshot().blockedLifecycle.some(row=>row.id===this.operationId);status.textContent=error.message+(reopen?'':'；本机处理已保留，请关闭后从同步状态接续。');}
        finally{if(reopen)for(const node of actions.querySelectorAll('button'))node.disabled=false;}
      };}
    }catch(error){if(!this.closed)this.contentEl.createEl('p',{text:error.message});}
  }
  onClose(){this.closed=true;}
}
class NotesStatusModal extends Modal {
  constructor(plugin){super(plugin.app);this.plugin=plugin;}
  onOpen(){
    this.titleEl.setText('笔记同步与待核对');const state=this.plugin.notes.snapshot();
    if(state.connectionReview?.status==='pending'){this.contentEl.createEl('p',{text:'服务连接已更换，原稿和待发保持暂停。先核对当前资料历史，再按原编号继续。'});this.contentEl.createEl('button',{text:'核对资料历史并继续'}).onclick=()=>new ServiceRecoveryReviewModal(this.plugin).open();}
    else if(state.restoreReview?.status==='pending'){this.contentEl.createEl('p',{text:'本机备份已恢复，原稿和待发保留，尚未上传。先核对当前共享记录，再继续。'});this.contentEl.createEl('button',{text:'核对恢复并继续'}).onclick=()=>new WorkingRestoreReviewModal(this.plugin).open();}
    this.contentEl.createEl('button',{text:'接入恢复后的服务'}).onclick=()=>new RecoveredServiceConnectionModal(this.plugin).open();if(state.connectionReview?.status!=='pending')this.contentEl.createEl('button',{text:'核对恢复服务的历史并接续'}).onclick=()=>new ServiceRecoveryReviewModal(this.plugin).open();
    this.contentEl.createEl('p',{text:'共享笔记目录中的新增、正文修改、改名和删除按已读版本同步。其他端改名或删除时，本机原文移入“共享笔记恢复”。另一端有新修改时保留原操作，核对后再继续。'});
    const pending=new Set([...state.pending.map(row=>row.command.id),...state.localEvents.map(row=>row.id)]).size;
    this.contentEl.createEl('p',{text:pending+' 条待发 · '+Object.keys(state.blocked).length+' 篇正文冲突 · '+state.blockedLifecycle.length+' 项文件操作待核对'});
    for(const row of Object.values(state.blocked)){const item=this.contentEl.createDiv();item.createEl('span',{text:row.path+' '});item.createEl('button',{text:'核对双方原文'}).onclick=()=>new NoteConflictModal(this.plugin,row.path).open();}
    for(const row of state.blockedLifecycle.filter(row=>!state.blockedLifecycle.some(later=>later.event.dependsOnEvent===row.id))){const item=this.contentEl.createDiv();item.createEl('span',{text:row.event.path+'：'+row.error+' '});item.createEl('button',{text:'核对文件操作'}).onclick=()=>new LocalLifecycleModal(this.plugin,row.id).open();}
    for(const [path,issue]of Object.entries(state.issues))this.contentEl.createEl('p',{text:path+'：'+issue});
    for(const [path,issue]of Object.entries(state.waiting??{}))this.contentEl.createEl('p',{text:path+'：'+issue});
    for(const row of (state.recoveries??[]).filter(row=>row.status==='saved')){const item=this.contentEl.createDiv();item.createEl('span',{text:row.path+' → '+(row.deleted?'已删除，原文保留':row.sharedPath)+' '});item.createEl('button',{text:'打开本机恢复稿'}).onclick=()=>void this.app.workspace.openLinkText(row.archive,'',false);}
    if(this.plugin.lastError)this.contentEl.createEl('p',{text:this.plugin.lastError});
  }
}

class WorkingRestoreReviewModal extends Modal {
  constructor(plugin){super(plugin.app);this.plugin=plugin;}
  async onOpen(){
    this.contentEl.empty();this.titleEl.setText('核对本机备份恢复');const status=this.contentEl.createEl('p',{text:'正在核对当前共享记录…'});
    try{const shown=await this.plugin.notes.inspectWorkingRestore();if(this.closed)return;status.setText('恢复稿保留在本机；'+shown.pending.length+'条正文/文件待发、'+shown.localEvents.length+'项文件操作、'+shown.blocked+'项冲突待另行核对。继续后按实际版本发送，过期请求不会覆盖当前稿。');
      for(const command of [...shown.pending.map(row=>row.command),...shown.localEvents]){const pre=this.contentEl.createEl('pre',{text:(command.path??'')+(command.toPath?' → '+command.toPath:'')+'\n'+(command.content??({renameNote:'改名',deleteNote:'删除'}[command.type]??'原冻结请求'))});pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto';}
      const actions=this.contentEl.createDiv(),recheck=actions.createEl('button',{text:'重新核对'}),resume=actions.createEl('button',{text:'按当前核对继续同步'});recheck.onclick=()=>void this.onOpen();resume.onclick=async()=>{resume.disabled=true;recheck.disabled=true;try{await this.plugin.notes.resumeWorkingRestore(shown);await this.plugin.syncMirror();if(this.plugin.lastError)status.setText('核对已保存，本机原稿和待发保留；同步暂未完成：'+this.plugin.lastError);else{new Notice('恢复核对已保存；共享入口点“同步”继续聊天');this.close();}}catch(error){status.setText(error.message+'。请重新核对后再继续。');}finally{recheck.disabled=false;}};
    }catch(error){if(!this.closed)status.setText(error.message);}
  }
  onClose(){this.closed=true;}
}
class WorkingBackupImportModal extends Modal {
  constructor(plugin){super(plugin.app);this.plugin=plugin;}
  onOpen(){
    this.titleEl.setText('从工作副本备份恢复到新虚构库');this.contentEl.createEl('p',{text:'现有库保留。恢复到不存在的新目录；不带设备登录，核对恢复前不上传。'});
    this.contentEl.createEl('label',{text:'备份JSON文件的完整路径'});const file=this.contentEl.createEl('input',{type:'text'});file.style.width='100%';this.contentEl.createEl('label',{text:'新虚构库目录的完整路径'});const folder=this.contentEl.createEl('input',{type:'text'});folder.style.width='100%';
    const status=this.contentEl.createEl('p'),preview=this.contentEl.createEl('pre');preview.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto';const actions=this.contentEl.createDiv(),inspect=actions.createEl('button',{text:'预览备份'}),apply=actions.createEl('button',{text:'恢复到这个新目录'});apply.disabled=true;let shown;
    file.oninput=folder.oninput=()=>{shown=null;apply.disabled=true;};inspect.onclick=async()=>{inspect.disabled=true;apply.disabled=true;try{const result=await this.plugin.inspectWorkingBackupFile(file.value,folder.value);if(this.closed)return;shown=result;status.setText((result.client==='mac-a'?'Mac A':'Mac B')+' · '+result.files+'个Markdown文件、'+result.pending+'条待发、'+result.localEvents+'项文件操作。目标：'+result.folder);preview.setText(result.paths.join('\n'));apply.disabled=false;}catch(error){status.setText(error.message);}finally{inspect.disabled=false;}};
    apply.onclick=async()=>{if(!shown)return;for(const input of [file,folder,inspect,apply])input.disabled=true;try{const result=await this.plugin.restoreWorkingBackupFromFile(shown);status.setText('已恢复到 '+result.path+'。请打开新虚构库，接入后从“核对恢复并继续”核对；现有库未覆盖。');new Notice('独立工作副本已恢复，等待核对后继续');}catch(error){status.setText(error.message);shown=null;}finally{for(const input of [file,folder,inspect])input.disabled=false;}};
  }
  onClose(){this.closed=true;}
}

class RecoveredServiceConnectionModal extends Modal {
  constructor(plugin){super(plugin.app);this.plugin=plugin;}
  onOpen(){
    this.titleEl.setText('接入恢复后的虚构服务');this.contentEl.createEl('p',{text:'先接入，不直接上传旧待发。接入成功后核对资料历史，再按原编号接着办。当前仅接受本机全虚构服务。'});this.contentEl.createEl('label',{text:'恢复服务的本机地址'});const origin=this.contentEl.createEl('input',{type:'text'});origin.value=this.plugin.config.origin;origin.style.width='100%';this.contentEl.createEl('label',{text:'该入口的一次性接入码'});const code=this.contentEl.createEl('input',{type:'password'});code.style.width='100%';code.autocomplete='one-time-code';const status=this.contentEl.createEl('p'),connect=this.contentEl.createEl('button',{text:'接入并核对资料历史'});let last,nonce;
    connect.onclick=async()=>{connect.disabled=true;try{const key=origin.value+'\n'+code.value;if(key!==last){last=key;nonce=randomUUID();}await this.plugin.connectRecoveredService({origin:origin.value,code:code.value,nonce});code.value='';last=null;if(this.closed)return;this.close();new ServiceRecoveryReviewModal(this.plugin).open();}catch(error){status.setText(error.message+'。原稿、待发保留；若连接保存中断，重开后以实际设置为准，核对前保持暂停。');}finally{connect.disabled=false;}};
  }
  onClose(){this.closed=true;}
}
class ServiceRecoveryReviewModal extends Modal {
  constructor(plugin){super(plugin.app);this.plugin=plugin;}
  async onOpen(){
    this.contentEl.empty();this.titleEl.setText('核对恢复服务并接续');this.contentEl.createEl('p',{text:'当前接入：'+this.plugin.config.origin});const status=this.contentEl.createEl('p',{text:'正在核对本机已确认的资料历史…'});try{const shown=await this.plugin.notes.inspectServiceRecovery();if(this.closed)return;status.setText('同一份资料空间，已确认历史完整保留。本机已知版本'+shown.source.lastRevision+'，恢复服务当前版本'+shown.target.revision+'；'+shown.pending.length+'条正文/文件待发、'+shown.localEvents.length+'项文件操作。继续后按原编号发送；过期修改仍保留双方，不覆盖新稿。'+(shown.restoredCopy?'这一次核对也会接续刚恢复的本机副本。':''));
      for(const command of [...shown.pending.map(row=>row.command),...shown.localEvents]){const pre=this.contentEl.createEl('pre',{text:(command.path??'')+(command.toPath?' → '+command.toPath:'')+'\n'+(command.content??({deleteNote:'删除',renameNote:'改名'}[command.type]??'原冻结请求'))});pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto';}
      const refresh=this.contentEl.createEl('button',{text:'重新核对'}),resume=this.contentEl.createEl('button',{text:'按核对接续到恢复服务'});refresh.onclick=()=>void this.onOpen();resume.onclick=async()=>{resume.disabled=true;refresh.disabled=true;try{await this.plugin.notes.resumeServiceRecovery(shown);await this.plugin.syncMirror();if(this.plugin.lastError)status.setText('恢复核对已保存；原稿和待发保留，同步暂未完成：'+this.plugin.lastError);else{new Notice('已接续恢复服务，实际回执已更新');this.close();}}catch(error){status.setText(error.message+'。原稿保留，请重新核对。');}finally{refresh.disabled=false;}};
    }catch(error){if(!this.closed)status.setText(error.message+'。本机原稿、旧请求与回执继续保留。');}
  }
  onClose(){this.closed=true;}
}

class SharedLabView extends ItemView {
  constructor(leaf,plugin){super(leaf);this.plugin=plugin;}
  getViewType(){return this.plugin.viewType;}
  getDisplayText(){return 'LifeOps';}
  getIcon(){return 'messages-square';}
  reconnect(){if(this.frame){const url=new URL(this.plugin.config.origin);url.searchParams.set('client',this.plugin.config.client);url.searchParams.set('parentOrigin',location.origin);this.lastChildRevision=-1;this.lastPostedRevision=-1;this.sentAccessLoss=false;this.frame.src=url.href;}}
  async onOpen(){
    const container=this.contentEl;container.empty();container.style.padding='0';container.style.height='100%';
    const heading=container.createEl('p',{text:'LifeOps 共享模式样机 · 全虚构资料'});this.heading=heading;
    heading.style.margin='8px';
    const review=container.createEl('button',{text:'笔记同步与待核对'});review.onclick=()=>new NotesStatusModal(this.plugin).open();
    const frame=container.createEl('iframe');frame.style.cssText='width:100%;height:calc(100% - 40px);border:0';
    frame.style.height='calc(100% - 85px)';frame.setAttribute('title','LifeOps 共享虚构入口');
    const url=new URL(this.plugin.config.origin);url.searchParams.set('client',this.plugin.config.client);url.searchParams.set('parentOrigin',location.origin);
    frame.src=url.href;this.frame=frame;
    this.registerDomEvent(window,'message',event=>{
      if(event.source!==frame.contentWindow||event.origin!==this.plugin.config.origin)return;
      if(event.data?.kind==='lifeops-shared-fictional-request'){
        const request=event.data;if(typeof request.id!=='string'||!/^[a-f0-9-]{36}$/u.test(request.id))return;
        void this.plugin.proxyBrowserRequest(request).then(result=>{if(!this.plugin.stopped&&frame.contentWindow===event.source&&this.plugin.config.origin===event.origin)frame.contentWindow.postMessage({kind:'lifeops-shared-fictional-response',id:request.id,...result},event.origin);});return;
      }
      if(event.data?.kind!=='lifeops-shared-fictional-version'||!Number.isSafeInteger(event.data.revision)||event.data.revision<=(this.lastChildRevision??-1))return;this.lastChildRevision=event.data.revision;void this.plugin.syncMirror();
    });
    await this.plugin.syncMirror();
  }
  setMirrorStatus(result,error){
    const notes=this.plugin.lastNotes,count=notes?new Set([...notes.pending.map(row=>row.command.id),...notes.localEvents.map(row=>row.id)]).size+'条待发、'+(Object.keys(notes.blocked).length+notes.blockedLifecycle.length+Object.keys(notes.issues).length+Object.keys(notes.waiting??{}).length)+'项待核对':'';
    if(this.heading)this.heading.textContent='LifeOps 共享模式样机 · '+(error?'同步暂未完成，本机原话保留':result?'上次核对共享版本 '+result.revision+(count?' · '+count:''):'本机副本尚待更新');
    if(this.heading&&this.plugin.notes?.snapshot().restoreReview?.status==='pending')this.heading.textContent='本机备份已恢复；请从“笔记同步与待核对”核对恢复后继续。';
    if(this.heading&&this.plugin.lastErrorCode==='SERVICE_SCOPE_CHANGED')this.heading.textContent='恢复服务已接入；请从“笔记同步与待核对”核对资料历史后接续。';
    if(this.frame?.contentWindow){if(this.plugin.lastErrorStatus===401){if(!this.sentAccessLoss){this.sentAccessLoss=true;this.frame.contentWindow.postMessage({kind:'lifeops-shared-fictional-access-revoked'},this.plugin.config.origin);}}else{this.sentAccessLoss=false;if(result&&result.revision>(this.lastPostedRevision??-1)){this.lastPostedRevision=result.revision;this.frame.contentWindow.postMessage({kind:'lifeops-shared-fictional-server-version',revision:result.revision},this.plugin.config.origin);}}}
  }
}

export class SharedClientController extends Component {
  constructor(owner,storage,config,viewType){super();this.owner=owner;this.app=owner.app;this.manifest=owner.manifest;this.storage=storage;this.config=config;this.viewType=viewType;}
  addCommand(command){this.owner.addCommand(command);}
  saveData(value){return this.storage.save(value);}
  createView(leaf){const viewType=this.viewType;return new(class extends SharedLabView{getViewType(){return viewType;}})(leaf,this);}
  async start(){
    this.stopped=false;
    try{
      const vault=this.app.vault.adapter.getBasePath();
      this.nativeRuntime=nativeRuntime;
      this.mirror=nativeRuntime.mirror;
      this.vaultPath=await this.mirror.verifyLabVault(vault);
      if(this.config.deviceToken!==undefined&&(typeof this.config.deviceToken!=='string'||!/^[A-Za-z0-9_-]{43}$/u.test(this.config.deviceToken)))throw Error('设备接入设置格式无效');
      this.endpointOrigin=this.nativeRuntime.fictionalServiceOrigin;
      const origin=this.endpointOrigin(this.config?.origin);
      if(!['mac-a','mac-b'].includes(this.config.client))throw Error('虚构服务和入口配置无效');if(this.config.requireHttps===true&&origin.protocol!=='https:')throw Error('此入口已要求HTTPS，原稿保留，请核对加密服务地址');
      await globalThis[CLOSING].get(vault);if(this.stopped)return;
      const {FictionalNotesFileClient}=this.nativeRuntime;
      this.pendingOriginalEntry=this.nativeRuntime.pendingOriginalEntry;
      this.notes=await FictionalNotesFileClient.open({vault,client:this.config.client,
        transport:{snapshot:()=>this.notesRequest('/api/notes'),recovery:revision=>this.notesRequest('/api/recovery?revision='+revision),send:command=>this.notesRequest('/api/commands',command)},
        processLocal:async(relative,transform)=>{
          const path='共享笔记/'+relative,file=this.app.vault.getAbstractFileByPath(path);if(!(file instanceof TFile))return false;
          await this.app.vault.process(file,raw=>this.stopped||file.path!==path?raw:transform(raw));return true;
        },moveToRecovery:async(relative,archive)=>{
          if(this.stopped)return false;
          const path='共享笔记/'+relative,file=this.app.vault.getAbstractFileByPath(path),parent=this.app.vault.getAbstractFileByPath('共享笔记恢复');
          if(!(file instanceof TFile)||file.path!==path||!(parent instanceof TFolder))return false;
          try{lstatSync(join(this.vaultPath,archive));return false;}catch(error){if(error.code!=='ENOENT')throw error;}
          await this.app.vault.rename(file,archive);return true;
        }});
      if(this.stopped){await this.notes.close();return;}
      this.addCommand({id:'sync-shared-fictional-mirror',name:'更新全虚构本地镜像',callback:()=>this.syncMirror()});
      this.addCommand({id:'review-fictional-note-sync',name:'核对共享笔记同步与冲突',callback:()=>new NotesStatusModal(this).open()});
      this.addCommand({id:'restore-fictional-working-copy',name:'从工作副本备份恢复到新虚构库',callback:()=>new WorkingBackupImportModal(this).open()});
      this.addCommand({id:'backup-fictional-working-copy',name:'备份本机工作副本与待发',callback:()=>void this.exportWorkingBackup().then(result=>new Notice('工作副本备份已保存：'+result.path)).catch(error=>new Notice('备份未完成：'+error.message))});
      this.addCommand({id:'review-fictional-restored-copy',name:'核对备份恢复并继续同步',callback:()=>new WorkingRestoreReviewModal(this).open()});
      this.addCommand({id:'connect-fictional-recovered-service',name:'接入恢复后的虚构服务并核对',callback:()=>new RecoveredServiceConnectionModal(this).open()});
      this.addCommand({id:'review-fictional-service-recovery',name:'核对恢复服务历史并接续',callback:()=>new ServiceRecoveryReviewModal(this).open()});
      for(const event of ['create','modify'])this.registerEvent(this.app.vault.on(event,file=>{if(file.path==='共享笔记'||file.path.startsWith('共享笔记/'))this.scheduleNotesSync();}));
      this.registerEvent(this.app.vault.on('delete',file=>this.recordNativeChange('deleteNote',file,file.path)));
      this.registerEvent(this.app.vault.on('rename',(file,old)=>this.recordNativeChange('renameNote',file,old)));
      this.registerInterval(window.setInterval(()=>void this.syncMirror(),10000));
      this.ready=true;this.scheduleNotesSync();
    }catch(error){this.ready=false;this.failure=error.message;if(this.notes)try{await this.notes.close();}catch(closeError){this.closeFailure=closeError.message;}new Notice('LifeOps 共享样机未启用；本机任务处理保持关闭');throw Error('共享入口未就绪；请核对虚构库及本机接入设置');}
  }
  async notesRequest(path,command){
    const scope=command?this.notes?.snapshot():null;const response=await requestUrl({url:this.config.origin+path,method:command?'POST':'GET',headers:{'X-LifeOps-Client':this.config.client,...(this.config.deviceToken?{Authorization:'Bearer '+this.config.deviceToken}:{}),...(scope?.serviceSpace?{'X-LifeOps-Space':scope.serviceSpace}:{}),...(scope?.serviceRealm?{'X-LifeOps-Realm':scope.serviceRealm}:{})},...(command?{contentType:'application/json',body:JSON.stringify(command)}:{}),throw:false});
    if(response.status!==200)throw Object.assign(Error(response.json?.error??'共享笔记请求暂未完成，原话和待发保留'),{status:response.status,...(response.json?.code==='CORE_PENDING_ORIGINAL'?{code:response.json.code}:{})});return response.json;
  }
  async matchesPendingOriginal(payload,connection){
    const source=this.notes.snapshot();if(source.restoreReview?.status==='pending'||source.connectionReview?.status==='pending'||!source.serviceHistory)return false;
    const response=await requestUrl({url:connection.origin+'/api/state?knownRevision='+encodeURIComponent(source.serviceHistory.revision),method:'GET',headers:{'X-LifeOps-Client':connection.client,...(connection.deviceToken?{Authorization:'Bearer '+connection.deviceToken}:{})},throw:false});
    if(this.stopped||this.changingService||this.config!==connection)return false;
    return !!await this.pendingOriginalEntry({error:{...response.json,status:response.status},source,queue:[{id:payload.id,command:payload,status:'pending'}],subtle:webcrypto.subtle});
  }
  async connectRecoveredService({origin,code,nonce}){
    const url=this.endpointOrigin(origin);if(typeof code!=='string'||!/^[A-Za-z0-9_-]{43}$/u.test(code)||typeof nonce!=='string'||!/^[a-f0-9-]{36}$/u.test(nonce))throw Error('请使用本机虚构服务地址及对应的一次性接入码');if((this.config.requireHttps===true||new URL(this.config.origin).protocol==='https:')&&url.protocol!=='https:')throw Error('此入口已要求HTTPS，拒绝向明文地址发送接入码');if(this.changingService||this.stopped)throw Error('当前入口正在切换或关闭，请稍后重试');const connection=this.config;this.changingService=true;
    try{const response=await requestUrl({url:origin+'/api/access/enroll-native',method:'POST',headers:{'X-LifeOps-Client':connection.client},contentType:'application/json',body:JSON.stringify({code,nonce,client:connection.client}),throw:false});if(response.status!==200)throw Error(response.json?.error??'恢复服务接入未完成');const enrolled=response.json;if(!/^[A-Za-z0-9_-]{43}$/u.test(enrolled.deviceToken)||enrolled.device?.client!==connection.client)throw Error('恢复服务接入回执不匹配');
      await this.notes.changeServiceConnection(async()=>{if(this.stopped||this.config!==connection)throw Error('连接或入口已变化，原设置保留');const next={...connection,origin,...(url.protocol==='https:'?{requireHttps:true}:{}),deviceToken:enrolled.deviceToken,previousConnection:connection.previousConnection??{origin:connection.origin,...(connection.deviceToken?{deviceToken:connection.deviceToken}:{})}};await this.saveData(next);this.config=next;});this.lastError='恢复服务已接入，请核对资料历史后接续；原稿与待发保留';this.lastErrorCode='SERVICE_SCOPE_CHANGED';for(const leaf of this.app.workspace.getLeavesOfType(this.viewType))leaf.view.reconnect?.();return {origin,client:connection.client,device:enrolled.device,needsHistoryReview:true};
    }finally{this.changingService=false;this.scheduleNotesSync();}
  }
  async workingBackupTools(){return this.nativeRuntime.workingBackupTools;}
  async exportWorkingBackup(){
    const tools=await this.workingBackupTools(),backup=await this.notes.createWorkingBackup(),folder=join(this.vaultPath,'LifeOps虚构工作副本备份');await mkdir(folder,{recursive:true,mode:0o700});return tools.writeWorkingBackup(join(folder,'working-'+new Date().toISOString().replaceAll(':','-')+'-'+randomUUID()+'.json'),backup);
  }
  async inspectWorkingBackupFile(file,folder){
    if(!file?.trim()||!folder?.trim())throw Error('请填写备份文件和新的独立目录');
    const tools=await this.workingBackupTools(),backup=await tools.readWorkingBackupFile(resolve(file)),payload=tools.verifyWorkingBackup(backup),target=await requireNewRestoreDestination(folder);
    const source=join(this.vaultPath,this.app.vault.configDir,'plugins',this.manifest.id),pkg=await readSharedClientPackage(source);
    return {file:resolve(file),folder:target,sha256:backup.sha256,packageSha256:pkg.packageSha256,client:payload.client,files:payload.files.length,pending:payload.state.pending.length,localEvents:payload.state.localEvents.length,paths:payload.files.map(row=>row.path)};
  }
  async restoreWorkingBackupFromFile(shown){
    if(this.stopped)throw Error('当前入口已关闭，原库保留');
    const tools=await this.workingBackupTools(),backup=await tools.readWorkingBackupFile(shown.file);
    if(backup.sha256!==shown.sha256)throw Error('预览后备份文件有变化，请重新预览');
    await requireNewRestoreDestination(shown.folder);
    const source=join(this.vaultPath,this.app.vault.configDir,'plugins',this.manifest.id),pkg=await readSharedClientPackage(source);
    if(pkg.packageSha256!==shown.packageSha256)throw Error('预览后插件版本已变化，请重新预览');
    if(this.stopped)throw Error('当前入口已关闭，原库保留');
    const requireHttps=this.config.requireHttps===true||new URL(this.config.origin).protocol==='https:';
    return tools.restoreWorkingBackup(shown.folder,backup,{prepare:(stage,client)=>prepareSharedClientStage({stage,client,packageSnapshot:pkg,requireHttps})});
  }
  async proxyBrowserRequest(request){
    const result=(status,data)=>({status,body:JSON.stringify(data)});
    try{
      if(this.stopped||!this.ready||this.changingService)return result(503,{error:'桌面入口尚未就绪或正在切换服务'});const connection=this.config;
      if(request.path?.startsWith('/native/')){
        try{if(request.method==='GET'&&request.path==='/native/service-status'){let needsRecovery=this.notes.snapshot().restoreReview?.status==='pending'||this.notes.snapshot().connectionReview?.status==='pending';try{await this.notes.checkServiceScope();}catch(error){if(error.status===401||error.status===403)return result(error.status,{error:error.message});if(error.code!=='CORE_PENDING_ORIGINAL')needsRecovery=true;}return result(200,{needsRecovery});}
          if(request.method==='GET'&&request.path==='/native/service-recovery')return result(200,await this.notes.inspectServiceRecovery());
          if(request.method==='POST'&&request.path==='/native/service-recovery/resume'){if(typeof request.body!=='string'||request.body.length>256)return result(400,{error:'恢复核对请求无效'});const value=JSON.parse(request.body);if(Object.keys(value).length!==1||!/^[a-f0-9]{64}$/u.test(value.proof))return result(400,{error:'恢复核对依据无效'});const state=await this.notes.resumeServiceRecovery({proof:value.proof});return result(200,{accepted:true,serviceRealm:state.serviceRealm,revision:state.lastRevision});}
          return result(403,{error:'桌面本机接口不允许此操作'});
        }catch(error){return result(error.status??409,{error:error.message});}
      }
      const allowedGet=new Set(['/api/access/session','/api/access/devices','/api/state','/api/notes','/api/export','/api/backup','/exports/State.json','/exports/Tasks.md','/exports/Captures.md','/exports/Conversations.md','/exports/MorningBriefings.md']),allowedPost=new Set(['/api/access/enroll','/api/access/renew','/api/access/invite','/api/access/revoke','/api/access/logout','/api/commands']);
      if(request.method==='GET'?!allowedGet.has(request.path)&&!/^\/api\/recovery\?revision=\d{1,10}$/u.test(request.path)&&!/^\/api\/state\?knownRevision=\d{1,10}$/u.test(request.path)&&!/^\/api\/activities\?date=\d{4}-\d{2}-\d{2}$/u.test(request.path)&&!/^\/api\/operation\?id=[A-Za-z0-9-]{1,80}$/u.test(request.path)&&!/^\/api\/undo-details\?operationId=[A-Za-z0-9-]{1,80}$/u.test(request.path)&&!/^\/api\/activity-details\?kind=(?:habit|idea)&id=[A-Za-z0-9-]{1,100}&date=\d{4}-\d{2}-\d{2}$/u.test(request.path):request.method!=='POST'||!allowedPost.has(request.path))return result(403,{error:'桌面连接不允许此操作'});
      let payload;if(request.method==='POST'){if(typeof request.body!=='string'||Buffer.byteLength(request.body,'utf8')>(request.path==='/api/commands'?512*1024:32768))return result(400,{error:'桌面操作格式或大小无效'});try{payload=JSON.parse(request.body);}catch{return result(400,{error:'桌面操作格式无效'});}if(['/api/commands','/api/access/enroll'].includes(request.path)&&payload?.client!==this.config.client)return result(403,{error:'操作不属于当前入口'});}
      if(request.path==='/api/commands'&&this.notes?.snapshot().connectionReview?.status==='pending')return result(503,{error:'请先核对换址后的资料历史；原话与待发保留，尚未上传'});
      if(request.path==='/api/commands'&&this.notes?.snapshot().restoreReview?.status==='pending')return result(503,{error:'请先核对本机备份恢复；原话与待发保留，尚未上传'});
      if(request.path==='/api/commands'){try{await this.notes.checkServiceScope();}catch(error){if(error.code!=='CORE_PENDING_ORIGINAL'||!await this.matchesPendingOriginal(payload,connection))throw error;}if(this.stopped||this.changingService||this.config!==connection)return result(503,{error:'服务连接已切换，本机待发保留，请重新核对'});}
      const expected={};if(request.headers){if(Object.keys(request.headers).some(key=>!['X-LifeOps-Space','X-LifeOps-Realm'].includes(key)))return result(400,{error:'桌面请求范围字段无效'});for(const [key,value]of Object.entries(request.headers)){if(typeof value!=='string'||!/^[a-f0-9-]{36}$/u.test(value))return result(400,{error:'桌面请求范围格式无效'});expected[key]=value;}}
      const scope=this.notes?.snapshot();if(request.path==='/api/commands'){if(!expected['X-LifeOps-Space']&&scope?.serviceSpace)expected['X-LifeOps-Space']=scope.serviceSpace;if(!expected['X-LifeOps-Realm']&&scope?.serviceRealm)expected['X-LifeOps-Realm']=scope.serviceRealm;}
      const path=request.path==='/api/access/enroll'?'/api/access/enroll-native':request.path,response=await requestUrl({url:connection.origin+path,method:request.method,headers:{'X-LifeOps-Client':connection.client,...(connection.deviceToken?{Authorization:'Bearer '+connection.deviceToken}:{}),...expected},...(request.method==='POST'?{contentType:'application/json',body:request.body}:{}),throw:false});
      if(['/api/access/enroll','/api/access/logout'].includes(request.path)&&(this.changingService||this.config!==connection))return result(503,{error:'连接已变化，原设置保留，请在当前入口接续'});
      if(request.path==='/api/access/enroll'&&response.status===200){const enrolled=response.json;if(!/^[A-Za-z0-9_-]{43}$/u.test(enrolled.deviceToken)||enrolled.device?.client!==this.config.client)return result(502,{error:'接入回执不匹配'});const next={...this.config,deviceToken:enrolled.deviceToken};await this.saveData(next);this.config=next;this.scheduleNotesSync();return result(200,{fixtureOnly:true,device:enrolled.device,replayed:enrolled.replayed});}
      if(request.path==='/api/access/logout'&&response.status===200){const next={...this.config};delete next.deviceToken;await this.saveData(next);this.config=next;}
      return {status:response.status,body:response.text??JSON.stringify(response.json)};
    }catch{return result(503,{error:'桌面连接暂未完成，本机原话与待发保留'});}
  }
  recordNativeChange(type,file,old){
    if(this.stopped)return;const relative=path=>path==='共享笔记'?'':path.startsWith('共享笔记/')?path.slice('共享笔记/'.length):null,source=relative(old),target=type==='renameNote'?relative(file.path):null;
    if(source===null){if(target!==null)this.scheduleNotesSync();return;}
    if(file instanceof TFile&&this.notes.isRetiring(source))return;
    const folder=file instanceof TFolder;if(!folder&&!/\.md$/iu.test(source)){if(target!==null)this.scheduleNotesSync();return;}
    const action=type==='renameNote'&&target!==null&&(folder||/\.md$/iu.test(target))?'renameNote':'deleteNote';
    const change={type:action,path:source,...(action==='renameNote'?{toPath:target}:{})},record=folder?this.notes.recordLocalDirectory(change):this.notes.recordLocalLifecycle(change);
    void record.then(()=>this.scheduleNotesSync()).catch(error=>{this.lastError=error.message;});
  }
  scheduleNotesSync(){if(this.stopped)return;window.clearTimeout(this.fileTimer);this.fileTimer=window.setTimeout(()=>void this.syncMirror(),250);}
  async open(){
    if(!this.ready)return;
    let leaf=this.app.workspace.getLeavesOfType(this.viewType)[0];
    if(!leaf){leaf=this.app.workspace.getLeaf('tab');await leaf.setViewState({type:this.viewType,active:true});}
    this.app.workspace.revealLeaf(leaf);
  }
  async syncMirror(){
    if(!this.config||!this.notes||this.stopped)return;if(this.syncing){this.resyncRequested=true;return;}this.syncing=true;
    const connection=this.config;
    try{
      this.lastNotes=await this.notes.sync();if(this.stopped)return;if(connection!==this.config)throw Error('服务连接已切换，原镜像保留，请核对恢复');
      const bundle=await this.notesRequest('/api/export');if(connection!==this.config)throw Error('服务连接已切换，原镜像保留，请核对恢复');this.lastMirror=await this.mirror.saveFictionalMirror(this.vaultPath,bundle);this.lastError=null;this.lastErrorStatus=null;this.lastErrorCode=null;
    }catch(error){this.lastError=error.message;this.lastErrorStatus=error.status??null;this.lastErrorCode=error.code??null;}finally{this.syncing=false;for(const leaf of this.app.workspace.getLeavesOfType(this.viewType))leaf.view.setMirrorStatus?.(this.lastMirror,this.lastError);if(this.resyncRequested&&!this.stopped){this.resyncRequested=false;this.scheduleNotesSync();}}
  }
  onunload(){
    this.stopped=true;window.clearTimeout(this.fileTimer);this.app.workspace.detachLeavesOfType(this.viewType);
    if(this.notes){const closing=this.notes.close();globalThis[CLOSING].set(this.vaultPath,closing);void closing.finally(()=>{if(globalThis[CLOSING].get(this.vaultPath)===closing)globalThis[CLOSING].delete(this.vaultPath);}).catch(()=>{});}
  }
};
