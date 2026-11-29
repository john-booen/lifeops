var __nativeImportMetaUrl = require("node:url").pathToFileURL(__filename).href;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// prototypes/shared-lifeops/notes.mjs
function check2(value, message, status) {
  if (!value) throw new NoteError(message, status);
}
function canonicalNotePath(value) {
  check2(typeof value === "string" && value.length <= 240, "\u7B14\u8BB0\u8DEF\u5F84\u65E0\u6548");
  const path = value.normalize("NFC"), parts = path.split("/");
  check2(parts.length <= 8 && parts.every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !/[\\:\u0000-\u001f]/u.test(part)) && /\.md$/iu.test(path), "\u53EA\u540C\u6B65\u5171\u4EAB\u7B14\u8BB0\u76EE\u5F55\u5185\u7684Markdown\u7B14\u8BB0");
  return path;
}
var import_node_crypto2, NoteError, noteDigest, noteStableId, notePaths;
var init_notes = __esm({
  "prototypes/shared-lifeops/notes.mjs"() {
    import_node_crypto2 = require("node:crypto");
    NoteError = class extends Error {
      constructor(message, status = 400) {
        super(message);
        this.status = status;
      }
    };
    noteDigest = (content) => (0, import_node_crypto2.createHash)("sha256").update(content).digest("hex");
    noteStableId = (note) => {
      check2(typeof note?.id === "string" && /^note-[a-zA-Z0-9-]{1,100}$/u.test(note.id), "\u7B14\u8BB0\u7A33\u5B9A\u7F16\u53F7\u65E0\u6548");
      return note.id;
    };
    notePaths = (note) => {
      check2(Array.isArray(note.pathHistory) && note.pathHistory.length > 0, "\u7B14\u8BB0\u540D\u79F0\u5386\u53F2\u65E0\u6548");
      return note.pathHistory;
    };
  }
});

// prototypes/shared-lifeops/recovery-proof.mjs
function verifyServiceRecovery(source2, target) {
  check3(typeof source2?.serviceSpace === "string" && validServiceCheckpoint(source2.serviceHistory) && source2.serviceHistory.revision === source2.lastRevision, "\u672C\u673A\u7F3A\u5C11\u5B8C\u6574\u5386\u53F2\u4F9D\u636E\uFF0C\u8BF7\u5148\u4ECE\u539F\u670D\u52A1\u540C\u6B65\u6216\u6062\u590D\u5E26\u8EAB\u4EFD\u5386\u53F2\u7684\u8F83\u65B0\u5907\u4EFD");
  check3(target?.fixtureOnly === true && target.serviceSpace === source2.serviceSpace, "\u76EE\u6807\u670D\u52A1\u4E0D\u662F\u672C\u673A\u539F\u6765\u7684\u8D44\u6599\u7A7A\u95F4\uFF0C\u539F\u7A3F\u4E0E\u5F85\u53D1\u4FDD\u7559");
  check3(typeof target.serviceRealm === "string" && /^[a-f0-9-]{36}$/u.test(target.serviceRealm), "\u76EE\u6807\u670D\u52A1\u6CA1\u6709\u6709\u6548\u7684\u8BBE\u5907\u63A5\u5165\u8303\u56F4");
  check3(validServiceCheckpoint(target.serviceHistory) && target.serviceHistory.revision === target.revision && target.revision >= source2.lastRevision, "\u76EE\u6807\u5907\u4EFD\u65E9\u4E8E\u672C\u673A\u5DF2\u7ECF\u786E\u8BA4\u7684\u5386\u53F2\uFF0C\u672A\u63A5\u7EED");
  check3(validServiceCheckpoint(target.historyAt) && target.historyAt.revision === source2.serviceHistory.revision && target.historyAt.head === source2.serviceHistory.head, "\u76EE\u6807\u670D\u52A1\u7684\u5DF2\u786E\u8BA4\u5386\u53F2\u51FA\u73B0\u5206\u53C9\uFF0C\u672A\u8986\u76D6\u672C\u673A\u539F\u7A3F\u6216\u6539\u5199\u539F\u8BF7\u6C42");
  check3(target.notes?.fixtureOnly === true && target.notes.revision === target.revision, "\u76EE\u6807\u670D\u52A1\u7684\u7B14\u8BB0\u7248\u672C\u4E0E\u5386\u53F2\u6838\u5BF9\u4E0D\u4E00\u81F4");
  return target;
}
var check3, validServiceCheckpoint;
var init_recovery_proof = __esm({
  "prototypes/shared-lifeops/recovery-proof.mjs"() {
    check3 = (value, message) => {
      if (!value) throw Object.assign(Error(message), { code: "SERVICE_RECOVERY_REFUSED" });
    };
    validServiceCheckpoint = (value) => value && Number.isSafeInteger(value.revision) && value.revision >= 0 && typeof value.head === "string" && /^[a-f0-9]{64}$/u.test(value.head);
  }
});

