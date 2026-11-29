/** Shared admission rules. A new login never proves that a restored business history is complete. */
const check=(value,message)=>{if(!value)throw Object.assign(Error(message),{code:'SERVICE_RECOVERY_REFUSED'});};
export const validServiceCheckpoint=value=>value&&Number.isSafeInteger(value.revision)&&value.revision>=0&&typeof value.head==='string'&&/^[a-f0-9]{64}$/u.test(value.head);
export function verifyServiceRecovery(source,target){
 check(typeof source?.serviceSpace==='string'&&validServiceCheckpoint(source.serviceHistory)&&source.serviceHistory.revision===source.lastRevision,'本机缺少完整历史依据，请先从原服务同步或恢复带身份历史的较新备份');
 check(target?.fixtureOnly===true&&target.serviceSpace===source.serviceSpace,'目标服务不是本机原来的资料空间，原稿与待发保留');
 check(typeof target.serviceRealm==='string'&&/^[a-f0-9-]{36}$/u.test(target.serviceRealm),'目标服务没有有效的设备接入范围');
 check(validServiceCheckpoint(target.serviceHistory)&&target.serviceHistory.revision===target.revision&&target.revision>=source.lastRevision,'目标备份早于本机已经确认的历史，未接续');
 check(validServiceCheckpoint(target.historyAt)&&target.historyAt.revision===source.serviceHistory.revision&&target.historyAt.head===source.serviceHistory.head,'目标服务的已确认历史出现分叉，未覆盖本机原稿或改写原请求');
 check(target.notes?.fixtureOnly===true&&target.notes.revision===target.revision,'目标服务的笔记版本与历史核对不一致');return target;
}
