import type { AgentActionSuggestion } from "../types";
import { createHash, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { GuardedFileChange } from "./factOperation";
import { assertSafeOperationId } from "../operationIdentity";
import type { JsonWriteOptions } from "./jsonDataGuard";
import { isTaskBatchReceipt, type TaskBatchReceipt } from "../features/tasks/batchReceipt";
import {proofIndex, proofIdHash, proofCanonical, proofProjection, proofReference, proofEntry, createProofReader, saveOperationProof, verifyOperationProofHistory, type OperationProofRef, type OperationProofIndex} from "./operationProofs";
export {OPERATION_PROOFS_API_VERSION} from "./operationProofs";

export type OperationStatus = "executing" | "verified" | "failed" | "reverted";
export type OperationTrigger = "user" | "automatic";

export interface OperationFileSnapshot {
  path: string;
  content: string;
  existed: boolean;
}

export type OperationUndoDescriptor =
  | { kind: "restore_guarded_files"; files: GuardedFileChange[] }
  | { kind: "delete_task"; taskId: string }
  | { kind: "restore_task"; task: Record<string, unknown> }
  | { kind: "restore_task_database"; database: Record<string, unknown> }
  | { kind: "delete_habit"; habitId: string }
  | { kind: "restore_habit_database"; database: Record<string, unknown> }
  | { kind: "restore_personal_memory_document"; document: Record<string, unknown> }
  | ({ kind: "restore_file" } & OperationFileSnapshot)
  | { kind: "restore_files"; files: OperationFileSnapshot[] };

export interface OperationResultSnapshot {
  success: boolean;
  output: string;
  actions: AgentActionSuggestion[];
  undo?: OperationUndoDescriptor;
  tradeEdits?: import("../types").AgentWriteReceipt["tradeEdits"];
  taskBatch?: TaskBatchReceipt;
  taskEdits?: import("../types").AgentWriteReceipt["taskEdits"];
  /** Local first-party checkpoint, never a Provider result or another task database. */
  jobCheckpoint?: { path: string; beforeHash: string; afterHash: string; document: string;
    jobId: string; planHash: string; stepIndex: number };
}

export interface OperationLedgerRecord {
  operationId: string;
  fingerprint: string;
  toolName: string;
  source: "qwen-omni" | "kimi" | "system";
  trigger?: OperationTrigger;
  status: OperationStatus;
  attempts: number;
  arguments: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  /** Local commit order for recent-operation lookup, independent of wall time. */
  writeOrder?: number;
  finishedAt?: string;
  revertedAt?: string;
  result?: OperationResultSnapshot;
  /** Finished reversions retain their original snapshots for local audit. */
  archivedRevertedUndo?: { encoding: "gzip-base64-v1"; utf8Bytes: number; sha256: string; data: string };
  error?: string;
  /** Exact original record in immutable content-addressed proof storage. */
  operationProof?: OperationProofRef;
  /** Session of the native Fact/WAL owner; old sessions can be recovered only
   * after pending native recovery has settled. Never reused by a live owner. */
  claimSession?: string;
}

export interface OperationLedgerDocument {
  [key: string]: unknown;
  version: 1;
  records: OperationLedgerRecord[];
  /** Content-free tombstones survive the rolling detailed audit window. */
  revertedOperationHashes?: string[];
  operationProofs?: OperationProofIndex;
}

export interface OperationLedgerHost {
  readonly settings: { folders: { aiReports: string } };
  path(...parts: string[]): string;
  readJson<T>(filePath: string, fallback: T): Promise<T>;
  writeJson(filePath: string, value: unknown, options?: JsonWriteOptions): Promise<void>;
  assertOperationClaimAllowed?(input?: OperationClaimInput): Promise<void>;
  operationLedgerLockKey?(): object;
  operationLedgerHistoryPolicy?(): "proofs-v1" | undefined;
  canResumeOperationClaim?(): Promise<boolean>;
  /** A file host may validate one immutable proof-tree snapshot in a batch.
   * Readers still verify every node hash and original record themselves. */
  operationProofSnapshot?(ledgerPath: string): Promise<((path: string) => Promise<unknown>) | undefined>;
}

export interface OperationClaimInput {
  operationId: string;
  toolName: string;
  source: OperationLedgerRecord["source"];
  trigger?: OperationTrigger;
  arguments: Record<string, unknown>;
}

export type OperationClaim =
  | { kind: "execute"; record: OperationLedgerRecord }
  | { kind: "cached"; record: OperationLedgerRecord }
  | { kind: "busy"; record: OperationLedgerRecord }
  | { kind: "collision"; record: OperationLedgerRecord };

const storeLocks = new WeakMap<object, Promise<void>>();
const archiveSessions = new WeakMap<object, string>();
const MAX_OPERATION_RECORDS = 500;
const HOT_UNDO_BYTES = 512 * 1024;
const REVERTED_UNDO_ARCHIVE_THRESHOLD = 12 * 1024 * 1024;
const automaticOperations = new Set([
  "local_checkHabitPunishments", "observe_personal_memory_candidate", "local_capture_learning_note", "local_index_reading", "project_job_metadata"
]);
const legacyUserOperations = new Set([
  "schedule_task_batch",
  "update_tasks",
  "create_task", "reschedule_task", "complete_task", "create_habit", "complete_habit", "miss_habit",
  "append_journal_entry", "append_knowledge_note", "append_trading_model_note", "record_trade", "update_trade",
  "record_learning", "update_learning_unit", "start_quiz", "grade_answer", "set_idea_status", "upsert_idea",
  "set_project_next_step", "project_job_archive", "undo_latest_operation", "external_vault_index", "respond_proactive_candidate",
  "generate_workflow_catalog", "generate_workflow_draft", "generate_memory_review", "generated_period_summary", "generated_createTradingReview",
  "local_createTask", "local_updateTask", "local_updateTaskDetails", "local_deleteTask", "local_completeTask", "local_completeTaskAndLog",
  "local_postponeTask", "local_postponeTasks", "local_skipRepeatedTask", "local_moveTaskToDate", "local_duplicateTaskToDate", "local_moveTaskOrder",
  "local_abandonTask", "local_moveTaskToQuadrant", "local_addJournalPlanTask", "local_createHabit", "local_updateHabit", "local_updateHabitDetails",
  "local_deleteHabit", "local_recordHabit", "local_recordHabitStatus", "local_clearHabitCheckin", "local_acceptPunishments",
  "local_appendHealthEntry", "local_recordClassifiedInput", "local_update_trade", "local_record_trade", "local_trade_review_task",
  "local_register_idea_candidates", "local_ignore_idea_candidate", "local_screen_idea_candidates", "local_set_idea_status",
  "local_openRecordNote", "local_appendCalendarNote", "local_normalize_legacy_journal_layout", "local_update_learning_unit", "local_project_change"
]);

export function operationTrigger(tool: string, args: Record<string, unknown>): OperationTrigger | undefined {
  if (tool.startsWith("scheduled_") || tool.startsWith("migrate_") || automaticOperations.has(tool)) return "automatic";
  if (tool === "append_memory_note") return args.explicit === true ? "user" : "automatic";
  if (tool.startsWith("confirm_") || tool.startsWith("manual_") || legacyUserOperations.has(tool)) return "user";
}

/** Frozen recovery algorithm. A future change needs a new plan kind, because
 * pending ledger-revert-v1 journals must reconstruct exactly the same bytes. */
export function planLedgerRevertV1(document: OperationLedgerDocument, operationId: string, timestamp: string,
  toolReceipt?: { claim: OperationLedgerRecord; result: OperationResultSnapshot }): { record: OperationLedgerRecord; document: OperationLedgerDocument } {
  assertSafeOperationId(operationId);
  if (!document || typeof document !== "object" || Array.isArray(document) || document.version !== 1 || Object.hasOwn(document, "schemaVersion")
    || !Array.isArray(document.records) || document.records.some(row => !row || typeof row !== "object" || Array.isArray(row))
    || (document.revertedOperationHashes !== undefined && (!Array.isArray(document.revertedOperationHashes)
      || document.revertedOperationHashes.some(hash => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))))) throw new Error("操作历史格式无法安全读取。");
  if (document.records.filter(record => record.operationId === operationId).length > 1
    || toolReceipt && document.records.filter(record => record.operationId === toolReceipt.claim.operationId).length > 1) throw new Error("操作历史身份不唯一，已停止撤销。");
  const existing = document.records.find(record => record.operationId === operationId);
  if (!existing) throw new Error(`未找到操作记录：${operationId}`);
  if (existing.status !== "verified" || !existing.result?.undo) throw new Error(`操作不可撤销：${operationId}`);
  const own = toolReceipt && document.records.find(record => record.operationId === toolReceipt.claim.operationId);
  if (toolReceipt && (!own || own.operationId === operationId || own.toolName !== "undo_latest_operation"
    || own.status !== "executing" || own.attempts !== toolReceipt.claim.attempts
    || own.createdAt !== toolReceipt.claim.createdAt || own.updatedAt !== toolReceipt.claim.updatedAt
    || own.fingerprint !== toolReceipt.claim.fingerprint || own.source !== toolReceipt.claim.source
    || operationFingerprint(own.toolName, own.arguments) !== own.fingerprint
    || toolReceipt.result.success !== true || typeof toolReceipt.result.output !== "string"
    || !Array.isArray(toolReceipt.result.actions) || toolReceipt.result.actions.length || toolReceipt.result.undo)) {
    throw new Error("撤销工具的执行记录发生变化，已停止本次撤销。");
  }
  const record: OperationLedgerRecord = { ...existing, status: "reverted", updatedAt: timestamp, revertedAt: timestamp };
  const updates: OperationLedgerRecord[] = [record, ...(own && toolReceipt
    ? [{ ...own, status: "verified" as const, updatedAt: timestamp, finishedAt: timestamp, result: toolReceipt.result, error: undefined }] : [])];
  const next = updatedLedgerDocument(document, updates, (left, right) => left.updatedAt.localeCompare(right.updatedAt));
  return { record, document: next };
}

