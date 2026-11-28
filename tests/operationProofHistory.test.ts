import {describe, it, expect} from "vitest";
import {OperationLedger, operationFingerprint, verifyLedgerProofHistory, planLedgerRevertV1, type OperationLedgerHost, type OperationLedgerDocument} from "../src/dataFoundation/operationLedger";
import {proofPath, proofIdHash} from "../src/dataFoundation/operationProofs";
import {createHash} from "node:crypto";

class ProofHost implements OperationLedgerHost {
  readonly settings = {folders: {aiReports: "LifeOps/Output/AI"}};
  failProof = false;
  failLedger = false;
  constructor(readonly files = new Map<string, unknown>()) {}
  operationLedgerHistoryPolicy(): "proofs-v1" { return "proofs-v1"; }
  path(...parts: string[]) { return parts.join("/"); }
  async readJson<T>(path: string, fallback: T): Promise<T> { return structuredClone((this.files.get(path) ?? fallback) as T); }
  async writeJson(path: string, value: unknown) {
    if (this.failProof && path.includes("/Proofs/")) { this.failProof = false; throw Error("虚构证据落盘失败"); }
    if (this.failLedger && path.endsWith("operation-ledger.json")) { this.failLedger = false; throw Error("虚构引用发布失败"); }
    this.files.set(path, JSON.parse(JSON.stringify(value)));
  }
}
const sum = (s: string) => createHash("sha256").update(s).digest("hex");
const undo = (before = "虚构原文", after = "虚构新文") => ({kind: "restore_guarded_files" as const, files: [{path: "LifeOps/Tasks.md", before, after, beforeHash: sum(before), afterHash: sum(after)}]});
async function record(ledger: OperationLedger, id: string, reversible = false, content?: string) {
  await ledger.claim({operationId: id, toolName: "local_createTask", source: "system", trigger: "user", arguments: {title: id}});
  return ledger.verify(id, {success: true, output: "虚构已保存", actions: [], ...(reversible ? {undo: undo(content, content ? content + "虚构下一行" : undefined)} : {})});
}
const physical = (h: ProofHost, l: OperationLedger) => h.files.get(l.filePath) as OperationLedgerDocument;

