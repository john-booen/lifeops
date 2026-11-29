import {readFile,lstat,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {loadFictionalCore} from './host.mjs';
import {CORE_FIXTURE_MARKER} from './file-vault.mjs';
import {validateFictionalFactCapsule,validateFictionalFactRecords} from './selected-migration.mjs';
import {historyDigest} from '../history.mjs';
import {assertFactCompatibilityManifest,factCompatibilityProfile as profile} from './fact-compatibility-profiles.mjs';

const POLICY='lifeops-fictional-fact-bridge-v1',plans=new WeakMap();
const check=(v,m)=>{if(!v)throw Error(m);},clone=v=>structuredClone(v);
const sha=v=>createHash('sha256').update(v).digest('hex');
const receiptPath=(host,binding)=>host.store.path(host.store.settings.folders.aiReports,'FactBridges',historyDigest(binding)+'.json');
function frozen(value){if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const v of Object.values(value))frozen(v);Object.freeze(value);}return value;}
function reviewOf(capsule,base){
 const changes=(before,after,key)=>{const b=new Map(before.map(r=>[key(r),r])),a=new Map(after.map(r=>[key(r),r]));return[...new Set([...b.keys(),...a.keys()])].map(id=>({id,before:b.get(id)??null,after:a.get(id)??null}));};
 return clone({tasks:changes(base?.tasks??[],capsule.tasks,r=>r.id),habits:changes(base?.habits??[],capsule.habits,r=>r.id),checkins:changes(base?.checkins??[],capsule.checkins,r=>JSON.stringify([r.habitId,r.date])),ideas:changes(base?.ideas??[],capsule.ideas,r=>r.path)});
}
function publicPreview(v,binding,counts,review,targetStateSha256,status){
 const consent={fixtureOnly:true,policy:POLICY,kind:binding.kind,sourceVersion:v.source.version,targetVersion:v.target.version,sourceSha256:v.capsule.sha256,baseSha256:v.base?.sha256??null,bindingSha256:historyDigest(binding),targetStateSha256,counts:clone(counts),reviewSha256:historyDigest(review)};
 return frozen({...consent,sha256:historyDigest(consent),review,status});
}
export function verifyFictionalFactPreview(preview){
 check(preview&&typeof preview==='object'&&!Array.isArray(preview),'版本桥审核文件无效');const{sha256,review,status,...consent}=preview;
 const fields=['fixtureOnly','policy','kind','sourceVersion','targetVersion','sourceSha256','baseSha256','bindingSha256','targetStateSha256','counts','reviewSha256'];
 check(Object.keys(consent).length===fields.length&&fields.every(k=>Object.hasOwn(consent,k))&&consent.fixtureOnly===true&&consent.policy===POLICY&&['import','return'].includes(consent.kind)&&['pending','saved'].includes(status)&&historyDigest(review)===consent.reviewSha256&&historyDigest(consent)===sha256,'版本桥审核内容或摘要已变化');
 return{fixtureOnly:true,sha256,sourceVersion:consent.sourceVersion,targetVersion:consent.targetVersion,counts:clone(consent.counts)};
}
const folders=h=>({tasks:h.store.settings.folders.tasks,habits:h.store.settings.folders.habits,ideas:h.store.settings.folders.ideas});
const raw=async(h,path)=>{const f=h.store.getFile(path);return f?await h.files.app.vault.read(f):null;};
async function target(host) {
 check(host?.fixtureOnly===true&&host.desktopOnly===true&&host.files?.fixtureOnly===true,'版本桥只写独立离线虚构副本');
 const stat=await lstat(join(host.files.root,'.lifeops-fictional-core'));
 check(await realpath(host.files.root)===host.files.root&&stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&(await readFile(join(host.files.root,'.lifeops-fictional-core'),'utf8'))===CORE_FIXTURE_MARKER,'离线目标标记已变化');
 check(!host.store.getFile('Runtime/shared-protocol-pending.json')&&!await host.core.hasPendingFactOperation(host.store),'离线目标仍有原共享或原生事务未结算');
 const loaded=await loadFictionalCore(host.bundleDirectory,{assertManifest:assertFactCompatibilityManifest});check(loaded.core.LifeOpsStore===host.core.LifeOpsStore&&host.store instanceof loaded.core.LifeOpsStore,'离线目标未使用指定原Store');return profile(loaded);
}
async function validated(host,input,baseInput,sourceBundleDirectory,kind) {
 const t=await target(host),loaded=await loadFictionalCore(sourceBundleDirectory,{assertManifest:assertFactCompatibilityManifest}),s=profile(loaded),capsule=clone(input),base=baseInput?clone(baseInput):null;
 const shared=kind==='import'?t.version:s.version,native=kind==='import'?s.version:t.version;
 check(['0.5.136','0.5.138','0.5.139'].includes(shared)&&(['0.5.133','0.5.135'].includes(native)||native==='0.5.137'&&shared==='0.5.139'),'此方向未列入已验收的版本组合');
 validateFictionalFactCapsule(capsule,loaded.core);
 check(capsule.source.coreCommit===s.commit&&capsule.source.coreSha256===s.sha256,'来源清单与指定原核心不一致');
 validateFictionalFactRecords(capsule,host.core);
 for(const row of capsule.checkins){const habit=capsule.habits.find(h=>h.id===row.habitId);check(row.valueUnit===undefined||typeof row.valueUnit==='string'&&row.valueUnit.trim()&&row.valueUnit.length<=20,'原打卡数值单位无效');check(row.value===undefined||habit.target?.kind!=='number'||row.valueUnit===undefined||row.valueUnit===habit.target.unit,'原打卡数值单位与所选习惯不一致');}
 check(historyDigest(capsule.source.folders)===historyDigest(folders(host)),'跨版事实需要相同目录映射');
 if(base){validateFictionalFactCapsule(base,host.core);check(base.source.coreCommit===t.commit&&base.source.coreSha256===t.sha256&&historyDigest(base.source.folders)===historyDigest(folders(host)),'迁回基线不属于目标原核心和目录');}
 return{source:s,target:t,capsule,base};
}
function identity(v,kind) {return{policy:POLICY,kind,source:v.source,target:v.target,sourceSha256:v.capsule.sha256,baseSha256:v.base?.sha256??null};}
async function originalReceipt(host,binding) {
 const operationId='local:fact-bridge:'+historyDigest(binding),doc=await new host.core.OperationLedger(host.store).readDocument(),row=doc.records.find(r=>r.operationId===operationId);
 check(!doc.revertedOperationHashes?.includes(sha(operationId)),'这份版本桥原操作已经撤销');
 if(!row)return{operationId};
 check(row.toolName==='local_fact_bridge_'+binding.kind&&host.core.operationFingerprint(row.toolName,row.arguments)===row.fingerprint&&historyDigest(row.arguments)===historyDigest({binding}),'这份版本桥原操作身份不同');
 if(row.status==='failed'&&!row.result?.success)return{operationId};
 check(row.status==='verified'&&row.result?.success,'这份版本桥原操作尚未结算或已撤销');
 const path=receiptPath(host,binding),text=await raw(host,path),file=row.result.undo?.kind==='restore_guarded_files'&&row.result.undo.files.find(f=>f.path===path);
 check(typeof text==='string'&&file&&file.after===text&&file.afterHash===sha(text),'版本桥回执缺少原事务文件证据');
 const receipt=JSON.parse(text),{sha256,...payload}=receipt;
 check(receipt.fixtureOnly===true&&receipt.operationId===operationId&&historyDigest(receipt.binding)===historyDigest(binding)&&sha256===historyDigest(payload)&&/^[a-f0-9]{64}$/u.test(receipt.previewSha256)&&/^[a-f0-9]{64}$/u.test(receipt.reviewSha256)&&/^[a-f0-9]{64}$/u.test(receipt.targetStateSha256)&&receipt.counts&&Object.values(receipt.counts).every(n=>Number.isSafeInteger(n)&&n>=0),'版本桥回执无法与原事务核对');
 return{operationId,row,receipt};
}
function retain(preview,plan){previewsCheck(preview);plans.set(preview,plan);return preview;}
function previewsCheck(v){check(Object.isFrozen(v),'版本桥预览需冻结');}
async function prepare(host,input,baseInput,{sourceBundleDirectory}={},kind) {
 const v=await validated(host,input,baseInput,sourceBundleDirectory,kind),binding=identity(v,kind),prior=await originalReceipt(host,binding),review=reviewOf(v.capsule,v.base);
 if(prior.row){check(prior.receipt.reviewSha256===historyDigest(review),'原版本桥审核明细与本次清单不同');const args=clone(prior.row.arguments),preview=publicPreview(v,binding,prior.receipt.counts,review,prior.receipt.targetStateSha256,'saved');check(preview.sha256===prior.receipt.previewSha256,'原审核摘要与保存回执不同');return retain(preview,{host,binding,args,operationId:prior.operationId,status:'saved',alreadySaved:true});}
 const {capsule,base}=v,taskPath=host.store.taskDbPath(),habitPath=host.store.habitDbPath(),paths=[taskPath,host.store.taskMirrorPath(),habitPath,host.store.habitMirrorPath(),...new Set([...(base?.selection.ideaPaths??[]),...capsule.selection.ideaPaths]),receiptPath(host,binding)];
 const policy=()=>historyDigest({folders:{...folders(host),aiReports:host.store.settings.folders.aiReports},excluded:host.store.settings.privacy?.excludedVaultPrefixes??[]}),policyBefore=policy();
 for(const path of paths)check(!host.core.migrationUtilities.isVaultPathExcluded(path,host.store.settings.privacy?.excludedVaultPrefixes),'版本桥目标资料已被排除');
 const before=await Promise.all(paths.map(p=>raw(host,p)));check(before.at(-1)===null,'目标存在未核对的同编号版本桥回执');
 const db=await host.store.readTaskDb({readOnly:true}),habits=await host.store.readHabitDb();
 let keptTasks=[],keptHabits=[],keptCheckins=[],removedIdeas=[];
 if(kind==='import') {
  check(!db.tasks.length&&!habits.habits.length&&!habits.checkins.length,'只向空的离线虚构副本跨版导入');for(const idea of capsule.ideas)check(await raw(host,idea.path)===null,'导入不能覆盖现有灵感原文');
 }else{
  const ids=new Set(base.selection.taskIds),hids=new Set(base.selection.habitIds),ideas=new Map(base.ideas.map(r=>[r.path,r.raw]));
  check(historyDigest(db.tasks.filter(r=>ids.has(r.id)))===historyDigest(base.tasks)&&historyDigest(habits.habits.filter(r=>hids.has(r.id)))===historyDigest(base.habits)&&historyDigest(habits.checkins.filter(r=>hids.has(r.habitId)))===historyDigest(base.checkins),'本地所选基线已变化，未准备覆盖');
  keptTasks=db.tasks.filter(r=>!ids.has(r.id));keptHabits=habits.habits.filter(r=>!hids.has(r.id));keptCheckins=habits.checkins.filter(r=>!hids.has(r.habitId));
  const nextTasks=new Set(capsule.tasks.map(r=>r.id)),nextHabits=new Set(capsule.habits.map(r=>r.id));check(!keptTasks.some(r=>nextTasks.has(r.id))&&!keptHabits.some(r=>nextHabits.has(r.id)),'迁回新编号与未选本地记录冲突');
  for(const path of paths.slice(4,-1)){const r=await raw(host,path);check(ideas.has(path)?r===ideas.get(path):r===null,'本地灵感已变化或存在同名未选原文');}
  removedIdeas=[...ideas.keys()].filter(path=>!capsule.selection.ideaPaths.includes(path));
  const ideaIds=rows=>new Set(rows.map(r=>host.core.migrationUtilities.ideaNoteFromMarkdown(r.path,r.path.split('/').at(-1).slice(0,-3),r.raw)?.ideaId).filter(Boolean)),oldIdeas=ideaIds(base.ideas),newIdeas=ideaIds(capsule.ideas);
  for(const r of keptTasks)check((!r.parentTaskId||!ids.has(r.parentTaskId)||nextTasks.has(r.parentTaskId))&&(!r.habitPunishment||!hids.has(r.habitPunishment.habitId)||nextHabits.has(r.habitPunishment.habitId))&&(!r.ideaId||!oldIdeas.has(r.ideaId)||newIdeas.has(r.ideaId)),'未选本地任务仍依赖将移除的选中记录');
 }
 const allTasks=[...keptTasks,...capsule.tasks],allHabits=[...keptHabits,...capsule.habits],allCheckins=[...keptCheckins,...capsule.checkins];
 host.core.taskFormUtilities.validateTaskRecords(allTasks);
 const current=async()=>{await target(host);check(policy()===policyBefore&&historyDigest(await Promise.all(paths.map(p=>raw(host,p))))===historyDigest(before),'版本桥预览后的本地来源或权限已变化');};await current();
 const counts={tasks:capsule.tasks.length,habits:capsule.habits.length,checkins:capsule.checkins.length,ideas:capsule.ideas.length,retainedTasks:keptTasks.length,retainedHabits:keptHabits.length,retainedCheckins:keptCheckins.length},targetStateSha256=historyDigest({before,policyBefore}),args={binding};
 const preview=publicPreview(v,binding,counts,review,targetStateSha256,'pending');
 const payload={fixtureOnly:true,binding,operationId:prior.operationId,previewSha256:preview.sha256,targetStateSha256,reviewSha256:historyDigest(review),counts},receipt={...payload,sha256:historyDigest(payload)};
 return retain(preview,{host,binding,args,receipt,operationId:prior.operationId,status:'pending',capsule,allTasks,allHabits,allCheckins,removedIdeas,current,policy,policyBefore});
}
export const previewFictionalFactImport=(host,input,options)=>prepare(host,input,null,options,'import');
export const previewFictionalFactReturn=(host,input,base,options)=>prepare(host,input,base,options,'return');
export function cancelFictionalFactTransfer(preview){const p=plans.get(preview);check(p?.status==='pending','这份预览已保存、取消或正在执行');p.status='cancelled';return{fixtureOnly:true,status:'cancelled'};}
export async function applyFictionalFactTransfer(host,preview,{confirmSha256}={}) {
 const p=plans.get(preview);check(p&&p.host===host&&confirmSha256===preview.sha256&&['pending','saved'].includes(p.status),'请确认这份有效版本桥预览');
 const was=p.status;p.status='applying';let called=false;
 try{
  const prior=await originalReceipt(host,p.binding);if(!prior.row){check(!p.alreadySaved,'原保存凭证已不可用，未重新执行');await p.current();}
  const result=await host.runtime.executeLocalOperation('local_fact_bridge_'+p.binding.kind,p.args,async store=>{
   check(!p.alreadySaved,'原保存凭证已不可用，未重新执行');await p.current();called=true;
   const db=await store.readTaskDb({readOnly:true});await store.writeTaskDb({...db,tasks:clone(p.allTasks)});await store.writeHabitDb({habits:clone(p.allHabits),checkins:clone(p.allCheckins)});await store.writeHabitMirror(p.allHabits,p.allCheckins);
   for(const path of p.removedIdeas)await store.app.vault.delete(store.getFile(path));for(const idea of p.capsule.ideas)await store.writeFile(idea.path,idea.raw);
   await store.writeJson(receiptPath(host,p.binding),p.receipt,{compact:true});
   check(historyDigest((await store.readTaskDb({readOnly:true})).tasks)===historyDigest(p.allTasks)&&historyDigest(await store.readHabitDb())===historyDigest({habits:p.allHabits,checkins:p.allCheckins}),'目标原规则读回与选择不符');for(const idea of p.capsule.ideas)check(await store.readPath(idea.path)===idea.raw,'目标灵感原字节读回不符');
  },p.operationId,{assertCurrent:()=>check(!p.policy||p.policy()===p.policyBefore,'版本桥权限已变化')});
  check(result.success,result.output);p.status='saved';return{fixtureOnly:true,policy:POLICY,operationId:p.operationId,sourceSha256:p.binding.sourceSha256,baseSha256:p.binding.baseSha256,target:clone(p.binding.target),replayed:!called,result:{success:true,output:result.output,callId:result.callId}};
 }catch(error){p.status=was;throw error;}
}
