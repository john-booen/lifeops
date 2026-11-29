import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {privateDirectory,privateBytes,check} from './private-files.mjs';
import {CORE_MARKERS} from '../../shared/service/core-markers.mjs';
import {readConversationGeneration} from '../../shared/service/conversation-storage.mjs';
import {serviceHistory} from '../../shared/service/history.mjs';
import {validateFictionalQueueState} from '../../shared/service/feishu-fictional/queue.mjs';
import {validateMorningPush,morningPushId} from '../../shared/service/feishu-fictional/morning-push.mjs';
import {validatePlatformDeliveryState} from '../../shared/service/feishu-fictional/delivery-receipt.mjs';
import {validateFictionalSdkBinding} from '../../shared/service/feishu-sdk/runtime-binding.mjs';
import {checkRecoveryRuntime} from '../offline-recovery/kit-guard.mjs';
export const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
/** A separate read-only process; never opens the writer or reads platform/model credentials. */
export async function readMorningDelivery(path,date){
 check(validDate(date),'Valid report date required');
 const root=await privateDirectory(resolve(path)),core=await privateDirectory(join(root,'Core'));
 check(CORE_MARKERS.includes((await privateBytes(join(core,'FICTIONAL_ONLY'),128)).toString()),'Fictional core required');
 const lineage=JSON.parse(await privateBytes(join(core,'LINEAGE.json'),16000));
 for(let attempt=0;attempt<3;attempt++)try{
  const queueRoot=await privateDirectory(join(root,'Queue'));
  check((await privateBytes(join(queueRoot,'FICTIONAL_ONLY'),128)).toString()==='LIFEOPS_FICTIONAL_FEISHU_QUEUE_V1\n','Fictional queue required');
  const queue=validateFictionalQueueState(JSON.parse(await privateBytes(join(queueRoot,'Queue.json'),64_000_000))),binding=validateFictionalSdkBinding(JSON.parse(await privateBytes(join(queueRoot,'SDK_BINDING.json'),16000)));
  check(binding.format>=2,'No verifiable platform identity');
  validatePlatformDeliveryState(queue,binding.platformIdentitySha256,{fragmented:binding.format>=3});
  const current=(await privateBytes(join(core,'CURRENT'),256)).toString().trim();
  check(/^generation-\d+-[a-f0-9-]{36}$/.test(current),'Invalid current pointer');
  const {state}=await readConversationGeneration(core,current);
  serviceHistory(lineage,state);
  if((await privateBytes(join(core,'CURRENT'),256)).toString().trim()!==current)continue;
  const briefing=state.morningBriefings?.find(r=>r.date===date),row=queue.notifications.find(r=>r.id===morningPushId(date));
  if(row){validateMorningPush(row,state);check(binding.pairs.some(p=>p.actorId===row.target.actorId&&p.chatId===row.target.chatId&&p.client===row.target.client),'Morning recipient is outside the retained SDK binding');}
  return {fixtureOnly:true,version:1,date,serviceSpace:lineage.spaceId,platformIdentitySha256:binding.platformIdentitySha256,sourceRevision:state.revision,generated:!!briefing,phase:!row?'not-queued':row.status==='delivered'?'platform-acknowledged':'outbox',platformAcknowledged:row?.status==='delivered'};
 }catch(error){if(attempt===2)throw Error('Morning source could not be verified');}
 throw Error('Morning source changed during all reads');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const a=process.argv.slice(2);
 try{check(a.length===4&&a[0]==='--fictional'&&a[2]==='--date','Explicit fictional source and date required');await checkRecoveryRuntime(fileURLToPath(new URL('../../Runtime/core',import.meta.url)));console.log(JSON.stringify(await readMorningDelivery(a[1],a[3])));}catch{console.error(JSON.stringify({fixtureOnly:true,error:'晨报送达来源未能核实；未修改业务资料。'}));process.exitCode=1;}
}
