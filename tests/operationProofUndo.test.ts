import {it, expect, vi} from "vitest";
import {mkdtemp, rm, realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {App} from "obsidian";
import {DEFAULT_SETTINGS} from "../src/defaults";
import {OperationLedger} from "../src/dataFoundation/operationLedger";
import {AgentRuntime} from "../src/agentRuntime";
import {hasPendingFactOperation, recoverFactOperation} from "../src/dataFoundation/factOperation";
import type {StoreHost} from "../src/store/settingsSlice";
vi.mock("obsidian", () => ({App: class {}, Notice: class {}, TFile: class {}, TFolder: class {}, normalizePath: (s: string) => s.replace(/\\/g, "/").replace(/\/{2,}/g, "/")}));
const {LifeOpsStore} = await import("../src/store"), {DiskVault} = await import("./helpers/diskVault");

it("native WAL undoes an archived original after 500 metadata writes, preserves a newer task, and keeps duplicates settled", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lifeops-proof-native-"))), vault = new DiskVault(root); Object.assign(vault, {adapter: {getBasePath: () => root}});
  const app = {vault} as unknown as App, settings = structuredClone(DEFAULT_SETTINGS);
  const fresh = () => new LifeOpsStore(app, settings, undefined, {operationLedgerHistory: "proofs-v1"}) as unknown as StoreHost;
  let store = fresh(), runtime = new AgentRuntime({store, refreshViews: async () => {}});
  try {
    await store.initializeVault(); let firstId = "", secondId = "";
    expect((await runtime.executeLocalOperation("local_createTask", {title: "虚构旧原件"}, async s => { firstId = (await s.createTask({title: "虚构旧原件", date: "2026-11-29"})).id; }, "fiction-proof-first")).success).toBe(true);
    for (let i = 0; i < 501; i++) expect((await runtime.executeLocalOperation("fictional_metadata", {index: i}, async () => {}, "fiction-proof-meta-" + i)).success).toBe(true);
    const ledger = new OperationLedger(store), raw = await store.readJson<any>(ledger.filePath, {}); expect(raw.records).toHaveLength(500); expect(raw.records.some((r: any) => r.operationId === "fiction-proof-first")).toBe(false);
    expect((await runtime.executeLocalOperation("local_createTask", {title: "虚构后续原件"}, async s => { secondId = (await s.createTask({title: "虚构后续原件", date: "2026-11-29"})).id; }, "fiction-proof-second")).success).toBe(true);
    const later = (await store.readTaskDb({readOnly: true})).tasks.find(r => r.id === secondId);
    await runtime.undoOperation("fiction-proof-first"); expect((await store.readTaskDb({readOnly: true})).tasks).toEqual([later]); expect(await hasPendingFactOperation(store)).toBe(false);
    store = fresh(); await recoverFactOperation(store); runtime = new AgentRuntime({store, refreshViews: async () => {}});
    expect((await new OperationLedger(store).readRecord("fiction-proof-first"))?.status).toBe("reverted");
    const before = await vault.bytes(store.taskDbPath()); const duplicate = await runtime.executeLocalOperation("local_createTask", {title: "虚构旧原件"}, async s => { await s.createTask({title: "不能再建", date: "2026-11-29"}); }, "fiction-proof-first");
    expect(duplicate.success).toBe(false); expect(await vault.bytes(store.taskDbPath())).toBe(before); expect((await store.readTaskDb({readOnly: true})).tasks.some(r => r.id === firstId)).toBe(false);
  } finally { await rm(root, {recursive: true, force: true}); }
}, 180000);

