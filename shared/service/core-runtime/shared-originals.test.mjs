import{before,after,test}from'node:test';import assert from'node:assert/strict';import{mkdtemp,realpath,rm}from'node:fs/promises';import{tmpdir}from'node:os';import{join,resolve,dirname}from'node:path';import{fileURLToPath}from'node:url';import{createHash}from'node:crypto';
import{buildFictionalCore}from'./build.mjs';import{openFictionalCoreHost,fixtureReply}from'./host.mjs';import{createSharedOriginalReadView}from'./shared-originals.mjs';
const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory;
before(async()=>{bundleDirectory=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-originals-build-')));await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:bundleDirectory});});after(()=>rm(bundleDirectory,{recursive:true,force:true}));
const sha=s=>createHash('sha256').update(s).digest('hex');
const source=(id,date,content)=>({noteId:'note-fictional-'+id,path:'共享原稿/'+id+'.md',noteVersion:1,sha256:sha(content),sourceDate:date,referenceVersion:1,referenceOperationId:'fictional-reference-'+id,content});
const context=sources=>({range:{from:'2026-10-26',to:'2026-11-08'},rangeBasis:null,sourceRevision:3,eligibleCount:sources.length,omittedCount:0,sources});
async function fixture(t){const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-originals-'))),host=await openFictionalCoreHost({folder,bundleDirectory,create:true});t.after(async()=>{await host.close();await rm(folder,{recursive:true,force:true});});return host;}
const turn=(view,extra={})=>({now:'2026-11-25T09:00:00+08:00',message:'按所选范围核对两段共享原文，不修改任何记录。',sourceView:{assertCurrent(){},...view},responses:[fixtureReply('',[{id:'fictional-read-shared-originals',name:'get_summaries',arguments:{level:'week',range:{from:'2026-10-26',to:'2026-11-08'},includeOriginals:true}}]),fixtureReply('虚构：按实际读取结果核对。'),fixtureReply('虚构：最后核对。')],...extra});

test('the unchanged summaries tool reads two permission-selected shared originals without persisting a mirror',async t=>{
 const host=await fixture(t),sources=[source('blue','2026-10-28','虚构蓝纸归档第二步仍未完成。'),source('yellow','2026-11-04','虚构黄纸核对已完成三处修订。')],before=await host.files.snapshotFiles();
 const result=await host.runTurn(turn({context:context(sources)}));assert(result.result.toolCalls.some(c=>c.name==='get_summaries'&&c.ok));
 const delivered=JSON.stringify(result.requests);for(const row of sources){assert(delivered.includes(row.content),'Allowed shared original never reached the canonical tool readback');assert(delivered.includes(row.sourceDate));}
 assert.deepEqual(await host.files.snapshotFiles(),before,'Read-only shared views must not write copied notes or change canonical files');
});
test('a shared-original view does not fall through to unrelated canonical journal bodies',async t=>{
 const host=await fixture(t),hidden='虚构未获本轮共享引用许可的红纸正文。';await host.store.appendDaily('2026-10-28','日记',hidden,'早',hidden);
 const file=host.files.app.vault.getMarkdownFiles().find(f=>f.path.includes('2026-10-28'));await host.store.upsertVaultSource(file.path);
 const result=await host.runTurn(turn({context:context([])},{message:'核对红纸共享原文，不修改记录。'}));assert(!JSON.stringify(result.requests).includes(hidden),'Unselected physical journal or derived index leaked through the scoped view');
});
test('a changed shared original hash is rejected before any model or filesystem effect',async t=>{
 const host=await fixture(t),row=source('blue','2026-10-28','虚构蓝纸原稿。');row.content='虚构已变化但未重新允许的蓝纸。';const before=await host.files.snapshotFiles();
 await assert.rejects(host.runTurn(turn({context:context([row])})),/原文|校验|hash/u);assert.deepEqual(await host.files.snapshotFiles(),before);
});
test('source withdrawal after the read stops the next model request and publication of the old evidence',async t=>{
 const host=await fixture(t),row=source('blue','2026-10-28','虚构撤销前允许的蓝纸。');let allowed=true,emitted=0;
 const view={context:context([row]),assertCurrent(){if(!allowed)throw Error('虚构共享原文许可已撤销');}};
 await assert.rejects(host.runTurn(turn(view,{onText(){emitted++;},afterTool(){allowed=false;}})),/许可已撤销/u);assert.equal(emitted,0);
 assert.equal((await host.store.readTaskDb({readOnly:true})).tasks.length,0);
});

test('virtual source reads preserve original bytes and all file mutation APIs refuse without touching the core',async t=>{
 const host=await fixture(t),row=source('blue','2026-10-28','  虚构原话\n\n末行  '),before=await host.files.snapshotFiles();
 const view=createSharedOriginalReadView({core:host.core,app:host.files.app,settings:host.store.settings,context:context([row])}),vault=view.app.vault,file=vault.getMarkdownFiles()[0];
 assert.equal(await vault.read(file),row.content);assert.equal(vault.adapter.getBasePath,undefined);
 for(const action of[()=>vault.modify(file,'覆盖'),()=>vault.create('替换.md','覆盖'),()=>vault.process(file,()=>''),()=>vault.delete(file),()=>vault.rename(file,'改名.md'),()=>vault.adapter.write(file.path,'覆盖')])assert.throws(action,/只读/u);
 assert.deepEqual(await host.files.snapshotFiles(),before);
});
test('whole-record selection limits retain omission counts without truncating a permitted original',async t=>{
 const host=await fixture(t),row=source('blue','2026-10-28','虚构较长原话。'.repeat(100));const selected={...context([row]),eligibleCount:3,omittedCount:2};
 const result=await host.runTurn(turn({context:selected}));assert.deepEqual(result.sourceCoverage,{eligible:3,selected:1,omitted:2,read:1});assert.equal(result.sharedSourceReads[0].path,row.path);assert.equal(result.sharedSourceReads[0].sha256,row.sha256);assert(!Object.hasOwn(result.sharedSourceReads[0],'content'));
 const oversized=source('big','2026-10-28','大'.repeat(9000));await assert.rejects(host.runTurn(turn({context:context([oversized])})),/预算/u);
});
test('a scoped originals turn never dispatches a model-requested task write',async t=>{
 const host=await fixture(t),before=(await host.store.readTaskDb({readOnly:true})).tasks;
 await assert.rejects(host.runTurn(turn({context:context([])},{responses:[fixtureReply('',[{id:'fictional-scoped-write',name:'create_task',arguments:{title:'虚构不应写入'}}]),fixtureReply('虚构：没有修改记录。')]})),/只支持原文摘要读取/u);
 assert.deepEqual((await host.store.readTaskDb({readOnly:true})).tasks,before);
});
test('a selected original is not reported as actually read by an unrelated greeting',async t=>{
 const host=await fixture(t),row=source('blue','2026-10-28','虚构尚未读取的共享原文。'),result=await host.runTurn(turn({context:context([row])},{message:'你好',responses:[fixtureReply('虚构：你好。')]}));
 assert.equal(result.sharedSourceReads.length,0);assert.equal(result.sourceCoverage.selected,1);assert.equal(result.sourceCoverage.read,0);
});
test('a provider turn with a source view requires an explicit current-selection check',async t=>{
 const host=await fixture(t);await assert.rejects(host.runTurn({...turn({context:context([])}),sourceView:{context:context([])}}),/当前范围核对/u);
});