function updatedLedgerDocument(document: OperationLedgerDocument, updates: OperationLedgerRecord[],
  compare: (left: OperationLedgerRecord, right: OperationLedgerRecord) => number): OperationLedgerDocument {
  const ids = new Set(updates.map(record => record.operationId));
  const records = document.records.filter(item => !ids.has(item.operationId));
  records.push(...updates);
  records.sort(compare);
  return { ...document, version: 1,
    revertedOperationHashes: [...new Set([...(document.revertedOperationHashes ?? []),
      ...document.records.filter(item => item.status === "reverted").map(item => operationIdHash(item.operationId)),
      ...updates.filter(record => record.status === "reverted").map(record => operationIdHash(record.operationId))])],
    records: records.slice(-MAX_OPERATION_RECORDS) };
}

function ledgerWriteOrder({ writeOrder }: OperationLedgerRecord): number | undefined {
  return typeof writeOrder === "number" && Number.isSafeInteger(writeOrder) && writeOrder > 0 ? writeOrder : undefined;
}

function compareLedgerWriteOrder(left: OperationLedgerRecord, right: OperationLedgerRecord): number {
  const leftOrder = ledgerWriteOrder(left) ?? Infinity;
  const rightOrder = ledgerWriteOrder(right) ?? Infinity;
  return leftOrder === rightOrder ? left.updatedAt.localeCompare(right.updatedAt) : leftOrder - rightOrder;
}
function orderedLedgerRecords(document: OperationLedgerDocument): {records: OperationLedgerRecord[]; writeOrder: number} {
  const ordered = [...document.records].sort(compareLedgerWriteOrder);
  let writeOrder = Math.max(0, ...ordered.map(item => ledgerWriteOrder(item) ?? 0));
  const records = ordered.map(item => ledgerWriteOrder(item) ? item : {...item, writeOrder: ++writeOrder});
  return {records, writeOrder};
}

