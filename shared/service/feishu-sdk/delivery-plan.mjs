import{createHash}from'node:crypto';import{sdkReplyRequest,completedCard}from'./outbound.mjs';import{historyDigest}from'../history.mjs';
const check=(v,m)=>{if(!v)throw Error(m);},size=v=>Buffer.byteLength(JSON.stringify(v));
export const PLATFORM_CARD_LIMIT=30000,MAX_DELIVERY_PARTS=128;
const marker=(id,index)=>'l'+BigInt('0x'+createHash('sha256').update(id+'\n'+index).digest('hex')).toString(36).slice(0,19);
const uuid=(id,index)=>'lifeops-'+createHash('sha256').update(id+'\npart\n'+index).digest('hex').slice(0,40);
function pieces(content){const units=Array.from(content),result=[];let part='',bytes=0;for(let i=0;i<units.length;i++){let unit=units[i];if(unit==='\\'&&i+1<units.length)unit+=units[++i];const n=Buffer.byteLength(unit);if(bytes+n>6000){result.push(part);part='';bytes=0;}part+=unit;bytes+=n;}if(part||!result.length)result.push(part);return result;}
/** All content precedes one final control card; no task or confirmation is split. */
export function configuredDeliveryPlan(envelope,{signingKey,now,receiveId}={}){
 const built=sdkReplyRequest(envelope,{signingKey,now,receiveId,renderForReconciliation:true}),data=built.request.data,source=data.msg_type==='text'?completedCard(JSON.parse(data.content).text):JSON.parse(data.content);
 check(source.schema==='2.0'&&Array.isArray(source.body?.elements),'Configured delivery requires original v2 card content');
 const make=(card,index,total,method)=>{card=structuredClone(card);check(card.body.elements.length>0&&card.body.elements.length<=200,'Card has too many atomic components');card.body.elements[0].element_id=marker(envelope.id,index);if(total>1)card.header={...card.header,title:{tag:'plain_text',content:(source.header?.title?.content??'LifeOps')+'（'+(index+1)+'/'+total+'）'}};
  const request=method==='patch'?{path:built.request.path,data:{content:JSON.stringify(card)}}:{params:{receive_id_type:'chat_id'},data:{receive_id:receiveId,msg_type:'interactive',content:JSON.stringify(card),uuid:uuid(envelope.id,index)}};
  return{index,method,request,requestSha256:historyDigest(request)};};
 const short=make(source,0,1,built.method);if(size(short.request.data)<=PLATFORM_CARD_LIMIT)return{version:1,parts:[short],planSha256:historyDigest([{index:short.index,method:short.method,requestSha256:short.requestSha256}])};
 const controls=[],text=[];for(const element of source.body.elements){if(element.tag==='markdown'&&typeof element.content==='string'){for(const content of pieces(element.content))text.push({...element,content});}else controls.push(element);}
 const cards=[],base={...source,body:{...source.body,elements:[]}},fits=elements=>size(make({...base,body:{...base.body,elements}},0,MAX_DELIVERY_PARTS,'create').request.data)<PLATFORM_CARD_LIMIT-512;
 let current=[];for(const element of text){check(fits([element]),'One card component exceeds the platform bound');if(current.length&&(!fits([...current,element])||current.length>=190)){cards.push({...base,body:{...base.body,elements:current}});current=[];}current.push(element);}if(current.length)cards.push({...base,body:{...base.body,elements:current}});
 if(controls.length){const elements=[{tag:'markdown',content:'请先核对以上完整清单，再确认本次安排。'},...controls];check(fits(elements),'Atomic card controls exceed the platform bound; original content retained');cards.push({...base,body:{...base.body,elements}});}
 check(cards.length>0&&cards.length<=MAX_DELIVERY_PARTS,'Delivery needs too many parts; original content retained');const parts=cards.map((card,index)=>make(card,index,cards.length,built.method==='patch'&&index===cards.length-1?'patch':'create'));check(parts.every(p=>size(p.request.data)<=PLATFORM_CARD_LIMIT),'Card fragment exceeds the platform bound');return{version:1,parts,planSha256:historyDigest(parts.map(({index,method,requestSha256})=>({index,method,requestSha256})))};
}
export const deliveryNeedsReview=()=>Object.assign(Error('Delivery reconciliation is pending; original content retained'),{code:'DELIVERY_RECONCILIATION_PENDING'});
