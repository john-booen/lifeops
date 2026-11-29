import {constants, lstatSync, readdirSync, readFileSync, realpathSync, openSync, closeSync, fstatSync} from 'node:fs';
import {mkdir, open, unlink, rename, readdir,link} from 'node:fs/promises';
import {resolve, join, dirname, basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {claimCoreWriter} from './writer-lock.mjs';

export const CORE_FIXTURE_MARKER = 'LIFEOPS_FICTIONAL_CORE_V1\n';
const unsupported = () => { throw Error('This fictional file host does not implement desktop UI'); };
async function syncDirectory(path) { const handle = await open(path, 'r'); try { await handle.sync(); } finally { await handle.close(); } }
const missing = error => error?.code === 'ENOENT';

/** Dedicated fictional directory; never accepts an existing unmarked vault. Single writer. */
export async function openFictionalFileVault({folder, core, create = false}) {
  let root = resolve(folder);
  if (create) {
    await mkdir(root, {recursive: true, mode: 0o700});
    if (lstatSync(root).isSymbolicLink()) throw Error('Fixture root must not be a symlink');
    root = realpathSync(root); // macOS /var is an OS alias for /private/var.
    if ((await readdir(root)).length) throw Error('Only a completely empty folder may become a fictional core vault');
    const marker = await open(join(root, '.lifeops-fictional-core'), 'wx', 0o600);
    try { await marker.writeFile(CORE_FIXTURE_MARKER); await marker.sync(); } finally { await marker.close(); }
    await syncDirectory(root);
  }
  if (lstatSync(root).isSymbolicLink() || !lstatSync(root).isDirectory()) throw Error('Fixture root must be a real directory');
  root = realpathSync(root);
  const rootIdentity = lstatSync(root);
  const markerPath = join(root, '.lifeops-fictional-core'), markerStat = lstatSync(markerPath);
  if (!markerStat.isFile() || markerStat.nlink !== 1 || readFileSync(markerPath, 'utf8') !== CORE_FIXTURE_MARKER) throw Error('Missing fictional core marker');
  const releaseWriter = await claimCoreWriter(root);
  // An interrupted exclusive publication may leave only its owned temporary
  // link. Remove that link under the newly acquired writer lock; final bytes
  // are never rewritten, and native recovery/retained files are not touched.
  const discardTemps=async folder=>{
    const names=await readdir(folder);let changed=false;
    for(const name of names.filter(n=>/^\.core-(?:create|write)-[a-f0-9-]{36}$/u.test(n))){const path=join(folder,name),stat=lstatSync(path);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Owned temporary fixture path changed');await unlink(path);changed=true;}
    if(changed)await syncDirectory(folder);
    for(const name of names.filter(n=>!n.startsWith('.'))){const path=join(folder,name),stat=lstatSync(path);if(stat.isSymbolicLink())throw Error('Fixture data must not contain symlinks');if(stat.isDirectory())await discardTemps(path);}
  };
  try{await discardTemps(root);}catch(error){await releaseWriter();throw error;}
  let closed = false, mutationTail = Promise.resolve();
  const assertOpen = () => {
    if (closed) throw Error('Fictional core vault is closed');
    const currentRoot = lstatSync(root);
    if (realpathSync(root) !== root || currentRoot.ino !== rootIdentity.ino || currentRoot.dev !== rootIdentity.dev
      || readFileSync(markerPath, 'utf8') !== CORE_FIXTURE_MARKER) throw Error('Fixture boundary changed');
    const stat = lstatSync(markerPath);
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Fixture marker changed');
  };
  const diskPath = (path, {allowMissing = false, allowRoot = false} = {}) => {
    assertOpen();
    if (path === '' && allowRoot) return root;
    if (typeof path !== 'string' || !path || path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/u.test(path)
      || /[\p{Cc}\p{Cf}]/u.test(path) || path.split('/').some(part => !part || part.startsWith('.'))) throw Error('Path must stay inside fictional core data');
    let target = root;
    for (const part of path.split('/')) {
      target = join(target, part);
      try {
        const stat = lstatSync(target);
        if (stat.isSymbolicLink() || !stat.isFile() && !stat.isDirectory() || stat.isFile() && stat.nlink !== 1) throw Error('Links and special files are not supported in fictional core data');
      } catch (error) { if (!(allowMissing && missing(error))) throw error; }
    }
    return target;
  };
  const info = path => {
    let full; try { full = diskPath(path); } catch (error) { if (missing(error)) return null; throw error; }
    const stat = lstatSync(full), name = basename(path);
    if (stat.isDirectory()) {
      const folder = Object.assign(new core.TFolder(), {path, name});
      // An existence lookup must not recursively enumerate the entire proof
      // archive. Obsidian callers that need children get a checked immediate
      // listing on access; nested folders remain lazy as well.
      Object.defineProperty(folder, 'children', {enumerable: true, configurable: true,
        get: () => readdirSync(diskPath(path)).filter(name => !name.startsWith('.')).map(name => info(path + '/' + name))});
      return folder;
    }
    const dot = name.lastIndexOf('.');
    return Object.assign(new core.TFile(), {path, name, basename: dot > 0 ? name.slice(0, dot) : name,
      extension: dot > 0 ? name.slice(dot + 1) : '', stat: {ctime: stat.ctimeMs, mtime: stat.mtimeMs, size: stat.size}});
  };
  const readBytes = async file => {
    const handle = await open(diskPath(file.path), constants.O_RDONLY | constants.O_NOFOLLOW);
    try { const stat = await handle.stat(); if (!stat.isFile() || stat.nlink !== 1) throw Error('Only normal unlinked fixture files can be read'); return await handle.readFile(); }
    finally { await handle.close(); }
  };
  const read = async file => (await readBytes(file)).toString('utf8');
  const enqueue = action => {
    assertOpen(); const pending = mutationTail.then(() => { assertOpen(); return action(); });
    mutationTail = pending.catch(() => {}); return pending;
  };
  const atomicReplace = async (path, value) => {
    if (typeof value !== 'string') throw Error('File contents must be text');
    const full = diskPath(path), temporary = join(dirname(full), '.core-write-' + randomUUID());
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(value, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    try { diskPath(path); await rename(temporary, full); await syncDirectory(dirname(full)); }
    finally { await unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
  };
  const vault = {
    getName: () => 'LifeOps Fictional Shared Core',
    getAbstractFileByPath: info,
    getFileByPath(path) { const file = info(path); return file instanceof core.TFile ? file : null; },
    read, cachedRead: read,
    async readBinary(file) { const bytes = await readBytes(file); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    createFolder(path) { return enqueue(async () => { const full = diskPath(path, {allowMissing: true}); await mkdir(full, {mode: 0o700}); await syncDirectory(dirname(full)); return info(path); }); },
    create(path, value) { return enqueue(async () => {
      if (typeof value !== 'string') throw Error('File contents must be text');
      const full = diskPath(path, {allowMissing: true}),temporary=join(dirname(full),'.core-create-'+randomUUID()),handle = await open(temporary, 'wx', 0o600);
      try { await handle.writeFile(value, 'utf8'); await handle.sync(); } finally { await handle.close(); }
      try{diskPath(path,{allowMissing:true});await link(temporary,full);await unlink(temporary);await syncDirectory(dirname(full));return info(path);}
      finally{await unlink(temporary).catch(error=>{if(!missing(error))throw error;});}
    }); },
    modify(file, value) { return enqueue(() => atomicReplace(file.path, value)); },
    process(file, updater) { return enqueue(async () => { const next = updater(await read(file)); if (typeof next !== 'string') throw Error('Vault.process requires a synchronous text updater'); await atomicReplace(file.path, next); return next; }); },
    delete(file) { return enqueue(async () => { const full = diskPath(file.path); if (!lstatSync(full).isFile()) throw Error('Directory deletion is not supported'); await unlink(full); await syncDirectory(dirname(full)); }); },
    rename(file, path) { return enqueue(async () => {
      const from = diskPath(file.path), to = diskPath(path, {allowMissing: true});
      try { lstatSync(to); throw Error('Destination already exists'); } catch (error) { if (!missing(error)) throw error; }
      await rename(from, to); await syncDirectory(dirname(from)); if (dirname(to) !== dirname(from)) await syncDirectory(dirname(to));
      Object.assign(file, info(path));
    }); },
    getMarkdownFiles() {
      const walk = folder => readdirSync(diskPath(folder, {allowRoot: true})).filter(name => !name.startsWith('.')).flatMap(name => {
        const path = folder ? folder + '/' + name : name, file = info(path);
        return file instanceof core.TFolder ? walk(path) : file.extension === 'md' ? [file] : [];
      }); return walk('');
    }
  };
  // One checked scan avoids reopening the same immutable chunks for every
  // historical receipt. A changed inode, ctime, mtime, size or link count is
  // never served from cache, including an in-place edit with restored mtime.
  const proofCache = new Map();
  const proofStamp = stat => [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size, stat.nlink].join(':');
  const readOperationProofSnapshot = async ledgerPath => {
    const prefix = ledgerPath.slice(0, ledgerPath.lastIndexOf('/')) + '/Proofs/v1/';
    const base = diskPath(prefix.slice(0, -1), {allowMissing: true}), values = new Map(), seen = new Set();
    const walk = (folder, relative = '') => {
      const directory = lstatSync(folder);
      if (!directory.isDirectory() || directory.isSymbolicLink()) throw Error('Proof directory changed');
      for (const name of readdirSync(folder)) {
        const path = relative + name, full = join(folder, name), stat = lstatSync(full, {bigint: true});
        if (stat.isSymbolicLink()) throw Error('Proof links are not supported');
        if (!relative && /^[a-f0-9]{2}$/u.test(name) && stat.isDirectory()) { walk(full, name + '/'); continue; }
        const match = /^([a-f0-9]{2})\/([a-f0-9]{64})\.json$/u.exec(path);
        if (!match || match[1] !== match[2].slice(0, 2) || !stat.isFile() || stat.nlink !== 1n) throw Error('Proof node path changed');
        const key = prefix + path, stamp = proofStamp(stat); seen.add(key);
        let cached = proofCache.get(key);
        if (!cached || cached.stamp !== stamp) {
          const fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            const before = fstatSync(fd, {bigint: true});
            if (!before.isFile() || before.nlink !== 1n || proofStamp(before) !== stamp) throw Error('Proof changed while opening');
            const text = readFileSync(fd, 'utf8');
            if (proofStamp(fstatSync(fd, {bigint: true})) !== stamp || proofStamp(lstatSync(full, {bigint: true})) !== stamp) throw Error('Proof changed while reading');
            cached = {stamp, value: JSON.parse(text)}; proofCache.set(key, cached);
          } finally { closeSync(fd); }
        }
        values.set(key, cached.value);
      }
    };
    let published = true;
    try { lstatSync(base); } catch (error) { if (!missing(error)) throw error; published = false; }
    if (published) walk(base);
    for (const key of proofCache.keys()) if (!seen.has(key)) proofCache.delete(key);
    diskPath(prefix.slice(0, -1), {allowMissing: true});
    return async path => values.get(path) ?? null;
  };
  vault.adapter = {getBasePath: () => root, readOperationProofSnapshot, exists: async path => { try { diskPath(path); return true; } catch (error) { if (missing(error)) return false; throw error; } },
    read: path => read({path}), readBinary: path => vault.readBinary({path}),
    stat: async path => { try { const stat = lstatSync(diskPath(path)); return {type: stat.isDirectory() ? 'folder' : 'file', ctime: stat.ctimeMs, mtime: stat.mtimeMs, size: stat.size}; } catch (error) { if (missing(error)) return null; throw error; } }};
  const metadataCache = {
    getFileCache(file) {
      const text = readFileSync(diskPath(file.path), 'utf8'), match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text);
      return {frontmatter: match ? core.parseYaml(match[1]) : undefined};
    },
    getFirstLinkpathDest(path, source = '') {
      for (const candidate of [path, path + '.md', join(dirname(source), path), join(dirname(source), path + '.md')]) {
        if (candidate.startsWith('./')) continue;
        const file = vault.getFileByPath(candidate); if (file) return file;
      }
      return null;
    }
  };
  return {fixtureOnly: true, root, app: {vault, metadataCache, workspace: new Proxy({}, {get: () => unsupported}), fileManager: new Proxy({}, {get: () => unsupported})},
    async snapshotFiles() {
      await mutationTail; assertOpen(); const files = []; let total = 0;
      const walk = async folder => {
        for (const name of readdirSync(diskPath(folder, {allowRoot: true})).filter(name => !name.startsWith('.')).sort()) {
          const path = folder ? folder + '/' + name : name, entry = info(path);
          if (entry instanceof core.TFolder) await walk(path);
          else { const bytes = await readBytes(entry); total += bytes.length; if (total > 24_000_000 || files.length >= 10000) throw Error('Fictional core backup exceeds its size limit'); files.push({path, bytes}); }
        }
      }; await walk(''); return files;
    },
    async close() { if (closed) return; await mutationTail; await releaseWriter(); closed = true; }};
}