export function recentLedgerRecords(document: OperationLedgerDocument): OperationLedgerRecord[] {
  return [...document.records].sort(compareLedgerWriteOrder).reverse();
}

export class OperationLedger {
  readonly filePath: string;

  constructor(private readonly host: OperationLedgerHost, private readonly now: () => Date = () => new Date()) {
    this.filePath = host.path(host.settings.folders.aiReports, "Operations", "operation-ledger.json");
  }

  private archivesEnabled(): boolean { return this.host.operationLedgerHistoryPolicy?.() === "proofs-v1"; }
  private session(): string {
    const key = this.host.operationLedgerLockKey?.() ?? this.host;
    if (!archiveSessions.has(key)) archiveSessions.set(key, randomUUID());
    return archiveSessions.get(key)!;
  }
  private assertProofRecord(row: OperationLedgerRecord): void {
    assertSafeOperationId(row.operationId);
    if (typeof row.toolName !== "string" || !["executing", "verified", "failed", "reverted"].includes(row.status)
      || operationFingerprint(row.toolName, row.arguments) !== row.fingerprint || !Number.isSafeInteger(row.attempts) || row.attempts < 1)
      throw Error("原操作证据身份不一致，未继续处理。");
  }
  private async findRecord(document: OperationLedgerDocument, id: string,
    reader = createProofReader(this.filePath, path => this.host.readJson(path, null))): Promise<OperationLedgerRecord | undefined> {
    const row = document.records.find(r => r.operationId === id), index = proofIndex(document), entry = index?.entries[proofIdHash(id)];
    if (row && !row.operationProof) return row;
    if (!entry) { if (row?.operationProof) throw Error("操作归档引用缺失。"); return; }
    const original = await reader(entry, r => this.assertProofRecord(r));
    if (row && proofCanonical(proofProjection(original, proofReference(entry))) !== proofCanonical(row)) throw Error("操作摘要与原证据不同。");
    return original;
  }
  async readRecord(operationId: string): Promise<OperationLedgerRecord | undefined> {
    assertSafeOperationId(operationId); return this.findRecord(await this.readDocument(), operationId);
  }
  async canRetryUnsettledClaim(operationId: string): Promise<boolean> {
    if (!this.archivesEnabled() || !await this.host.canResumeOperationClaim?.()) return false;
    const document=await this.readDocument();if(document.revertedOperationHashes?.includes(proofIdHash(operationId)))return false;
    const row = await this.findRecord(document,operationId);
    return !row || row.status === "executing" && typeof row.claimSession === "string" && row.claimSession !== this.session();
  }
  async readFullHistory(): Promise<OperationLedgerDocument> {
    const document = await this.readDocument(), index = proofIndex(document); if (!index) return document;
    const snapshot = await this.host.operationProofSnapshot?.(this.filePath);
    const reader = createProofReader(this.filePath, snapshot ?? (path => this.host.readJson(path, null)), true), rows = new Map<string, OperationLedgerRecord>();
    for (const entry of Object.values(index.entries)) { const row = await reader(entry, r => this.assertProofRecord(r)); rows.set(row.operationId, row); }
    for (const row of document.records) {
      if (row.operationProof) { const original = rows.get(row.operationId), entry = index.entries[proofIdHash(row.operationId)]; if (!original || !entry || proofCanonical(proofProjection(original, proofReference(entry))) !== proofCanonical(row)) throw Error("操作摘要与原证据不同。"); }
      else { this.assertProofRecord(row); rows.set(row.operationId, row); }
    }
    return {...document, records: [...rows.values()]};
  }
  private async archiveRecord(document: OperationLedgerDocument, row: OperationLedgerRecord): Promise<OperationLedgerRecord> {
    if (row.status === "executing") throw Error("尚未结算的操作不能淘汰。");
    if (row.status === "reverted") document.revertedOperationHashes = [...new Set([...(document.revertedOperationHashes ?? []), proofIdHash(row.operationId)])];
    const index = document.operationProofs!;
    if (row.operationProof) { await this.findRecord(document, row.operationId); return row; }
    this.assertProofRecord(row);
    const ref = await saveOperationProof(row, this.filePath, {read: path => this.host.readJson(path, null), write: (path, value) => this.host.writeJson(path, value, {compact: true})});
    index.entries[proofIdHash(row.operationId)] = proofEntry(row, ref);
    return proofProjection(row, ref);
  }
  private archiveDocument(document: OperationLedgerDocument): OperationLedgerDocument {
    const prior = proofIndex(document);
    return {...document, records: [...document.records], operationProofs: {version: 1, entries: {...prior?.entries}, pins: {...prior?.pins}}};
  }
  private async makeRoom(document: OperationLedgerDocument, id: string): Promise<void> {
    if (document.records.some(r => r.operationId === id)) return;
    while (document.records.length >= MAX_OPERATION_RECORDS) {
      const old = [...document.records].sort(compareLedgerWriteOrder).find(r => r.status !== "executing" && !document.operationProofs!.pins[proofIdHash(r.operationId)]);
      if (!old) throw Error("操作保留窗口均在执行或等待撤销结算，未开始新写入。");
      await this.archiveRecord(document, old); document.records = document.records.filter(r => r.operationId !== old.operationId);
    }
  }
  private async prepareClaimHistory(document: OperationLedgerDocument, id: string): Promise<OperationLedgerDocument> {
    if (!this.archivesEnabled()) return document;
    const next = this.archiveDocument(document), pins = next.operationProofs!.pins;
    next.records = orderedLedgerRecords(next).records;
    for (const [key, owner] of Object.entries(pins)) if (owner !== this.session()) delete pins[key];
    const detailed = next.records.filter(r => !r.operationProof && (r.result?.undo || r.archivedRevertedUndo) && r.status !== "executing").sort(compareLedgerWriteOrder);
    const recent = new Set<string>(); let undoBytes = 0;
    for (const row of detailed.slice().reverse()) {
      const bytes = Buffer.byteLength(JSON.stringify(row.result?.undo ?? row.archivedRevertedUndo));
      if (recent.size < 32 && undoBytes + bytes <= HOT_UNDO_BYTES) { recent.add(row.operationId); undoBytes += bytes; }
    }
    for (let i = 0; i < next.records.length; i++) {
      const row = next.records[i];
      if (!recent.has(row.operationId) && !pins[proofIdHash(row.operationId)] && !row.operationProof && row.status !== "executing" && (row.result?.undo || row.archivedRevertedUndo)) next.records[i] = await this.archiveRecord(next, row);
    }
    await this.makeRoom(next, id); return next;
  }
  /** Materialize one exact original before native undo takes its WAL snapshot.
   * The frozen ledger-revert-v1/v2 algorithms still see an ordinary full row. */
  async prepareUndoHydration(operationId: string): Promise<void> {
    if (!this.archivesEnabled()) return;
    await this.withLock(async () => {
      await this.host.assertOperationClaimAllowed?.();
      const current = await this.readDocument(), row = await this.findRecord(current, operationId);
      if (!row || row.status !== "verified" || !row.result?.undo) throw Error("所选原操作不可安全撤销。");
      const document = this.archiveDocument(current); await this.makeRoom(document, operationId);
      const index = document.records.findIndex(r => r.operationId === operationId);
      if (index < 0) document.records.push(row); else document.records[index] = row;
      document.operationProofs!.pins[proofIdHash(operationId)] = this.session();
      await this.host.writeJson(this.filePath, document, {compact: true});
    });
  }
  async releaseUndoHydration(operationId: string): Promise<void> {
    if (!this.archivesEnabled()) return;
    await this.withLock(async () => {
      // Never alter the exact base of a still-pending native recovery journal.
      try { await this.host.assertOperationClaimAllowed?.(); } catch { return; }
      const current = await this.readDocument(), index = proofIndex(current), key = proofIdHash(operationId);
      if (index?.pins[key] !== this.session()) return;
      const document = this.archiveDocument(current); delete document.operationProofs!.pins[key]; await this.host.writeJson(this.filePath, document, {compact: true});
    });
  }

