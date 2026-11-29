import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {openFictionalFileVault} from './file-vault.mjs';
import {createSharedOriginalReadView} from './shared-originals.mjs';
import {emptySourceRead,sourceReadCall} from './source-read-proof.mjs';
import {createLocalHttpProvider} from './local-http-provider.mjs';
import {createServerHttpsProvider} from './server-https-provider.mjs';

/** Load a reproducible build of the existing core, never a real provider or settings. */
export async function loadFictionalCore(bundleDirectory,{assertManifest}={}) {
  const manifest = JSON.parse(await readFile(join(bundleDirectory, 'manifest.json'), 'utf8'));
  if(assertManifest!==undefined){if(typeof assertManifest!=='function')throw Error('Invalid manifest preflight');await assertManifest(manifest);}
  const path = join(bundleDirectory, 'core.mjs'), bytes = await readFile(path);
  if (manifest.fixtureOnly !== true || createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) throw Error('Core build does not match its manifest');
  const core = await import(pathToFileURL(path).href + '?sha256=' + manifest.sha256);
  let confirmationUtilities;
  if (manifest.confirmationUtilities) {
    const utility = manifest.confirmationUtilities;
    if (utility.file !== 'confirmation-utils.mjs') throw Error('Invalid confirmation utility path');
    const utilityPath = join(bundleDirectory, utility.file), utilityBytes = await readFile(utilityPath);
    if (createHash('sha256').update(utilityBytes).digest('hex') !== utility.sha256) throw Error('Confirmation utility does not match its manifest');
    confirmationUtilities = await import(pathToFileURL(utilityPath).href + '?sha256=' + utility.sha256);
  }
  let taskFormUtilities;
  if(manifest.taskFormUtilities){const utility=manifest.taskFormUtilities;if(utility.file!=='task-form-utils.mjs')throw Error('Invalid task form utility path');const utilityPath=join(bundleDirectory,utility.file),utilityBytes=await readFile(utilityPath);if(createHash('sha256').update(utilityBytes).digest('hex')!==utility.sha256)throw Error('Task form utility does not match its manifest');taskFormUtilities=await import(pathToFileURL(utilityPath).href+'?sha256='+utility.sha256);}
  let localProviderUtilities;
  if(manifest.localProviderUtilities){const utility=manifest.localProviderUtilities;if(utility.file!=='local-provider-utils.mjs')throw Error('Invalid local provider utility path');const utilityPath=join(bundleDirectory,utility.file),utilityBytes=await readFile(utilityPath);if(createHash('sha256').update(utilityBytes).digest('hex')!==utility.sha256)throw Error('Local provider utility does not match its manifest');localProviderUtilities=await import(pathToFileURL(utilityPath).href+'?sha256='+utility.sha256);}
  let migrationUtilities;
  if(manifest.migrationUtilities){const utility=manifest.migrationUtilities;if(utility.file!=='migration-utils.mjs')throw Error('Invalid migration utility path');const utilityPath=join(bundleDirectory,utility.file),utilityBytes=await readFile(utilityPath);if(createHash('sha256').update(utilityBytes).digest('hex')!==utility.sha256)throw Error('Migration utility does not match its manifest');migrationUtilities=await import(pathToFileURL(utilityPath).href+'?sha256='+utility.sha256);}
  return {core:Object.freeze({...core,...(taskFormUtilities?{taskFormUtilities,taskFormUtilitiesSha256:manifest.taskFormUtilities.sha256}:{}),
    ...(localProviderUtilities?{localProviderUtilities,localProviderUtilitiesSha256:manifest.localProviderUtilities.sha256}:{}),
    ...(migrationUtilities?{migrationUtilities,migrationUtilitiesSha256:manifest.migrationUtilities.sha256}:{}),
    ...(confirmationUtilities?{confirmationUtilities}:{})}), manifest, confirmationUtilities};
}
export function fixtureReply(content = '', toolCalls = []) {
  return {content, toolCalls, reportedModel: 'fictional-script-no-network'};
}
export async function openFictionalCoreHost({folder, bundleDirectory, create = false, recoverInterrupted = false, localHttpProvider,serverProvider}) {
  const {core, manifest} = await loadFictionalCore(bundleDirectory);
  if(core.OPERATION_PROOFS_API_VERSION!==1||typeof core.verifyLedgerProofHistory!=='function'||typeof core.OperationLedger.prototype.readFullHistory!=='function')throw Error('Core requires the original durable operation proof reader');
  let store;
  // Validate the optional fixture transport before opening or creating a vault.
  if(localHttpProvider!==undefined&&serverProvider!==undefined)throw Error('Only one explicit model transport may be selected');
  const audit=record=>store.appendProviderEgressAudit(record),provider=serverProvider!==undefined?createServerHttpsProvider(core,serverProvider,{audit}):localHttpProvider===undefined?null:createLocalHttpProvider(core,localHttpProvider,{audit});
  const files = await openFictionalFileVault({folder, core, create});
  const settings = provider?.settings??structuredClone(core.DEFAULT_SETTINGS);
  if(!provider)settings.ai = {...settings.ai, provider: 'custom', endpoint: 'https://fictional.invalid/no-network', apiKey: '',
    model: 'fictional-script-no-network', fallbackProvider: 'off', dataDisclosureAccepted: true};
  settings.privacy = {...settings.privacy, excludedVaultPrefixes: [], plaintextCredentialStorageAccepted: true};
  store = new core.LifeOpsStore(files.app, settings,undefined,{operationLedgerHistory:'proofs-v1'});
  try { if (recoverInterrupted) await core.recoverFactOperation(store); await store.initializeVault(); } catch (error) { await files.close(); throw error; }
  let planRegistry,activeNow,preparedReview;
  const preparedPlans=new Map();
  const prepareTaskPlan=async(tasks,message,proposalId,projectId)=>{
    if(!planRegistry)throw Error('同核包缺少原计划确认入口');
    preparedReview=null;const action=await planRegistry.prepare(tasks,message,[],proposalId,projectId);
    if(!preparedReview)throw Error('原计划未取得冻结依据');
    preparedPlans.set(action.taskPlanToken,structuredClone(preparedReview));return action;
  };
  const runtime = new core.AgentRuntime({store, refreshViews: async () => {},prepareTaskPlan});
  if(core.ProjectJobRunner&&core.TaskPlanReviewRegistry){
    const original=new core.ProjectJobRunner(store,runtime,()=>new Date(activeNow));
    planRegistry=new core.TaskPlanReviewRegistry(store,()=>({prepare:async(...args)=>{preparedReview=await original.prepare(...args);return preparedReview;}}),()=>{},()=>new Date(activeNow));
  }
  let turnTail = Promise.resolve(), closed = false;
  return {fixtureOnly: true, core, manifest, files, store, runtime,...(serverProvider!==undefined?{serverProvider:provider}:{}),
    runTurn({message, history = [], now = new Date(), responses = [], signal, onText, onReceipt, beforeTool, afterTool, sourceView}) {
      if (closed) throw Error('Fictional core host is closed');
      // One conversation turn at a time, preserving the core's original transaction guards.
      const run = turnTail.then(async () => {
        activeNow=new Date(now);preparedPlans.clear();planRegistry?.clear();
        if(sourceView&&typeof sourceView.assertCurrent!=='function')throw Error('共享原文未提供当前范围核对，未请求模型');
        const view=sourceView?createSharedOriginalReadView({core,app:files.app,settings,context:sourceView.context,assertCurrent:sourceView.assertCurrent}):null;
        const sourceRead=view?emptySourceRead(sourceView.context):null;
        const current=()=>{signal?.throwIfAborted();view?.assertCurrent();};current();
        const script = structuredClone(responses), requests = [];
        const host = {settings:view?.settings??settings, store:view?.store??store,
          aiForRole: role => ({async agentTurnStream(messages, stream, options) {
            current(); requests.push({role, messages: structuredClone(messages), tools: options?.tools?.map(tool => tool.name)});
            if(provider){const response=await provider.agentTurnStream(messages,stream,{...options,signal:options?.signal??signal});current();return response;}
            const response = script.shift(); if (!response) throw Error('Fictional script exhausted; no network fallback is available');
            if (response.content) stream(response.content); return response;
          }}),
          executeTools: async (calls, userMessage, currentSignal, onResult) => {
            const results = [];
            for (const call of calls) {
              current();await beforeTool?.(structuredClone(call)); currentSignal?.throwIfAborted();current();
              let result;
              const scopedRead=view&&(call.name==='get_summaries'||sourceView.allowCanonicalFacts===true&&(call.name==='list_personal_memory_candidates'||call.name==='query_vault'&&['task','habit','memory'].includes(call.arguments?.domain)));
              if(scopedRead){
                // Reuse the original read handler without a persistent query
                // cache: selected originals exist only in this checked view.
                const tool=core.getLifeOpsTool(call.name);let read;
                try{
                  if(tool?.safety!=='safe')throw Error('共享原文读取工具不匹配');
                  const actual=await tool.execute(structuredClone(call.arguments),{store:view.store,refreshViews:async()=>{},assertCurrent:current,onVaultQueryRead(value){if(read)throw Error('共享原文读取回执重复');read=value;}},{operationId:call.id,source:'system'});
                  current();if(read){if(actual.output!==read.text)throw Error('共享原文读取回执不匹配');await read.assertSourcesCurrent();current();}
                  result={callId:call.id,...actual};if(call.name==='get_summaries')sourceRead.calls.push(sourceReadCall(call,result,actual.success&&read?view.contributedSources(read):[]));
                }finally{read?.dispose();}
              }else{
                if(view&&!(sourceView.allowCanonicalFacts===true&&['create_task','create_tasks','update_tasks','delete_task','undo_latest_operation','append_memory_note','review_personal_memory'].includes(call.name)))throw Error('本轮共享原文入口只支持原文摘要读取，未执行其他操作');
                result=await runtime.executeAiToolCall(call,'kimi',userMessage,{assertCurrent:()=>{currentSignal?.throwIfAborted();current();},signal:currentSignal});
              }
              await afterTool?.(structuredClone(call), structuredClone(result));
              current();
              onResult(call, result); results.push(result);
            }
            return results;
          }, offlineFallback: async () => null};
        const result = await new core.AgentLoop(host).run({message, history, source: 'text', now: new Date(now), signal, onText, onReceipt});
        const plans=result.confirmations.filter(action=>action.type==='task_plan').map(action=>({token:action.taskPlanToken,review:preparedPlans.get(action.taskPlanToken)}));
        if(plans.length){if(plans.some(row=>!row.review))throw Error('原计划冻结依据丢失');result.taskPlanReviews=structuredClone(plans);}
        planRegistry?.clear();preparedPlans.clear();
        current();return {result, requests, unusedResponses: script.length, fixtureOnly: true,...(view?{sourceRead,sharedSourceReads:view.readProvenance(),sourceCoverage:{eligible:view.context.eligibleCount,selected:view.context.sources.length,omitted:view.context.omittedCount,read:view.readProvenance().length}}:{})};
      }); turnTail = run.catch(() => {}); return run;
    },
    async close() { if (closed) return; closed = true; await turnTail; await files.close(); }
  };
}
