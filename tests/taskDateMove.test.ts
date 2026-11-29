import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import type {App} from "obsidian";
import {DEFAULT_SETTINGS} from "../src/defaults";
import type {StoreHost} from "../src/store/settingsSlice";
import {recordRevision} from "../src/operationIdentity";
import {moveTasksToDate} from "../src/features/tasks/service";
import {tomorrowTaskMove} from "../src/features/tasks/movePreview";
vi.mock("obsidian", () => ({App: class {}, TFile: class {}, TFolder: class {}, Modal: class {}, Notice: class {}, normalizePath: (p: string) => p.replace(/\\/g, "/").replace(/\/{2,}/g, "/")}));
const {LifeOpsStore} = await import("../src/store");
const {AgentRuntime} = await import("../src/agentRuntime");
const {OperationLedger} = await import("../src/dataFoundation/operationLedger");
const {DiskVault} = await import("./helpers/diskVault");
let root: string, vault: InstanceType<typeof DiskVault>, store: StoreHost;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lifeops-date-move-")); vault = new DiskVault(root);
  const settings = structuredClone(DEFAULT_SETTINGS); settings.privacy = {...settings.privacy, excludedVaultPrefixes: []};
  store = new LifeOpsStore({vault} as unknown as App, settings) as unknown as StoreHost;
  await store.initializeVault();
});
afterEach(async () => { await rm(root, {recursive: true, force: true}); });
async function seed() {
  const first = await store.createTask({title: "虚构同名计划", date: "2026-12-20", endDate: "2026-12-26", scheduleMode: "window", dueDate: "2026-12-25", dueTime: "17:30", note: "虚构原备注", project: "虚构项目"});
  const second = await store.createTask({title: "虚构同名计划", date: "2026-12-31", endDate: "2027-01-01", scheduleMode: "fixed", startTime: "22:00", endTime: "09:00", dueDate: "2027-01-01", dueTime: "12:00"});
  const other = await store.createTask({title: "虚构未选任务", date: "2026-12-29"});
  return {first, second, other, ids: [first.id, second.id], revisions: {[first.id]: recordRevision(first), [second.id]: recordRevision(second)}};
}
const facts = () => Promise.all([store.taskDbPath(), store.taskMirrorPath()].map(path => vault.bytes(path)));
it("moves a selected week and overnight plan to one absolute day while preserving deadlines, metadata and unselected originals", async () => {
  const {first, second, other, ids, revisions} = await seed();
  await store.moveTasksToDate(ids, "2027-01-01", revisions);
  const fresh = new LifeOpsStore({vault} as unknown as App, structuredClone(DEFAULT_SETTINGS));
  expect(await fresh.getTask(first.id)).toEqual({...first, date: "2027-01-01", endDate: "2027-01-07", updatedAt: expect.any(String)});
  expect(await fresh.getTask(second.id)).toEqual({...second, date: "2027-01-01", endDate: "2027-01-02", updatedAt: expect.any(String)});
  expect(await fresh.getTask(other.id)).toEqual(other);
});
it.each(["missing", "stale", "completed", "incomplete-versions"] as const)("refuses the whole selection before a task write when one member is %s", async kind => {
  const f = await seed(); let ids = f.ids, revisions = f.revisions;
  if (kind === "missing") { ids = [...ids, "missing-task"]; revisions = {...revisions, ["missing-task"]: "0".repeat(64)}; }
  if (kind === "stale") await store.updateTaskDetails(f.second.id, {title: f.second.title, note: "虚构稍后手改"});
  if (kind === "completed") await store.completeTask(f.second.id);
  if (kind === "incomplete-versions") revisions = {[f.first.id]: revisions[f.first.id]};
  const before = await facts(); vault.writes.length = 0;
  await expect(store.moveTasksToDate(ids, "2027-01-01", revisions)).rejects.toThrow();
  expect(await facts()).toEqual(before); expect(vault.writes).toEqual([]);
});
it("uses the original first-party Runtime once, replays without saving again, and restores the whole batch by its original undo", async () => {
  const f = await seed(), runtime = new AgentRuntime({store, refreshViews: async () => {}}), before = await facts(); let operationId = "local:fictional-date-move", dispatches = 0;
  const host = {refreshViews: vi.fn(async () => {}), saveLocalOperation: async (name: string, args: Record<string, unknown>, execute: (s: StoreHost) => Promise<unknown>) => {
    const result = await runtime.executeLocalOperation(name, args, async scoped => { dispatches++; return execute(scoped); }, operationId);
    if (!result.success) throw Error(result.output);
  }};
  await moveTasksToDate.call(host, f.ids, "2027-01-01", f.revisions); const once = await facts();
  await moveTasksToDate.call(host, f.ids, "2027-01-01", f.revisions); expect(dispatches).toBe(1); expect(await facts()).toEqual(once);
  const row = (await new OperationLedger(store).verifiedOperationForReceipt(operationId))!;
  expect(row).toMatchObject({toolName: "local_moveTasksToDate", trigger: "user", status: "verified"});
  expect(row.result?.undo).toMatchObject({kind: "restore_guarded_files"});
  expect(await runtime.undoOperation(operationId)).toBe(true); expect(await facts()).toEqual(before);
});
it("rolls both selected plans back after a mirror failure and a fresh request can then save the complete batch", async () => {
  const f = await seed(), runtime = new AgentRuntime({store, refreshViews: async () => {}}), before = await facts(), process = vault.process.bind(vault); let fail = true;
  vault.process = async (file, update) => { if (file.path === store.taskMirrorPath() && fail) { fail = false; throw Error("fictional batch mirror disk failure"); } return process(file, update); };
  const result = await runtime.executeLocalOperation("local_moveTasksToDate", {arguments: [f.ids, "2027-01-01", f.revisions]}, s => s.moveTasksToDate(f.ids, "2027-01-01", f.revisions), "local:fictional-date-move-failed");
  expect(result.success).toBe(false); expect(await facts()).toEqual(before);
  vault.process = process;
  const saved = await runtime.executeLocalOperation("local_moveTasksToDate", {arguments: [f.ids, "2027-01-01", f.revisions]}, s => s.moveTasksToDate(f.ids, "2027-01-01", f.revisions), "local:fictional-date-move-retry");
  expect(saved.success).toBe(true); expect((await store.getTask(f.first.id)).dueDate).toBe(f.first.dueDate); expect((await store.getTask(f.second.id)).date).toBe("2027-01-01");
});
it("does not rewrite an already matching plan and rejects a malformed date without any task file change", async () => {
  const f = await seed(), before = await facts(); vault.writes.length = 0;
  await store.moveTasksToDate([f.first.id], f.first.date, {[f.first.id]: f.revisions[f.first.id]});
  expect(vault.writes).toEqual([]); expect(await facts()).toEqual(before);
  await expect(store.moveTasksToDate(f.ids, "2027-02-30", f.revisions)).rejects.toThrow(); expect(await facts()).toEqual(before); expect(vault.writes).toEqual([]);
});
it("a tomorrow preview freezes the absolute date, retains both independent deadlines and distinguishes a window from a fixed work interval", async () => {
  const f = await seed(), before = structuredClone([f.first, f.second]), preview = tomorrowTaskMove([f.first, f.second], new Date(2026, 11, 31, 23, 59));
  expect(preview.date).toBe("2027-01-01"); expect(preview.rows.map(r => r.endDate)).toEqual(["2027-01-07", "2027-01-02"]);
  expect(preview.rows.map(r => r.dueDate)).toEqual(["2026-12-25", "2027-01-01"]); expect(preview.conflicts).toHaveLength(2); expect([f.first, f.second]).toEqual(before);
});
it("refuses an orphan end date in a tomorrow preview rather than calculating an invalid span", async () => {
  const f = await seed(); expect(() => tomorrowTaskMove([{...f.first, date: ""}])).toThrow("跨天安排");
});