  async claim(input: OperationClaimInput): Promise<OperationClaim> {
    assertSafeOperationId(input.operationId);
    input = { ...input, arguments: JSON.parse(JSON.stringify(input.arguments)) as Record<string, unknown> };
    return this.withLock(async () => {
      let document = await this.readDocument();
      const fingerprint = operationFingerprint(input.toolName, input.arguments);
      if (document.revertedOperationHashes?.includes(operationIdHash(input.operationId))) {
        const timestamp = this.now().toISOString();
        return { kind: "cached", record: { ...input, fingerprint, status: "reverted", attempts: 0, createdAt: timestamp, updatedAt: timestamp,
          result: { success: false, output: "这次操作已经撤销，不会自动重新执行。", actions: [] } } };
      }
      const existing = await this.findRecord(document, input.operationId);
      if (existing && (existing.toolName !== input.toolName || stableStringify(existing.arguments) !== stableStringify(input.arguments))) {
        return { kind: "collision", record: existing };
      }
      if (existing?.status === "reverted") {
        return { kind: "cached", record: { ...existing, result: { success: false, output: "这次操作已经撤销，不会自动重新执行。", actions: [] } } };
      }
      if (existing?.status === "verified" && existing.result) {
        return { kind: "cached", record: existing };
      }
      if (existing?.status === "executing") {
        if (!this.archivesEnabled() || typeof existing.claimSession !== "string" || existing.claimSession === this.session() || !await this.host.canResumeOperationClaim?.()) return { kind: "busy", record: existing };
      }

      await this.host.assertOperationClaimAllowed?.(input);
      document = await this.prepareClaimHistory(document, input.operationId);
      const timestamp = this.now().toISOString();
      const trigger = existing?.trigger ?? input.trigger ?? operationTrigger(input.toolName, input.arguments);
      const record: OperationLedgerRecord = {
        operationId: input.operationId,
        fingerprint,
        toolName: input.toolName,
        source: input.source,
        ...(trigger ? { trigger } : {}),
        status: "executing",
        attempts: (existing?.attempts ?? 0) + 1,
        arguments: input.arguments,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
        ...(this.archivesEnabled() ? {claimSession: this.session()} : {})
      };
      return { kind: "execute", record: await this.writeRecord(document, record) };
    });
  }

