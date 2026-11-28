import {createHash} from "node:crypto";
import {gzipSync, gunzipSync} from "node:zlib";
import type {OperationLedgerDocument, OperationLedgerRecord} from "./operationLedger";

export const OPERATION_PROOFS_API_VERSION = 1;
export interface OperationProofRef { root: string; sha256: string; bytes: number }
export interface OperationProofEntry extends OperationProofRef {
  operationId: string; status: OperationLedgerRecord["status"]; writeOrder: number;
  updatedAt: string; hasUndo: boolean; trigger: string | null;
}
export interface OperationProofIndex {
  version: 1; entries: Record<string, OperationProofEntry>; pins: Record<string, string>;
}
export const proofReference = (ref: OperationProofRef): OperationProofRef => ({root: ref.root, sha256: ref.sha256, bytes: ref.bytes});
interface ProofIo { read(path: string): Promise<unknown>; write(path: string, value: unknown): Promise<void> }
type Child = { hash: string; bytes: number };
type ProofNode = {kind: "bytes-v1"; bytes: number; sha256: string; data: string}
  | {kind: "chunks-v1"; bytes: number; children: Child[]};
const LIMIT = 32_000_000, hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const hex = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function check(value: unknown, message = "操作证据归档无法核验，原记录已保留。"): asserts value { if (!value) throw Error(message); }
export const proofIdHash = (id: string) => hash(id);
export function proofCanonical(value: unknown): string {
  const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : object(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, x]) => [k, stable(x)])) : v;
  return JSON.stringify(stable(value));
}
export const proofPath = (ledgerPath: string, id: string) => {
  check(hex(id)); return ledgerPath.slice(0, ledgerPath.lastIndexOf("/")) + "/Proofs/v1/" + id.slice(0, 2) + "/" + id + ".json";
};
export function proofIndex(document: OperationLedgerDocument): OperationProofIndex | undefined {
  const index = document.operationProofs;
  if (index === undefined) return;
  check(object(index) && Object.keys(index).every(k => ["version", "entries", "pins"].includes(k)) && index.version === 1 && object(index.entries) && object(index.pins));
  check(Object.keys(index.entries).length <= 200000);
  for (const [key, raw] of Object.entries(index.entries)) {
    check(hex(key) && object(raw) && Object.keys(raw).every(k => ["root", "sha256", "bytes", "operationId", "status", "writeOrder", "updatedAt", "hasUndo", "trigger"].includes(k)));
    check(typeof raw.operationId === "string" && proofIdHash(raw.operationId) === key && hex(raw.root) && hex(raw.sha256) && Number.isSafeInteger(raw.bytes) && Number(raw.bytes) > 0 && Number(raw.bytes) <= LIMIT
      && ["verified", "failed", "reverted"].includes(String(raw.status)) && Number.isSafeInteger(raw.writeOrder) && Number(raw.writeOrder) >= 0 && typeof raw.updatedAt === "string" && typeof raw.hasUndo === "boolean" && ["user", "automatic", null].includes(raw.trigger as null));
  }
  for (const [id, session] of Object.entries(index.pins)) check(hex(id) && typeof session === "string" && /^[a-f0-9-]{36}$/u.test(session));
  return index as unknown as OperationProofIndex;
}
export function proofEntry(record: OperationLedgerRecord, ref: OperationProofRef): OperationProofEntry {
  return {...ref, operationId: record.operationId, status: record.status, writeOrder: record.writeOrder ?? 0, updatedAt: record.updatedAt,
    hasUndo: !!record.result?.undo || !!record.archivedRevertedUndo, trigger: record.trigger ?? null};
}
export function proofProjection(record: OperationLedgerRecord, ref: OperationProofRef): OperationLedgerRecord {
  const {archivedRevertedUndo: _, operationProof: _old, ...row} = record;
  if (row.result) { const {undo: _undo, ...result} = row.result; row.result = result; }
  return {...row, operationProof: {...ref}};
}
const gear = Array.from({length: 256}, (_, i) => { let n = (0x9e3779b9 ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0; n ^= n << 13; n ^= n >>> 17; n ^= n << 5; return n >>> 0; });
/** Content boundaries resynchronize after an edit. Full original records stay
 * reconstructible without retaining a whole database snapshot per operation. */
function split(bytes: Buffer): Buffer[] {
  const result: Buffer[] = []; let start = 0, rolling = 0;
  for (let i = 0; i < bytes.length; i++) {
    rolling = ((rolling << 1) + gear[bytes[i]]) >>> 0;
    if (i - start + 1 >= 512 && ((rolling & 2047) === 0 || i - start + 1 >= 8192)) { result.push(bytes.subarray(start, i + 1)); start = i + 1; rolling = 0; }
  }
  if (start < bytes.length) result.push(bytes.subarray(start)); return result;
}
export async function saveOperationProof(record: OperationLedgerRecord, ledgerPath: string, io: ProofIo): Promise<OperationProofRef> {
  check(["verified", "failed", "reverted"].includes(record.status) && !record.operationProof);
  // Preserve original property order as well as values. Protocol command
  // receipts bind the original JSON.stringify bytes, not a reordered object.
  const bytes = Buffer.from(JSON.stringify(record), "utf8"); check(bytes.length > 0 && bytes.length <= LIMIT);
  const save = async (node: ProofNode): Promise<Child> => {
    const id = hash(proofCanonical(node)), path = proofPath(ledgerPath, id), prior = await io.read(path);
    if (prior === null || prior === undefined) { await io.write(path, node); check(proofCanonical(await io.read(path)) === proofCanonical(node)); }
    else check(hash(proofCanonical(prior)) === id);
    return {hash: id, bytes: node.bytes};
  };
  let level: Child[] = [];
  for (const part of split(bytes)) level.push(await save({kind: "bytes-v1", bytes: part.length, sha256: hash(part), data: gzipSync(part).toString("base64")}));
  while (level.length > 1) {
    const next: Child[] = []; let children: Child[] = [];
    const publish = async () => { next.push(await save({kind: "chunks-v1", bytes: children.reduce((n, row) => n + row.bytes, 0), children})); children = []; };
    for (const child of level) { children.push(child); if (children.length >= 8 && ((parseInt(child.hash.slice(0, 2), 16) & 15) === 0 || children.length >= 32)) await publish(); }
    if (children.length) await publish(); level = next;
  }
  return {root: level[0].hash, bytes: bytes.length, sha256: hash(bytes)};
}
function nodeFrom(raw: unknown, id: string): ProofNode {
  check(object(raw) && hash(proofCanonical(raw)) === id && Number.isSafeInteger(raw.bytes) && Number(raw.bytes) > 0 && Number(raw.bytes) <= LIMIT);
  if (raw.kind === "bytes-v1") check(Object.keys(raw).every(k => ["kind", "bytes", "sha256", "data"].includes(k)) && Number(raw.bytes) <= 8192 && hex(raw.sha256) && typeof raw.data === "string" && raw.data.length <= 20000);
  else check(raw.kind === "chunks-v1" && Object.keys(raw).every(k => ["kind", "bytes", "children"].includes(k)) && Array.isArray(raw.children) && raw.children.length > 0 && raw.children.length <= 32 && raw.children.every(c => object(c) && Object.keys(c).every(k => ["hash", "bytes"].includes(k)) && hex(c.hash) && Number.isSafeInteger(c.bytes) && Number(c.bytes) > 0 && Number(c.bytes) <= LIMIT));
  return raw as unknown as ProofNode;
}
function leaf(node: Extract<ProofNode, {kind: "bytes-v1"}>): Buffer {
  const compressed = Buffer.from(node.data, "base64"); check(compressed.toString("base64") === node.data);
  const bytes = gunzipSync(compressed, {maxOutputLength: node.bytes}); check(bytes.length === node.bytes && hash(bytes) === node.sha256); return bytes;
}
function deepFreeze(value: unknown): void {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { for (const item of Object.values(value)) deepFreeze(item); Object.freeze(value); }
}
const checkedNodes = new WeakMap<object, {id: string; node: ProofNode; bytes?: Buffer; parts?: Buffer[]}>();
const checkedRecords = new WeakMap<Buffer, {entry: string; row: OperationLedgerRecord}>();
function decoded(bytes: Buffer, entry: OperationProofEntry, assertRecord: (row: OperationLedgerRecord) => void, immutable = false): OperationLedgerRecord {
  const key = proofCanonical(entry), cached = immutable && checkedRecords.get(bytes);
  if (cached && cached.entry === key) { assertRecord(cached.row); return cached.row; }
  check(bytes.length === entry.bytes && hash(bytes) === entry.sha256); const row = JSON.parse(bytes.toString("utf8")) as OperationLedgerRecord;
  check(proofCanonical(proofEntry(row, entry)) === key && !row.operationProof); assertRecord(row);
  if (immutable) { deepFreeze(row); checkedRecords.set(bytes, {entry: key, row}); } return row;
}
export function createProofReader(ledgerPath: string, read: (path: string) => Promise<unknown>, immutable = false) {
  const cache = new Map<string, Promise<Buffer>>();
  const walk = (id: string, depth = 0): Promise<Buffer> => {
    check(hex(id) && depth <= 16 && cache.size < 100000);
    if (cache.has(id)) return cache.get(id)!;
    const result = (async () => {
      const raw = await read(proofPath(ledgerPath, id)); check(object(raw));
      let checked = checkedNodes.get(raw);
      if (!checked || checked.id !== id) { const node = nodeFrom(raw, id); deepFreeze(node); checked = {id, node}; checkedNodes.set(raw, checked); }
      const node = checked.node;
      if (node.kind === "bytes-v1") { checked.bytes ??= leaf(node); return checked.bytes; }
      // Even a cached parent traverses every child from the current checked
      // file snapshot. A changed/missing descendant cannot hide behind it.
      const parts = await Promise.all(node.children.map(child => walk(child.hash, depth + 1).then(b => { check(b.length === child.bytes); return b; })));
      if (!checked.parts || parts.some((b, i) => b !== checked!.parts![i])) { checked.bytes = Buffer.concat(parts); checked.parts = parts; }
      check(checked.bytes?.length === node.bytes); return checked.bytes!;
    })(); cache.set(id, result); return result;
  };
  return async (entry: OperationProofEntry, assertRecord: (row: OperationLedgerRecord) => void) => decoded(await walk(entry.root), entry, assertRecord, immutable);
}
export function verifyOperationProofHistory(document: OperationLedgerDocument, ledgerPath: string, read: (path: string) => unknown, assertRecord: (row: OperationLedgerRecord) => void, paths?: readonly string[]): OperationLedgerDocument {
  const index = proofIndex(document);
  const cache = new Map<string, Buffer>(), visiting = new Set<string>();
  const walk = (id: string, depth = 0): Buffer => {
    check(hex(id) && depth <= 16 && cache.size < 100000 && !visiting.has(id)); if (cache.has(id)) return cache.get(id)!;
    visiting.add(id); const node = nodeFrom(read(proofPath(ledgerPath, id)), id), bytes = node.kind === "bytes-v1" ? leaf(node) : Buffer.concat(node.children.map(child => { const b = walk(child.hash, depth + 1); check(b.length === child.bytes); return b; }));
    visiting.delete(id); check(bytes.length === node.bytes); cache.set(id, bytes); return bytes;
  };
  const prefix = ledgerPath.slice(0, ledgerPath.lastIndexOf("/")) + "/Proofs/v1/";
  for (const path of paths ?? []) if (path.startsWith(prefix)) {
    const match = /^([a-f0-9]{2})\/([a-f0-9]{64})\.json$/u.exec(path.slice(prefix.length));
    check(match && match[1] === match[2].slice(0, 2)); walk(match[2]);
  }
  if (!index) return document;
  const rows = new Map<string, OperationLedgerRecord>(); for (const entry of Object.values(index.entries)) { const row = decoded(walk(entry.root), entry, assertRecord); rows.set(row.operationId, row); }
  for (const row of document.records) {
    if (row.operationProof) { const prior = rows.get(row.operationId), entry = index.entries[proofIdHash(row.operationId)]; check(prior && entry && proofCanonical(proofProjection(prior, proofReference(entry))) === proofCanonical(row)); }
    else { assertRecord(row); rows.set(row.operationId, row); }
  }
  return {...document, records: [...rows.values()]};
}
