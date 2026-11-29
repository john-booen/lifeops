import {createHash} from 'node:crypto';
import {openTurnStorage} from './turn-storage.mjs';

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const digest = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const clients = new Set(['mac-a', 'mac-b', 'phone']);
const copy = value => structuredClone(value);

/** Durable request/result transport only. Facts and undo remain owned by LifeOpsStore. */
export async function openFictionalTurnMailbox(host) {
  const storage=await openTurnStorage(host),document=storage.document;let tail=Promise.resolve();
  const serial = action => { const run = tail.then(action); tail = run.catch(() => {}); return run; };
  const update = async (id, patch) => {
    const job = document.jobs.find(row => row.request.id === id);
    if (!job) throw Error('Fictional request does not exist'); return storage.update({...copy(job),...patch});
  };
  const history = conversationId => document.jobs.filter(job => job.request.conversationId === conversationId && ['complete', 'reviewed'].includes(job.status)).flatMap(job => [
    {role: 'user', content: job.request.content},
    {role: 'assistant', content: (job.result ?? job.review).text, receipts: (job.result ?? job.review).receipts,
      ...((job.result ?? job.review).confirmations ? {actions: (job.result ?? job.review).confirmations} : {})}
  ]);
  const review = async id => {
    const job = document.jobs.find(row => row.request.id === id);
    if (!job) throw Error('Fictional request does not exist');
    if (job.status === 'complete') return copy(job);
    if (!['running', 'interrupted', 'reviewed'].includes(job.status)) throw Error('This request has not been dispatched');
    const writes = job.calls.filter(call => host.core.getLifeOpsTool(call.name)?.safety === 'direct-write');
    const ledger = new host.core.OperationLedger(host.store), settled = await ledger.readSettledOperations(writes.map(call => call.id));
    const verified = [], reverted = [], unverified = [];
    for (const call of writes) {
      const record = settled.verified.get(call.id);
      if (settled.reverted.has(call.id)) reverted.push(call.id);
      else if (record && record.toolName === call.name) verified.push({operationId: call.id, toolName: call.name, output: record.output});
      else unverified.push(call.id);
    }
    const receipts = verified.map(({operationId}) => ({operationId}));
    const text = `本次回复未完整结束。已从任务账本核对 ${verified.length} 项已保存、${reverted.length} 项已撤销；${unverified.length} 项未取得可核对的写入回执。没有重新执行原请求。`
      + (verified.length ? '\n' + verified.map(row => row.output).join('\n') : '');
    return update(id, {status: 'reviewed', review: {text, receipts, verified, reverted, unverified, reviewedAt: new Date().toISOString()},
      result: undefined});
  };
  return {
    fixtureOnly: true,
    snapshot() { return copy(document); },
    getHistory(conversationId) { return copy(history(conversationId)); },
    review(id) { return serial(() => review(id)); },
    submit(request, {signal, beforeTool, afterCanonicalTool, historyTransform,sourceView} = {}) {
      request = copy(request);
      if (!request || Object.keys(request).some(key => !['id', 'client', 'conversationId', 'content', 'now', 'responses'].includes(key))
        || typeof request.id !== 'string' || !/^[A-Za-z0-9:_-]{1,180}$/u.test(request.id) || !clients.has(request.client)
        || typeof request.conversationId !== 'string' || !/^[A-Za-z0-9:_-]{1,180}$/u.test(request.conversationId)
        || typeof request.content !== 'string' || !request.content.trim() || request.content.length > 16000
        || !Number.isFinite(Date.parse(request.now)) || !Array.isArray(request.responses)
        || Buffer.byteLength(JSON.stringify(request)) > 128_000) return Promise.reject(Error('Invalid fictional turn request'));
      return serial(async () => {
        const requestHash = digest(request), existing = document.jobs.find(row => row.request.id === request.id);
        if (existing) {
          if (existing.requestHash !== requestHash) throw Error('The original request ID belongs to different content');
          if (existing.status === 'complete' || existing.status === 'reviewed') return copy(existing);
          if (existing.status !== 'queued') return review(request.id); // Never rerun a possibly committed turn.
        } else {
          await storage.add({request, requestHash, status: 'queued', calls: [], acceptedAt: new Date().toISOString()});
        }
        if (document.jobs.some(job => job.request.conversationId === request.conversationId && job.request.id !== request.id && ['running', 'interrupted'].includes(job.status)))
          throw Error('Review the interrupted turn in this conversation before continuing');
        await update(request.id, {status: 'running'});
        try {
          const prior = history(request.conversationId);
          const turn = await host.runTurn({message: request.content, now: request.now, responses: request.responses,
            history: historyTransform ? historyTransform(copy(prior)) : prior, signal,sourceView,
            beforeTool: async call => {
              const job = document.jobs.find(row => row.request.id === request.id);
              await update(request.id, {calls: [...job.calls, copy(call)]});
              await beforeTool?.(copy(call));
            },
            afterTool: async (call, result) => {
              await afterCanonicalTool?.(copy(call), copy(result));
              const job = document.jobs.find(row => row.request.id === request.id);
              await update(request.id, {calls: job.calls.map(row => row.id === call.id ? {...row, result: copy(result)} : row)});
            }});
          return await update(request.id, {status: 'complete', result: turn.result,...(turn.sourceRead?{sourceRead:turn.sourceRead}:{}), completedAt: new Date().toISOString()});
        } catch (error) {
          await update(request.id, {status: 'interrupted'}); throw error;
        }
      });
    },
    async settled() { await tail; }
  };
}
