import {createHash,randomUUID} from 'node:crypto';
const check=(value,message)=>{if(!value)throw Error(message);},hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
function ordered(value){if(Array.isArray(value))return value.map(row=>ordered(row));if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).filter(key=>value[key]!==undefined).sort().map(key=>[key,ordered(value[key])]));return value;}
export const historyDigest=value=>createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
export function businessStateDigest(state){const {operations:ignored,...value}=state;return historyDigest(value);}
function operations(state){const rows=Object.entries(state.operations??{}).sort((a,b)=>a[1].receipt?.revision-b[1].receipt?.revision);check(rows.length===state.revision&&rows.every(([id,row],index)=>row?.receipt?.revision===index+1&&row.receipt.operationId===id&&hex(row.digest)),'服务历史缺少连续实际回执');return rows;}
export function createServiceLineage(state){
 const rows=operations(state);return {format:1,fixtureOnly:true,spaceId:randomUUID(),anchorRevision:state.revision,anchorStateSha256:businessStateDigest(state),anchorOperationsSha256:historyDigest(Object.fromEntries(rows)),createdAt:new Date().toISOString()};
}
/** Legacy generations become one explicit anchor; new commits bind their resulting business state. */
export function serviceHistory(lineage,state){
 check(lineage?.format===1&&lineage.fixtureOnly===true&&typeof lineage.spaceId==='string'&&/^[a-f0-9-]{36}$/u.test(lineage.spaceId)&&Number.isSafeInteger(lineage.anchorRevision)&&lineage.anchorRevision>=0&&lineage.anchorRevision<=state.revision&&hex(lineage.anchorStateSha256)&&hex(lineage.anchorOperationsSha256)&&typeof lineage.createdAt==='string'&&Number.isFinite(Date.parse(lineage.createdAt))&&Object.keys(lineage).every(key=>['format','fixtureOnly','spaceId','anchorRevision','anchorStateSha256','anchorOperationsSha256','createdAt'].includes(key)),'服务资料身份或历史锚点无效');
 const rows=operations(state),anchor=rows.slice(0,lineage.anchorRevision);check(historyDigest(Object.fromEntries(anchor))===lineage.anchorOperationsSha256,'服务历史锚点的原回执发生变化');let head=historyDigest(lineage),roots=new Map([[lineage.anchorRevision,head]]);
 for(const [id,row]of rows.slice(lineage.anchorRevision)){check(hex(row.stateDigest),'服务历史缺少已落盘业务状态校验');head=historyDigest({previous:head,id,digest:row.digest,receipt:row.receipt,stateDigest:row.stateDigest});roots.set(row.receipt.revision,head);}
 check(businessStateDigest(state)===(state.revision===lineage.anchorRevision?lineage.anchorStateSha256:rows.at(-1)[1].stateDigest),'当前业务状态与历史末尾不一致');return roots;
}
