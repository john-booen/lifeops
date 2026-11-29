import {readFile,lstat,realpath} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {CORE_FIXTURE_MARKER} from './file-vault.mjs';
import {loadFictionalCore,openFictionalCoreHost} from './host.mjs';
import {historyDigest,createServiceLineage} from '../history.mjs';
import {createFictionalCoreBackend} from './shared-backend.mjs';
import {projectCoreTasks,projectCoreMemories} from './projection.mjs';
import {openFictionalTurnMailbox} from './turn-mailbox.mjs';
import {CORE_BACKUP_FORMAT,verifyCoreFictionalBackup} from './backup.mjs';

const FORMAT='lifeops-fictional-selected-facts-v1',previews=new WeakMap(),sha=b=>createHash('sha256').update(b).digest('hex');
const check=(v,m)=>{if(!v)throw Error(m);},clone=v=>JSON.parse(JSON.stringify(v));
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const keys=(v,allowed)=>object(v)&&Object.keys(v).every(k=>allowed.includes(k));
const unique=(rows,key)=>Array.isArray(rows)&&new Set(rows.map(key)).size===rows.length;
function safeIdeaPath(path,folder){return typeof path==='string'&&path.startsWith(folder+'/')&&path.endsWith('.md')&&!path.includes('\\')&&!/[\p{Cc}\p{Cf}]/u.test(path)&&!path.split('/').some(p=>!p||p.startsWith('.'));}
async function fixtureHost(host){
 check(host?.fixtureOnly===true&&host.manifest?.fixtureOnly===true&&host.files?.fixtureOnly===true&&host.core?.migrationUtilities,'迁移只接受带原规则的全虚构宿主');
 const root=host.files.root,marker=join(root,'.lifeops-fictional-core'),stat=await lstat(marker);check(await realpath(root)===root&&stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&(await readFile(marker,'utf8'))===CORE_FIXTURE_MARKER,'迁移来源缺少独立虚构标记');
 check(!await host.core.hasPendingFactOperation(host.store),'原事实尚未结算，未准备迁移');
}
const roots=host=>({tasks:host.store.settings.folders.tasks,habits:host.store.settings.folders.habits,ideas:host.store.settings.folders.ideas});
async function raw(host,path){const f=host.store.getFile(path);return f?Buffer.from(await host.files.app.vault.readBinary(f)).toString('utf8'):null;}
export function validateFictionalFactCapsule(capsule,core){
 check(keys(capsule,['format','fixtureOnly','source','selection','tasks','habits','checkins','ideas','sha256'])&&capsule.format===FORMAT&&capsule.fixtureOnly===true,'不支持的虚构迁移清单');
 const {sha256,...payload}=capsule;check(historyDigest(payload)===sha256,'迁移清单摘要不符');
 check(keys(capsule.source,['coreCommit','coreSha256','migrationUtilitiesSha256','folders'])&&capsule.source.migrationUtilitiesSha256===core.migrationUtilitiesSha256,'迁移需要同版原规则');
 return validateFictionalFactRecords(capsule,core);
}
/** Record semantics are checked separately only after the original capsule's
 * identity has been verified by an explicit compatibility bridge. */
