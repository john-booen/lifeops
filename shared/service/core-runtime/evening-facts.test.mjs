import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import{join}from'node:path';
import{canonicalCoreFixture}from'../helpers/core-fixture.mjs';
import{startFictionalServer}from'../server.mjs';
import{readFictionalEveningFacts}from'./evening-facts.mjs';
const core=canonicalCoreFixture(),date='2026-11-26';
async function fixture(t){const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-evening-original-'))),service=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,...core.options()});t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});return service;}
test('reads the original habit projection and facts without writing core files, tasks or shared metadata',async t=>{
 const s=await fixture(t),host=s.store.backend.host;
 const capture=await s.store.submit({id:'evening-capture',client:'phone',type:'capture',content:'虚构纸盒安排'});
 await s.store.submit({id:'evening-task',client:'phone',type:'createTask',captureId:capture.captureId,title:'虚构期间蓝纸',date,endDate:'2026-12-01',scheduleMode:'window'});
 const habit=await host.store.createHabit({name:'虚构剪纸',frequencyUnit:'day',frequencyInterval:1,targetCount:1,startDate:date});await host.store.recordHabitStatus(habit.id,'done',date);
 const before=await host.files.snapshotFiles(),state=s.store.snapshot(),facts=await readFictionalEveningFacts(s,date);
 assert.equal(facts.tasksAvailable,true);assert.equal(facts.habitsAvailable,true);assert.match(facts.text,/习惯已完成 1\/1 项/u);assert.match(facts.text,/还有 0 项今日或逾期任务/u);assert.equal(facts.debt.count,0);assert.equal(facts.debtText,'');assert.match(facts.sourceDigest,/^[a-f0-9]{64}$/);assert.equal(facts.coreSource,host.manifest.coreCommit);
 assert.deepEqual(await host.files.snapshotFiles(),before);assert.deepEqual(s.store.snapshot(),state);assert.deepEqual(await readFictionalEveningFacts(s,date),facts);
});
test('preserves the original unavailable task and habit flags across the shared core export',async t=>{
 const s=await fixture(t),host=s.store.backend.host;host.store.settings.privacy.excludedVaultPrefixes=[host.store.taskDbPath(),host.store.habitDbPath()];const before=await host.files.snapshotFiles(),facts=await readFictionalEveningFacts(s,date);
 assert.equal(facts.tasksAvailable,false);assert.equal(facts.habitsAvailable,false);assert.match(facts.text,/任务和补偿记录暂不可用/u);assert.match(facts.text,/习惯和交易目标记录暂不可用/u);assert.equal(facts.debt,null);assert.match(facts.debtText,/暂时无法核对/u);assert.deepEqual(await host.files.snapshotFiles(),before);
});
test('refuses a privacy change during an original asynchronous read instead of publishing mixed sources',async t=>{
 const s=await fixture(t),store=s.store.backend.host.store,get=store.getTaskDashboard.bind(store);store.getTaskDashboard=async(...args)=>{const board=await get(...args);store.settings.privacy.excludedVaultPrefixes=[store.habitDbPath()];return board;};
 await assert.rejects(readFictionalEveningFacts(s,date),/sources changed/u);assert.equal(s.store.snapshot().revision,0);
});
test('independent business restore keeps the same original evening facts and does not create a second habit assessment',async t=>{
 const s=await fixture(t),host=s.store.backend.host,habit=await host.store.createHabit({name:'虚构恢复剪纸',frequencyUnit:'day',frequencyInterval:1,targetCount:1,startDate:date});await host.store.recordHabitStatus(habit.id,'done',date);
 const facts=await readFictionalEveningFacts(s,date),backup=await core.backup(s.store),folder=s.folder+'-independent';await core.restore(folder,backup);const restored=await startFictionalServer({folder,accessMode:'fixture-open',morningIntervalMs:0,...core.options()});t.after(async()=>{await restored.close();await rm(folder,{recursive:true,force:true});});const before=await restored.store.backend.host.files.snapshotFiles();assert.deepEqual(await readFictionalEveningFacts(restored,date),facts);assert.deepEqual(await restored.store.backend.host.files.snapshotFiles(),before);
});
