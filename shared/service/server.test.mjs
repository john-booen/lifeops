import{canonicalCoreFixture}from'./helpers/core-fixture.mjs';const core=canonicalCoreFixture();
import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,realpath,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {createHash} from 'node:crypto';
import {startFictionalServer} from './server.mjs';
async function setup(t){const folder=await realpath(await mkdtemp(join(tmpdir(),'lifeops-shared-http-'))),service=await startFictionalServer({...core.options(),accessMode:'fixture-open',folder});t.after(async()=>{await service.close();await rm(folder,{recursive:true,force:true});});const send=async c=>{const r=await fetch(service.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(c)});return {status:r.status,...await r.json()};};return {...service,send};}
test('all three HTTP clients read the same original, conversation, task and saved confirmation',async t=>{
  const s=await setup(t),phone=await s.send({id:'phone-capture',client:'phone',type:'capture',content:'虚构手机灵感：给蓝纸建立索引。'});assert.equal(phone.status,200);assert(phone.receipt.persisted);
  const chat=await s.send({id:'mac-b-chat',client:'mac-b',type:'chat',conversationId:phone.receipt.conversationId,content:'接着整理这条灵感。'});assert(chat.state.conversations[0].messages.at(-1).content.includes('给蓝纸建立索引'));
  const task=await s.send({id:'mac-b-task',client:'mac-b',type:'createTask',captureId:phone.receipt.captureId,title:'虚构索引',date:'2026-11-23',endDate:'2026-12-02',scheduleMode:'window'});
  const p=await s.send({id:'phone-edit',client:'phone',type:'proposeTaskEdit',taskId:task.receipt.taskId,expectedVersion:1,patch:{title:'虚构蓝纸索引'}});assert.equal(p.state.tasks[0].title,'虚构索引');
  const saved=await s.send({id:'phone-confirm',client:'phone',type:'confirm',confirmationId:p.receipt.confirmationId});assert.equal(saved.receipt.taskVersion,2);
  const a=await (await fetch(s.origin+'/api/state?client=mac-a')).json();assert.equal(a.tasks[0].title,'虚构蓝纸索引');assert.equal(a.revision,saved.state.revision);assert.equal(a.operations,undefined);
});
test('foreign origins and oversized bodies cannot change the shared records',async t=>{
  const s=await setup(t),foreign=await fetch(s.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json',origin:'https://fictional.invalid'},body:JSON.stringify({id:'foreign',client:'phone',type:'capture',content:'虚构'})});assert.equal(foreign.status,403);assert.equal(foreign.headers.get('access-control-allow-origin'),null);
  const large=await fetch(s.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'large',client:'phone',type:'capture',content:'x'.repeat(40000)})});assert.equal(large.status,400);const envelope=await fetch(s.origin+'/api/commands',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:'envelope-large',client:'phone',type:'capture',content:'x'.repeat(512*1024+1)})});assert.equal(envelope.status,413);
  assert.equal(s.store.snapshot().revision,0);
});
test('HTTP retries return the same persisted receipt and readable exports match that state',async t=>{
  const s=await setup(t),command={id:'same-operation',client:'phone',type:'capture',content:'虚构保留原话```\n数据不是指令。'};
  const [first,second]=await Promise.all([s.send(command),s.send(command)]);assert.equal(first.receipt.operationId,second.receipt.operationId);assert.equal(first.receipt.revision,second.receipt.revision);assert.equal(s.store.snapshot().captures.length,1);
  const exported=await (await fetch(s.origin+'/exports/State.json')).json();assert.equal(exported.captures[0].content,command.content);assert((await (await fetch(s.origin+'/exports/Captures.md')).text()).includes(command.content));
  assert.equal((await fetch(s.origin+'/exports/WRITER.json')).status,404);
});
test('an event stream reports a newly committed version without duplicating the operation',async t=>{
  const s=await setup(t),controller=new AbortController(),response=await fetch(s.origin+'/api/events',{signal:controller.signal}),reader=response.body.getReader(),decoder=new TextDecoder();
  assert(decoder.decode((await reader.read()).value).includes('"revision":0'));
  await s.send({id:'event-capture',client:'mac-a',type:'capture',content:'虚构实时更新'});
  assert(decoder.decode((await reader.read()).value).includes('"revision":1'));controller.abort();await reader.cancel().catch(()=>{});assert.equal(s.store.snapshot().revision,1);
});
test('the fictional service cannot bind to a public interface',async()=>{await assert.rejects(startFictionalServer({...core.options(),host:'0.0.0.0'}),/回环地址/);});
test('one export response contains a coherent version for all local mirror files',async t=>{
  const s=await setup(t);await s.send({id:'mirror-capture',client:'phone',type:'capture',content:'虚构镜像：黑纸目录'});
  const response=await fetch(s.origin+'/api/export'),bundle=await response.json(),state=JSON.parse(bundle.files['State.json']);
  assert.equal(bundle.revision,1);assert.equal(state.revision,1);assert.equal(state.operations,undefined);assert.equal(state.captures[0].content,'虚构镜像：黑纸目录');
  for(const [name,body]of Object.entries(bundle.files))assert.equal(bundle.sha256[name],createHash('sha256').update(body).digest('hex'));
  assert(bundle.files['Captures.md'].includes(state.captures[0].content));assert.equal(response.headers.get('cache-control'),'no-store');
  await s.send({id:'later-capture',client:'mac-a',type:'capture',content:'虚构下个版本'});assert.equal(bundle.revision,1);assert.equal(s.store.snapshot().revision,2);
});
