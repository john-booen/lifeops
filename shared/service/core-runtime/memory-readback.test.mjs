import{before,after,test}from'node:test';
import assert from'node:assert/strict';
import{mkdtemp,realpath,rm}from'node:fs/promises';
import{tmpdir}from'node:os';
import{join,resolve,dirname}from'node:path';
import{fileURLToPath}from'node:url';
import{createHash}from'node:crypto';
import{buildFictionalCore}from'./build.mjs';
import{openFictionalCoreHost,fixtureReply}from'./host.mjs';
const here=dirname(fileURLToPath(import.meta.url));let bundleDirectory,owned;
before(async()=>{if(process.env.LIFEOPS_CORE_PREBUILT)bundleDirectory=await realpath(process.env.LIFEOPS_CORE_PREBUILT);else{owned=await realpath(await mkdtemp(join(tmpdir(),'lifeops-memory-core-')));bundleDirectory=owned;await buildFictionalCore({coreRoot:process.env.LIFEOPS_CORE_SOURCE||resolve(here,'../../../../lifeops'),outdir:owned});}});
after(async()=>{if(owned)await rm(owned,{recursive:true,force:true});});
const call=(name,args,id='fictional-memory-read')=>({id,name,arguments:args});
async function fixture(t){const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-memory-reader-'))),h=await openFictionalCoreHost({folder,bundleDirectory,create:true});t.after(async()=>{await h.close();await rm(folder,{recursive:true,force:true});});return h;}
const facts=async h=>Promise.all([h.store.taskDbPath(),h.store.taskMirrorPath(),h.store.personalMemoryPath()].map(p=>h.store.readPath(p)));
test('the original host repairs scoped memory arguments before execution and reads the confirmed event date',async t=>{
 const h=await fixture(t),content='虚构索引在2026年10月28日完成六张卡。',path=h.store.path(h.store.settings.folders.ideas,'虚构索引事实.md');await h.store.writeFile(path,content);
 const record=await h.store.upsertPersonalMemory({kind:'episode',content,sourceRefs:[{sourceId:'fictional-memory-event',path,capturedAt:'2026-11-25T09:00:00+08:00',observedDate:'2026-10-28',contentHash:createHash('sha256').update(content).digest('hex'),extractionVersion:'fictional-v1'}]});await h.store.reviewPersonalMemory(record.id,{decision:'confirm'});
 const before=await facts(h),executed=[];
 const r=await h.runTurn({now:'2026-11-29T09:00:00+08:00',message:'查一下我已确认记忆里的虚构索引，哪天完成了几张？只回答已有记录，不保存。',beforeTool:c=>executed.push(c),responses:[fixtureReply('',[call('query_vault',{domain:'memory',operation:'get',query:'虚构索引',range:'all'})]),fixtureReply('',[call('query_vault',{domain:'memory',operation:'get',query:'虚构索引'},'fictional-correct-memory-read')]),fixtureReply('已有记录：2026年10月28日完成六张卡，具体钟点未写。')]});
 assert.equal(executed.length,1);assert.deepEqual(Object.keys(executed[0].arguments).sort(),['domain','operation','query']);assert.deepEqual(r.result.toolCalls,[{name:'query_vault',ok:true}]);assert.equal(r.requests.length,3);assert(r.requests[1].messages.some(m=>m.role==='tool'&&m.content.includes('"executed":false')));assert(r.requests[2].messages.some(m=>m.role==='tool'&&m.content.includes(content)));assert(r.requests[2].messages.some(m=>m.role==='system'&&m.content.includes('具体钟点')));assert(r.result.text.includes('10月28日完成六张'));assert.deepEqual(r.result.receipts,[]);assert.deepEqual(r.result.confirmations,[]);assert.deepEqual(await facts(h),before);
});
async function journal(t){const h=await fixture(t),original='我习惯用两列比较虚构纸样方案。',wrong='我只要一个结论，不比较方案。',path=h.store.dailyNotePath('2026-11-03','晚');await h.store.appendDaily('2026-11-03','日记',wrong,'晚',original);return{h,original,wrong,path};}
test('the shared core quotes current author evidence without publishing the opposite generated draft',async t=>{
 const{h,original,wrong,path}=await journal(t),before=await facts(h),chunks=[];
 const r=await h.runTurn({now:'2026-11-29T09:00:00+08:00',message:'只引用这篇日记的本人原话，不复述整理，不保存。',onText:s=>chunks.push(s),responses:[fixtureReply('',[call('inspect_note_understanding_source',{path})]),fixtureReply('整理与原话一致：'+wrong),fixtureReply('',[call('verify_read_completion',{disposition:'complete'},'fictional-original-complete')])]});
 assert(r.result.text.includes(original));assert(!r.result.text.includes(wrong));assert(!chunks.join('').includes(wrong));assert.deepEqual(r.result.receipts,[]);assert.deepEqual(r.result.confirmations,[]);assert.deepEqual(await facts(h),before);
});
test('changed original evidence stops the shared core from publishing the old quote',async t=>{
 const{h,path,original}=await journal(t),chunks=[];
 await assert.rejects(h.runTurn({now:'2026-11-29T09:00:00+08:00',message:'只引用本人原话，不保存。',onText:s=>chunks.push(s),afterTool:async c=>{if(c.name==='inspect_note_understanding_source')await h.store.writeFile(path,'虚构原文已变，应重新读取。');},responses:[fixtureReply('',[call('inspect_note_understanding_source',{path})]),fixtureReply('未经再次核对的旧引文：'+original)]}),/变化|原文/u);assert(!chunks.join('').includes(original));
});
test('an explicit comparison retains the requested analysis rather than returning only an author quote',async t=>{
 const{h,path}=await journal(t),before=await facts(h);
 const r=await h.runTurn({now:'2026-11-29T09:00:00+08:00',message:'比较这篇日记的整理与原话，说明差异，不保存。',responses:[fixtureReply('',[call('inspect_note_understanding_source',{path})]),fixtureReply('原话主张比较两列，整理遗漏了比较要求。'),fixtureReply('',[call('verify_read_completion',{disposition:'continue'},'fictional-comparison-continues')])]});assert(r.result.text.includes('整理遗漏'));assert.deepEqual(r.result.receipts,[]);assert.deepEqual(await facts(h),before);
});
