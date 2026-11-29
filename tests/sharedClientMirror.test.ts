import { afterEach, expect, it } from 'vitest';
import { mkdtemp, realpath, writeFile, readFile, readdir, rm, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { LAB_MARKER, saveFictionalMirror } from '../src/features/sharedClient/runtime/obsidian-lab/mirror.mjs';
const roots: string[] = [];
afterEach(async () => { for (const path of roots.splice(0)) await rm(path, {recursive: true, force: true}); });
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lifeops-client-mirror-'))); roots.push(root);
  await writeFile(join(root, 'FICTIONAL_LAB_ONLY'), LAB_MARKER);
  return {root, folder: join(root, 'LifeOps虚构共享镜像')};
}
function bundle(revision: number) {
  const files = {'State.json': JSON.stringify({fixtureOnly: true, revision, tasks: [{title: '虚构纸鹤' + revision}], notes: []}), 'Tasks.md': '虚构任务' + revision, 'Captures.md': '虚构原话', 'Conversations.md': '虚构对话'};
  return {fixtureOnly: true as const, revision, files, sha256: Object.fromEntries(Object.entries(files).map(([path, body]) => [path, createHash('sha256').update(body).digest('hex')]))};
}
it('40 actual exported revisions retain current and previous generated generations', async () => {
  const f = await fixture();
  for (let n = 1; n <= 40; n++) await saveFictionalMirror(f.root, bundle(n));
  const generations = (await readdir(f.folder)).filter(n => n.startsWith('version-'));
  expect(generations.length).toBe(2);
  expect(generations.map(n => n.split('-')[1]).sort()).toEqual(['39', '40']);
  const current = JSON.parse(await readFile(join(f.folder, 'CURRENT.json'), 'utf8'));
  expect(await readFile(join(f.folder, current.generation, 'Tasks.md'), 'utf8')).toBe('虚构任务40');
  expect((await saveFictionalMirror(f.root, bundle(40))).replayed).toBe(true);
  expect((await saveFictionalMirror(f.root, bundle(39))).ignoredOlder).toBe(true);
});
it('preserves edited replicas, unknown files and symlink targets while updating the current pointer', async () => {
  const f = await fixture(), first = await saveFictionalMirror(f.root, bundle(1));
  await writeFile(join(f.folder, first.generation!, 'Tasks.md'), '虚构本机手改原文');
  const second = await saveFictionalMirror(f.root, bundle(2));
  await mkdir(join(f.folder, second.generation!, '本机新增空目录'));
  const third = await saveFictionalMirror(f.root, bundle(3));
  await writeFile(join(f.folder, third.generation!, '本机原稿.md'), '虚构原稿必须保留');
  const outside = join(f.root, '其他本机资料'); await mkdir(outside); await writeFile(join(outside, '保留.md'), '虚构外部原文');
  const linked = 'version-0-00000000-0000-0000-0000-000000000000'; await symlink(outside, join(f.folder, linked));
  const final = await saveFictionalMirror(f.root, bundle(4)); await saveFictionalMirror(f.root, bundle(5));
  expect(final.retainedUnrecognizedGenerations).toContain(first.generation);
  expect(await readFile(join(f.folder, first.generation!, 'Tasks.md'), 'utf8')).toBe('虚构本机手改原文');
  expect(await readdir(join(f.folder, second.generation!, '本机新增空目录'))).toEqual([]);
  expect(await readFile(join(f.folder, third.generation!, '本机原稿.md'), 'utf8')).toBe('虚构原稿必须保留');
  expect(await readFile(join(outside, '保留.md'), 'utf8')).toBe('虚构外部原文');
});
it('refuses a corrupt export and preserves the previous readable version', async () => {
  const f = await fixture(); await saveFictionalMirror(f.root, bundle(1));
  const before = await readFile(join(f.folder, 'CURRENT.json'), 'utf8'), bad = bundle(2); bad.files['Tasks.md'] = '虚构被篡改内容';
  await expect(saveFictionalMirror(f.root, bad)).rejects.toThrow('校验失败');
  expect(await readFile(join(f.folder, 'CURRENT.json'), 'utf8')).toBe(before);
});