  async verify(operationId: string, result: OperationResultSnapshot): Promise<OperationLedgerRecord> {
    return this.finish(operationId, "verified", result);
  }

  async fail(operationId: string, error: string, result?: OperationResultSnapshot): Promise<OperationLedgerRecord> {
    return this.finish(operationId, "failed", result, error);
  }

  /** A late failure must not replace a newer claim or an already settled result. */
  async failClaim(claim: OperationLedgerRecord, error: string, result?: OperationResultSnapshot): Promise<boolean> {
    assertSafeOperationId(claim.operationId);
    return this.withLock(async () => {
      const document = await this.readDocument();
      const current = document.records.find(record => record.operationId === claim.operationId);
      if (!current || current.status !== "executing" || current.attempts !== claim.attempts
        || current.updatedAt !== claim.updatedAt || current.createdAt !== claim.createdAt
        || current.fingerprint !== claim.fingerprint || current.source !== claim.source
        || current.toolName !== claim.toolName) return false;
      const timestamp = this.now().toISOString();
      await this.writeRecord(document, { ...current, status: "failed", updatedAt: timestamp, finishedAt: timestamp, result, error });
      return true;
    });
  }

  async latestReversible(memoryOnly = false): Promise<OperationLedgerRecord | null> {
    const document = await this.readDocument();
    const active = new Set(document.records.map(r => r.operationId)), archive = proofIndex(document);
    const candidates = [...document.records, ...Object.values(archive?.entries ?? {}).filter(r => !active.has(r.operationId)).map(r => ({...r, result: r.hasUndo ? {undo: true} : undefined}))]
      .sort((a, b) => compareLedgerWriteOrder(a as OperationLedgerRecord, b as OperationLedgerRecord)).reverse();
    for (const candidate of candidates) {
      if (candidate.status !== "verified") continue;
      const record = await this.findRecord(document, candidate.operationId);
      if (!record) continue;
      if (record.status !== "verified" || !record.result?.undo) continue;
      if (memoryOnly) {
        if (record.toolName === "append_memory_note" || record.toolName === "observe_personal_memory_candidate") return record;
        continue;
      }
      const trigger = record.trigger ?? operationTrigger(record.toolName, record.arguments);
      if (trigger === "automatic") continue;
      return trigger === "user" ? record : null;
    }
    return null;
  }