// prototypes/shared-lifeops/file-backup.mjs
var file_backup_exports = {};
__export(file_backup_exports, {
  captureWorkingBackup: () => captureWorkingBackup,
  readWorkingBackupFile: () => readWorkingBackupFile,
  readWorkingFiles: () => readWorkingFiles,
  restoreWorkingBackup: () => restoreWorkingBackup,
  verifyWorkingBackup: () => verifyWorkingBackup,
  writeWorkingBackup: () => writeWorkingBackup
});
function check4(value, message) {
  if (!value) throw Error(message);
}
function portablePath(path) {
  check4(typeof path === "string" && prefixes.some((prefix) => path.startsWith(prefix + "/")), "\u5907\u4EFD\u8DEF\u5F84\u4E0D\u5728\u5171\u4EAB\u5DE5\u4F5C\u526F\u672C\u8303\u56F4");
  const slash = path.indexOf("/");
  check4(path.slice(slash + 1) === canonicalNotePath(path.slice(slash + 1)), "\u5907\u4EFD\u6587\u4EF6\u8DEF\u5F84\u65E0\u6548");
  return path;
}
function secrets(value, depth = 0) {
  check4(depth <= 30, "\u5907\u4EFD\u5143\u6570\u636E\u5C42\u7EA7\u8FC7\u6DF1");
  if (!value || typeof value !== "object") return;
  for (const [key, row] of Object.entries(value)) {
    check4(!["deviceToken", "credentialHash", "codeHash", "nonceHash", "Authorization", "authorization", "cookie", "Cookie"].includes(key), "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u4E0D\u80FD\u5305\u542B\u8BBE\u5907\u51ED\u8BC1");
    secrets(row, depth + 1);
  }
}
function portableState(input, vault) {
  const state = structuredClone(input);
  validateFileClientState(state, state.client);
  check4(["mac-a", "mac-b"].includes(state.client), "\u5DE5\u4F5C\u526F\u672C\u5165\u53E3\u65E0\u6548");
  check4(Array.isArray(state.resolutions ?? []), "\u672C\u673A\u526F\u672C\u6062\u590D\u6E05\u5355\u65E0\u6548");
  for (const row of state.resolutions ?? []) if (row.localBackup) {
    check4(!(0, import_node_path2.isAbsolute)(row.localBackup) || vault, "\u53EF\u79FB\u690D\u5907\u4EFD\u4E0D\u80FD\u4FDD\u7559\u539F\u673A\u5668\u7EDD\u5BF9\u8DEF\u5F84");
    const path = (0, import_node_path2.isAbsolute)(row.localBackup) ? (0, import_node_path2.relative)(vault, row.localBackup) : row.localBackup;
    row.localBackup = portablePath(path);
  }
  check4(Object.keys(state).every((key) => ["fixtureOnly", "client", "base", "pending", "receipts", "blocked", "issues", "waiting", "lastRevision", "localEvents", "blockedLifecycle", "lifecycleReviews", "recoveries", "retired", "serviceRealm", "resolutions", "restoreReview", "serviceSpace", "serviceHistory", "serviceRecoveryReviews", "connectionReview"].includes(key)), "\u5DE5\u4F5C\u526F\u672C\u5143\u6570\u636E\u6709\u4E0D\u652F\u6301\u7684\u5B57\u6BB5");
  secrets(state);
  return state;
}
async function regular(path) {
  const stat = await (0, import_promises2.lstat)(path);
  check4(stat.isFile() && !stat.isSymbolicLink() && await (0, import_promises2.realpath)(path) === path, "\u5907\u4EFD\u8D44\u6599\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5\u6216\u7279\u6B8A\u6587\u4EF6");
  return (0, import_promises2.readFile)(path);
}
async function readWorkingFiles(vault) {
  vault = (0, import_node_path2.resolve)(vault);
  check4(await (0, import_promises2.realpath)(vault) === vault && (await regular((0, import_node_path2.join)(vault, "FICTIONAL_LAB_ONLY"))).toString("utf8") === LAB, "\u53EA\u5141\u8BB8\u660E\u786E\u6807\u8BB0\u7684\u72EC\u7ACB\u865A\u6784\u5E93");
  const files = [];
  let size = 0;
  async function visit(folder, prefix) {
    check4(await (0, import_promises2.realpath)(folder) === folder, "\u5907\u4EFD\u76EE\u5F55\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
    for (const item of await (0, import_promises2.readdir)(folder, { withFileTypes: true })) {
      check4(!item.isSymbolicLink(), "\u5DE5\u4F5C\u526F\u672C\u4E2D\u6709\u7B26\u53F7\u94FE\u63A5\uFF0C\u672A\u8BFB\u53D6\u5176\u76EE\u6807");
      const path = prefix + "/" + item.name, full = (0, import_node_path2.join)(folder, item.name);
      if (item.isDirectory()) await visit(full, path);
      else if (item.isFile() && /\.md$/iu.test(item.name)) {
        portablePath(path);
        const bytes = await regular(full);
        size += bytes.length;
        check4(size <= LIMIT && files.length < 1e4, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u8D85\u8FC7\u9996\u724832MB\u6216\u6587\u4EF6\u6570\u9650\u5236\uFF0C\u539F\u6587\u4EF6\u4FDD\u7559");
        files.push({ path, sha256: sha(bytes), bytesBase64: bytes.toString("base64") });
      } else check4(item.isFile(), "\u5DE5\u4F5C\u526F\u672C\u4E2D\u6709\u7279\u6B8A\u6587\u4EF6\uFF0C\u672A\u8BFB\u53D6");
    }
  }
  for (const prefix of prefixes) {
    const folder = (0, import_node_path2.join)(vault, prefix);
    let stat;
    try {
      stat = await (0, import_promises2.lstat)(folder);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (stat) {
      check4(stat.isDirectory() && !stat.isSymbolicLink(), "\u5DE5\u4F5C\u526F\u672C\u76EE\u5F55\u65E0\u6548");
      await visit(folder, prefix);
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path, "en"));
}
function validatePayload(payload) {
  check4(record(payload) && payload.fixtureOnly === true && ["mac-a", "mac-b"].includes(payload.client) && record(payload.state) && payload.state.client === payload.client && Array.isArray(payload.files) && payload.files.length <= 1e4, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u6B63\u6587\u65E0\u6548");
  check4(Object.keys(payload).every((key) => ["fixtureOnly", "client", "state", "files", "hasConnectionReview"].includes(key)), "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u542B\u672A\u77E5\u5B57\u6BB5");
  check4(typeof payload.hasConnectionReview === "boolean" && payload.hasConnectionReview === (payload.state.connectionReview !== void 0), "\u5907\u4EFD\u8FDE\u63A5\u6838\u5BF9\u72B6\u6001\u7F3A\u5931\u6216\u4E0D\u4E00\u81F4");
  const state = portableState(payload.state, null), paths = /* @__PURE__ */ new Set();
  let size = 0;
  for (const row of payload.files) {
    check4(record(row) && Object.keys(row).every((key2) => ["path", "sha256", "bytesBase64"].includes(key2)), "\u5DE5\u4F5C\u526F\u672C\u6587\u4EF6\u8BB0\u5F55\u65E0\u6548");
    const path = portablePath(row.path), key = path.toLowerCase();
    check4(!paths.has(key), "\u5907\u4EFD\u6587\u4EF6\u540D\u79F0\u5927\u5C0F\u5199\u51B2\u7A81");
    paths.add(key);
    check4(typeof row.bytesBase64 === "string" && typeof row.sha256 === "string" && /^[a-f0-9]{64}$/u.test(row.sha256), "\u5907\u4EFD\u6587\u4EF6\u6821\u9A8C\u7F3A\u5931");
    const bytes = Buffer.from(row.bytesBase64, "base64");
    check4(bytes.toString("base64") === row.bytesBase64 && sha(bytes) === row.sha256, "\u5907\u4EFD\u539F\u6587\u4EF6\u6821\u9A8C\u5931\u8D25");
    size += bytes.length;
    check4(size <= LIMIT, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u8D85\u8FC7\u9996\u724832MB\u9650\u5236");
  }
  for (const path of paths) {
    const parts = path.split("/");
    parts.pop();
    while (parts.length) {
      check4(!paths.has(parts.join("/")), "\u5907\u4EFD\u6587\u4EF6\u4E0E\u76EE\u5F55\u51B2\u7A81");
      parts.pop();
    }
  }
  for (const row of state.resolutions ?? []) if (row.localBackup) check4(!(0, import_node_path2.isAbsolute)(row.localBackup) && payload.files.some((file) => file.path === row.localBackup), "\u5907\u4EFD\u7F3A\u5C11\u5DF2\u8BB0\u5F55\u7684\u672C\u673A\u51B2\u7A81\u526F\u672C");
  for (const row of state.recoveries) if (row.status === "saved") check4(payload.files.some((file) => file.path === row.archive), "\u5907\u4EFD\u7F3A\u5C11\u5DF2\u4FDD\u5B58\u7684\u6062\u590D\u539F\u6587");
  return payload;
}
async function captureWorkingBackup(vault, state) {
  const first = await readWorkingFiles(vault), second = await readWorkingFiles(vault);
  check4(JSON.stringify(first) === JSON.stringify(second), "\u5907\u4EFD\u671F\u95F4\u6587\u4EF6\u6709\u53D8\u5316\uFF0C\u539F\u7A3F\u4FDD\u7559\uFF0C\u8BF7\u4FDD\u5B58\u5B8C\u6210\u540E\u91CD\u8BD5");
  const payload = validatePayload({ fixtureOnly: true, client: state.client, state: portableState(state, vault), files: first, hasConnectionReview: state.connectionReview !== void 0 }), bodyJson = JSON.stringify(payload);
  check4(Buffer.byteLength(bodyJson) <= 64 * 1024 * 1024, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u6B63\u6587\u8FC7\u5927");
  return { format: FORMAT, fixtureOnly: true, bodyJson, sha256: sha(bodyJson) };
}
function verifyWorkingBackup(backup) {
  check4(record(backup) && Object.keys(backup).every((key) => ["format", "fixtureOnly", "bodyJson", "sha256"].includes(key)) && backup.format === FORMAT && backup.fixtureOnly === true && typeof backup.bodyJson === "string", "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u683C\u5F0F\u4E0D\u652F\u6301");
  check4(Buffer.byteLength(backup.bodyJson) <= 64 * 1024 * 1024 && sha(backup.bodyJson) === backup.sha256, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u6B63\u6587\u6821\u9A8C\u5931\u8D25");
  let payload;
  try {
    payload = JSON.parse(backup.bodyJson);
  } catch {
    throw Error("\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u6B63\u6587\u65E0\u6CD5\u8BFB\u53D6");
  }
  return validatePayload(payload);
}
async function readWorkingBackupFile(path) {
  path = (0, import_node_path2.resolve)(path);
  const stat = await (0, import_promises2.lstat)(path);
  check4(stat.size <= 128 * 1024 * 1024, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u6587\u4EF6\u8FC7\u5927");
  const bytes = await regular(path);
  let backup;
  try {
    backup = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw Error("\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u6587\u4EF6\u65E0\u6CD5\u8BFB\u53D6");
  }
  verifyWorkingBackup(backup);
  return backup;
}
async function durable(path, body) {
  const handle = await (0, import_promises2.open)(path, "wx", 384);
  try {
    await handle.writeFile(body);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function syncDir2(path) {
  const handle = await (0, import_promises2.open)(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function syncTree(path) {
  for (const item of await (0, import_promises2.readdir)(path, { withFileTypes: true })) {
    const full = (0, import_node_path2.join)(path, item.name);
    check4(!item.isSymbolicLink(), "\u6062\u590D\u51C6\u5907\u4E2D\u6709\u7B26\u53F7\u94FE\u63A5");
    if (item.isDirectory()) await syncTree(full);
    else {
      check4(item.isFile(), "\u6062\u590D\u51C6\u5907\u4E2D\u6709\u7279\u6B8A\u6587\u4EF6");
      const file = await (0, import_promises2.open)(full, "r");
      try {
        await file.sync();
      } finally {
        await file.close();
      }
    }
  }
  await syncDir2(path);
}
async function destination(path) {
  path = (0, import_node_path2.resolve)(path);
  check4(await (0, import_promises2.realpath)((0, import_node_path2.dirname)(path)) === (0, import_node_path2.dirname)(path), "\u76EE\u6807\u7236\u76EE\u5F55\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
  return path;
}
async function writeWorkingBackup(path, backup) {
  const payload = verifyWorkingBackup(backup);
  path = await destination(path);
  const temporary = (0, import_node_path2.join)((0, import_node_path2.dirname)(path), ".lifeops-working-backup-" + (0, import_node_crypto3.randomUUID)());
  try {
    await durable(temporary, JSON.stringify(backup) + "\n");
    await (0, import_promises2.link)(temporary, path);
    await syncDir2((0, import_node_path2.dirname)(path));
  } finally {
    await (0, import_promises2.unlink)(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  const saved = await readWorkingBackupFile(path);
  check4(saved.sha256 === backup.sha256, "\u5DE5\u4F5C\u526F\u672C\u5907\u4EFD\u843D\u76D8\u8BFB\u56DE\u4E0D\u4E00\u81F4");
  return { fixtureOnly: true, path, sha256: backup.sha256, files: payload.files.length, pending: payload.state.pending.length, localEvents: payload.state.localEvents.length, verified: true };
}
async function restoreWorkingBackup(path, backup, { prepare } = {}) {
  const payload = verifyWorkingBackup(backup);
  path = await destination(path);
  let target;
  try {
    target = await (0, import_promises2.lstat)(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  check4(!target || target.isDirectory() && !target.isSymbolicLink() && (await (0, import_promises2.readdir)(path)).length === 0, "\u6062\u590D\u53EA\u5141\u8BB8\u4E0D\u5B58\u5728\u6216\u7A7A\u7684\u72EC\u7ACB\u76EE\u5F55");
  const stage = (0, import_node_path2.join)((0, import_node_path2.dirname)(path), ".lifeops-working-restore-" + (0, import_node_crypto3.randomUUID)());
  await (0, import_promises2.mkdir)(stage, { mode: 448 });
  let published = false;
  try {
    if (prepare) await prepare(stage, payload.client);
    else await durable((0, import_node_path2.join)(stage, "FICTIONAL_LAB_ONLY"), LAB);
    check4((await regular((0, import_node_path2.join)(stage, "FICTIONAL_LAB_ONLY"))).toString("utf8") === LAB, "\u6062\u590D\u51C6\u5907\u6CA1\u6709\u5168\u865A\u6784\u5E93\u6807\u8BB0");
    for (const file of payload.files) {
      const full = (0, import_node_path2.join)(stage, file.path);
      await (0, import_promises2.mkdir)((0, import_node_path2.dirname)(full), { recursive: true, mode: 448 });
      await durable(full, Buffer.from(file.bytesBase64, "base64"));
    }
    const state = structuredClone(payload.state);
    for (const row of state.resolutions ?? []) if (row.localBackup) row.localBackup = (0, import_node_path2.join)(path, row.localBackup);
    state.restoreReview = { status: "pending", backupSha256: backup.sha256, restoredAt: (/* @__PURE__ */ new Date()).toISOString() };
    const metadata = (0, import_node_path2.join)(stage, META);
    await (0, import_promises2.mkdir)(metadata, { recursive: true, mode: 448 });
    await durable((0, import_node_path2.join)(metadata, "FICTIONAL_ONLY"), OUTBOX);
    await durable((0, import_node_path2.join)(metadata, "State.json"), JSON.stringify(state, null, 2) + "\n");
    const checkClient = await FictionalNotesFileClient.open({ vault: stage, client: payload.client, transport: { snapshot() {
      throw Error("\u6062\u590D\u6838\u5BF9\u4E0D\u8054\u7F51");
    }, send() {
      throw Error("\u6062\u590D\u6838\u5BF9\u4E0D\u4E0A\u4F20");
    } }, processLocal: async () => false });
    try {
      check4(JSON.stringify(checkClient.snapshot()) === JSON.stringify(state), "\u6062\u590D\u961F\u5217\u91CD\u5F00\u4E0D\u4E00\u81F4");
    } finally {
      await checkClient.close();
    }
    check4(JSON.stringify(await readWorkingFiles(stage)) === JSON.stringify(payload.files), "\u6062\u590D\u539F\u6587\u4EF6\u5B57\u8282\u4E0D\u4E00\u81F4");
    await syncTree(stage);
    await (0, import_promises2.rename)(stage, path);
    published = true;
    await syncDir2((0, import_node_path2.dirname)(path));
    return { fixtureOnly: true, path, client: payload.client, sha256: backup.sha256, files: payload.files.length, pending: state.pending.length, localEvents: state.localEvents.length, heldForReview: true, verified: true };
  } finally {
    if (!published) await (0, import_promises2.rm)(stage, { recursive: true, force: true });
  }
}
var import_promises2, import_node_path2, import_node_crypto3, FORMAT, LAB, OUTBOX, prefixes, META, LIMIT, sha, record;
var init_file_backup = __esm({
  "prototypes/shared-lifeops/file-backup.mjs"() {
    import_promises2 = require("node:fs/promises");
    import_node_path2 = require("node:path");
    import_node_crypto3 = require("node:crypto");
    init_file_client();
    init_notes();
    FORMAT = "lifeops-fictional-working-backup-v1";
    LAB = "LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n";
    OUTBOX = "LIFEOPS_FICTIONAL_NOTE_OUTBOX_V1\n";
    prefixes = ["\u5171\u4EAB\u7B14\u8BB0", "\u5171\u4EAB\u7B14\u8BB0\u6062\u590D", "\u5171\u4EAB\u7B14\u8BB0\u51B2\u7A81"];
    META = ".obsidian/plugins/lifeops-shared-fictional-lab/file-sync";
    LIMIT = 32 * 1024 * 1024;
    sha = (value) => (0, import_node_crypto3.createHash)("sha256").update(value).digest("hex");
    record = (value) => value && typeof value === "object" && !Array.isArray(value);
  }
});

// prototypes/shared-lifeops/file-client.mjs
function requireReviewedConnection(state) {
  if (state.connectionReview?.status === "pending") throw Object.assign(Error("\u670D\u52A1\u8FDE\u63A5\u5DF2\u66F4\u6362\uFF0C\u8BF7\u5148\u6838\u5BF9\u8D44\u6599\u5386\u53F2\uFF1B\u539F\u7A3F\u4E0E\u5F85\u53D1\u4FDD\u7559"), { code: "SERVICE_SCOPE_CHANGED" });
}
function check5(value, message) {
  if (!value) throw Error(message);
}
async function durable2(path, body) {
  const file = await (0, import_promises3.open)(path, "wx", 384);
  try {
    await file.writeFile(body);
    await file.sync();
  } finally {
    await file.close();
  }
}
async function syncDirectory(path) {
  const file = await (0, import_promises3.open)(path, "r");
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}
async function safeBytes(path) {
  const stat = await (0, import_promises3.lstat)(path);
  check5(stat.isFile() && !stat.isSymbolicLink() && await (0, import_promises3.realpath)(path) === path, "\u540C\u6B65\u5143\u6570\u636E\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
  return (0, import_promises3.readFile)(path);
}
async function safeRead(path) {
  return (await safeBytes(path)).toString("utf8");
}
async function directory(path) {
  let stat;
  try {
    stat = await (0, import_promises3.lstat)(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (!stat) {
    const parent = (0, import_node_path3.dirname)(path);
    if (parent !== path) await directory(parent);
    try {
      await (0, import_promises3.mkdir)(path, { mode: 448 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  check5(await (0, import_promises3.realpath)(path) === path, "\u865A\u6784\u540C\u6B65\u76EE\u5F55\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
}
async function claim(folder) {
  const path = (0, import_node_path3.join)(folder, "WRITER.json"), owner = { pid: process.pid, token: (0, import_node_crypto4.randomUUID)() };
  try {
    await durable2(path, JSON.stringify(owner));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const prior = JSON.parse(await safeRead(path));
    check5(Number.isSafeInteger(prior.pid) && prior.pid > 0, "\u7B14\u8BB0\u540C\u6B65\u9501\u65E0\u6548");
    try {
      process.kill(prior.pid, 0);
      throw Error("\u6B64\u865A\u6784\u5E93\u5DF2\u6709\u7B14\u8BB0\u540C\u6B65\u8FDB\u7A0B");
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
    }
    await (0, import_promises3.unlink)(path);
    await durable2(path, JSON.stringify(owner));
  }
  return async () => {
    const current = JSON.parse(await safeRead(path));
    check5(current.token === owner.token, "\u7B14\u8BB0\u540C\u6B65\u9501\u5DF2\u53D8\u5316");
    await (0, import_promises3.unlink)(path);
  };
}
function validateFileClientState(state, client) {
  const object = (value) => value && typeof value === "object" && !Array.isArray(value);
  check5(state.fixtureOnly === true && state.client === client && Array.isArray(state.pending) && Array.isArray(state.receipts) && object(state.base) && object(state.blocked) && object(state.issues) && Number.isSafeInteger(state.lastRevision) && state.lastRevision >= 0, "\u672C\u673A\u540C\u6B65\u72B6\u6001\u65E0\u6548\uFF0C\u4FDD\u7559\u539F\u6587\u4EF6");
  for (const [key, row] of Object.entries(state.base)) check5(identity(row.path) === key && Number.isSafeInteger(row.version) && row.version >= 1 && /^[a-f0-9]{64}$/u.test(row.hash), "\u672C\u673A\u57FA\u51C6\u7248\u672C\u65E0\u6548");
  for (const row of [...state.pending, ...state.receipts]) {
    const c = row.command;
    check5((c?.type === "putNote" || lifecycleType(c?.type)) && c.client === client && /^[a-zA-Z0-9-]{1,80}$/u.test(c.id) && c.path === canonicalNotePath(c.path) && Number.isSafeInteger(c.expectedVersion) && c.expectedVersion >= 0 && (c.type === "putNote" ? typeof c.content === "string" && row.hash === noteDigest(c.content) : c.expectedVersion >= 1 && row.hash === c.expectedSha256 && /^[a-f0-9]{64}$/u.test(row.hash) && row.event?.id === row.eventId && c.id === row.eventId && (c.type !== "renameNote" || c.toPath === canonicalNotePath(c.toPath))), "\u672C\u673A\u5F85\u53D1\u539F\u8BDD\u6216\u6821\u9A8C\u65E0\u6548");
  }
  check5(new Set([...state.pending, ...state.receipts].map((row) => row.command.id)).size === state.pending.length + state.receipts.length, "\u672C\u673A\u539F\u8BF7\u6C42\u91CD\u590D\u51FA\u73B0\u5728\u5F85\u53D1\u6216\u56DE\u6267\u4E2D");
  for (const row of state.receipts) check5(row.receipt?.persisted === true && row.receipt.operationId === row.command.id && ["saved", "conflict"].includes(row.receipt.status) || Number.isSafeInteger(row.adoptedCurrentVersion) && row.adoptedCurrentVersion >= 1, "\u672C\u673A\u5DF2\u4FDD\u5B58\u56DE\u6267\u6216\u540C\u6587\u6838\u5BF9\u7F3A\u5931");
  for (const [key, row] of Object.entries(state.blocked)) check5(identity(row.path) === key && state.receipts.some((receipt) => receipt.command.id === row.operationId && receipt.receipt?.status === "conflict" && receipt.receipt.conflictId === row.conflictId), "\u672C\u673A\u51B2\u7A81\u7F3A\u5C11\u539F\u56DE\u6267");
  if (state.serviceRealm !== void 0) check5(typeof state.serviceRealm === "string" && /^[a-f0-9-]{36}$/u.test(state.serviceRealm), "\u5171\u4EAB\u670D\u52A1\u8EAB\u4EFD\u8303\u56F4\u65E0\u6548");
  if (state.serviceHistory !== void 0) check5(typeof state.serviceSpace === "string" && /^[a-f0-9-]{36}$/u.test(state.serviceSpace) && validServiceCheckpoint(state.serviceHistory) && state.serviceHistory.revision === state.lastRevision, "\u672C\u673A\u670D\u52A1\u5386\u53F2\u6838\u5BF9\u4E0D\u5B8C\u6574");
  if (state.serviceRecoveryReviews !== void 0) check5(Array.isArray(state.serviceRecoveryReviews) && state.serviceRecoveryReviews.every((row) => typeof row.toRealm === "string" && validServiceCheckpoint(row.sourceHistory) && validServiceCheckpoint(row.targetHistory) && /^[a-f0-9]{64}$/u.test(row.proof) && typeof row.acceptedAt === "string" && Number.isFinite(Date.parse(row.acceptedAt))), "\u670D\u52A1\u6062\u590D\u6838\u5BF9\u8BB0\u5F55\u65E0\u6548");
  state.localEvents ??= [];
  state.blockedLifecycle ??= [];
  state.lifecycleReviews ??= [];
  check5([state.localEvents, state.blockedLifecycle, state.lifecycleReviews].every(Array.isArray), "\u672C\u673A\u6587\u4EF6\u64CD\u4F5C\u6E05\u5355\u65E0\u6548");
  check5(new Set(state.pending.map((row) => row.command.id)).size === state.pending.length && new Set(state.localEvents.map((row) => row.id)).size === state.localEvents.length && new Set(state.blockedLifecycle.map((row) => row.id)).size === state.blockedLifecycle.length && state.blockedLifecycle.every((row) => row.id === row.event?.id && !state.localEvents.some((event) => event.id === row.id)) && state.pending.filter((row) => lifecycleType(row.command.type)).every((row) => state.localEvents.some((event) => event.id === row.eventId)), "\u672C\u673A\u6587\u4EF6\u64CD\u4F5C\u91CD\u590D\u6216\u7F3A\u5C11\u539F\u4E8B\u4EF6\uFF0C\u4FDD\u7559\u5143\u6570\u636E");
  const events = [...state.localEvents, ...state.blockedLifecycle.map((row) => row.event), ...state.pending.filter((row) => lifecycleType(row.command.type)).map((row) => row.event)];
  for (const event of events) check5(event && lifecycleType(event.type) && /^[a-zA-Z0-9-]{1,80}$/u.test(event.id) && event.path === canonicalNotePath(event.path) && (event.type !== "renameNote" || event.toPath === canonicalNotePath(event.toPath)) && Array.isArray(event.dependencies) && event.dependencies.every((id) => /^[a-zA-Z0-9-]{1,80}$/u.test(id)) && pathsOf(event).every((path) => canonicalNotePath(path) === path) && (!event.base || event.base.path === canonicalNotePath(event.base.path) && Number.isSafeInteger(event.base.version) && event.base.version >= 1 && /^[a-f0-9]{64}$/u.test(event.base.hash)) && (!event.dependsOnEvent || /^[a-zA-Z0-9-]{1,80}$/u.test(event.dependsOnEvent)), "\u672C\u673A\u6587\u4EF6\u64CD\u4F5C\u6821\u9A8C\u65E0\u6548");
  const commandIds = /* @__PURE__ */ new Set([...state.pending.map((row) => row.command.id), ...state.receipts.map((row) => row.command?.id)]), eventIds = /* @__PURE__ */ new Set([...events.map((event) => event.id), ...state.receipts.map((row) => row.eventId)]);
  for (const event of events) {
    check5(event.dependencies.every((id) => commandIds.has(id)) && (!event.dependsOnEvent || eventIds.has(event.dependsOnEvent)), "\u6587\u4EF6\u64CD\u4F5C\u7F3A\u5C11\u539F\u4F9D\u8D56\u56DE\u6267\uFF0C\u4FDD\u7559\u5143\u6570\u636E");
    const seen = /* @__PURE__ */ new Set([event.id]);
    let parent = event.dependsOnEvent;
    while (parent) {
      check5(!seen.has(parent), "\u6587\u4EF6\u64CD\u4F5C\u4F9D\u8D56\u5FAA\u73AF\uFF0C\u4FDD\u7559\u5143\u6570\u636E");
      seen.add(parent);
      parent = events.find((row) => row.id === parent)?.dependsOnEvent;
    }
  }
  state.recoveries ??= [];
  state.retired ??= {};
  check5(Array.isArray(state.recoveries) && object(state.retired), "\u672C\u673A\u6062\u590D\u6E05\u5355\u65E0\u6548");
  const recoveryIds = /* @__PURE__ */ new Set();
  for (const row of state.recoveries) {
    check5(/^[a-f0-9-]+$/u.test(row.id) && !recoveryIds.has(row.id) && row.path === canonicalNotePath(row.path) && row.archive === "\u5171\u4EAB\u7B14\u8BB0\u6062\u590D/" + row.id + ".md" && row.sharedPath === canonicalNotePath(row.sharedPath) && Number.isSafeInteger(row.sharedVersion) && row.sharedVersion >= 1 && ["prepared", "saved", "cancelled"].includes(row.status) && /^[a-f0-9]{64}$/u.test(row.observedHash) && /^[a-f0-9]{64}$/u.test(row.baseHash), "\u6062\u590D\u64CD\u4F5C\u6821\u9A8C\u65E0\u6548");
    recoveryIds.add(row.id);
  }
  if (state.restoreReview !== void 0) {
    const row = state.restoreReview;
    check5(object(row) && ["pending", "accepted"].includes(row.status) && /^[a-f0-9]{64}$/u.test(row.backupSha256) && typeof row.restoredAt === "string" && Number.isFinite(Date.parse(row.restoredAt)) && (row.status !== "accepted" || /^[a-f0-9]{64}$/u.test(row.proof) && typeof row.acceptedAt === "string" && Number.isFinite(Date.parse(row.acceptedAt))), "\u672C\u673A\u5907\u4EFD\u6062\u590D\u6838\u5BF9\u65E0\u6548");
  }
  if (state.connectionReview !== void 0) {
    const row = state.connectionReview;
    check5(object(row) && Object.keys(row).every((key) => ["id", "status", "requestedAt", "proof", "acceptedAt"].includes(key)) && /^[a-f0-9-]{36}$/u.test(row.id) && ["pending", "accepted"].includes(row.status) && typeof row.requestedAt === "string" && Number.isFinite(Date.parse(row.requestedAt)) && (row.status === "pending" ? row.proof === void 0 && row.acceptedAt === void 0 : /^[a-f0-9]{64}$/u.test(row.proof) && typeof row.acceptedAt === "string" && Number.isFinite(Date.parse(row.acceptedAt)) && state.serviceRecoveryReviews?.some((review) => review.connectionId === row.id && review.proof === row.proof && review.acceptedAt === row.acceptedAt)), "\u670D\u52A1\u6362\u5740\u6838\u5BF9\u72B6\u6001\u65E0\u6548\uFF0C\u539F\u7A3F\u4FDD\u7559");
  }
  return state;
}
var import_promises3, import_node_path3, import_node_crypto4, MARKER, OUTBOX2, identity, lifecycleType, pathsOf, touches, FictionalNotesFileClient;
var init_file_client = __esm({
  "prototypes/shared-lifeops/file-client.mjs"() {
    import_promises3 = require("node:fs/promises");
    import_node_path3 = require("node:path");
    import_node_crypto4 = require("node:crypto");
    init_notes();
    init_recovery_proof();
    MARKER = "LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n";
    OUTBOX2 = "LIFEOPS_FICTIONAL_NOTE_OUTBOX_V1\n";
    identity = (path) => canonicalNotePath(path).toLowerCase();
    lifecycleType = (type) => ["renameNote", "deleteNote"].includes(type);
    pathsOf = (row) => [row.path, row.toPath, row.command?.path, row.command?.toPath, row.event?.path, row.event?.toPath, ...row.relatedPaths ?? [], ...row.event?.relatedPaths ?? []].filter(Boolean);
    touches = (row, key) => pathsOf(row).some((path) => identity(path) === key);
    FictionalNotesFileClient = class _FictionalNotesFileClient {
      #state;
      #release;
      #cycle;
      #closed = false;
      #closing;
      #tail = Promise.resolve();
      #retiring = /* @__PURE__ */ new Set();
      #incomingEvents = /* @__PURE__ */ new Map();
      #eventEpoch = 0;
      constructor(config, state, release) {
        Object.assign(this, config);
        this.#state = state;
        this.#release = release;
      }
      static async open({ vault, client, transport, processLocal, moveToRecovery }) {
        vault = (0, import_node_path3.resolve)(vault);
        check5(await (0, import_promises3.realpath)(vault) === vault, "\u865A\u6784\u5E93\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
        check5(await safeRead((0, import_node_path3.join)(vault, "FICTIONAL_LAB_ONLY")) === MARKER, "\u53EA\u5141\u8BB8\u72EC\u7ACB\u5168\u865A\u6784\u5E93");
        check5(["mac-a", "mac-b"].includes(client) && typeof transport?.snapshot === "function" && typeof transport?.send === "function" && typeof processLocal === "function", "\u7B14\u8BB0\u540C\u6B65\u914D\u7F6E\u65E0\u6548");
        const editable = (0, import_node_path3.join)(vault, "\u5171\u4EAB\u7B14\u8BB0"), metadata = (0, import_node_path3.join)(vault, ".obsidian/plugins/lifeops-shared-fictional-lab/file-sync");
        await directory(editable);
        await directory(metadata);
        const files = await (0, import_promises3.readdir)(metadata);
        if (!files.includes("FICTIONAL_ONLY")) {
          check5(files.length === 0, "\u540C\u6B65\u76EE\u5F55\u5DF2\u6709\u672A\u6807\u8BB0\u8D44\u6599");
          await durable2((0, import_node_path3.join)(metadata, "FICTIONAL_ONLY"), OUTBOX2);
        }
        const marker = await safeRead((0, import_node_path3.join)(metadata, "FICTIONAL_ONLY"));
        check5(marker === OUTBOX2, "\u7B14\u8BB0\u540C\u6B65\u6807\u8BB0\u65E0\u6548");
        const release = await claim(metadata);
        try {
          let state;
          try {
            state = JSON.parse(await safeRead((0, import_node_path3.join)(metadata, "State.json")));
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
          state ??= { fixtureOnly: true, client, base: {}, pending: [], receipts: [], blocked: {}, issues: {}, waiting: {}, lastRevision: 0 };
          validateFileClientState(state, client);
          const result = new _FictionalNotesFileClient({ vault, client, transport, processLocal, moveToRecovery, editable, metadata }, state, release);
          await result.#persist(state);
          return result;
        } catch (error) {
          await release();
          throw error;
        }
      }
      get closed() {
        return this.#closed;
      }
      isRetiring(path) {
        return this.#retiring.has(identity(path));
      }
      snapshot() {
        return structuredClone(this.#state);
      }
      async #captureWorkingBackup() {
        check5(this.#incomingEvents.size === 0, "\u6587\u4EF6\u64CD\u4F5C\u6B63\u5728\u843D\u76D8\uFF0C\u8BF7\u5B8C\u6210\u540E\u518D\u5907\u4EFD");
        const epoch = this.#eventEpoch, { captureWorkingBackup: captureWorkingBackup2 } = await Promise.resolve().then(() => (init_file_backup(), file_backup_exports)), backup = await captureWorkingBackup2(this.vault, this.#state);
        check5(!this.#closed && epoch === this.#eventEpoch && this.#incomingEvents.size === 0, "\u5907\u4EFD\u671F\u95F4\u6536\u5230\u65B0\u7684\u6587\u4EF6\u64CD\u4F5C\u6216\u5173\u95ED\uFF0C\u539F\u7A3F\u4FDD\u7559\uFF0C\u8BF7\u91CD\u8BD5");
        return backup;
      }
      createWorkingBackup() {
        return this.#serial(() => this.#captureWorkingBackup());
      }
      async #inspectWorkingRestore() {
        check5(this.#state.restoreReview?.status === "pending", "\u6CA1\u6709\u7B49\u5F85\u6838\u5BF9\u7684\u672C\u673A\u5907\u4EFD\u6062\u590D");
        requireReviewedConnection(this.#state);
        await this.#scan();
        const remote = await this.#readRemote(), backup = await this.#captureWorkingBackup();
        const proof = noteDigest(JSON.stringify({ backup: backup.sha256, remote }));
        return { proof, backupSha256: this.#state.restoreReview.backupSha256, revision: remote.revision, serviceRealm: remote.serviceRealm ?? null, pending: structuredClone(this.#state.pending), localEvents: structuredClone(this.#state.localEvents), blocked: this.#state.blockedLifecycle.length + Object.keys(this.#state.blocked).length };
      }
      inspectWorkingRestore() {
        return this.#serial(() => this.#inspectWorkingRestore());
      }
      resumeWorkingRestore(shown) {
        shown = structuredClone(shown);
        return this.#serial(async () => {
          const current = await this.#inspectWorkingRestore();
          check5(current.proof === shown?.proof && current.backupSha256 === shown.backupSha256, "\u6838\u5BF9\u540E\u672C\u673A\u6216\u5171\u4EAB\u8BB0\u5F55\u6709\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u6062\u590D");
          const next = structuredClone(this.#state);
          next.restoreReview = { ...next.restoreReview, status: "accepted", proof: current.proof, acceptedAt: (/* @__PURE__ */ new Date()).toISOString() };
          await this.#persist(next);
          return this.snapshot();
        });
      }
      async #inspectServiceRecovery() {
        check5(typeof this.transport.recovery === "function", "\u5F53\u524D\u5165\u53E3\u5C1A\u672A\u63A5\u901A\u670D\u52A1\u6062\u590D\u6838\u5BF9");
        check5(validServiceCheckpoint(this.#state.serviceHistory), "\u672C\u673A\u6CA1\u6709\u53EF\u6838\u5BF9\u7684\u670D\u52A1\u5386\u53F2\uFF0C\u8BF7\u4FDD\u7559\u539F\u7A3F\u548C\u961F\u5217");
        await this.#scan();
        const source2 = { serviceSpace: this.#state.serviceSpace, serviceRealm: this.#state.serviceRealm, serviceHistory: structuredClone(this.#state.serviceHistory), lastRevision: this.#state.lastRevision }, target = verifyServiceRecovery(source2, await this.transport.recovery(source2.serviceHistory.revision));
        this.#validateRemote({ ...target.notes, serviceSpace: target.serviceSpace, serviceHistory: target.serviceHistory, serviceRealm: target.serviceRealm }, { recovery: true });
        const backup = await this.#captureWorkingBackup(), proof = noteDigest(JSON.stringify({ local: backup.sha256, source: source2, target }));
        return { proof, source: source2, target, pending: structuredClone(this.#state.pending), localEvents: structuredClone(this.#state.localEvents), restoredCopy: this.#state.restoreReview?.status === "pending", connectionId: this.#state.connectionReview?.status === "pending" ? this.#state.connectionReview.id : null };
      }
      inspectServiceRecovery() {
        return this.#serial(() => this.#inspectServiceRecovery());
      }
      resumeServiceRecovery(shown) {
        shown = structuredClone(shown);
        return this.#serial(async () => {
          const current = await this.#inspectServiceRecovery();
          check5(current.proof === shown?.proof, "\u6838\u5BF9\u540E\u672C\u673A\u6216\u6062\u590D\u670D\u52A1\u6709\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9\u540E\u63A5\u7EED");
          const next = structuredClone(this.#state), at = (/* @__PURE__ */ new Date()).toISOString();
          next.serviceRealm = current.target.serviceRealm;
          next.serviceSpace = current.target.serviceSpace;
          next.serviceHistory = current.target.serviceHistory;
          next.lastRevision = current.target.revision;
          next.serviceRecoveryReviews ??= [];
          next.serviceRecoveryReviews.push({ fromRealm: current.source.serviceRealm ?? null, toRealm: current.target.serviceRealm, sourceHistory: current.source.serviceHistory, targetHistory: current.target.serviceHistory, proof: current.proof, acceptedAt: at, ...current.connectionId ? { connectionId: current.connectionId } : {} });
          if (next.connectionReview?.status === "pending") next.connectionReview = { ...next.connectionReview, status: "accepted", proof: current.proof, acceptedAt: at };
          if (next.restoreReview?.status === "pending") next.restoreReview = { ...next.restoreReview, status: "accepted", proof: current.proof, acceptedAt: at };
          await this.#persist(next);
          return this.snapshot();
        });
      }
      checkServiceScope() {
        return this.#serial(() => this.#readRemote());
      }
      changeServiceConnection(action) {
        check5(typeof action === "function", "\u670D\u52A1\u8FDE\u63A5\u5207\u6362\u65E0\u6548");
        return this.#serial(async () => {
          const next = structuredClone(this.#state);
          next.connectionReview = { id: (0, import_node_crypto4.randomUUID)(), status: "pending", requestedAt: (/* @__PURE__ */ new Date()).toISOString() };
          await this.#persist(next);
          return action();
        });
      }
      #localActivity(key) {
        return [...this.#incomingEvents.values(), ...this.#state.localEvents, ...this.#state.blockedLifecycle].some((row) => touches(row, key));
      }
      recordLocalLifecycle(change) {
        try {
          check5(!this.#closed, "\u865A\u6784\u7B14\u8BB0\u540C\u6B65\u5DF2\u505C\u6B62");
          check5(lifecycleType(change.type), "\u6587\u4EF6\u64CD\u4F5C\u7C7B\u578B\u65E0\u6548");
          const path = canonicalNotePath(change.path), toPath = change.type === "renameNote" ? canonicalNotePath(change.toPath) : void 0, key = identity(path);
          if (this.#retiring.has(key)) return Promise.resolve({ internal: true });
          const existing = [...this.#incomingEvents.values(), ...this.#state.localEvents].find((row) => row.type === change.type && row.path === path && row.toPath === toPath);
          if (existing) return Promise.resolve({ queued: true, id: existing.id });
          const dependencies = this.#state.pending.filter((row) => row.command.type === "putNote" && (identity(row.command.path) === key || row.resolutionSource && identity(row.resolutionSource) === key)).map((row) => row.command.id);
          const prior = [...this.#state.blockedLifecycle.map((row) => row.event), ...this.#state.localEvents, ...this.#incomingEvents.values()].findLast((row) => row.type === "renameNote" && identity(row.toPath) === key);
          const base = structuredClone(this.#state.base[key] ?? prior?.base);
          if (!base && !dependencies.length && !prior) return Promise.resolve({ queued: false, reason: "\u5C1A\u672A\u5171\u4EAB\u7684\u65B0\u6587\u4EF6\uFF0C\u6309\u65B0\u540D\u79F0\u626B\u63CF" });
          const event = { id: "note-life-" + (0, import_node_crypto4.randomUUID)(), type: change.type, path, ...toPath ? { toPath } : {}, base, dependencies, ...prior ? { dependsOnEvent: prior.id, relatedPaths: [...new Set(pathsOf(prior))] } : {}, at: (/* @__PURE__ */ new Date()).toISOString() };
          this.#incomingEvents.set(event.id, event);
          this.#eventEpoch++;
          const run = this.#tail.then(async () => {
            const next = structuredClone(this.#state);
            next.localEvents.push(event);
            await this.#persist(next);
            return { queued: true, id: event.id };
          });
          this.#tail = run.catch(() => {
          });
          return run.finally(() => this.#incomingEvents.delete(event.id));
        } catch (error) {
          return Promise.reject(error);
        }
      }
      recordLocalDirectory({ type, path, toPath }) {
        const prefix = (value) => value ? canonicalNotePath(value + "/__prefix__.md").slice(0, -"/__prefix__.md".length) : "";
        try {
          path = prefix(path);
          if (type === "renameNote") toPath = prefix(toPath);
          check5(lifecycleType(type), "\u76EE\u5F55\u64CD\u4F5C\u7C7B\u578B\u65E0\u6548");
          const rows = [...Object.values(this.#state.base).map((row) => row.path), ...this.#state.pending.filter((row) => row.command.type === "putNote").map((row) => row.command.path), ...[...this.#state.localEvents, ...this.#incomingEvents.values()].filter((row) => row.type === "renameNote").map((row) => row.toPath)];
          const seen = /* @__PURE__ */ new Set(), jobs = [];
          for (const file of rows) {
            const key = identity(file);
            if (seen.has(key) || path && !key.startsWith(path.toLowerCase() + "/")) continue;
            seen.add(key);
            const suffix = path ? file.slice(path.length + 1) : file;
            jobs.push(this.recordLocalLifecycle({ type, path: file, ...type === "renameNote" ? { toPath: (toPath ? toPath + "/" : "") + suffix } : {} }));
          }
          return Promise.all(jobs);
        } catch (error) {
          return Promise.reject(error);
        }
      }
      async #persist(next) {
        const temp = (0, import_node_path3.join)(this.metadata, ".State-" + (0, import_node_crypto4.randomUUID)());
        try {
          await durable2(temp, JSON.stringify(next, null, 2) + "\n");
          await (0, import_promises3.rename)(temp, (0, import_node_path3.join)(this.metadata, "State.json"));
          await syncDirectory(this.metadata);
          this.#state = next;
        } finally {
          await (0, import_promises3.unlink)(temp).catch((error) => {
            if (error.code !== "ENOENT") throw error;
          });
        }
      }
      async #files() {
        await directory(this.editable);
        const result = /* @__PURE__ */ new Map();
        const visit = async (folder, prefix = "") => {
          check5(await (0, import_promises3.realpath)(folder) === folder, "\u5171\u4EAB\u7B14\u8BB0\u76EE\u5F55\u8D8A\u8FC7\u865A\u6784\u8303\u56F4");
          for (const item of await (0, import_promises3.readdir)(folder, { withFileTypes: true })) {
            const relative2 = prefix + item.name, path = (0, import_node_path3.join)(folder, item.name);
            check5(!item.isSymbolicLink(), "\u5171\u4EAB\u7B14\u8BB0\u4E2D\u6709\u7B26\u53F7\u94FE\u63A5\uFF0C\u672A\u8BFB\u53D6\u5176\u76EE\u6807");
            if (item.isDirectory()) await visit(path, relative2 + "/");
            else if (item.isFile() && /\.md$/iu.test(item.name)) {
              const key = identity(relative2);
              check5(!result.has(key), "\u672C\u673A\u7B14\u8BB0\u540D\u79F0\u53D1\u751F\u5927\u5C0F\u5199\u51B2\u7A81");
              result.set(key, { relative: relative2, path });
            }
          }
        };
        await visit(this.editable);
        return result;
      }
      async #read(file) {
        check5(await (0, import_promises3.realpath)(file.path) === file.path, "\u7B14\u8BB0\u6587\u4EF6\u8D8A\u8FC7\u865A\u6784\u8303\u56F4");
        return new TextDecoder("utf-8", { fatal: true }).decode(await (0, import_promises3.readFile)(file.path));
      }
      async #scan() {
        const files = await this.#files(), next = structuredClone(this.#state);
        next.issues = {};
        for (const [key, file] of files) {
          if (this.#closed) break;
          const content = await this.#read(file), hash = noteDigest(content);
          if (Buffer.byteLength(content, "utf8") > 16e3) {
            next.issues[key] = "\u539F\u6587\u8D85\u8FC716KB\uFF0C\u672A\u622A\u65AD\u6216\u4E0A\u4F20";
            continue;
          }
          if (this.#localActivity(key) || next.blocked[key] || next.recoveries.some((row) => row.status === "prepared" && identity(row.path) === key) || next.pending.some((row) => touches(row, key) || row.resolutionSource && identity(row.resolutionSource) === key) || next.base[key]?.hash === hash) continue;
          const command = { id: "note-file-" + (0, import_node_crypto4.randomUUID)(), client: this.client, type: "putNote", path: canonicalNotePath(file.relative), content, expectedVersion: next.base[key]?.version ?? 0 };
          if (Buffer.byteLength(JSON.stringify(command), "utf8") > 32768) {
            next.issues[key] = "\u64CD\u4F5C\u7F16\u7801\u8D85\u8FC7\u9996\u7248\u9650\u5236\uFF0C\u539F\u6587\u4FDD\u7559";
            continue;
          }
          next.pending.push({ command, hash, queuedAt: (/* @__PURE__ */ new Date()).toISOString(), attempted: false });
        }
        for (const key of Object.keys(next.base)) if (!files.has(key) && !this.#localActivity(key)) next.issues[key] = "\u672C\u673A\u6587\u4EF6\u5DF2\u79FB\u8D70\u6216\u5220\u9664\uFF0C\u4F46\u6CA1\u6709\u6536\u5230\u6587\u4EF6\u64CD\u4F5C\u4E8B\u4EF6\uFF1B\u5171\u4EAB\u539F\u7248\u4FDD\u7559\uFF0C\u8BF7\u6838\u5BF9";
        for (const row of next.blockedLifecycle) next.issues["lifecycle:" + row.id] = row.event.path + "\uFF1A" + row.error + "\uFF1B\u672C\u673A\u6587\u4EF6\u548C\u539F\u8BF7\u6C42\u4FDD\u7559\uFF0C\u8BF7\u6838\u5BF9";
        for (const row of next.recoveries) if (row.status === "saved" && row.localChanged) next.issues["recovery:" + row.id] = "\u5171\u4EAB\u7B14\u8BB0\u5DF2\u6539\u540D\u6216\u5220\u9664\uFF1B\u672C\u673A\u65B0\u7F16\u8F91\u5B8C\u6574\u4FDD\u5B58\u5728 " + row.archive + "\uFF0C\u8BF7\u6838\u5BF9\u540E\u63A5\u7EED";
        if (!this.#closed) await this.#persist(next);
      }
      #validateRemote(remote, { recovery = false } = {}) {
        check5(remote?.fixtureOnly === true && Number.isSafeInteger(remote.revision) && remote.revision >= this.#state.lastRevision && Array.isArray(remote.notes), "\u5171\u4EAB\u670D\u52A1\u7248\u672C\u56DE\u9000\u6216\u72B6\u6001\u65E0\u6548\uFF0C\u672C\u673A\u539F\u8BDD\u4FDD\u7559");
        if (!recovery && this.#state.serviceRealm && remote.serviceRealm !== this.#state.serviceRealm) throw Object.assign(Error("\u5171\u4EAB\u670D\u52A1\u5DF2\u6062\u590D\u6216\u66F4\u6362\uFF0C\u672C\u673A\u539F\u7A3F\u4E0E\u961F\u5217\u4FDD\u7559\uFF0C\u9700\u5148\u6838\u5BF9\u6062\u590D\u8303\u56F4"), { code: "SERVICE_SCOPE_CHANGED" });
        if (this.#state.serviceSpace && remote.serviceSpace !== this.#state.serviceSpace) throw Object.assign(Error("\u5171\u4EAB\u8D44\u6599\u7A7A\u95F4\u5DF2\u66F4\u6362\uFF0C\u672C\u673A\u539F\u7A3F\u4E0E\u961F\u5217\u4FDD\u7559"), { code: "SERVICE_SCOPE_CHANGED" });
        if (remote.serviceHistory !== void 0 || this.#state.serviceHistory !== void 0) check5(typeof remote.serviceSpace === "string" && validServiceCheckpoint(remote.serviceHistory) && remote.serviceHistory.revision === remote.revision, "\u5171\u4EAB\u670D\u52A1\u5386\u53F2\u534F\u8BAE\u4E0D\u5B8C\u6574\uFF0C\u672C\u673A\u539F\u7A3F\u4FDD\u7559");
        check5([0, 1].includes(remote.noteLifecycleVersion ?? 0) && Array.isArray(remote.deletedNotes ?? []), "\u4E0D\u652F\u6301\u7684\u7B14\u8BB0\u751F\u547D\u5468\u671F\u534F\u8BAE");
        const seen = /* @__PURE__ */ new Set(), ids = /* @__PURE__ */ new Set();
        for (const note of [...remote.notes, ...remote.deletedNotes ?? []]) {
          const key = identity(note.path), id = noteStableId(note);
          check5(!seen.has(key) && !ids.has(id) && Number.isSafeInteger(note.version) && note.version >= 1 && typeof note.content === "string" && noteDigest(note.content) === note.sha256 && Array.isArray(notePaths(note)) && notePaths(note).at(-1) === note.path && notePaths(note).every((path) => canonicalNotePath(path) === path), "\u5171\u4EAB\u7B14\u8BB0\u7248\u672C\u6216\u6B63\u6587\u6821\u9A8C\u5931\u8D25");
          seen.add(key);
          ids.add(id);
        }
        return remote;
      }
      #setHistory(next, remote) {
        if (remote.serviceHistory) {
          next.serviceSpace = remote.serviceSpace;
          next.serviceHistory = structuredClone(remote.serviceHistory);
          next.lastRevision = remote.revision;
        }
        if (remote.serviceRealm) next.serviceRealm = remote.serviceRealm;
        return next;
      }
      async #readRemote() {
        requireReviewedConnection(this.#state);
        const remote = this.#validateRemote(await this.transport.snapshot());
        if (remote.serviceHistory && !this.#closed) {
          const next = this.#setHistory(structuredClone(this.#state), remote);
          await this.#persist(next);
        }
        return remote;
      }
      async #handshake(remote) {
        const next = structuredClone(this.#state);
        for (const note of remote.notes) {
          const key = identity(note.path), entry = next.pending.find((row) => row.command.type === "putNote" && identity(row.command.path) === key && !row.attempted && row.hash === note.sha256);
          if (!entry || entry.resolutionSource && identity(entry.resolutionSource) !== key) continue;
          next.pending = next.pending.filter((row) => row.command.id !== entry.command.id);
          next.base[key] = { path: note.path, version: note.version, hash: note.sha256, noteId: noteStableId(note) };
          next.receipts.push({ ...entry, adoptedCurrentVersion: note.version, reason: "\u5B9E\u9645\u5171\u4EAB\u6B63\u6587\u5DF2\u76F8\u540C\uFF0C\u672A\u63D0\u4EA4\u91CD\u590D\u64CD\u4F5C" });
        }
        next.lastRevision = Math.max(next.lastRevision, remote.revision);
        if (remote.serviceRealm) next.serviceRealm = remote.serviceRealm;
        if (!this.#closed) await this.#persist(next);
      }
      async #flush() {
        requireReviewedConnection(this.#state);
        check5(this.#state.restoreReview?.status !== "pending", "\u672C\u673A\u5907\u4EFD\u6062\u590D\u5C1A\u672A\u6838\u5BF9\uFF0C\u539F\u8BF7\u6C42\u4FDD\u7559\uFF0C\u672A\u4E0A\u4F20");
        for (const entry of [...this.#state.pending]) {
          if (this.#closed) return;
          const attempted = structuredClone(this.#state);
          attempted.pending = attempted.pending.map((row) => row.command.id === entry.command.id ? { ...row, attempted: true } : row);
          await this.#persist(attempted);
          if (this.#closed) return;
          let result;
          try {
            result = await this.transport.send(entry.command);
          } catch (error) {
            if (lifecycleType(entry.command.type) && error.status === 409 && !this.#closed) {
              await this.#failLocalEvent(entry.event, error.message, entry);
              continue;
            }
            throw error;
          }
          if (this.#closed) return;
          const receipt = result?.receipt, remote = result?.state;
          check5(receipt?.persisted === true && receipt.operationId === entry.command.id && ["saved", "conflict"].includes(receipt.status) && remote?.fixtureOnly === true && Number.isSafeInteger(remote.revision) && remote.revision >= this.#state.lastRevision, "\u672A\u6536\u5230\u53EF\u6838\u5BF9\u7684\u5B9E\u9645\u7B14\u8BB0\u56DE\u6267\uFF0C\u672C\u673A\u5F85\u53D1\u4FDD\u7559");
          const next = structuredClone(this.#state), key = identity(entry.command.path);
          if (lifecycleType(entry.command.type)) {
            const expectedPath = entry.command.type === "renameNote" ? entry.command.toPath : entry.command.path;
            const actual = remote.notes?.find((note) => noteStableId(note) === receipt.noteId);
            check5(receipt.status === "saved" && receipt.noteAction === entry.command.type && receipt.notePath === expectedPath && receipt.noteVersion === entry.command.expectedVersion + 1 && receipt.sha256 === entry.command.expectedSha256 && receipt.originalPreserved === true && receipt.deleted === (entry.command.type === "deleteNote") && actual && (!entry.noteId || entry.noteId === receipt.noteId) && notePaths(actual).some((path) => identity(path) === key) && actual.version >= receipt.noteVersion && (actual.version !== receipt.noteVersion || actual.sha256 === receipt.sha256 && !!actual.deletedAt === receipt.deleted), "\u6587\u4EF6\u64CD\u4F5C\u5C1A\u672A\u6536\u5230\u540C\u4E00\u8BB0\u5F55\u7684\u5B9E\u9645\u56DE\u6267\uFF0C\u539F\u8BF7\u6C42\u4FDD\u7559");
            if (entry.command.type === "renameNote") next.base[identity(receipt.notePath)] = { path: receipt.notePath, version: receipt.noteVersion, hash: receipt.sha256, noteId: receipt.noteId };
            this.#validateRemote(remote);
            next.pending = next.pending.filter((row) => row.command.id !== entry.command.id);
            next.localEvents = next.localEvents.filter((row) => row.id !== entry.eventId);
            next.receipts.push({ ...entry, receipt });
            next.lastRevision = Math.max(next.lastRevision, remote.revision);
            this.#setHistory(next, remote);
            await this.#persist(next);
            continue;
          }
          if (receipt.status === "saved") {
            check5(Number.isSafeInteger(receipt.noteVersion) && receipt.noteVersion >= 1 && receipt.sha256 === entry.hash, "\u4FDD\u5B58\u56DE\u6267\u4E0E\u672C\u673A\u539F\u8BDD\u4E0D\u4E00\u81F4");
            check5(identity(receipt.notePath) === key, "\u4FDD\u5B58\u56DE\u6267\u540D\u79F0\u4E0E\u51BB\u7ED3\u8BF7\u6C42\u4E0D\u540C");
            const actual = remote.notes?.find((note) => receipt.noteId ? noteStableId(note) === receipt.noteId : notePaths(note).some((path) => identity(path) === key));
            check5(actual && notePaths(actual).some((path) => identity(path) === key) && actual.version >= receipt.noteVersion && (actual.version !== receipt.noteVersion || actual.content === entry.command.content), "\u5B9E\u9645\u5171\u4EAB\u6B63\u6587\u5C1A\u672A\u6838\u5BF9");
            if (!entry.resolutionSource || identity(entry.resolutionSource) === key) next.base[key] = { path: receipt.notePath, version: receipt.noteVersion, hash: entry.hash, noteId: noteStableId(actual) };
          } else {
            check5(receipt.originalPreserved === true && receipt.conflictId === "note-conflict-" + entry.command.id && remote.noteConflicts?.some((row) => row.id === receipt.conflictId && row.content === entry.command.content && row.expectedVersion === entry.command.expectedVersion && row.client === this.client && identity(row.requestedPath ?? row.path) === key && row.path === receipt.notePath), "\u7ADE\u4E89\u539F\u8BDD\u5C1A\u672A\u5B9E\u9645\u4FDD\u7559");
            next.blocked[key] = { path: entry.command.path, operationId: entry.command.id, conflictId: receipt.conflictId };
          }
          this.#validateRemote(remote);
          next.pending = next.pending.filter((row) => row.command.id !== entry.command.id);
          next.receipts.push({ ...entry, receipt });
          next.lastRevision = Math.max(next.lastRevision, remote.revision);
          this.#setHistory(next, remote);
          await this.#persist(next);
        }
      }
      async #failLocalEvent(event, error, entry) {
        check5(event, "\u7F3A\u5C11\u51BB\u7ED3\u6587\u4EF6\u64CD\u4F5C\uFF0C\u4FDD\u7559\u5F85\u53D1");
        const next = structuredClone(this.#state);
        if (!next.blockedLifecycle.some((row) => row.id === event.id)) next.blockedLifecycle.push({ id: event.id, event, ...entry ? { command: entry.command, noteId: entry.noteId } : {}, error, at: (/* @__PURE__ */ new Date()).toISOString() });
        next.localEvents = next.localEvents.filter((row) => row.id !== event.id);
        if (entry) next.pending = next.pending.filter((row) => row.command.id !== entry.command.id);
        await this.#persist(next);
      }
      async #pumpLocalEvents() {
        for (let index = 0; index < 100 && !this.#closed && this.#state.localEvents.length; index++) {
          const event = this.#state.localEvents[0];
          if (this.#state.pending.some((row) => row.eventId === event.id)) {
            await this.#flush();
            continue;
          }
          let proof = event.base, waiting = false, failed = false;
          for (const id of [...event.dependencies, ...event.dependsOnEvent ? [event.dependsOnEvent] : []]) {
            const row = this.#state.receipts.findLast((row2) => row2.command.id === id || row2.eventId === id);
            if (row?.receipt?.status === "saved") proof = { path: row.receipt.notePath, version: row.receipt.noteVersion, hash: row.receipt.sha256, noteId: row.receipt.noteId ?? this.#state.base[identity(row.receipt.notePath)]?.noteId };
            else if (row?.adoptedCurrentVersion) proof = { path: row.command.path, version: row.adoptedCurrentVersion, hash: row.hash, noteId: this.#state.base[identity(row.command.path)]?.noteId };
            else if (row?.receipt?.status === "conflict" || this.#state.blockedLifecycle.some((row2) => row2.id === id)) failed = true;
            else waiting = true;
          }
          if (failed) {
            await this.#failLocalEvent(event, "\u524D\u4E00\u4E2A\u6B63\u6587\u6216\u6587\u4EF6\u64CD\u4F5C\u53D1\u751F\u51B2\u7A81\uFF0C\u672A\u731C\u6D4B\u65B0\u7248\u672C");
            continue;
          }
          if (waiting) return;
          if (!proof || !Number.isSafeInteger(proof.version) || proof.version < 1) {
            await this.#failLocalEvent(event, "\u6CA1\u6709\u5DF2\u6838\u5BF9\u7684\u5171\u4EAB\u7248\u672C\uFF0C\u672A\u731C\u6D4B\u64CD\u4F5C\u76EE\u6807");
            continue;
          }
          const command = { id: event.id, client: this.client, type: event.type, path: proof.path, expectedVersion: proof.version, expectedSha256: proof.hash, ...event.type === "renameNote" ? { toPath: event.toPath } : {} };
          check5(Buffer.byteLength(JSON.stringify(command), "utf8") <= 32768, "\u6587\u4EF6\u64CD\u4F5C\u7F16\u7801\u8D85\u8FC7\u9650\u5236\uFF0C\u539F\u8BF7\u6C42\u4FDD\u7559");
          const next = structuredClone(this.#state);
          next.pending.push({ command, hash: proof.hash, noteId: proof.noteId, eventId: event.id, event, queuedAt: (/* @__PURE__ */ new Date()).toISOString(), attempted: false });
          await this.#persist(next);
          await this.#flush();
        }
      }
      #remoteNote(remote, key, base = this.#state.base[key]) {
        return [...remote.notes, ...remote.deletedNotes ?? []].find((note) => base?.noteId ? noteStableId(note) === base.noteId : notePaths(note).some((path) => identity(path) === key));
      }
      async #finishRecovery(plan) {
        if (this.#closed) return false;
        const target = (0, import_node_path3.join)(this.vault, plan.archive);
        await directory((0, import_node_path3.dirname)(target));
        let archived;
        try {
          archived = await safeBytes(target);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        if (archived === void 0) {
          if (typeof this.moveToRecovery !== "function") return false;
          const file = (await this.#files()).get(identity(plan.path));
          if (!file) return false;
          this.#retiring.add(identity(plan.path));
          let moved;
          try {
            moved = await this.moveToRecovery(file.relative, plan.archive);
          } finally {
            this.#retiring.delete(identity(plan.path));
          }
          if (!moved || this.#closed) return false;
          archived = await safeBytes(target);
        }
        if (this.#closed) return false;
        const next = structuredClone(this.#state), key = identity(plan.path), saved = { ...plan, status: "saved", archiveHash: noteDigest(archived), localChanged: noteDigest(archived) !== plan.baseHash, savedAt: (/* @__PURE__ */ new Date()).toISOString() };
        next.recoveries = next.recoveries.map((row) => row.id === plan.id ? saved : row);
        delete next.base[key];
        if (plan.explicitResolution) delete next.blocked[key];
        next.retired[key] = { path: plan.path, noteId: plan.noteId, sharedPath: plan.sharedPath, deleted: plan.deleted, sharedVersion: plan.sharedVersion, archive: plan.archive };
        await this.#persist(next);
        return saved;
      }
      async #retireOriginal(key, note, { explicitResolution = false, localOnly = false, localEventId } = {}) {
        const prior = this.#state.recoveries.find((row) => row.status === "prepared" && identity(row.path) === key);
        if (prior) return this.#finishRecovery(prior);
        const file = (await this.#files()).get(key), base = this.#state.base[key];
        if (!file) {
          const next2 = structuredClone(this.#state);
          delete next2.base[key];
          if (explicitResolution) delete next2.blocked[key];
          next2.retired[key] = { path: base?.path ?? note.path, noteId: noteStableId(note), sharedPath: note.path, deleted: !!note.deletedAt, sharedVersion: note.version, archive: null };
          if (!this.#closed) await this.#persist(next2);
          return { archive: null };
        }
        const content = await this.#read(file), id = (0, import_node_crypto4.randomUUID)(), plan = { id, path: file.relative, noteId: noteStableId(note), sharedPath: note.path, sharedVersion: note.version, deleted: !!note.deletedAt, archive: "\u5171\u4EAB\u7B14\u8BB0\u6062\u590D/" + id + ".md", status: "prepared", baseHash: base?.hash ?? noteDigest(content), observedHash: noteDigest(content), explicitResolution, ...localOnly ? { localOnly, localEventId } : {}, preparedAt: (/* @__PURE__ */ new Date()).toISOString() };
        const next = structuredClone(this.#state);
        next.recoveries.push(plan);
        if (this.#closed) return false;
        await this.#persist(next);
        return this.#finishRecovery(plan);
      }
      async #resumeRecovery(plan, remote) {
        const key = identity(plan.path), note = this.#remoteNote(remote, key, { noteId: plan.noteId });
        const localApproval = plan.localOnly && plan.explicitResolution && this.#state.blockedLifecycle.some((row) => row.id === plan.localEventId && pathsOf(row).some((path) => identity(path) === key));
        check5(note && note.version >= plan.sharedVersion && (notePaths(note).some((path) => identity(path) === key) || localApproval), "\u6062\u590D\u8BA1\u5212\u5BF9\u5E94\u7684\u5171\u4EAB\u8BB0\u5F55\u7F3A\u5931\u6216\u56DE\u9000\uFF0C\u672C\u673A\u539F\u6587\u4FDD\u7559");
        if (!plan.localOnly && !note.deletedAt && note.path === plan.path) {
          let alreadyMoved = false;
          try {
            await safeBytes((0, import_node_path3.join)(this.vault, plan.archive));
            alreadyMoved = true;
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
          if (!alreadyMoved) {
            const next = structuredClone(this.#state);
            next.recoveries = next.recoveries.map((row) => row.id === plan.id ? { ...row, status: "cancelled", reason: "\u7B49\u5F85\u79FB\u5165\u6062\u590D\u7A3F\u65F6\uFF0C\u5171\u4EAB\u7B14\u8BB0\u5DF2\u660E\u786E\u6062\u590D\u5230\u539F\u540D\u79F0", cancelledAt: (/* @__PURE__ */ new Date()).toISOString() } : row);
            if (!this.#closed) await this.#persist(next);
            return true;
          }
        }
        return this.#finishRecovery(plan);
      }
      async #pull(remote) {
        const waiting = {};
        for (const [key, base] of Object.entries(this.#state.base)) {
          if (this.#closed) return;
          const note = this.#remoteNote(remote, key, base);
          if (!note || !note.deletedAt && note.path === base.path) continue;
          if (this.#localActivity(key) || this.#state.blocked[key] || this.#state.pending.some((row) => touches(row, key) || row.resolutionSource && identity(row.resolutionSource) === key)) continue;
          if (!await this.#retireOriginal(key, note)) waiting[key] = "\u8FD9\u7BC7\u7B14\u8BB0\u7B49\u5F85Obsidian\u5B89\u5168\u79FB\u5165\u6062\u590D\u526F\u672C\uFF0C\u539F\u6587\u4FDD\u7559\uFF0C\u7A0D\u540E\u7EE7\u7EED";
        }
        const files = await this.#files();
        for (const note of remote.notes) {
          if (this.#closed) return;
          const key = identity(note.path), base = this.#state.base[key], file = files.get(key);
          if (this.#localActivity(key) || this.#state.pending.some((row) => touches(row, key)) || this.#state.blocked[key]) continue;
          if (!file) {
            if (base) continue;
            const path = (0, import_node_path3.join)(this.editable, canonicalNotePath(note.path));
            await directory((0, import_node_path3.dirname)(path));
            if (this.#closed) return;
            try {
              await durable2(path, note.content);
              await syncDirectory((0, import_node_path3.dirname)(path));
            } catch (error) {
              if (error.code === "EEXIST") continue;
              throw error;
            }
          } else {
            const raw = await this.#read(file);
            if (!base && raw !== note.content) continue;
            if (raw !== note.content) {
              let applied = false;
              const indexed = await this.processLocal(file.relative, (current) => {
                applied = false;
                if (this.#closed || noteDigest(current) !== base.hash) return current;
                applied = true;
                return note.content;
              });
              if (!indexed) {
                waiting[key] = "\u8FD9\u7BC7\u7B14\u8BB0\u5C1A\u5F85Obsidian\u8BC6\u522B\uFF0C\u672C\u673A\u5185\u5BB9\u4FDD\u7559\uFF0C\u7A0D\u540E\u518D\u540C\u6B65";
                continue;
              }
              if (!applied) continue;
            }
          }
          if (this.#closed) return;
          const next = structuredClone(this.#state);
          next.base[key] = { path: note.path, version: note.version, hash: note.sha256, noteId: noteStableId(note) };
          delete next.retired[key];
          await this.#persist(next);
        }
        if (!this.#closed) {
          const next = structuredClone(this.#state);
          next.waiting = waiting;
          next.lastRevision = Math.max(next.lastRevision, remote.revision);
          await this.#persist(next);
        }
      }
      sync() {
        if (this.#closed) return Promise.reject(Error("\u865A\u6784\u7B14\u8BB0\u540C\u6B65\u5DF2\u505C\u6B62"));
        if (this.#cycle) return this.#cycle;
        const run = this.#serial(async () => {
          await this.#scan();
          if (this.#closed) return this.snapshot();
          check5(this.#state.restoreReview?.status !== "pending", "\u672C\u673A\u5907\u4EFD\u5DF2\u6062\u590D\uFF0C\u539F\u7A3F\u4E0E\u961F\u5217\u4FDD\u7559\uFF1B\u8BF7\u5148\u6838\u5BF9\u6062\u590D\uFF0C\u518D\u7EE7\u7EED\u540C\u6B65");
          requireReviewedConnection(this.#state);
          const initial = await this.#readRemote();
          for (const plan of this.#state.recoveries.filter((row) => row.status === "prepared")) {
            if (this.#closed) return this.snapshot();
            await this.#resumeRecovery(plan, initial);
          }
          await this.#handshake(initial);
          if (this.#closed) return this.snapshot();
          await this.#flush();
          if (this.#closed) return this.snapshot();
          await this.#pumpLocalEvents();
          if (this.#closed) return this.snapshot();
          await this.#pull(await this.#readRemote());
          if (!this.#closed) await this.#scan();
          return this.snapshot();
        });
        this.#cycle = run;
        void run.finally(() => {
          if (this.#cycle === run) this.#cycle = null;
        }).catch(() => {
        });
        return run;
      }
      #serial(task) {
        const run = this.#tail.then(() => {
          check5(!this.#closed, "\u865A\u6784\u7B14\u8BB0\u540C\u6B65\u5DF2\u505C\u6B62");
          return task();
        });
        this.#tail = run.catch(() => {
        });
        return run;
      }
      async #inspectLifecycle(id) {
        const row = this.#state.blockedLifecycle.find((row2) => row2.id === id);
        check5(row, "\u8FD9\u4EFD\u6587\u4EF6\u64CD\u4F5C\u5DF2\u5904\u7406\uFF0C\u8BF7\u67E5\u770B\u5F53\u524D\u72B6\u6001");
        if ([...this.#state.localEvents, ...this.#incomingEvents.values(), ...this.#state.blockedLifecycle.filter((row2) => row2.id !== id).map((row2) => row2.event)].some((event) => event.dependsOnEvent === id)) throw Object.assign(Error("\u8FD9\u4EFD\u64CD\u4F5C\u5DF2\u6709\u540E\u7EED\u6587\u4EF6\u53D8\u52A8\uFF0C\u8BF7\u5148\u540C\u6B65\u5E76\u6838\u5BF9\u6700\u540E\u4E00\u9879"), { code: "STALE_REVIEW" });
        const remote = await this.#readRemote(), note = this.#remoteNote(remote, identity(row.event.path), { noteId: row.noteId ?? row.event.base?.noteId });
        check5(note, "\u5F53\u524D\u5171\u4EAB\u8BB0\u5F55\u7F3A\u5931\uFF0C\u672C\u673A\u6587\u4EF6\u4E0E\u539F\u64CD\u4F5C\u4FDD\u7559");
        const supersedes = [id];
        let dependency = row.event.dependsOnEvent;
        while (dependency) {
          const prior = this.#state.blockedLifecycle.find((row2) => row2.id === dependency);
          if (!prior) break;
          check5(!supersedes.includes(dependency), "\u6587\u4EF6\u64CD\u4F5C\u4F9D\u8D56\u5FAA\u73AF\uFF0C\u539F\u8BF7\u6C42\u4FDD\u7559");
          supersedes.push(dependency);
          dependency = prior.event.dependsOnEvent;
        }
        const files = await this.#files(), locals = [];
        for (const path of [.../* @__PURE__ */ new Set([...pathsOf(row), note.path])]) {
          const file = files.get(identity(path));
          if (file) {
            const content = await this.#read(file);
            locals.push({ path: file.relative, hash: noteDigest(content), content });
          } else locals.push({ path, hash: null, content: null });
        }
        const shared = { path: note.path, version: note.version, sha256: note.sha256, content: note.content, id: noteStableId(note), deleted: !!note.deletedAt };
        const proof = noteDigest(JSON.stringify({ id, event: row.event, supersedes, shared, locals }));
        return { id, event: structuredClone(row.event), error: row.error, shared, locals, supersedes, proof, revision: remote.revision };
      }
      inspectLocalLifecycle(id) {
        return this.#serial(() => this.#inspectLifecycle(id));
      }
      resolveLocalLifecycle(shown, choice) {
        shown = structuredClone(shown);
        return this.#serial(async () => {
          check5(this.#state.restoreReview?.status !== "pending", "\u8BF7\u5148\u6838\u5BF9\u672C\u673A\u5907\u4EFD\u6062\u590D\uFF0C\u518D\u5904\u7406\u6587\u4EF6\u51B2\u7A81");
          check5(["retry", "adopt"].includes(choice), "\u8BF7\u9009\u62E9\u5DF2\u6838\u5BF9\u7684\u6587\u4EF6\u64CD\u4F5C");
          const current = await this.#inspectLifecycle(shown.id);
          if (current.proof !== shown.proof) throw Object.assign(Error("\u6838\u5BF9\u540E\u6587\u4EF6\u6216\u5171\u4EAB\u8BB0\u5F55\u53C8\u6709\u53D8\u5316\uFF0C\u672A\u6267\u884C\u65E7\u9009\u62E9\uFF0C\u8BF7\u91CD\u65B0\u6838\u5BF9"), { code: "STALE_REVIEW" });
          const next = structuredClone(this.#state), relatedPaths = [.../* @__PURE__ */ new Set([...pathsOf(current.event), ...current.locals.map((row) => row.path)])];
          if (choice === "retry") {
            check5(!current.shared.deleted, "\u5171\u4EAB\u7B14\u8BB0\u5DF2\u5220\u9664\uFF0C\u8BF7\u5148\u6062\u590D\uFF0C\u6216\u91C7\u7528\u5171\u4EAB\u7ED3\u679C\u4FDD\u7559\u672C\u673A\u7A3F");
            const id = "note-life-" + (0, import_node_crypto4.randomUUID)(), base = { path: current.shared.path, version: current.shared.version, hash: current.shared.sha256, noteId: current.shared.id };
            if (current.event.type === "renameNote" && current.event.toPath === current.shared.path) {
              const local = current.locals.find((row) => identity(row.path) === identity(current.event.toPath));
              check5(local?.content !== null && local?.content !== void 0, "\u672C\u673A\u76EE\u6807\u7A3F\u5DF2\u4E0D\u5728\uFF0C\u672A\u731C\u6D4B\u6B63\u6587");
              check5(Buffer.byteLength(local.content, "utf8") <= 16e3, "\u672C\u673A\u539F\u6587\u8D85\u8FC716KB\uFF0C\u4FDD\u7559\u539F\u7A3F");
              const command = { id, client: this.client, type: "putNote", path: current.shared.path, content: local.content, expectedVersion: current.shared.version };
              check5(Buffer.byteLength(JSON.stringify(command), "utf8") <= 32768, "\u64CD\u4F5C\u7F16\u7801\u8D85\u8FC7\u9650\u5236\uFF0C\u672C\u673A\u7A3F\u4FDD\u7559");
              next.pending.push({ command, hash: local.hash, relatedPaths, attempted: false, queuedAt: (/* @__PURE__ */ new Date()).toISOString() });
            } else next.localEvents.push({ id, type: current.event.type, path: current.shared.path, ...current.event.type === "renameNote" ? { toPath: current.event.toPath } : {}, base, dependencies: [], relatedPaths, retryOf: current.id, at: (/* @__PURE__ */ new Date()).toISOString() });
            const originals = next.blockedLifecycle.filter((row) => current.supersedes.includes(row.id));
            next.blockedLifecycle = next.blockedLifecycle.filter((row) => !current.supersedes.includes(row.id));
            for (const path of relatedPaths) delete next.blocked[identity(path)];
            next.lifecycleReviews.push({ id: current.id, choice, proof: current.proof, retryId: id, originals, at: (/* @__PURE__ */ new Date()).toISOString() });
            next.lastRevision = current.revision;
            await this.#persist(next);
            await this.#flush();
            if (!this.#closed) await this.#pumpLocalEvents();
          } else {
            const note = { path: current.shared.path, id: current.shared.id, version: current.shared.version, deletedAt: current.shared.deleted ? "deleted" : void 0 };
            for (const local of current.locals.filter((row) => row.hash !== null)) {
              if (local.path === current.shared.path && !current.shared.deleted && local.hash === current.shared.sha256) continue;
              const saved = await this.#retireOriginal(identity(local.path), note, { explicitResolution: true, localOnly: true, localEventId: current.id });
              check5(saved, "\u5C1A\u5F85Obsidian\u5B89\u5168\u4FDD\u5B58\u6062\u590D\u7A3F\uFF0C\u539F\u64CD\u4F5C\u4ECD\u5728");
            }
            const adopted = structuredClone(this.#state), originals = adopted.blockedLifecycle.filter((row) => current.supersedes.includes(row.id));
            adopted.blockedLifecycle = adopted.blockedLifecycle.filter((row) => !current.supersedes.includes(row.id));
            for (const path of relatedPaths) {
              delete adopted.base[identity(path)];
              delete adopted.blocked[identity(path)];
            }
            const canonical = current.locals.find((row) => row.path === current.shared.path);
            if (!current.shared.deleted && canonical?.hash === current.shared.sha256) adopted.base[identity(current.shared.path)] = { path: current.shared.path, version: current.shared.version, hash: current.shared.sha256, noteId: current.shared.id };
            adopted.lifecycleReviews.push({ id: current.id, choice, proof: current.proof, originals, at: (/* @__PURE__ */ new Date()).toISOString() });
            adopted.lastRevision = current.revision;
            await this.#persist(adopted);
          }
          if (!this.#closed) await this.#pull(await this.#readRemote());
          if (!this.#closed) await this.#scan();
          return this.snapshot();
        });
      }
      async #inspect(path) {
        check5(!this.#closed, "\u865A\u6784\u7B14\u8BB0\u540C\u6B65\u5DF2\u505C\u6B62");
        const key = identity(path);
        check5(this.#state.blocked[key], "\u8FD9\u4EFD\u7B14\u8BB0\u6CA1\u6709\u5F85\u5904\u7406\u51B2\u7A81");
        const remote = await this.#readRemote();
        check5(!this.#closed, "\u865A\u6784\u7B14\u8BB0\u540C\u6B65\u5DF2\u505C\u6B62");
        const note = this.#remoteNote(remote, key), file = (await this.#files()).get(key);
        check5(note && file, "\u5F53\u524D\u5171\u4EAB\u7248\u6216\u672C\u673A\u6587\u4EF6\u4E0D\u5B58\u5728\uFF0C\u539F\u8BDD\u4FDD\u7559");
        const localContent = await this.#read(file);
        return { path: file.relative, localContent, localHash: noteDigest(localContent), sharedPath: note.path, sharedDeleted: !!note.deletedAt, noteId: noteStableId(note), sharedContent: note.content, sharedVersion: note.version, sharedHash: note.sha256, sharedRevision: remote.revision };
      }
      inspectConflict(path) {
        return this.#serial(() => this.#inspect(path));
      }
      resolveConflict(shown, choice) {
        shown = structuredClone(shown);
        return this.#serial(async () => {
          check5(this.#state.restoreReview?.status !== "pending", "\u8BF7\u5148\u6838\u5BF9\u672C\u673A\u5907\u4EFD\u6062\u590D\uFF0C\u518D\u5904\u7406\u6B63\u6587\u51B2\u7A81");
          check5(["keep-local", "use-shared", "keep-copy"].includes(choice), "\u8BF7\u9009\u62E9\u5DF2\u6838\u5BF9\u7684\u51B2\u7A81\u5904\u7406\u65B9\u5F0F");
          const current = await this.#inspect(shown.path), key = identity(shown.path);
          check5(current.localHash === shown.localHash && current.sharedVersion === shown.sharedVersion && current.sharedHash === shown.sharedHash && current.sharedPath === shown.sharedPath && current.sharedDeleted === shown.sharedDeleted, "\u6838\u5BF9\u540E\u7B14\u8BB0\u53C8\u6709\u53D8\u5316\uFF0C\u672A\u8986\u76D6\u4EFB\u4F55\u4E00\u4EFD\uFF0C\u8BF7\u91CD\u65B0\u67E5\u770B");
          if (choice === "keep-local" || choice === "keep-copy") {
            check5(choice !== "keep-local" || !current.sharedDeleted, "\u5171\u4EAB\u7B14\u8BB0\u5DF2\u5220\u9664\uFF1B\u53EF\u53E6\u5B58\u672C\u673A\u7A3F\u6216\u5148\u5728\u5171\u4EAB\u5165\u53E3\u6062\u590D");
            check5(choice !== "keep-copy" || current.sharedDeleted, "\u672A\u5220\u9664\u7684\u7B14\u8BB0\u53EF\u76F4\u63A5\u6838\u5BF9\u672C\u673A\u7A3F\u6216\u5171\u4EAB\u7A3F");
            check5(Buffer.byteLength(current.localContent, "utf8") <= 16e3, "\u672C\u673A\u539F\u6587\u8D85\u8FC716KB\uFF0C\u672A\u622A\u65AD\u6216\u63D0\u4EA4");
            const path = choice === "keep-copy" ? current.sharedPath.replace(/\.md$/iu, "") + "-\u672C\u673A\u526F\u672C-" + (0, import_node_crypto4.randomUUID)().slice(0, 8) + ".md" : current.sharedPath;
            const command = { id: "note-file-" + (0, import_node_crypto4.randomUUID)(), client: this.client, type: "putNote", path: canonicalNotePath(path), content: current.localContent, expectedVersion: choice === "keep-copy" ? 0 : current.sharedVersion };
            check5(Buffer.byteLength(JSON.stringify(command), "utf8") <= 32768, "\u64CD\u4F5C\u7F16\u7801\u8D85\u8FC7\u9996\u7248\u9650\u5236\uFF0C\u539F\u6587\u4E0E\u51B2\u7A81\u4FDD\u7559");
            const next = structuredClone(this.#state);
            delete next.blocked[key];
            next.pending.push({ command, hash: current.localHash, queuedAt: (/* @__PURE__ */ new Date()).toISOString(), attempted: false, explicitResolution: true, resolutionSource: current.path });
            next.lastRevision = current.sharedRevision;
            if (!this.#closed) await this.#persist(next);
            await this.#flush();
          } else if (current.sharedDeleted || current.sharedPath !== current.path) {
            const note = { path: current.sharedPath, id: current.noteId, version: current.sharedVersion, deletedAt: current.sharedDeleted ? "deleted" : void 0 };
            const recovery = await this.#retireOriginal(key, note, { explicitResolution: true });
            check5(recovery, "\u5C1A\u5F85Obsidian\u8BC6\u522B\u6216\u5B8C\u6210\u6062\u590D\u526F\u672C\uFF0C\u672C\u673A\u539F\u6587\u672A\u8986\u76D6");
            const next = structuredClone(this.#state);
            next.lastRevision = current.sharedRevision;
            next.resolutions ??= [];
            next.resolutions.push({ path: current.path, choice, localBackup: recovery.archive ? (0, import_node_path3.join)(this.vault, recovery.archive) : null, at: (/* @__PURE__ */ new Date()).toISOString() });
            if (!this.#closed) await this.#persist(next);
          } else {
            const localBackup = (0, import_node_path3.join)(this.vault, "\u5171\u4EAB\u7B14\u8BB0\u51B2\u7A81", canonicalNotePath(current.path).replace(/\.md$/iu, "") + "-" + (0, import_node_crypto4.randomUUID)() + ".md");
            await directory((0, import_node_path3.dirname)(localBackup));
            check5(!this.#closed, "\u865A\u6784\u7B14\u8BB0\u540C\u6B65\u5DF2\u505C\u6B62");
            await durable2(localBackup, current.localContent);
            await syncDirectory((0, import_node_path3.dirname)(localBackup));
            let applied = false;
            const indexed = await this.processLocal(current.path, (raw) => {
              applied = false;
              if (this.#closed || noteDigest(raw) !== shown.localHash) return raw;
              applied = true;
              return current.sharedContent;
            });
            check5(indexed && applied, "\u672C\u673A\u53C8\u6709\u7F16\u8F91\u6216\u5C1A\u672A\u7D22\u5F15\uFF0C\u672A\u8986\u76D6\uFF1B\u5DF2\u4FDD\u5B58\u6838\u5BF9\u65F6\u7684\u672C\u673A\u526F\u672C");
            const next = structuredClone(this.#state);
            delete next.blocked[key];
            next.base[key] = { path: current.path, version: current.sharedVersion, hash: current.sharedHash, noteId: current.noteId };
            next.lastRevision = current.sharedRevision;
            next.resolutions ??= [];
            next.resolutions.push({ path: current.path, choice, localBackup, at: (/* @__PURE__ */ new Date()).toISOString() });
            if (!this.#closed) await this.#persist(next);
          }
          if (!this.#closed) await this.#pull(await this.#readRemote());
          if (!this.#closed) await this.#scan();
          return this.snapshot();
        });
      }
      close() {
        if (this.#closing) return this.#closing;
        this.#closed = true;
        this.#closing = (async () => {
          try {
            await this.#tail;
          } catch {
          }
          await this.#release();
        })();
        return this.#closing;
      }
    };
  }
});

// prototypes/shared-lifeops/obsidian-lab/native-runtime.mjs
var native_runtime_exports = {};
__export(native_runtime_exports, {
  FictionalNotesFileClient: () => FictionalNotesFileClient,
  fictionalServiceOrigin: () => fictionalServiceOrigin,
  mirror: () => mirror_exports,
  pendingOriginalEntry: () => pendingOriginalEntry,
  prepareFictionalLab: () => prepareFictionalLab,
  workingBackupTools: () => file_backup_exports
});
module.exports = __toCommonJS(native_runtime_exports);

// prototypes/shared-lifeops/obsidian-lab/mirror.mjs
var mirror_exports = {};
__export(mirror_exports, {
  LAB_MARKER: () => LAB_MARKER,
  saveFictionalMirror: () => saveFictionalMirror,
  verifyLabVault: () => verifyLabVault
});
var import_node_crypto = require("node:crypto");
var import_promises = require("node:fs/promises");
var import_node_path = require("node:path");
var LAB_MARKER = "LIFEOPS_FICTIONAL_OBSIDIAN_LAB_V1\n";
var MIRROR_MARKER = "LIFEOPS_GENERATED_FICTIONAL_MIRROR_V1\n";
var baseNames = ["State.json", "Tasks.md", "Captures.md", "Conversations.md"];
var digest = (body) => (0, import_node_crypto.createHash)("sha256").update(body).digest("hex");
function check(value, message) {
  if (!value) throw Error(message);
}
async function writeDurable(path, body) {
  const handle = await (0, import_promises.open)(path, "wx", 384);
  try {
    await handle.writeFile(body);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function syncDir(path) {
  const handle = await (0, import_promises.open)(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
async function verifyLabVault(vault) {
  vault = (0, import_node_path.resolve)(vault);
  check(await (0, import_promises.realpath)(vault) === vault, "\u53EA\u5141\u8BB8\u76F4\u63A5\u6253\u5F00\u72EC\u7ACB\u865A\u6784\u5E93\uFF0C\u4E0D\u80FD\u4F7F\u7528\u7B26\u53F7\u94FE\u63A5");
  check(await (0, import_promises.readFile)((0, import_node_path.join)(vault, "FICTIONAL_LAB_ONLY"), "utf8") === LAB_MARKER, "\u5E93\u6CA1\u6709\u5168\u865A\u6784\u5B9E\u9A8C\u6807\u8BB0\uFF0C\u62D2\u7EDD\u542F\u7528");
  return vault;
}
async function saveFictionalMirror(vault, bundle) {
  vault = await verifyLabVault(vault);
  check(bundle?.fixtureOnly === true && Number.isSafeInteger(bundle.revision) && bundle.revision >= 0, "\u5BFC\u51FA\u4E0D\u5C5E\u4E8E\u865A\u6784\u670D\u52A1");
  check(bundle.files && baseNames.every((n) => typeof bundle.files[n] === "string"), "\u5BFC\u51FA\u6587\u4EF6\u4E0D\u5B8C\u6574");
  const state = JSON.parse(bundle.files["State.json"]);
  check(state.fixtureOnly === true && state.revision === bundle.revision && state.operations === void 0, "\u5BFC\u51FA\u7248\u672C\u4E0D\u4E00\u81F4");
  check(Array.isArray(state.notes ?? []) && Array.isArray(state.noteConflicts ?? []), "\u5BFC\u51FA\u7B14\u8BB0\u6E05\u5355\u65E0\u6548");
  const names = [...baseNames];
  if (state.morningProtocolVersion === 1) {
    check(typeof bundle.files["MorningBriefings.md"] === "string", "\u5BFC\u51FA\u7F3A\u5C11\u5171\u4EAB\u6668\u62A5");
    names.push("MorningBriefings.md");
  }
  for (const note of state.notes ?? []) {
    const path = note.path, parts = typeof path === "string" ? path.split("/") : [];
    check(parts.length > 0 && parts.length <= 8 && parts.every((p) => p && p !== "." && p !== ".." && !p.startsWith(".") && !/[\\:\u0000-\u001f]/u.test(p)) && /\.md$/iu.test(path), "\u5BFC\u51FA\u7B14\u8BB0\u8DEF\u5F84\u65E0\u6548");
    if (note.deletedAt) check(/^note-[a-zA-Z0-9-]{1,100}$/u.test(note.id), "\u5DF2\u5220\u9664\u7B14\u8BB0\u7F16\u53F7\u65E0\u6548");
    const name = note.deletedAt ? "DeletedNotes/" + note.id + ".md" : "Notes/" + path;
    check(typeof note.content === "string" && bundle.files[name] === note.content && digest(note.content) === note.sha256, "\u7B14\u8BB0\u539F\u6587\u4E0E\u6E05\u5355\u4E0D\u4E00\u81F4");
    names.push(name);
  }
  for (const conflict of state.noteConflicts ?? []) {
    check(/^note-conflict-[a-zA-Z0-9-]{1,80}$/u.test(conflict.id), "\u51B2\u7A81\u6587\u4EF6\u7F16\u53F7\u65E0\u6548");
    const name = "NoteConflicts/" + conflict.id + ".md";
    check(typeof conflict.content === "string" && bundle.files[name] === conflict.content, "\u51B2\u7A81\u539F\u8BDD\u4E0E\u6E05\u5355\u4E0D\u4E00\u81F4");
    names.push(name);
  }
  check(new Set(names.map((name) => name.normalize("NFC").toLowerCase())).size === names.length, "\u5BFC\u51FA\u8DEF\u5F84\u53D1\u751F\u5927\u5C0F\u5199\u6216Unicode\u51B2\u7A81");
  check(Object.keys(bundle.files).length === names.length && names.every((n) => typeof bundle.files[n] === "string"), "\u5BFC\u51FA\u6587\u4EF6\u4E0D\u5B8C\u6574");
  for (const name of names) check(bundle.sha256?.[name] === digest(bundle.files[name]), "\u5BFC\u51FA\u6821\u9A8C\u5931\u8D25\uFF1A" + name);
  const folder = (0, import_node_path.join)(vault, "LifeOps\u865A\u6784\u5171\u4EAB\u955C\u50CF");
  await (0, import_promises.mkdir)(folder, { recursive: true, mode: 448 });
  check(await (0, import_promises.realpath)(folder) === folder, "\u955C\u50CF\u76EE\u5F55\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
  const entries = await (0, import_promises.readdir)(folder);
  if (!entries.includes("GENERATED_ONLY")) {
    check(entries.length === 0, "\u955C\u50CF\u76EE\u5F55\u5DF2\u6709\u5176\u4ED6\u8D44\u6599");
    await writeDurable((0, import_node_path.join)(folder, "GENERATED_ONLY"), MIRROR_MARKER);
  }
  check(await (0, import_promises.readFile)((0, import_node_path.join)(folder, "GENERATED_ONLY"), "utf8") === MIRROR_MARKER, "\u955C\u50CF\u6807\u8BB0\u65E0\u6548");
  const fingerprint = digest(JSON.stringify(names.map((n) => [n, bundle.sha256[n]])));
  let prior;
  try {
    prior = JSON.parse(await (0, import_promises.readFile)((0, import_node_path.join)(folder, "CURRENT.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (prior) {
    check(Number.isSafeInteger(prior.revision) && prior.fixtureOnly === true, "\u955C\u50CF\u7248\u672C\u6307\u9488\u65E0\u6548");
    if (prior.revision > bundle.revision) return { revision: prior.revision, ignoredOlder: true };
    if (prior.revision === bundle.revision) {
      check(prior.fingerprint === fingerprint, "\u540C\u4E00\u7248\u672C\u7684\u5BFC\u51FA\u5185\u5BB9\u4E0D\u540C");
      return { ...prior, replayed: true };
    }
  }
  const generation = "version-" + bundle.revision + "-" + (0, import_node_crypto.randomUUID)(), directory2 = (0, import_node_path.join)(folder, generation);
  await (0, import_promises.mkdir)(directory2, { mode: 448 });
  const directories = /* @__PURE__ */ new Set([directory2]);
  for (const name of names) {
    const target = (0, import_node_path.join)(directory2, name);
    await (0, import_promises.mkdir)((0, import_node_path.dirname)(target), { recursive: true, mode: 448 });
    await writeDurable(target, bundle.files[name]);
    for (let parent = (0, import_node_path.dirname)(target); parent.startsWith(directory2); parent = (0, import_node_path.dirname)(parent)) {
      directories.add(parent);
      if (parent === directory2) break;
    }
  }
  for (const path of [...directories].sort((a, b) => b.length - a.length)) await syncDir(path);
  const pointer = { fixtureOnly: true, revision: bundle.revision, generation, fingerprint, files: names };
  const temporary = (0, import_node_path.join)(folder, ".CURRENT-" + (0, import_node_crypto.randomUUID)());
  await writeDurable(temporary, JSON.stringify(pointer, null, 2) + "\n");
  await (0, import_promises.rename)(temporary, (0, import_node_path.join)(folder, "CURRENT.json"));
  await syncDir(folder);
  return { ...pointer, replayed: false };
}

// prototypes/shared-lifeops/obsidian-lab/native-runtime.mjs
init_file_client();

// prototypes/shared-lifeops/client-history.mjs
init_recovery_proof();
async function pendingOriginalEntry({ error, source: source2, queue, subtle = crypto.subtle }) {
  if (error?.status !== 503 || error.code !== "CORE_PENDING_ORIGINAL" || typeof source2?.serviceSpace !== "string" || !validServiceCheckpoint(source2.serviceHistory) || source2.lastRevision !== source2.serviceHistory.revision) return null;
  const hint = error.pendingOriginal, scope = error.pendingSource;
  if (!hint || !scope || scope.serviceSpace !== source2.serviceSpace || (scope.serviceRealm ?? null) !== (source2.serviceRealm ?? null) || !validServiceCheckpoint(scope.historyAt) || scope.historyAt.revision !== source2.serviceHistory.revision || scope.historyAt.head !== source2.serviceHistory.head || !Number.isSafeInteger(hint.baseRevision) || hint.baseRevision < source2.lastRevision) return null;
  const matches = queue.filter((row2) => row2.status === "pending" && row2.id === hint.operationId && row2.command?.id === row2.id && row2.command.client === hint.client);
  if (matches.length !== 1 || !/^[a-f0-9]{64}$/u.test(hint.commandSha256 ?? "")) return null;
  const row = matches[0], hash = [...new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(row.command))))].map((n) => n.toString(16).padStart(2, "0")).join("");
  return hash === hint.commandSha256 ? row : null;
}

// prototypes/shared-lifeops/obsidian-lab/service-endpoint.mjs
var ipv4 = (name) => /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/u.test(name) && name.split(".").every((part) => Number(part) <= 255);
function fictionalPrivateAddress(name) {
  if (!ipv4(name)) return false;
  const [a, b] = name.split(".").map(Number);
  return a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
}
var reservedName = (name) => /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:test|invalid)$/u.test(name) && name.length <= 253;
function fictionalServiceOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error("\u5168\u865A\u6784\u670D\u52A1\u5730\u5740\u65E0\u6548");
  }
  if (typeof value !== "string" || url.origin !== value || url.pathname !== "/" || url.username || url.password || url.search || url.hash || !["http:", "https:"].includes(url.protocol) || !(url.hostname === "127.0.0.1" || url.protocol === "https:" && (fictionalPrivateAddress(url.hostname) || reservedName(url.hostname)))) {
    throw Error("\u53EA\u63A5\u53D7\u672C\u673A\u5168\u865A\u6784\u670D\u52A1\uFF0C\u6216\u660E\u786E\u914D\u7F6E\u7684\u79C1\u7F51/\u4FDD\u7559\u57DF\u540DHTTPS\u5B9E\u9A8C\u5165\u53E3");
  }
  return url;
}

// prototypes/shared-lifeops/obsidian-lab/native-runtime.mjs
init_file_backup();

// prototypes/shared-lifeops/obsidian-lab/prepare-lab.mjs
var import_promises4 = require("node:fs/promises");
var import_node_path4 = require("node:path");
var import_node_url = require("node:url");
var source = (0, import_node_path4.dirname)((0, import_node_url.fileURLToPath)(__nativeImportMetaUrl));
async function prepareFictionalLab({ folder, origin, client, deviceToken, dependencyRoot = (0, import_node_path4.resolve)(source, "..") }) {
  const url = fictionalServiceOrigin(origin);
  if (!["mac-a", "mac-b"].includes(client)) throw Error("\u53EA\u63A5\u53D7\u672C\u673A\u5168\u865A\u6784\u670D\u52A1\u53CA Mac \u5165\u53E3");
  if (deviceToken !== void 0 && (typeof deviceToken !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(deviceToken))) throw Error("\u8BBE\u5907\u63A5\u5165\u8BBE\u7F6E\u683C\u5F0F\u65E0\u6548");
  folder = (0, import_node_path4.resolve)(folder);
  await (0, import_promises4.mkdir)((0, import_node_path4.dirname)(folder), { recursive: true, mode: 448 });
  folder = (0, import_node_path4.join)(await (0, import_promises4.realpath)((0, import_node_path4.dirname)(folder)), folder.slice((0, import_node_path4.dirname)(folder).length + 1));
  await (0, import_promises4.mkdir)(folder, { recursive: true, mode: 448 });
  if (await (0, import_promises4.realpath)(folder) !== folder) throw Error("\u865A\u6784\u5E93\u4E0D\u80FD\u662F\u7B26\u53F7\u94FE\u63A5");
  if ((await (0, import_promises4.readdir)(folder)).length) throw Error("\u4EC5\u53EF\u521B\u5EFA\u7A7A\u7684\u72EC\u7ACB\u865A\u6784\u5E93");
  await (0, import_promises4.writeFile)((0, import_node_path4.join)(folder, "FICTIONAL_LAB_ONLY"), LAB_MARKER, { flag: "wx", mode: 384 });
  const obsidian = (0, import_node_path4.join)(folder, ".obsidian"), plugin = (0, import_node_path4.join)(obsidian, "plugins/lifeops-shared-fictional-lab");
  await (0, import_promises4.mkdir)(plugin, { recursive: true, mode: 448 });
  for (const name of ["main.js", "manifest.json", "mirror.mjs", "prepare-lab.mjs", "service-endpoint.mjs", "native-runtime.cjs", "native-runtime-build.json"]) await (0, import_promises4.writeFile)((0, import_node_path4.join)(plugin, name), await (0, import_promises4.readFile)((0, import_node_path4.join)(source, name)), { flag: "wx", mode: 384 });
  for (const name of ["file-client.mjs", "file-backup.mjs", "notes.mjs", "recovery-proof.mjs", "client-history.mjs"]) await (0, import_promises4.writeFile)((0, import_node_path4.join)(plugin, name), await (0, import_promises4.readFile)((0, import_node_path4.join)(dependencyRoot, name)), { flag: "wx", mode: 384 });
  await (0, import_promises4.writeFile)((0, import_node_path4.join)(plugin, "data.json"), JSON.stringify({ origin, client, ...url.protocol === "https:" ? { requireHttps: true } : {}, ...deviceToken ? { deviceToken } : {} }, null, 2) + "\n", { flag: "wx", mode: 384 });
  await (0, import_promises4.writeFile)((0, import_node_path4.join)(obsidian, "community-plugins.json"), JSON.stringify(["lifeops-shared-fictional-lab"]) + "\n", { flag: "wx", mode: 384 });
  await (0, import_promises4.writeFile)((0, import_node_path4.join)(obsidian, "app.json"), JSON.stringify({ alwaysUpdateLinks: false }) + "\n", { flag: "wx", mode: 384 });
  await (0, import_promises4.writeFile)((0, import_node_path4.join)(folder, "\u5F00\u59CB\u4F7F\u7528.md"), "# LifeOps \u4E09\u7AEF\u5168\u865A\u6784\u5B9E\u9A8C\n\n\u901A\u8FC7\u547D\u4EE4\u9762\u677F\u6253\u5F00\u201CLifeOps \u4E09\u7AEF\u865A\u6784\u5B9E\u9A8C\u201D\u3002\u624B\u673A\u5165\u53E3\u4F7F\u7528\u540C\u4E00\u5171\u4EAB\u670D\u52A1\u3002\n\n\u8FD9\u91CC\u4EC5\u653E\u865A\u6784\u8BB0\u5F55\u3002\u5171\u4EAB\u7B14\u8BB0\u76EE\u5F55\u4E2D\u7684\u65B0\u589E\u3001\u6B63\u6587\u4FEE\u6539\u3001\u6539\u540D\u548C\u5220\u9664\u6309\u7248\u672C\u56DE\u4F20\uFF1B\u79BB\u7EBF\u5F85\u53D1\u6301\u4E45\u4FDD\u7559\uFF0C\u51B2\u7A81\u4ECE\u201C\u7B14\u8BB0\u540C\u6B65\u4E0E\u5F85\u6838\u5BF9\u201D\u67E5\u770B\u53CC\u65B9\u539F\u6587\u548C\u6587\u4EF6\u64CD\u4F5C\u3002\u539F\u751F\u548C\u5B9E\u4F53\u8BBE\u5907\u4ECD\u5F85\u9A8C\u6536\u3002\n\n\u4ECE\u201C\u8BBE\u5907\u4E0E\u63A5\u5165\u201D\u6838\u5BF9\u5F53\u524D\u5165\u53E3\uFF1B\u7BA1\u7406\u5165\u53E3\u53EF\u751F\u6210\u53E6\u4E00\u7AEF\u7684\u4E00\u6B21\u6027\u63A5\u5165\u7801\u5E76\u9010\u53F0\u64A4\u9500\u3002\u63A5\u5165\u51ED\u8BC1\u53EA\u7559\u5728\u63D2\u4EF6\u8BBE\u7F6E\uFF0C\u4E0D\u968F\u5171\u4EAB\u7B14\u8BB0\u6216\u670D\u52A1\u4E1A\u52A1\u5907\u4EFD\u5BFC\u51FA\u3002\n\n\u547D\u4EE4\u9762\u677F\u53EF\u5907\u4EFD\u672C\u673A\u5DE5\u4F5C\u526F\u672C\u4E0E\u5F85\u53D1\uFF0C\u6216\u9884\u89C8\u5907\u4EFD\u540E\u6062\u590D\u5230\u65B0\u7684\u72EC\u7ACB\u865A\u6784\u5E93\u3002\u6062\u590D\u4E0D\u5E26\u767B\u5F55\uFF0C\u5148\u6838\u5BF9\u6062\u590D\u518D\u7EE7\u7EED\u4E0A\u4F20\uFF1B\u539F\u6709\u5E93\u4FDD\u7559\u3002\n\n\u5171\u4EAB\u526F\u672C\u5728 LifeOps\u865A\u6784\u5171\u4EAB\u955C\u50CF\uFF0C\u6BCF\u4EE3\u4FDD\u7559\u8BB0\u5F55\u3001\u9010\u7BC7\u7B14\u8BB0\u548C\u51B2\u7A81\u539F\u8BDD\u526F\u672C\uFF0CCURRENT.json \u6807\u660E\u6700\u65B0\u5B8C\u6574\u7248\u672C\u3002\u8BF7\u5728\u5171\u4EAB\u5165\u53E3\u4FEE\u6539\u4EFB\u52A1\uFF1B\u955C\u50CF\u4E2D\u7684 Markdown \u4F9B\u79BB\u7EBF\u9605\u8BFB\u3002\n", { flag: "wx", mode: 384 });
  return { fixtureOnly: true, folder, client, origin, plugin: "lifeops-shared-fictional-lab", nativeVerified: false };
}
async function main() {
  const args = process.argv.slice(2);
  if (args.shift() !== "--fictional") throw Error("\u5FC5\u987B\u660E\u786E\u6307\u5B9A --fictional");
  const config = {};
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] === "--folder") config.folder = args[i + 1];
    else if (args[i] === "--origin") config.origin = args[i + 1];
    else if (args[i] === "--client") config.client = args[i + 1];
    else throw Error("\u672A\u77E5\u53C2\u6570");
  }
  console.log(JSON.stringify(await prepareFictionalLab(config)));
}
if (process.argv[1] && __nativeImportMetaUrl === (0, import_node_url.pathToFileURL)((0, import_node_path4.resolve)(process.argv[1])).href) void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  FictionalNotesFileClient,
  fictionalServiceOrigin,
  mirror,
  pendingOriginalEntry,
  prepareFictionalLab,
  workingBackupTools
});
