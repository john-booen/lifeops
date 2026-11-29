import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openFictionalCoreHost, fixtureReply} from './host.mjs';
import {openFictionalTurnMailbox} from './turn-mailbox.mjs';

export async function runFictionalCoreDemo({folder, bundleDirectory}) {
  const host = await openFictionalCoreHost({folder, bundleDirectory, create: true});
  try {
    const mailbox = await openFictionalTurnMailbox(host), now = '2026-11-24T09:00:00+08:00';
    const request = (id, client, content, responses = []) => ({id, client, conversationId: 'fictional-paper-crane', content, now, responses});
    const phone = await mailbox.submit(request('demo-phone-create', 'phone', '将虚构纸鹤周整理存成11月24日至30日分次完成的期间任务，没有另设硬截止。', [
      fixtureReply('', [{id: 'demo-period-task', name: 'create_task', arguments: {title: '虚构纸鹤周整理', date: '2026-11-24', endDate: '2026-11-30', scheduleMode: 'window'}}]),
      fixtureReply('已保存这项期间任务。')
    ]));
    const task = (await host.store.readTaskDb({readOnly: true})).tasks[0];
    const macB = await mailbox.submit(request('demo-mac-b-complete', 'mac-b', '把刚才保存的虚构纸鹤周整理标记完成。', [
      fixtureReply('', [{id: 'demo-complete-task', name: 'complete_task', arguments: {taskIdOrTitle: task.id}}]), fixtureReply('已标记完成。')
    ]));
    const macA = await mailbox.submit(request('demo-mac-a-read', 'mac-a', '今天有哪些未完成的任务？'));
    const beforeReplay = await host.files.app.vault.read(host.store.getFile(host.store.taskDbPath()));
    const replay = await mailbox.submit(phone.request);
    const unchanged = beforeReplay === await host.files.app.vault.read(host.store.getFile(host.store.taskDbPath()));
    return {fixtureOnly: true, logicalClientsOnly: true, model: 'scripted, no network', coreVersion: host.manifest.coreVersion,
      coreCommit: host.manifest.coreCommit, coreBundleSha256: host.manifest.sha256,
      phone: {status: phone.status, receipts: phone.result.receipts}, macB: {status: macB.status, receipts: macB.result.receipts},
      macA: {status: macA.status, text: macA.result.text}, sharedHistoryEntries: mailbox.getHistory('fictional-paper-crane').length,
      replayPreservedFacts: unchanged && replay.status === 'complete', tasks: (await host.store.readTaskDb({readOnly: true})).tasks,
      canonicalTaskPath: host.store.taskDbPath(), canonicalLedgerPath: new host.core.OperationLedger(host.store).filePath,
      limitations: ['This standalone CLI does not operate browser or native windows; shared HTTP/UI checks are separate', 'No real model, physical devices, credentials or cloud', 'Interrupted turns are reviewed from receipts; they are never automatically rerun']};
  } finally { await host.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [flag, folder, bundleDirectory, ...extra] = process.argv.slice(2);
  if (flag !== '--fictional' || !folder || !bundleDirectory || extra.length) throw Error('Usage: node demo.mjs --fictional EMPTY_FOLDER CORE_BUNDLE_FOLDER');
  console.log(JSON.stringify(await runFictionalCoreDemo({folder: resolve(folder), bundleDirectory: resolve(bundleDirectory)}), null, 2));
}