export function validateFictionalFactRecords(capsule,core){
 check(keys(capsule.source.folders,['tasks','habits','ideas'])&&Object.keys(capsule.source.folders).length===3,'迁移目录范围无效');
 check(keys(capsule.selection,['taskIds','habitIds','ideaPaths'])&&Object.values(capsule.selection).every(a=>Array.isArray(a)&&a.every(v=>typeof v==='string')&&new Set(a).size===a.length),'迁移选择无效');
 check(unique(capsule.tasks,r=>r.id)&&unique(capsule.habits,r=>r.id)&&unique(capsule.checkins,r=>JSON.stringify([r.habitId,r.date]))&&unique(capsule.ideas,r=>r.path),'迁移记录重复或缺失');
 check(historyDigest(capsule.tasks.map(r=>r.id).sort())===historyDigest([...capsule.selection.taskIds].sort())&&historyDigest(capsule.habits.map(r=>r.id).sort())===historyDigest([...capsule.selection.habitIds].sort())&&historyDigest(capsule.ideas.map(r=>r.path).sort())===historyDigest([...capsule.selection.ideaPaths].sort()),'迁移内容超出明确选择');
 core.taskFormUtilities.validateTaskRecords(capsule.tasks);const u=core.migrationUtilities;
 for(const h of capsule.habits){check(typeof h.id==='string'&&h.id&&typeof h.name==='string'&&h.name&&u.isManualHabitSource(h.source),'仅迁移手动习惯，自动交易或健康来源需要独立资料方案');u.validateHabitTarget(h.target);u.validateHabitPunishment(h.punishment);}
 const habitIds=new Set(capsule.habits.map(h=>h.id)),ideaIds=new Set();
 for(const idea of capsule.ideas){check(keys(idea,['path','raw','sha256'])&&safeIdeaPath(idea.path,capsule.source.folders.ideas)&&typeof idea.raw==='string'&&sha(idea.raw)===idea.sha256,'灵感原文路径或摘要无效');const note=u.ideaNoteFromMarkdown(idea.path,basename(idea.path,'.md'),idea.raw);if(note){check(!ideaIds.has(note.ideaId),'想法编号重复');ideaIds.add(note.ideaId);}}
 for(const row of capsule.checkins){check(habitIds.has(row.habitId)&&/^\d{4}-\d{2}-\d{2}$/u.test(row.date)&&new Date(row.date+'T00:00:00Z').toISOString().slice(0,10)===row.date&&['done','missed','leave'].includes(row.status)&&Number.isFinite(row.count)&&row.count>=0&&(row.value===undefined||Number.isFinite(row.value))&&typeof row.note==='string','打卡记录无法与选中习惯核对');}
 const taskIds=new Set(capsule.tasks.map(t=>t.id));for(const task of capsule.tasks){check(!task.parentTaskId||taskIds.has(task.parentTaskId),'重复任务的原父项也需列入明确选择');check(!task.ideaId||ideaIds.has(task.ideaId),'关联想法原文未列入明确选择');check(!task.habitPunishment||habitIds.has(task.habitPunishment.habitId),'关联习惯未列入明确选择');check(!task.learningTrackId,'学习轨道不在本轮最小迁移范围');}
 check(Buffer.byteLength(JSON.stringify(capsule))<=8_000_000,'所选迁移清单超过本批容量');return capsule;
}
const validatePayload=validateFictionalFactCapsule;

/** Reads only the explicitly selected fact databases/mirrors and idea files.
 * It never initializes a vault, writes an audit, executes pending input or asks a model. */