  async verifiedOperationForReceipt(operationId: string): Promise<OperationLedgerRecord | undefined> {
    const record = await this.readRecord(operationId);
    return record?.status === "verified" && record.result?.success && record.result.undo && (record.trigger ?? operationTrigger(record.toolName, record.arguments)) === "user" ? record : undefined;
  }

  async readSettledOperations(operationIds: readonly string[]): Promise<{
    reverted: Set<string>;
    verified: Map<string, { toolName: string; output: string; taskBatch?: TaskBatchReceipt }>;
  }> {
    const document = await this.readDocument();
    const hashes = new Set(document.revertedOperationHashes ?? []);
    const requested = new Set(operationIds);
    const reverted = new Set(operationIds.filter(id => hashes.has(operationIdHash(id))));
    const verified = new Map<string, { toolName: string; output: string; taskBatch?: TaskBatchReceipt }>();
    for (const operationId of requested) {
      const record = await this.findRecord(document, operationId); if (!record) continue;
      const {toolName, status, result} = record;
      if (status === "reverted") reverted.add(operationId);
      if (status === "verified" && result?.success && result.undo
        && (toolName !== "schedule_task_batch" || isTaskBatchReceipt(result.taskBatch))) {
        verified.set(operationId, { toolName, output: result.output,
          ...(isTaskBatchReceipt(result.taskBatch) ? { taskBatch: result.taskBatch } : {}) });
      }
    }
    return { reverted, verified };
  }

