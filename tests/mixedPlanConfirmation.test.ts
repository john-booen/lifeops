import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import type {App} from "obsidian";
import type {StoreHost} from "../src/store/settingsSlice";
import {DEFAULT_SETTINGS} from "../src/defaults";
import {normalizeJournalDate, todayString} from "../src/date";
import {OperationLedger} from "../src/dataFoundation/operationLedger";
const request = vi.hoisted(() => vi.fn());
vi.mock("obsidian", () => ({App: class {}, Plugin: class {}, TFile: class {}, TFolder: class {}, WorkspaceLeaf: class {}, ItemView: class {},
  Modal: class {open() {}}, PluginSettingTab: class {}, Setting: class {}, Platform: {isDesktopApp: true}, Notice: class {}, setIcon: vi.fn(),
  normalizePath: (p: string) => p.replace(/\\/g, "/").replace(/\/{2,}/g, "/"), requestUrl: request}));
const {LifeOpsStore} = await import("../src/store");
const {LifeOpsAi} = await import("../src/ai");
const {default: Plugin} = await import("../src/main");
const {DiskVault} = await import("./helpers/diskVault");
const {AgentRuntime} = await import("../src/agentRuntime");
const {armAdjacentTaskPlan,consumeAdjacentTaskPlan,consumeAdjacentTaskDecision} = await import("../src/panel/taskPlanApproval");
const title = "合成临时任务";
const message = "请帮我安排一项任务：合成临时任务，今天做，先给确认卡。";
const previewMessages = [message, "请先给我一张待确认的任务安排卡，只包含合成临时任务，今天做，暂不保存。",
  "请创建任务：合成临时任务，先给我确认卡，确认后再保存。", "帮我安排两项任务：合成甲、合成乙，先给确认卡。",
  "请新建一个临时任务，名字叫“合成临时任务”，先给我确认卡。",
  "帮我新增一条待办，名称为「合成临时任务」，先给我核对卡，暂不保存。"];
let root: string, vault: InstanceType<typeof DiskVault>, store: StoreHost, plugin: any, bodies: any[], calls: any[], published: string[];
const tool = (name = "propose_task_plan", args: unknown = {tasks: [{title, date: "今天"}]}, id = "fictional-preview") =>
  ({id, type: "function", function: {name, arguments: JSON.stringify(args)}});
const ledgerBytes = () => store.readPath(new OperationLedger(store).filePath);
const facts = async () => ({db: await vault.bytes(store.taskDbPath()), mirror: await vault.bytes(store.taskMirrorPath()), ledger: await ledgerBytes()});
beforeEach(async () => {
  vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-11-29T10:00:00+08:00"));vi.stubGlobal("window", globalThis); request.mockReset();
  root = await mkdtemp(join(tmpdir(), "lifeops-mixed-card-")); vault = new DiskVault(root);
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.privacy = {...settings.privacy, excludedVaultPrefixes: [], plaintextCredentialStorageAccepted: true};
  settings.ai = {...settings.ai, provider: "openai-compatible", endpoint: "https://example.test/chat", model: "kimi-k2.6", apiKey: "fictional-key", dataDisclosureAccepted: true};
  const app = {vault, workspace: {getLeavesOfType: () => []}} as unknown as App;
  store = new LifeOpsStore(app, settings) as unknown as StoreHost; await store.initializeVault();
  const ai = new LifeOpsAi(settings);
  plugin = Object.assign(Object.create(Plugin.prototype), {app, store, settings, ai, refreshViews: async () => {}, updateStatusBar: async () => {},
    lifeOpsEvents: {publish: () => {}}, buildSemanticContext: async () => ""});
  bodies = []; calls = [tool()]; published = [];
  request.mockImplementation(async ({body}: {body: string}) => {
    const payload = JSON.parse(body);
    bodies.push(payload);
    const pending = payload.messages.some((message: any) => message.role === "tool") ? [] : calls;
    const json = {choices: [{index: 0, finish_reason: pending.length ? "tool_calls" : "stop", message: {role: "assistant", content: "这是待确认安排，尚未保存。", tool_calls: pending}}]};
    return {status: 200, json, text: JSON.stringify(json)};
  });
});
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers();vi.unstubAllGlobals(); await rm(root, {recursive: true, force: true}); });
const run = (text = message, source: "text" | "voice" = "text") => plugin.submitAgentMessageStream(text, [], (text: string) => published.push(text), {selfTest: true, source});