export async function previewFictionalSelection(host,selection){
 await fixtureHost(host);check(keys(selection,['taskIds','habitIds','ideaPaths'])&&Object.keys(selection).length===3&&Object.values(selection).every(v=>Array.isArray(v)&&v.every(x=>typeof x==='string')&&new Set(v).size===v.length),'请分别明确任务、习惯和灵感原文选择');
 selection=clone(selection);const u=host.core.migrationUtilities,folder=roots(host),paths=[...(selection.taskIds.length?[host.store.taskDbPath(),host.store.taskMirrorPath()]:[]),...(selection.habitIds.length?[host.store.habitDbPath(),host.store.habitMirrorPath()]:[]),...selection.ideaPaths];
 for(const path of paths)check(!u.isVaultPathExcluded(path,host.store.settings.privacy?.excludedVaultPrefixes),'所选迁移资料已被排除');
 for(const path of selection.ideaPaths)check(safeIdeaPath(path,folder.ideas),'只可选本库灵感目录的Markdown原文');
 const before=await Promise.all(paths.map(path=>raw(host,path))),originals=new Map(paths.map((path,i)=>[path,before[i]])),[tasks,habits]=await Promise.all([selection.taskIds.length?host.store.readTaskDb({readOnly:true}):{tasks:[]},selection.habitIds.length?host.store.readHabitDb():{habits:[],checkins:[]}]);
 const payload={format:FORMAT,fixtureOnly:true,source:{coreCommit:host.manifest.coreCommit,coreSha256:host.manifest.sha256,migrationUtilitiesSha256:host.core.migrationUtilitiesSha256,folders:folder},selection,
  tasks:tasks.tasks.filter(r=>selection.taskIds.includes(r.id)),habits:habits.habits.filter(r=>selection.habitIds.includes(r.id)),checkins:habits.checkins.filter(r=>selection.habitIds.includes(r.habitId)),ideas:selection.ideaPaths.map(path=>{const text=originals.get(path);check(text!==null,'所选灵感原文已缺失');return{path,raw:text,sha256:sha(text)};})};
 const capsule={...clone(payload),sha256:historyDigest(payload)};validatePayload(capsule,host.core);
 const current=async()=>{await fixtureHost(host);check(historyDigest(roots(host))===historyDigest(folder)&&paths.every(p=>!u.isVaultPathExcluded(p,host.store.settings.privacy?.excludedVaultPrefixes))&&historyDigest(await Promise.all(paths.map(p=>raw(host,p))))===historyDigest(before),'迁移预览后的来源或权限已变化，未继续');};await current();
 const preview=Object.freeze({fixtureOnly:true,sha256:capsule.sha256,counts:{tasks:capsule.tasks.length,habits:capsule.habits.length,checkins:capsule.checkins.length,ideas:capsule.ideas.length},selection:clone(selection),scope:['任务','灵感原文','手动习惯','原打卡'],excluded:['日记','个人记忆','交易','健康','密钥','设备身份','原操作账本','待执行指令']});previews.set(preview,{capsule,current});return preview;
}
export async function exportFictionalSelection(preview){const p=previews.get(preview);check(p,'请使用本次真实只读预览');await p.current();return clone(p.capsule);}

/** Preserve explicitly selected phone/Mac captures as readable original-text
 * archives on return, including captures that never became registered ideas. */