  async compactRevertedSnapshots(
    readRaw: () => Promise<string | null>,
    replace: (expected: string, next: OperationLedgerDocument) => Promise<void>
  ): Promise<void> {
    await this.withLock(async () => {
      const raw = await readRaw();
      if (raw === null || Buffer.byteLength(raw, "utf8") <= REVERTED_UNDO_ARCHIVE_THRESHOLD) return;
      let document: OperationLedgerDocument;
      try { document = JSON.parse(raw) as OperationLedgerDocument; }
      catch { throw Error("操作历史格式无法安全读取。"); }
      if (document?.version !== 1 || !Array.isArray(document.records) || Object.hasOwn(document, "schemaVersion")) {
        throw Error("操作历史格式无法安全读取。");
      }
      const next = compactRevertedUndo(document);
      if (next) await replace(raw, next);
    });
  }

  async revert(
    operationId: string,
    executeUndo: (descriptor: OperationUndoDescriptor, plannedLedger: OperationLedgerDocument) => Promise<void>,
    toolReceipt?: { claim: OperationLedgerRecord; result: OperationResultSnapshot }
  ): Promise<OperationLedgerRecord> {
    assertSafeOperationId(operationId);
    return this.withLock(async () => {
      const document = await this.readDocument();
      const existing = document.records.find((record) => record.operationId === operationId);
      if (!existing) throw new Error(`未找到操作记录：${operationId}`);
      if (existing.status === "reverted") {
        if (toolReceipt) throw new Error("这次操作已经撤销，请重新核对最近的记录。");
        return existing;
      }
      if (existing.status !== "verified" || !existing.result?.undo) {
        throw new Error(`操作不可撤销：${operationId}`);
      }
      const timestamp = this.now().toISOString();
      const plan = planLedgerRevertV1(document, operationId, timestamp, toolReceipt);
      // Both audit transitions are one native JSON write. A crash cannot leave
      // a reverted original paired with an unfinished new undo tool receipt.
      await executeUndo(existing.result.undo, plan.document);
      await this.host.writeJson(this.filePath, plan.document, { compact: true });
      return plan.record;
    });
  }