it("the original undo tool finds a compacted exact record and retains native atomic receipt evidence", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lifeops-proof-tool-"))), vault = new DiskVault(root); Object.assign(vault, {adapter: {getBasePath: () => root}});
  const store = new LifeOpsStore({vault} as unknown as App, structuredClone(DEFAULT_SETTINGS), undefined, {operationLedgerHistory: "proofs-v1"}) as unknown as StoreHost, runtime = new AgentRuntime({store, refreshViews: async () => {}});
  try {
    await store.initializeVault();
    expect((await runtime.executeLocalOperation("local_createTask", {title: "虚构可撤"}, s => s.createTask({title: "虚构可撤", date: "2026-11-29"}).then(() => {}), "fiction-proof-tool-target")).success).toBe(true);
    for (let i = 0; i < 40; i++) expect((await runtime.executeLocalOperation("local_createTask", {title: "虚构保留" + i}, s => s.createTask({title: "虚构保留" + i, date: "2026-11-29"}).then(() => {}), "fiction-proof-tool-later-" + i)).success).toBe(true);
    // Choose the original named API first; its hydration must not make it the
    // newest user action. The generic tool still selects the actual latest.
    await new OperationLedger(store).prepareUndoHydration("fiction-proof-tool-target"); await new OperationLedger(store).releaseUndoHydration("fiction-proof-tool-target");
    const latest = await new OperationLedger(store).latestReversible(); expect(latest?.operationId).toBe("fiction-proof-tool-later-39");
    const result = await runtime.executeToolCall({toolName: "undo_latest_operation", arguments: {}, source: "system", confirmedByUser: true, callId: "fiction-proof-tool-undo"}); expect(result.success).toBe(true);
    expect((await store.readTaskDb({readOnly: true})).tasks).toHaveLength(40); const history = await new OperationLedger(store).readFullHistory();
    expect(history.records.find(r => r.operationId === "fiction-proof-tool-later-39")?.status).toBe("reverted"); expect(history.records.find(r => r.operationId === "fiction-proof-tool-undo")?.status).toBe("verified"); expect(await hasPendingFactOperation(store)).toBe(false);
  } finally { await rm(root, {recursive: true, force: true}); }
}, 180000);

it("a native audit failure after archive hydration preserves business bytes and leaves the exact original safely retryable", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lifeops-proof-rollback-"))), vault = new DiskVault(root); Object.assign(vault, {adapter: {getBasePath: () => root}});
  const store = new LifeOpsStore({vault} as unknown as App, structuredClone(DEFAULT_SETTINGS), undefined, {operationLedgerHistory: "proofs-v1"}) as unknown as StoreHost, runtime = new AgentRuntime({store, refreshViews: async () => {}});
  try {
    await store.initializeVault(); for (let i = 0; i < 36; i++) expect((await runtime.executeLocalOperation("local_createTask", {title: "虚构原件" + i}, s => s.createTask({title: "虚构原件" + i, date: "2026-11-29"}).then(() => {}), "fiction-rollback-" + i)).success).toBe(true);
    const ledger = new OperationLedger(store), raw = await store.readJson<any>(ledger.filePath, {}); expect(raw.records.find((r: any) => r.operationId === "fiction-rollback-0").operationProof).toBeTruthy();
    const before = await Promise.all([store.taskDbPath(), store.taskMirrorPath()].map(p => vault.bytes(p))), write = store.writeJson; let failed = false;
    const mock = vi.spyOn(store, "writeJson").mockImplementation(async function(this: StoreHost, path, value, options) {
      if (!failed && path === ledger.filePath && (value as any).records?.some((r: any) => r.operationId === "fiction-rollback-0" && r.status === "reverted")) { failed = true; throw Error("虚构撤销审计失败"); }
      return write.call(this, path, value, options);
    });
    await expect(runtime.undoOperation("fiction-rollback-0")).rejects.toThrow("虚构撤销审计失败"); mock.mockRestore(); expect(failed).toBe(true);
    expect(await Promise.all([store.taskDbPath(), store.taskMirrorPath()].map(p => vault.bytes(p)))).toEqual(before); expect((await ledger.readRecord("fiction-rollback-0"))?.status).toBe("verified"); expect(await hasPendingFactOperation(store)).toBe(false);
    await runtime.undoOperation("fiction-rollback-0"); expect((await store.readTaskDb({readOnly: true})).tasks).toHaveLength(35);
  } finally { vi.restoreAllMocks(); await rm(root, {recursive: true, force: true}); }
}, 180000);