export async function previewFictionalSharedSelection(service,selection,{captureIds=[]}={}){
 check(Array.isArray(captureIds)&&captureIds.every(id=>typeof id==='string')&&new Set(captureIds).size===captureIds.length,'请明确选择需要迁回的随手记原话');
 selection=clone(selection);captureIds=[...captureIds];
 return service.store.withSnapshot(async state=>{
  const host=service.store.backend.host,plain=await previewFictionalSelection(host,selection),p=previews.get(plain),selected=state.captures.filter(r=>captureIds.includes(r.id));check(selected.length===captureIds.length,'所选随手记原话已缺失');
  const archives=selected.map(capture=>{
   check(/^capture-[A-Za-z0-9-]{1,80}$/u.test(capture.id),'随手记原编号无法安全归档');const longest=Math.max(2,...(capture.content.match(/`+/gu)??[]).map(r=>r.length)),fence='`'.repeat(longest+1),path=host.store.path(host.store.settings.folders.ideas,'迁回随手记',capture.id+'.md');
   check(!host.store.getFile(path)&&!selection.ideaPaths.includes(path),'随手记归档路径与现有原文冲突');const text='# 随手记原话归档\n\n- 原编号：'+capture.id+'\n- 原会话：'+capture.conversationId+'\n- 原入口：'+capture.client+'\n- 原时间：'+capture.at+'\n- 原话UTF8字节数：'+Buffer.byteLength(capture.content)+'\n- 原话SHA256：'+sha(capture.content)+'\n\n'+fence+'text\n'+capture.content+'\n'+fence+'\n';return{path,raw:text,sha256:sha(text)};
  });
  const {sha256:ignored,...payload}=clone(p.capsule);payload.ideas.push(...archives);payload.selection.ideaPaths.push(...archives.map(r=>r.path));const capsule={...payload,sha256:historyDigest(payload)};validatePayload(capsule,host.core);
  const current=async()=>{await p.current();await service.store.backend.assertSettled();const now=service.store.snapshot();check(historyDigest(now.captures.filter(r=>captureIds.includes(r.id)))===historyDigest(selected)&&archives.every(r=>!host.store.getFile(r.path)),'随手记原话或归档目标已变化');};await current();
  const preview=Object.freeze({...plain,sha256:capsule.sha256,selection:clone(payload.selection),counts:{...plain.counts,ideas:capsule.ideas.length,captureArchives:archives.length}});previews.set(preview,{capsule,current});return preview;
 });
}

/** Only an empty offline fictional host can receive the selected original records.
 * The original Runtime owns the Fact/Ledger/Undo transaction and deduplication. */
export async function importFictionalSelection(host,input,{confirmSha256}={}){
 await fixtureHost(host);const capsule=clone(input);validatePayload(capsule,host.core);
 check(confirmSha256===capsule.sha256,'请确认这份明确迁移清单的摘要');check(capsule.source.coreCommit===host.manifest.coreCommit&&capsule.source.coreSha256===host.manifest.sha256&&historyDigest(capsule.source.folders)===historyDigest(roots(host)),'本批仅支持同版核心和相同目录映射');
 check(!host.store.getFile('Runtime/shared-protocol-pending.json'),'不能绕过运行中的共享服务投影写入');
 const operationId='local:migrate-selected:'+capsule.sha256,result=await host.runtime.executeLocalOperation('migrate_selected_fictional_facts',{selectionSha256:capsule.sha256},async store=>{
  const tasks=await store.readTaskDb({readOnly:true}),habits=await store.readHabitDb();check(!tasks.tasks.length&&!habits.habits.length&&!habits.checkins.length,'只向空的离线虚构事实库导入，不覆盖已有记录');
  for(const idea of capsule.ideas)check(!store.getFile(idea.path),'不覆盖已有灵感原文');
  await store.writeTaskDb({...tasks,tasks:clone(capsule.tasks)});await store.writeHabitDb({habits:clone(capsule.habits),checkins:clone(capsule.checkins)});await store.writeHabitMirror(capsule.habits,capsule.checkins);
  for(const idea of capsule.ideas)await store.writeFile(idea.path,idea.raw);
  check(historyDigest((await store.readTaskDb({readOnly:true})).tasks)===historyDigest(capsule.tasks)&&historyDigest(await store.readHabitDb())===historyDigest({habits:capsule.habits,checkins:capsule.checkins}),'迁移事实读回不一致');for(const idea of capsule.ideas)check(await store.readPath(idea.path)===idea.raw,'灵感原字节读回不一致');
 },operationId);check(result.success,result.output);return{fixtureOnly:true,operationId,selectionSha256:capsule.sha256,result};
}

/** A return plan is a guarded overlay on an independently restored local base.
 * Unselected desktop records are retained; this does not switch live authority. */
export async function previewFictionalReturn(host,input,baseInput){
 await fixtureHost(host);const capsule=clone(input),base=clone(baseInput);validatePayload(capsule,host.core);validatePayload(base,host.core);
 check(historyDigest(capsule.source)===historyDigest(base.source)&&capsule.source.coreCommit===host.manifest.coreCommit&&capsule.source.coreSha256===host.manifest.sha256&&historyDigest(capsule.source.folders)===historyDigest(roots(host)),'迁回需要同版核心与原目录');
 check(!host.store.getFile('Runtime/shared-protocol-pending.json'),'请先恢复到离线桌面副本');
 const tasks=await host.store.readTaskDb({readOnly:true}),habits=await host.store.readHabitDb(),baseTasks=new Set(base.selection.taskIds),baseHabits=new Set(base.selection.habitIds),baseIdeas=new Map(base.ideas.map(r=>[r.path,r.raw])),nextTasks=new Set(capsule.selection.taskIds),nextHabits=new Set(capsule.selection.habitIds),nextIdeas=new Set(capsule.selection.ideaPaths);
 check(historyDigest(tasks.tasks.filter(r=>baseTasks.has(r.id)))===historyDigest(base.tasks)&&historyDigest(habits.habits.filter(r=>baseHabits.has(r.id)))===historyDigest(base.habits)&&historyDigest(habits.checkins.filter(r=>baseHabits.has(r.habitId)))===historyDigest(base.checkins),'本地所选旧记录已变化，未生成覆盖计划');
 check(!tasks.tasks.some(r=>!baseTasks.has(r.id)&&nextTasks.has(r.id))&&!habits.habits.some(r=>!baseHabits.has(r.id)&&nextHabits.has(r.id)),'迁回新编号与本地未选记录冲突');
 const paths=[host.store.taskDbPath(),host.store.taskMirrorPath(),host.store.habitDbPath(),host.store.habitMirrorPath(),...new Set([...base.selection.ideaPaths,...capsule.selection.ideaPaths])],before=await Promise.all(paths.map(p=>raw(host,p))),policy=()=>historyDigest({folders:roots(host),excluded:host.store.settings.privacy?.excludedVaultPrefixes??[]}),policyBefore=policy();
 for(const path of paths)check(!host.core.migrationUtilities.isVaultPathExcluded(path,host.store.settings.privacy?.excludedVaultPrefixes),'迁回目标已被排除');
 for(const path of paths.slice(4)){const original=await raw(host,path);check(baseIdeas.has(path)?original===baseIdeas.get(path):original===null,'本地灵感已变化或存在同名未选原文');}
 const retainedTasks=tasks.tasks.filter(r=>!baseTasks.has(r.id)),retainedHabits=habits.habits.filter(r=>!baseHabits.has(r.id)),retainedCheckins=habits.checkins.filter(r=>!baseHabits.has(r.habitId));
 const allTasks=[...retainedTasks,...capsule.tasks],allHabits=[...retainedHabits,...capsule.habits],allTaskIds=new Set(allTasks.map(r=>r.id)),allHabitIds=new Set(allHabits.map(r=>r.id));
 for(const task of retainedTasks){check(!task.parentTaskId||!baseTasks.has(task.parentTaskId)||allTaskIds.has(task.parentTaskId),'未选本地任务仍关联将移除的原父项');check(!task.habitPunishment||!baseHabits.has(task.habitPunishment.habitId)||allHabitIds.has(task.habitPunishment.habitId),'未选本地任务仍关联将移除的习惯');}
 const current=async()=>{check(policy()===policyBefore&&historyDigest(await Promise.all(paths.map(p=>raw(host,p))))===historyDigest(before),'迁回预览后的本地来源或权限已变化');};await current();
 const changes={tasks:{replace:base.tasks.length,return:capsule.tasks.length,remove:[...baseTasks].filter(id=>!nextTasks.has(id))},habits:{replace:base.habits.length,return:capsule.habits.length,remove:[...baseHabits].filter(id=>!nextHabits.has(id))},ideas:{return:capsule.ideas.length,remove:[...baseIdeas.keys()].filter(path=>!nextIdeas.has(path))},retainedLocal:{tasks:retainedTasks.length,habits:retainedHabits.length,checkins:retainedCheckins.length}};
 const digest=historyDigest({baseSha256:base.sha256,returnSha256:capsule.sha256,changes}),preview=Object.freeze({fixtureOnly:true,sha256:digest,baseSha256:base.sha256,returnSha256:capsule.sha256,changes:clone(changes)});
 previews.set(preview,{returnPlan:true,host,capsule,base,current,policy,policyBefore,allTasks,allHabits,allCheckins:[...retainedCheckins,...capsule.checkins],removedIdeas:changes.ideas.remove});return preview;
}
export async function applyFictionalReturn(host,preview,{confirmSha256}={}){
 await fixtureHost(host);const p=previews.get(preview);check(p?.returnPlan&&p.host===host&&confirmSha256===preview.sha256,'请确认本次真实迁回预览');
 const operationId='local:return-selected:'+preview.sha256,result=await host.runtime.executeLocalOperation('return_selected_fictional_facts',{baseSha256:p.base.sha256,returnSha256:p.capsule.sha256},async store=>{
  await p.current();const db=await store.readTaskDb({readOnly:true});await store.writeTaskDb({...db,tasks:clone(p.allTasks)});await store.writeHabitDb({habits:clone(p.allHabits),checkins:clone(p.allCheckins)});await store.writeHabitMirror(p.allHabits,p.allCheckins);
  for(const path of p.removedIdeas)await store.app.vault.delete(store.getFile(path));for(const idea of p.capsule.ideas)await store.writeFile(idea.path,idea.raw);
  check(historyDigest((await store.readTaskDb({readOnly:true})).tasks)===historyDigest(p.allTasks)&&historyDigest(await store.readHabitDb())===historyDigest({habits:p.allHabits,checkins:p.allCheckins}),'迁回事实读回不一致');for(const idea of p.capsule.ideas)check(await store.readPath(idea.path)===idea.raw,'迁回灵感原文读回不一致');
 },operationId,{assertCurrent:()=>check(p.policy()===p.policyBefore,'迁回权限变化，已停止')});check(result.success,result.output);return{fixtureOnly:true,operationId,returnSha256:preview.sha256,result};
}

/** Make a revision-zero protocol anchor around already imported canonical facts.
 * No user capture or operation is invented; restore uses the existing full verifier. */
async function migrationServiceBackup(host,{bundleDirectory}={}){
 await fixtureHost(host);await openFictionalTurnMailbox(host);await host.store.ensureFolder('Runtime');const path='Runtime/shared-protocol-pending.json';check(!host.store.getFile(path),'此迁移宿主已封存');await host.files.app.vault.create(path,JSON.stringify({fixtureOnly:true,version:1,pending:null})+'\n');
 const backend=await createFictionalCoreBackend({bundleDirectory}),state={fixtureOnly:true,revision:0,captures:[],conversations:[],tasks:[],confirmations:[],operations:{},...backend.initialState()};
 projectCoreTasks(state,(await host.store.readTaskDb({readOnly:true})).tasks,host.core.recordRevision,host.core.taskFormUtilities);projectCoreMemories(state,[],host.core.recordRevision);
 const lineage=createServiceLineage(state),stateJson=JSON.stringify(state,null,2)+'\n',files=(await host.files.snapshotFiles()).map(({path,bytes})=>({path,base64:bytes.toString('base64'),sha256:sha(bytes)}));
 const payload={format:CORE_BACKUP_FORMAT,fixtureOnly:true,createdAt:new Date().toISOString(),revision:0,stateJson,stateSha256:sha(stateJson),lineage,lineageSha256:historyDigest(lineage),coreVault:{format:1,taskDbPath:host.store.taskDbPath(),ledgerPath:new host.core.OperationLedger(host.store).filePath,files}},backup={...payload,payloadSha256:historyDigest(payload)};verifyCoreFictionalBackup(backup,host.core);return backup;
}

/** The only cloud staging export starts from a new empty, marked host. Full
 * local source backups never enter this path or the shared backup envelope. */
export async function stageFictionalSelection(folder,input,{bundleDirectory,confirmSha256}={}){
 const capsule=clone(input),{core,manifest}=await loadFictionalCore(bundleDirectory);validatePayload(capsule,core);check(confirmSha256===capsule.sha256,'请确认这份明确迁移清单的摘要');check(capsule.source.coreCommit===manifest.coreCommit&&capsule.source.coreSha256===manifest.sha256,'迁移需要同版核心');
 const host=await openFictionalCoreHost({folder,bundleDirectory,create:true});try{await importFictionalSelection(host,capsule,{confirmSha256});return await migrationServiceBackup(host,{bundleDirectory});}finally{await host.close();}
}