  private async finish(
    operationId: string,
    status: Extract<OperationStatus, "verified" | "failed">,
    result?: OperationResultSnapshot,
    error?: string
  ): Promise<OperationLedgerRecord> {
    assertSafeOperationId(operationId);
    return this.withLock(async () => {
      const document = await this.readDocument();
      const existing = document.records.find((record) => record.operationId === operationId);
      if (!existing) {
        throw new Error(`未找到操作记录：${operationId}`);
      }
      const timestamp = this.now().toISOString();
      const record: OperationLedgerRecord = {
        ...existing,
        status,
        updatedAt: timestamp,
        finishedAt: timestamp,
        result,
        error
      };
      return this.writeRecord(document, record);
    });
  }

  private async readDocument(): Promise<OperationLedgerDocument> {
    const document = await this.host.readJson<OperationLedgerDocument>(this.filePath, {
      version: 1,
      records: []
    });
    if (document.operationProofs !== undefined && !this.archivesEnabled()) throw Error("该操作历史需要启用对应的证据归档读取器，未覆盖原记录。");
    if (this.archivesEnabled()) proofIndex(document);
    return {
      ...document,
      version: 1,
      records: Array.isArray(document.records) ? document.records : []
    };
  }

  private async writeRecord(document: OperationLedgerDocument, record: OperationLedgerRecord): Promise<OperationLedgerRecord> {
    const {records, writeOrder} = orderedLedgerRecords(document);
    // Give existing history a sequence on the first write. If an older build
    // wrote after a rollback, its new entries are the only unnumbered ones.
    const next = { ...record, writeOrder: writeOrder + 1 };
    if (!Number.isSafeInteger(next.writeOrder)) throw new Error("操作历史顺序超出范围，未继续写入。");
    await this.host.writeJson(this.filePath, updatedLedgerDocument({ ...document, records }, [next], compareLedgerWriteOrder), { compact: true });
    return next;
  }

  private async withLock<T>(operation: () => Promise<T>): Promise<T> {
    const key = this.host.operationLedgerLockKey?.() ?? this.host;
    const previous = storeLocks.get(key) ?? Promise.resolve();
    let release = (): void => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = previous.then(() => current);
    storeLocks.set(key, queued);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (storeLocks.get(key) === queued) {
        storeLocks.delete(key);
      }
    }
  }
}

/** Independent backups decode the same original records without creating a
 * Store, trusting display metadata, or requiring the source machine. */
export function verifyLedgerProofHistory(document: OperationLedgerDocument, ledgerPath: string, read: (path: string) => unknown, paths?: readonly string[]): OperationLedgerDocument {
  return verifyOperationProofHistory(document, ledgerPath, read, row => {
    assertSafeOperationId(row.operationId);
    if (operationFingerprint(row.toolName, row.arguments) !== row.fingerprint) throw Error("原操作归档指纹不同。");
  },paths);
}

function operationIdHash(operationId: string): string { return createHash("sha256").update(operationId, "utf8").digest("hex"); }

function compactRevertedUndo(document: OperationLedgerDocument): OperationLedgerDocument | undefined {
  // Existing WAL replay must continue to apply its frozen transition to its
  // exact saved base. Compact only outside ledger-revert-v1 planning.
  const records = document.records.map(archiveRevertedUndo);
  if (records.some((record, index) => record !== document.records[index])) return { ...document, records };
}

function archiveRevertedUndo(record: OperationLedgerRecord): OperationLedgerRecord {
  if (record?.status !== "reverted" || !record.result?.undo || record.archivedRevertedUndo !== undefined) return record;
  const raw = Buffer.from(JSON.stringify(record.result.undo), "utf8");
  const archived = { encoding: "gzip-base64-v1" as const, utf8Bytes: raw.length,
    sha256: createHash("sha256").update(raw).digest("hex"), data: gzipSync(raw).toString("base64") };
  if (Buffer.byteLength(JSON.stringify(archived), "utf8") >= raw.length) return record;
  const { undo: _undo, ...result } = record.result;
  return { ...record, result, archivedRevertedUndo: archived };
}

export function operationFingerprint(toolName: string, args: Record<string, unknown>): string {
  return createHash("sha256").update(`${toolName}:${stableStringify(args)}`, "utf8").digest("hex");
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}