it.each(['text','voice'] as const)('keeps a proposed plan and an existing completion on one complete card (%s)',async source=>{
 const existing=await store.createTask({title:'虚构旧事项',date:todayString()}),before=await facts();
 calls=[tool('propose_task_plan',{tasks:[{title:'虚构新事项',date:'明天'}]},'fictional-mixed-new'),tool('complete_task',{taskIdOrTitle:existing.id},'fictional-mixed-complete')];
 const result=await run('把虚构旧事项标记完成，再安排虚构新事项明天做；整份先给确认卡，确认后再保存。',source);
 expect(await facts()).toEqual(before);expect(result.actions).toHaveLength(1);
 const action=result.actions[0];expect(action.content).toContain('虚构新事项');expect(action.content).toContain('虚构旧事项');
 await plugin.executeAgentAction(action);const tasks=(await store.readTaskDb()).tasks;
 expect(tasks).toHaveLength(2);expect(tasks.find(t=>t.id===existing.id)?.status).toBe('completed');expect(tasks.find(t=>t.title==='虚构新事项')?.status).toBe('active');
 const saved=await facts();await plugin.executeAgentAction(action);expect(await facts()).toEqual(saved);
 await plugin.executeAgentToolCall({id:'fictional-mixed-undo',name:'undo_latest_operation',arguments:{}},'撤销刚才整批');expect(await vault.bytes(store.taskDbPath())).toBe(before.db);expect(await vault.bytes(store.taskMirrorPath())).toBe(before.mirror);
});
it('does not silently omit a pending project plan from a direct Main batch',async()=>{
 const existing=await store.createTask({title:'虚构原有事项',date:todayString()}),before=await facts();
 const r=await plugin.executeToolCalls([{id:'fictional-project-mix-plan',name:'propose_project_work_plan',arguments:{projectId:'fictional-project',tasks:[{title:'虚构项目新事项',date:'明天'}],nextStep:{text:'虚构核对原文'}}},{id:'fictional-project-mix-complete',name:'complete_task',arguments:{taskIdOrTitle:existing.id}}],'整份先给确认卡，确认后再保存');
 expect(await facts()).toEqual(before);expect(r.actions).toEqual([]);expect(r.results.every((x:any)=>!x.success)).toBe(true);expect(r.replies.join('')).toContain('完整');
});

