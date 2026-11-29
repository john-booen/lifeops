import {build, version as esbuildVersion} from 'esbuild';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {resolve, dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
export async function buildFictionalCore({coreRoot, outdir = join(here, '../../..', 'dist', 'core-runtime')} = {}) {
  if (!coreRoot) throw Error('Provide the explicitly selected LifeOps source folder');
  coreRoot = resolve(coreRoot); outdir = resolve(outdir);
  const git = (...args) => execFileSync('git', ['-C', coreRoot, ...args], {encoding: 'utf8'}).trim();
  if (git('status', '--porcelain')) throw Error('Build only from a clean, committed core source');
  const coreCommit = git('rev-parse', 'HEAD');
  const entries = {
    'src/agent/AgentLoop.ts': ['AgentLoop'],
    'src/store.ts': ['LifeOpsStore'],
    'src/agentRuntime.ts': ['AgentRuntime'],
    'src/defaults.ts': ['DEFAULT_SETTINGS'],
    'src/dataFoundation/operationLedger.ts': ['OperationLedger','operationFingerprint','verifyLedgerProofHistory','OPERATION_PROOFS_API_VERSION'],
    'src/toolRegistry.ts': ['runConfirmedToolAction', 'getLifeOpsTool'],
    'src/toolBatch.ts': ['executeConfirmedToolBatch']
  };
  entries['src/projectJobRunner.ts'] = ['ProjectJobRunner'];
  entries['src/taskPlanReviewRegistry.ts'] = ['TaskPlanReviewRegistry'];
  entries['src/projectJobRepository.ts'] = ['validateProjectJobDocument','projectJobPath','projectJobArchivePath'];
  entries['src/operationIdentity.ts'] = ['recordRevision'];
  entries['src/dataFoundation/factOperation.ts'] = ['recoverFactOperation', 'hasPendingFactOperation'];
  entries['src/features/tasks/rescheduleInput.ts'] = ['rescheduledTaskPlan'];
  entries['src/features/journal/entry.ts'] = ['journalDraftContent','journalOriginalBlock'];
  entries['src/features/tasks/scheduleUpdate.ts'] = ['taskPlanUpdate'];
  entries['src/features/tasks/contentUpdate.ts'] = ['taskContentWriteGuard'];
  entries['src/taskSchedule.ts'] = ['taskCompletionDay'];
  // Keep the original dashboard's WeakMap projection in this same core module.
  // A second utility bundle would lose its unavailable/filtered source flags.
  entries['src/features/review/eveningFacts.ts'] = ['eveningReason','eveningTaskCandidates'];
  entries['src/contextData.ts'] = ['dashboardContextData','contextDataPolicy','readContextTasks'];
  entries['src/features/habits/compensationDebt.ts'] = ['advanceCompensationDebt','summarizeCompensationDebt','compensationSummaryLine'];
  // Activity UI calls these original helpers inside this same Fact scope.
  entries['src/features/ideas/notes.ts'] = ['listIdeas','ideaNoteFromMarkdown','IDEA_STATES','isIdeaStatus','createIdeaNote','updateIdeaNote','ideaFields','splitIdeaNote','readIdeaProperties'];
  entries['src/features/ideas/progress.ts'] = ['findIdea','setIdeaStatus'];
  entries['src/features/habits/targets.ts'] = ['isManualHabitSource'];
  const contents = Object.entries(entries).map(([path, exports]) => `export {${exports.join(',')}} from ${JSON.stringify(join(coreRoot, path))};`).join('\n')
    + `\nexport {TFile,TFolder,parseYaml,stringifyYaml} from ${JSON.stringify(join(here, 'sdk-port.mjs'))};`;
  const result = await build({absWorkingDir: coreRoot, stdin: {contents, resolveDir: coreRoot, loader: 'ts'},
    bundle: true, platform: 'node', format: 'esm', target: 'node22', write: false, metafile: true,
    banner: {js: "import {createRequire as __coreCreateRequire} from 'node:module'; const require=__coreCreateRequire(import.meta.url);"},
    alias: {obsidian: join(here, 'sdk-port.mjs')}, external: ['ws'], logLevel: 'silent'});
  const inputs = [];
  for (const path of Object.keys(result.metafile.inputs).sort()) {
    if (path === '<stdin>') continue;
    const absolute = resolve(coreRoot, path), bytes = await readFile(absolute);
    inputs.push({scope: absolute.startsWith(coreRoot + '/') ? 'lifeops-core' : 'runtime-port-or-dependency',
      path: absolute.startsWith(coreRoot + '/') ? relative(coreRoot, absolute) : relative(here, absolute),
      sha256: createHash('sha256').update(bytes).digest('hex')});
  }
  const bytes = result.outputFiles[0].contents;
  // Keep the canonical core bundle byte-identical. Pure confirmation text helpers
  // are a separately fingerprinted host utility, without a second Store/runtime.
  const utilitySource = 'src/features/tasks/confirmationText.ts';
  const utilities = await build({absWorkingDir: coreRoot, entryPoints: [utilitySource], bundle: true,
    platform: 'node', format: 'esm', target: 'node22', write: false, logLevel: 'silent'});
  const utilityBytes = utilities.outputFiles[0].contents;
  // The original AI client uses a separately bounded local fixture transport.
  // Its fetch injection never changes the canonical Store/Runtime bundle.
  const providerPort=join(here,'local-provider-port.mjs');
  const migrationSource=[`export {ideaNoteFromMarkdown} from ${JSON.stringify(join(coreRoot,'src/features/ideas/notes.ts'))};`,
    `export {validateHabitTarget,validateHabitPunishment,isManualHabitSource} from ${JSON.stringify(join(coreRoot,'src/features/habits/targets.ts'))};`,
    `export {isVaultPathExcluded} from ${JSON.stringify(join(coreRoot,'src/privacy.ts'))};`].join('\n');
  const migrationBuild=await build({absWorkingDir:coreRoot,stdin:{contents:migrationSource,resolveDir:coreRoot,loader:'ts'},bundle:true,platform:'node',format:'esm',target:'node22',write:false,metafile:true,banner:{js:"import {createRequire as __migrationCreateRequire} from 'node:module'; const require=__migrationCreateRequire(import.meta.url);"},alias:{obsidian:join(here,'sdk-port.mjs')},logLevel:'silent'}),migrationBytes=migrationBuild.outputFiles[0].contents,migrationInputs=[];
  for(const path of Object.keys(migrationBuild.metafile.inputs).sort()){if(path==='<stdin>')continue;const absolute=resolve(coreRoot,path);migrationInputs.push({scope:absolute.startsWith(coreRoot+'/')?'lifeops-core':'runtime-port-or-dependency',path:absolute.startsWith(coreRoot+'/')?relative(coreRoot,absolute):relative(here,absolute),sha256:createHash('sha256').update(await readFile(absolute)).digest('hex')});}
  const providerSource=[`export {LifeOpsAi} from ${JSON.stringify(join(coreRoot,'src/ai.ts'))};`,
    `export {withLocalProviderContext,withServerProviderContext,SERVER_HTTPS_PROVIDER_API_VERSION} from ${JSON.stringify(providerPort)};`,
    `import {setProviderEgressSink} from ${JSON.stringify(join(coreRoot,'src/privacy.ts'))};`,
    `import {localProviderEgress} from ${JSON.stringify(providerPort)};setProviderEgressSink(localProviderEgress);`].join('\n');
  const providerBuild=await build({absWorkingDir:coreRoot,stdin:{contents:providerSource,resolveDir:coreRoot,loader:'ts'},bundle:true,platform:'node',format:'esm',target:'node22',write:false,metafile:true,
    banner:{js:"import {createRequire as __providerCreateRequire} from 'node:module'; const require=__providerCreateRequire(import.meta.url);"},
    alias:{obsidian:providerPort},inject:[join(here,'local-provider-fetch.mjs')],external:['ws'],logLevel:'silent'}),providerBytes=providerBuild.outputFiles[0].contents,providerInputs=[];
  for(const path of Object.keys(providerBuild.metafile.inputs).sort()){if(path==='<stdin>')continue;const absolute=resolve(coreRoot,path);providerInputs.push({scope:absolute.startsWith(coreRoot+'/')?'lifeops-core':'runtime-port-or-dependency',path:absolute.startsWith(coreRoot+'/')?relative(coreRoot,absolute):relative(here,absolute),sha256:createHash('sha256').update(await readFile(absolute)).digest('hex')});}
  const formSource = ["export {taskScheduleMode,taskScheduleLabel,validateTaskSchedule,timeMinutes} from "+JSON.stringify(join(coreRoot,'src/taskSchedule.ts'))+';',"export {normalizeJournalDate,addDays} from "+JSON.stringify(join(coreRoot,'src/date.ts'))+';',"export {sortTasks,nextRepeatedTaskDates} from "+JSON.stringify(join(coreRoot,'src/store/settingsSlice.ts'))+';',"export {buildTaskFromInput} from "+JSON.stringify(join(coreRoot,'src/vaultApi.ts'))+';',"export {validateTaskRecords} from "+JSON.stringify(join(coreRoot,'src/dataFoundation/taskPersistence.ts'))+';'].join('\n');
  const formBuild=await build({absWorkingDir:coreRoot,stdin:{contents:formSource,resolveDir:coreRoot,loader:'ts'},bundle:true,platform:'node',format:'esm',target:'node22',write:false,metafile:true,banner:{js:"import {createRequire as __formCreateRequire} from 'node:module'; const require=__formCreateRequire(import.meta.url);"},alias:{obsidian:join(here,'sdk-port.mjs')},logLevel:'silent'});
  const formBytes=formBuild.outputFiles[0].contents,formInputs=[];
  for(const path of Object.keys(formBuild.metafile.inputs).sort()){if(path==='<stdin>')continue;const absolute=resolve(coreRoot,path);formInputs.push({scope:absolute.startsWith(coreRoot+'/')?'lifeops-core':'runtime-port-or-dependency',path:absolute.startsWith(coreRoot+'/')?relative(coreRoot,absolute):relative(here,absolute),sha256:createHash('sha256').update(await readFile(absolute)).digest('hex')});}
  const webSource="export {taskScheduleMode,validateTaskSchedule} from "+JSON.stringify(join(coreRoot,'src/taskSchedule.ts'))+';';
  const webBuild=await build({absWorkingDir:coreRoot,stdin:{contents:webSource,resolveDir:coreRoot,loader:'ts'},bundle:true,platform:'browser',format:'esm',target:'es2022',write:false,metafile:true,logLevel:'silent'}),webBytes=webBuild.outputFiles[0].contents;
  const manifest = {fixtureOnly: true, coreCommit, coreVersion: JSON.parse(await readFile(join(coreRoot, 'manifest.json'), 'utf8')).version,
    esbuildVersion, yamlVersion: '2.9.1', engine: 'unchanged LifeOps AgentLoop / AgentRuntime / LifeOpsStore',
    sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, inputs,
    localProviderUtilities:{file:'local-provider-utils.mjs',sha256:createHash('sha256').update(providerBytes).digest('hex'),bytes:providerBytes.length,inputs:providerInputs},
    migrationUtilities:{file:'migration-utils.mjs',sha256:createHash('sha256').update(migrationBytes).digest('hex'),bytes:migrationBytes.length,inputs:migrationInputs},
    taskScheduleWebUtilities:{file:'task-schedule-web.mjs',sha256:createHash('sha256').update(webBytes).digest('hex'),bytes:webBytes.length,source:'src/taskSchedule.ts'},
    taskFormUtilities:{file:'task-form-utils.mjs',sha256:createHash('sha256').update(formBytes).digest('hex'),bytes:formBytes.length,inputs:formInputs},
    confirmationUtilities: {source: utilitySource, sourceSha256: createHash('sha256').update(await readFile(join(coreRoot, utilitySource))).digest('hex'),
      file: 'confirmation-utils.mjs', sha256: createHash('sha256').update(utilityBytes).digest('hex')}};
  if (git('rev-parse', 'HEAD') !== coreCommit || git('status', '--porcelain')) throw Error('Core source changed during build');
  await mkdir(outdir, {recursive: true});
  await writeFile(join(outdir, 'core.mjs'), bytes);
  await writeFile(join(outdir, 'confirmation-utils.mjs'), utilityBytes);
  await writeFile(join(outdir,'local-provider-utils.mjs'),providerBytes);
  await writeFile(join(outdir,'migration-utils.mjs'),migrationBytes);
  await writeFile(join(outdir,'task-form-utils.mjs'),formBytes);
  await writeFile(join(outdir,'task-schedule-web.mjs'),webBytes);
  await writeFile(join(outdir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return {outdir, ...manifest};
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const coreRoot = process.argv[2], outdir = process.argv[3];
  const result = await buildFictionalCore({coreRoot, outdir});
  console.log(JSON.stringify({fixtureOnly: true, outdir: result.outdir, coreCommit: result.coreCommit, coreVersion: result.coreVersion,
    inputs: result.inputs.length, bytes: result.bytes, sha256: result.sha256}));
}