describe("optional canonical operation proof history", () => {
  it("a reused immutable parent still checks changed descendants in the next disk snapshot", async () => {
    class SnapshotHost extends ProofHost { async operationProofSnapshot() { const files = new Map(this.files); return async (path: string) => files.get(path) ?? null; } }
    const host = new SnapshotHost(), ledger = new OperationLedger(host);
    const body = Array.from({length: 300}, (_, i) => `虚构缓存完整原段落${i}。`).join("\n");
    for (let i = 0; i < 35; i++) await record(ledger, "fiction-cache-" + i, true, body + i);
    const history = await ledger.readFullHistory(), entry = physical(host, ledger).operationProofs!.entries[proofIdHash("fiction-cache-0")];
    expect(Object.isFrozen(history.records.find(r => r.operationId === "fiction-cache-0"))).toBe(true);
    const root = host.files.get(proofPath(ledger.filePath, entry.root)) as {children: {hash: string}[]};
    expect(root.children.length).toBeGreaterThan(1); const child = proofPath(ledger.filePath, root.children[0].hash);
    host.files.set(child, {...host.files.get(child) as object, data: "Zm9yZ2Vk"});
    await expect(ledger.readFullHistory()).rejects.toThrow();
  });
  it("crosses the real 500-row boundary while old original records, receipt lookup and duplicate/collision rules survive", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host), first = await record(ledger, "fiction-first", true);
    for (let i = 0; i < 505; i++) await record(ledger, "fiction-meta-" + i);
    const raw = physical(host, ledger); expect(raw.records).toHaveLength(500); expect(raw.records.some(r => r.operationId === first.operationId)).toBe(false);
    expect(await ledger.readRecord(first.operationId)).toEqual(first); expect((await ledger.readFullHistory()).records).toHaveLength(506);
    const before = structuredClone([...host.files]);
    expect((await ledger.claim({operationId: first.operationId, toolName: first.toolName, source: "system", arguments: first.arguments})).kind).toBe("cached");
    expect((await ledger.claim({operationId: first.operationId, toolName: first.toolName, source: "system", arguments: {title: "虚构不可覆盖"}})).kind).toBe("collision");
    expect([...host.files]).toEqual(before); expect(await ledger.latestReversible()).toEqual(first);
    expect((await ledger.readSettledOperations([first.operationId])).verified.has(first.operationId)).toBe(true);
    expect(verifyLedgerProofHistory(raw, ledger.filePath, p => host.files.get(p)).records.find(r => r.operationId === first.operationId)).toEqual(first);
  }, 30000);
  it("keeps only a bounded recent undo working set and deduplicates changing full snapshots", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host), body = Array.from({length: 1500}, (_, i) => `虚构稳定记录${i}：保持每段完整原文。\n`).join("");
    for (let i = 0; i < 85; i++) await record(ledger, "fiction-large-" + i, true, body + "\n虚构尾部" + i);
    const raw = physical(host, ledger); expect(raw.records.filter(r => r.result?.undo).length).toBeLessThanOrEqual(33);
    const hotUndoBytes = raw.records.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r.result?.undo ?? "")), 0); expect(hotUndoBytes).toBeLessThan(900000);
    const originals = await ledger.readFullHistory(); expect(originals.records).toHaveLength(85);
    const archivedBytes = [...host.files].filter(([p]) => p.includes("/Proofs/")).reduce((n, [, v]) => n + Buffer.byteLength(JSON.stringify(v)), 0);
    const originalBytes = originals.records.filter(r => raw.operationProofs!.entries[proofIdHash(r.operationId)]).reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r)), 0);
    expect(archivedBytes).toBeLessThan(originalBytes / 3);
    expect((await ledger.readRecord("fiction-large-0"))?.result?.undo).toEqual(undo(body + "\n虚构尾部0", body + "\n虚构尾部0虚构下一行"));
  }, 30000);
  it("publishes archive proofs before pruning and a failed proof write preserves the old physical ledger", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host); for (let i = 0; i < 500; i++) await record(ledger, "fiction-safe-" + i);
    const before = structuredClone(physical(host, ledger)); host.failProof = true;
    await expect(record(ledger, "fiction-after-fault")).rejects.toThrow("虚构证据落盘失败"); expect(physical(host, ledger)).toEqual(before);
    await record(ledger, "fiction-after-fault"); expect((await ledger.readFullHistory()).records).toHaveLength(501);
  }, 30000);
  it("materializes the exact original before native frozen undo planning and retains reversion deduplication after eviction", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host), first = await record(ledger, "fiction-old-undo", true); for (let i = 0; i < 501; i++) await record(ledger, "fiction-fill-" + i);
    await ledger.prepareUndoHydration(first.operationId); const prepared = structuredClone(physical(host, ledger));
    expect(prepared.records).toHaveLength(500); expect(prepared.records.find(r => r.operationId === first.operationId)).toEqual(first); expect(prepared.operationProofs!.pins[proofIdHash(first.operationId)]).toBeTruthy();
    await record(ledger, "fiction-while-pinned-1"); await record(ledger, "fiction-while-pinned-2"); expect(physical(host, ledger).records.find(r => r.operationId === first.operationId)).toEqual(first);
    const frozen = planLedgerRevertV1(prepared, first.operationId, "2026-11-29T00:00:00.000Z"); expect(frozen.record.status).toBe("reverted");
    await ledger.revert(first.operationId, async descriptor => expect(descriptor).toEqual(first.result!.undo)); await ledger.releaseUndoHydration(first.operationId);
    expect(Object.keys(physical(host, ledger).operationProofs!.pins)).toHaveLength(0);
    for (let i = 0; i < 5; i++) await record(ledger, "fiction-later-" + i);
    expect((await ledger.readRecord(first.operationId))?.status).toBe("reverted"); expect((await ledger.readSettledOperations([first.operationId])).reverted.has(first.operationId)).toBe(true);
    expect((await ledger.claim({operationId: first.operationId, toolName: first.toolName, source: "system", arguments: first.arguments})).record.result?.success).toBe(false);
  }, 30000);
  it("refuses corrupt proof nodes, dangling summary roots and a reader that has not enabled this archive contract", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host); for (let i = 0; i < 36; i++) await record(ledger, "fiction-corrupt-" + i, true);
    const raw = physical(host, ledger), entry = raw.operationProofs!.entries[proofIdHash("fiction-corrupt-0")], path = proofPath(ledger.filePath, entry.root), node = host.files.get(path);
    host.files.set(path, {kind: "bytes-v1", bytes: 1, data: "forged"}); await expect(ledger.readFullHistory()).rejects.toThrow(); expect(() => verifyLedgerProofHistory(raw, ledger.filePath, p => host.files.get(p))).toThrow();
    host.files.set(path, node); const actual = structuredClone(raw); actual.records.find(r => r.operationId === "fiction-corrupt-0")!.operationProof!.root = "0".repeat(64); host.files.set(ledger.filePath, actual); await expect(ledger.readRecord("fiction-corrupt-0")).rejects.toThrow();
    host.files.set(proofPath(ledger.filePath, "1".repeat(64)), {kind: "bytes-v1", data: "orphan-corruption"}); expect(() => verifyLedgerProofHistory(raw, ledger.filePath, p => host.files.get(p), [...host.files.keys()])).toThrow();
    host.files.set(ledger.filePath, raw); const oldReader = new OperationLedger({settings: host.settings, path: host.path, readJson: host.readJson.bind(host), writeJson: host.writeJson.bind(host)}); await expect(oldReader.claim({operationId: "fiction-old-reader", toolName: "create_task", source: "system", arguments: {}})).rejects.toThrow("归档读取器");
  });
  it("a reopened owner clears only stale hydration pins after native recovery permits claims", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host); await record(ledger, "fiction-pin", true); await ledger.prepareUndoHydration("fiction-pin");
    const next = new ProofHost(host.files), reopened = new OperationLedger(next); await record(reopened, "fiction-reopened"); expect(physical(next, reopened).operationProofs!.pins).toEqual({});
    expect((await reopened.readRecord("fiction-pin"))?.fingerprint).toBe(operationFingerprint("local_createTask", {title: "fiction-pin"}));
  });
  it("an archive written before a failed reference publication is reused without losing the original or multiplying proof files", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host); for (let i = 0; i < 500; i++) await record(ledger, "fiction-publish-" + i);
    const before = structuredClone(physical(host, ledger)); host.failLedger = true; await expect(record(ledger, "fiction-publish-next")).rejects.toThrow("引用发布失败"); expect(physical(host, ledger)).toEqual(before);
    const count = host.files.size; await record(ledger, "fiction-publish-next"); expect(host.files.size).toBe(count); expect((await ledger.readFullHistory()).records).toHaveLength(501);
  }, 30000);
  it("legacy unsequenced rows receive the same canonical order before proof compaction", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host); await record(ledger, "fiction-legacy", true); const raw = structuredClone(physical(host, ledger)); delete raw.records[0].writeOrder; host.files.set(ledger.filePath, raw);
    for (let i = 0; i < 40; i++) await record(ledger, "fiction-ordered-" + i, true);
    expect((await ledger.readRecord("fiction-legacy"))?.writeOrder).toBe(1); expect(verifyLedgerProofHistory(physical(host, ledger), ledger.filePath, p => host.files.get(p)).records.find(r => r.operationId === "fiction-legacy")?.result?.undo).toEqual(undo());
  });
  it("never steals a live claim but a new native owner may resume the exact unfinished identity after recovery", async () => {
    class NativeHost extends ProofHost { ready = true; async canResumeOperationClaim() { return this.ready; } }
    const first = new NativeHost(), ledger = new OperationLedger(first), input = {operationId: "fiction-orphan-claim", toolName: "local_createTask", source: "system" as const, arguments: {title: "虚构原请求"}};
    expect((await ledger.claim(input)).kind).toBe("execute"); expect((await ledger.claim(input)).kind).toBe("busy"); expect(await ledger.canRetryUnsettledClaim(input.operationId)).toBe(false);
    const reopenedHost = new NativeHost(first.files), reopened = new OperationLedger(reopenedHost); reopenedHost.ready = false;
    expect(await reopened.canRetryUnsettledClaim(input.operationId)).toBe(false); expect((await reopened.claim(input)).kind).toBe("busy");
    reopenedHost.ready = true; expect(await reopened.canRetryUnsettledClaim(input.operationId)).toBe(true); const resumed = await reopened.claim(input); expect(resumed.kind).toBe("execute"); expect(resumed.record.attempts).toBe(2);
    await reopened.verify(input.operationId, {success: true, output: "虚构原请求已结算", actions: []}); expect((await reopened.claim(input)).kind).toBe("cached"); expect(await reopened.canRetryUnsettledClaim(input.operationId)).toBe(false);
  });
  it("preserves the original command JSON order used by independently stored protocol digests", async () => {
    const host = new ProofHost(), ledger = new OperationLedger(host), command = {id: "fiction-order", creationId: "fiction-create", client: "phone", type: "createHabit", input: {name: "虚构顺序", color: "#27ae60", frequencyUnit: "week"}};
    await ledger.claim({operationId: "fiction-command-order", toolName: "shared_create_habit", source: "system", trigger: "user", arguments: {command}}); await ledger.verify("fiction-command-order", {success: true, output: "虚构已保存", actions: [], undo: undo()});
    for (let i = 0; i < 40; i++) await record(ledger, "fiction-order-tail-" + i, true);
    expect(JSON.stringify((await ledger.readRecord("fiction-command-order"))!.arguments.command)).toBe(JSON.stringify(command));
    expect(JSON.stringify(verifyLedgerProofHistory(physical(host, ledger), ledger.filePath, p => host.files.get(p)).records.find(r => r.operationId === "fiction-command-order")!.arguments.command)).toBe(JSON.stringify(command));
  });
});