it('uses the same complete mixed card on the direct Main entry and consumes one bare approval without another model call',async()=>{
 const old=await store.createTask({title:'虚构直接入口旧事项',date:todayString()}),before=await facts();
 const r=await plugin.executeToolCalls([{id:'fictional-direct-plan',name:'propose_task_plan',arguments:{tasks:[{title:'虚构直接入口新事项',date:'明天'}]}},{id:'fictional-direct-complete',name:'complete_task',arguments:{taskIdOrTitle:old.id}}],'虚构旧事项已办完，再给我新事项安排草案');
 expect(await facts()).toEqual(before);expect(r.actions).toHaveLength(1);expect(r.actions[0].content).toContain('虚构直接入口新事项');expect(r.actions[0].content).toContain(old.title);
 const message:any={role:'assistant',content:'虚构整份草案'},view:any={agentMessages:[message],pendingAgentActions:r.actions};armAdjacentTaskPlan(view,message,r.actions);
 expect(consumeAdjacentTaskPlan(view,'确定')).toBe(r.actions[0]);expect(consumeAdjacentTaskPlan(view,'确定')).toBeUndefined();await plugin.executeAgentAction(r.actions[0]);expect((await store.readTaskDb()).tasks).toHaveLength(2);expect(request).not.toHaveBeenCalled();
});
it('cancels the one mixed card before either completion or creation writes',async()=>{
 const old=await store.createTask({title:'虚构取消旧事项',date:todayString()}),before=await facts();calls=[tool('propose_task_plan',{tasks:[{title:'虚构取消新事项'}]}),tool('complete_task',{taskIdOrTitle:old.id},'fictional-cancel-complete')];
 const r=await run('虚构旧事项完成并新增虚构取消新事项，整份先给卡');const message:any={role:'assistant',content:r.reply},view:any={agentMessages:[message],pendingAgentActions:r.actions};armAdjacentTaskPlan(view,message,r.actions);const decision=consumeAdjacentTaskDecision(view,'取消');expect(decision?.approved).toBe(false);plugin.dismissAgentAction(decision!.action);await expect(plugin.executeAgentAction(r.actions[0])).rejects.toThrow('取消');expect(await facts()).toEqual(before);
});
it('rolls back the new item when the original completion target has changed since preview',async()=>{
 const old=await store.createTask({title:'虚构过期旧事项',date:todayString()});calls=[tool('propose_task_plan',{tasks:[{title:'虚构不得遗留新事项'}]}),tool('complete_task',{taskIdOrTitle:old.id},'fictional-stale-complete')];
 const r=await run('虚构旧事项完成，再新增虚构不得遗留新事项，先确认');await store.updateTask(old.id,row=>({...row,note:'虚构后来明确的备注'}));const before=await vault.bytes(store.taskDbPath()),mirror=await vault.bytes(store.taskMirrorPath());await expect(plugin.executeAgentAction(r.actions[0])).rejects.toThrow('变化');expect(await vault.bytes(store.taskDbPath())).toBe(before);expect(await vault.bytes(store.taskMirrorPath())).toBe(mirror);
});
it('rolls back an already executed completion and its activity file when the later create fails',async()=>{
 const old=await store.createTask({title:'虚构先完成后失败',date:todayString()}),before=await vault.bytes(store.taskDbPath()),mirror=await vault.bytes(store.taskMirrorPath());
 calls=[tool('complete_task',{taskIdOrTitle:old.id},'fictional-failure-complete'),tool('propose_task_plan',{tasks:[{title:'虚构后续保存故障'}]})];const r=await run('虚构旧事项完成并安排虚构后续保存故障，先给卡');const execute=LifeOpsStore.prototype.createTask;let fired=false;
 vi.spyOn(LifeOpsStore.prototype,'createTask').mockImplementation(async function(this:InstanceType<typeof LifeOpsStore>,...args){const result=await execute.apply(this,args);if(args[0].title==='虚构后续保存故障'){fired=true;throw Error('fictional last save failed');}return result;});
 await expect(plugin.executeAgentAction(r.actions[0])).rejects.toThrow('fictional last save failed');expect(fired).toBe(true);expect(await vault.bytes(store.taskDbPath())).toBe(before);expect(await vault.bytes(store.taskMirrorPath())).toBe(mirror);expect((await store.readTaskDb()).tasks[0].completionLog).toEqual(old.completionLog);
});
it('binds a completion day and the new task date before a confirmation across midnight',async()=>{
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-11-29T23:55:00+08:00'));
 try{const old=await store.createTask({title:'虚构跨夜完成',date:'2026-11-29'});calls=[tool('propose_task_plan',{tasks:[{title:'虚构跨夜新事项',date:'明天'}]}),tool('complete_task',{taskIdOrTitle:old.id,date:'今天'},'fictional-midnight-complete')];const r=await run('虚构跨夜完成今天已做完，再安排明天虚构跨夜新事项，整份先确认');expect(r.actions[0].content).toContain('完成日期：2026-11-29');vi.setSystemTime(new Date('2026-11-30T01:00:00+08:00'));await plugin.executeAgentAction(r.actions[0]);const rows=(await store.readTaskDb()).tasks;expect(rows.find(t=>t.title==='虚构跨夜新事项')?.date).toBe('2026-11-30');expect((await import('../src/taskSchedule')).taskCompletionDay(rows.find(t=>t.id===old.id)!.completedAt)).toBe('2026-11-29');}finally{vi.useRealTimers();}
});
it.each(['这只是举个例子，全部不用保存','算了，取消，不用创建'])('keeps both sides unchanged for a cancelled or illustrative mixed request: %s',async suffix=>{
 const old=await store.createTask({title:'虚构否定旧事项',date:todayString()}),before=await facts();calls=[tool('propose_task_plan',{tasks:[{title:'虚构否定新事项'}]}),tool('complete_task',{taskIdOrTitle:old.id},'fictional-denied-complete')];const r=await run('虚构否定旧事项完成，再加虚构否定新事项。'+suffix);expect(await facts()).toEqual(before);expect(r.actions).toEqual([]);
});
it('refuses a pending delete mixed with creation instead of publishing or executing only the new item',async()=>{
 const old=await store.createTask({title:'虚构独立删除原项',date:todayString()}),before=await facts();const r=await plugin.executeToolCalls([{id:'fictional-delete-held',name:'delete_task',arguments:{taskIdOrTitle:old.id}},{id:'fictional-create-other',name:'create_task',arguments:{title:'虚构不应单独保存'}}],'删除原项并新增新项，整份先确认');expect(r.actions).toEqual([]);expect(r.results[0].success).toBe(false);expect(await facts()).toEqual(before);
});
it('preserves a multiweek new task deadline alongside a different completion and a whole-window move',async()=>{
 const a=await store.createTask({title:'虚构已做完事项',date:'2026-11-29',note:'虚构完成备注'}),b=await store.createTask({title:'虚构跨周原事项',date:'2026-11-29',endDate:'2026-12-06',scheduleMode:'window',dueDate:'2026-12-15',dueTime:'18:00'});
 const r=await plugin.executeToolCalls([{id:'fictional-window-proposal',name:'propose_task_plan',arguments:{tasks:[{title:'虚构跨周新事项',date:'2026-11-30',endDate:'2026-12-08',scheduleMode:'window',dueDate:'2026-12-12',dueTime:'17:30',estimateMin:60}]}},{id:'fictional-window-complete',name:'complete_task',arguments:{taskIdOrTitle:a.id}},{id:'fictional-window-move',name:'reschedule_task',arguments:{taskIdOrTitle:b.id,date:'2026-12-01'}}],'整份先给确认卡，确认后再保存');expect(r.actions).toHaveLength(1);expect(r.actions[0].content).toContain('2026-12-12 17:30');await plugin.executeAgentAction(r.actions[0]);const rows=(await store.readTaskDb()).tasks;expect(rows.find(t=>t.title==='虚构跨周新事项')).toMatchObject({date:'2026-11-30',endDate:'2026-12-08',scheduleMode:'window',dueDate:'2026-12-12',dueTime:'17:30',estimateMin:60});expect(rows.find(t=>t.id===a.id)?.status).toBe('completed');expect(rows.find(t=>t.id===b.id)).toMatchObject({date:'2026-12-01',endDate:'2026-12-08',dueDate:'2026-12-15',dueTime:'18:00'});
});
it('refuses an existing same-day task copied into a new-task proposal without producing a misleading creation card',async()=>{
 const old=await store.createTask({title:'虚构已存在原项',date:'2026-11-29',time:'21:00'}),before=await facts();const r=await plugin.executeToolCalls([{id:'fictional-duplicate-proposal',name:'propose_task_plan',arguments:{tasks:[{title:old.title,date:'2026-11-29'}]}}],'原项已完成，再安排另一个新事项，先确认');expect(r.actions).toEqual([]);expect(r.results[0].success).toBe(false);expect(r.replies.join('')).toContain('已存在');expect(await facts()).toEqual(before);
});
it('repairs a new-task proposal containing the old completion target into one whole original card',async()=>{
 const old=await store.createTask({title:'虚构模型误放原项',date:'2026-11-29'}),before=await facts();let n=0;request.mockImplementation(async()=>{const pending=++n===1?[tool('propose_task_plan',{tasks:[{title:old.title,date:'2026-11-29'}]})]:n===2?[tool('complete_task',{taskIdOrTitle:old.id},'fictional-repaired-complete'),tool('create_task',{title:'虚构模型真正新项',date:'2026-11-30'},'fictional-repaired-create')]:[];const json={choices:[{index:0,finish_reason:pending.length?'tool_calls':'stop',message:{role:'assistant',content:'',tool_calls:pending}}]};return{status:200,json,text:JSON.stringify(json)};});const r=await run('把虚构模型误放原项登记完成，再新建虚构模型真正新项，明天做，整份先确认');expect(r.actions).toHaveLength(1);expect(r.actions[0].type).toBe('tool_batch');expect(r.actions[0].content).toContain('完成「'+old.title+'」');expect(r.actions[0].content).toContain('新建「虚构模型真正新项」');expect(await facts()).toEqual(before);expect(n).toBe(2);await plugin.executeAgentAction(r.actions[0]);expect((await store.readTaskDb()).tasks).toHaveLength(2);
});
it('keeps a scheduled batch and a completion together instead of forcing a partial standalone batch',async()=>{
 const old=await store.createTask({title:'虚构批排原项',date:'2026-11-29'}),before=await facts();const r=await plugin.executeToolCalls([{id:'fictional-scheduled-proposal',name:'schedule_task_batch',arguments:{date:'明天',tasks:[{title:'虚构批排新项一'},{title:'虚构批排新项二'}]}},{id:'fictional-scheduled-complete',name:'complete_task',arguments:{taskIdOrTitle:old.id}}],'完成原项并一次排好两项新待办，整份先确认');expect(r.actions).toHaveLength(1);expect(r.actions[0].content).toContain('虚构批排新项一');expect(r.actions[0].content).toContain('完成「'+old.title+'」');expect(await facts()).toEqual(before);await plugin.executeAgentAction(r.actions[0]);expect((await store.readTaskDb()).tasks).toHaveLength(3);
});
it('allows the same title on another day or at an explicitly different clock, and leaves project plans on their original path',async()=>{
 const old=await store.createTask({title:'虚构可重复名称',date:'2026-11-29',time:'09:00'});const r=await plugin.executeToolCalls([{id:'fictional-distinct-proposal',name:'propose_task_plan',arguments:{tasks:[{title:old.title,date:'2026-11-30'},{title:old.title,date:'2026-11-29',time:'11:00'}]}}],'明天另做同名事项，并在今天十一点另安排一次，先确认');expect(r.results[0].success).toBe(true);expect(r.actions).toHaveLength(1);expect((await store.readTaskDb()).tasks).toHaveLength(1);
});
it.each(['text','voice'] as const)('accepts one structured proposal containing both sides and preserves a single quoted new title (%s)',async source=>{
 const old=await store.createTask({title:'虚构一体原项',date:todayString()}),before=await facts();calls=[tool('propose_task_plan',{tasks:[{title:'虚拟一体新项',date:'明天'}],completeTasks:[{taskIdOrTitle:old.id,note:'虚构完成备注'}]})];
 const r=await run('把原有任务「虚构一体原项」登记为已完成，再新建「虚构一体新项」，安排明天做；等我确认后再保存。',source);expect(r.actions).toHaveLength(1);expect(r.actions[0].type).toBe('tool_batch');expect(r.actions[0].content).toContain('完成「虚构一体原项」');expect(r.actions[0].content).toContain('新建「虚构一体新项」');expect(r.actions[0].content).not.toContain('虚拟');expect(r.actions[0].toolBatch).toHaveLength(2);expect(await facts()).toEqual(before);await plugin.executeAgentAction(r.actions[0]);const rows=(await store.readTaskDb()).tasks;expect(rows).toHaveLength(2);expect(rows.find(t=>t.id===old.id)?.status).toBe('completed');expect(rows.find(t=>t.title==='虚构一体新项')?.date).toBe('2026-11-30');const saved=await facts();await plugin.executeAgentAction(r.actions[0]);expect(await facts()).toEqual(saved);
});
it('uses the same inline completion schema on the raw runtime entry with no writes before explicit approval',async()=>{
 const old=await store.createTask({title:'虚构底层原项',date:todayString()}),before=await facts();const runtime=plugin.createAgentRuntime();const r=await runtime.executeToolCall({callId:'fictional-raw-inline',toolName:'propose_task_plan',source:'model',userMessage:'完成原项并安排新项，整份先给确认卡',arguments:{tasks:[{title:'虚构底层新项',date:'明天'}],completeTasks:[{taskIdOrTitle:old.id}]}});expect(r.success).toBe(true);expect(r.actions).toHaveLength(1);expect(r.actions[0].toolBatch).toHaveLength(2);expect(await facts()).toEqual(before);await plugin.executeAgentAction(r.actions[0]);expect((await store.readTaskDb()).tasks.find(t=>t.id===old.id)?.status).toBe('completed');
});
it.each([{completeTasks:null},{completeTasks:[{taskIdOrTitle:'missing',expectedRevision:'model-forged'}]},{completeTasks:[{taskIdOrTitle:'missing',date:null}]},{completeTasks:[{taskIdOrTitle:''}]}])('refuses malformed inline completion metadata before producing any card: %j',async invalid=>{
 const before=await facts();const r=await plugin.executeToolCalls([{id:'fictional-invalid-inline',name:'propose_task_plan',arguments:{tasks:[{title:'虚构不得保存新项'}],...invalid}}],'整份先给确认卡');expect(r.actions).toEqual([]);expect(r.results[0].success).toBe(false);expect(await facts()).toEqual(before);
});
it('rejects duplicate completion references resolved to the same old item before publishing a card',async()=>{
 const old=await store.createTask({title:'虚构重复引用原项',date:todayString()}),before=await facts();const r=await plugin.executeToolCalls([{id:'fictional-duplicate-complete',name:'propose_task_plan',arguments:{tasks:[{title:'虚构重复引用新项'}],completeTasks:[{taskIdOrTitle:old.id},{taskIdOrTitle:old.title}]}}],'完成原项并新增新项，先确认');expect(r.actions).toEqual([]);expect(r.replies.join('')).toContain('重复');expect(await facts()).toEqual(before);
});
it('does not infer creation authority from the quoted title when the request is cancelled or an example',async()=>{
 const old=await store.createTask({title:'虚构一体否定原项',date:todayString()}),before=await facts();calls=[tool('propose_task_plan',{tasks:[{title:'虚拟一体否定新项'}],completeTasks:[{taskIdOrTitle:old.id}]})];const r=await run('把原项完成，再新建「虚构一体否定新项」。这只是举例，全部不用保存');expect(r.actions).toEqual([]);expect(await facts()).toEqual(before);
});
it('refuses an inline proposal without a current user request on the raw entry',async()=>{
 const old=await store.createTask({title:'虚构无请求原项',date:todayString()}),before=await facts();const r=await plugin.createAgentRuntime().executeToolCall({callId:'fictional-no-input',toolName:'propose_task_plan',source:'model',userMessage:'',arguments:{tasks:[{title:'虚构无请求新项'}],completeTasks:[{taskIdOrTitle:old.id}]}});expect(r.success).toBe(false);expect(r.actions).toEqual([]);expect(await facts()).toEqual(before);
});
it('repairs a prose-only promise into a real complete card without giving the draft any write authority',async()=>{
 const before=await facts();let n=0;request.mockImplementation(async()=>{const pending=++n===1?[]:n===2?[tool('propose_task_plan',{tasks:[{title:'虚构真正确认卡',date:'明天'}]})]:[];const json={choices:[{index:0,finish_reason:pending.length?'tool_calls':'stop',message:{role:'assistant',content:n===1?'请回复可以，我就保存。':'',tool_calls:pending}}]};return{status:200,json,text:JSON.stringify(json)};});const r=await run('新建「虚构真正确认卡」，明天做，先给确认卡，等我确认再保存');expect(n).toBe(3);expect(r.actions).toHaveLength(1);expect(await facts()).toEqual(before);await plugin.executeAgentAction(r.actions[0]);expect((await store.readTaskDb()).tasks).toHaveLength(1);
});
it('keeps a conceptual question about confirmation cards read-only rather than inventing a tool call',async()=>{
 let n=0;request.mockImplementation(async()=>{n++;const json={choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'确认卡用于核对待执行的任务安排。',tool_calls:[]}}]};return{status:200,json,text:JSON.stringify(json)};});const before=await facts(),r=await run('确认卡是什么？只解释功能。');expect(n).toBe(2);expect(r.actions).toEqual([]);expect(await facts()).toEqual(before);expect(r.reply).toContain('确认卡用于核对');
});
it.each([{input:'明天下午3点提醒我给虚构青色样本贴标签，等我确认后再保存。',reminder:true},{input:'明天下午3点前做完给虚构青色样本贴标签，等我确认后再保存。',reminder:false}])('keeps a pure plan reminder clock distinct from an explicit finish target: $reminder',async({input,reminder})=>{
 const before=await facts();calls=[tool('propose_task_plan',{tasks:[{title:'给虚构青色样本贴标签',date:'明天',endTime:'15:00'}]})];const r=await run(input);expect(r.actions).toHaveLength(1);expect(await facts()).toEqual(before);expect(r.actions[0].content.includes('希望 15:00 前完成')).toBe(!reminder);await plugin.executeAgentAction(r.actions[0]);const row=(await store.readTaskDb()).tasks[0];expect(row.time).toBe(reminder?'15:00':'');expect(row.endTime??'').toBe(reminder?'':'15:00');expect(row.dueDate??'').toBe('');
});
it.each([{endDate:'明天',scheduleMode:'window'},{}])('binds a literal single-point reminder when the model invents a window or omits the clock: %j',async extra=>{
 const before=await facts();calls=[tool('propose_task_plan',{tasks:[{title:'给虚构青色样本贴标签',date:'明天',...extra}]})];const r=await run('明天下午3点提醒我给虚构青色样本贴标签，等我确认后再保存。');expect(r.actions).toHaveLength(1);expect(await facts()).toEqual(before);expect(r.actions[0].content).toContain('15:00');expect(r.actions[0].content).not.toContain('期间完成');await plugin.executeAgentAction(r.actions[0]);const row=(await store.readTaskDb()).tasks[0];expect(row.time).toBe('15:00');expect(row.scheduleMode).toBe('fixed');expect(row.endTime??'').toBe('');expect(row.dueDate??'').toBe('');
});
