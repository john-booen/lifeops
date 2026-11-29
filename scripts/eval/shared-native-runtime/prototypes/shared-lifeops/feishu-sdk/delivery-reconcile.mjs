import{historyDigest}from'../history.mjs';import{platformMessageId}from'./app-identity.mjs';import{deliveryNeedsReview}from'./delivery-plan.mjs';
/** A complete bounded history scan may prove a unique original card, never absence. */
export async function reconcileOriginalCard(client,c,pair,part,attemptAt,now){
 const first=Date.parse(attemptAt),start=Math.floor(first/1000)-2,end=Math.min(Math.ceil(+now/1000)+2,Math.ceil(first/1000)+55*60+2),expected=historyDigest(JSON.parse(part.request.data.content)),found=new Set(),tokens=new Set();let token;const started=performance.now();
 try{for(let page=0;page<50;page++){
  if(performance.now()-started>=15000)throw deliveryNeedsReview();const response=await client.im.message.list({params:{container_id_type:'chat',container_id:pair.openChatId,start_time:String(start),end_time:String(end),sort_type:'ByCreateTimeAsc',page_size:10,card_msg_content_type:'user_card_content',...(token?{page_token:token}:{})}});
  if(response?.code!==0||!Array.isArray(response.data?.items)||response.data.items.length>10||typeof response.data.has_more!=='boolean')throw deliveryNeedsReview();
  for(const row of response.data.items){const created=Number(row.create_time);if(!platformMessageId(row.message_id)||row.msg_type!=='interactive'||row.chat_id!==pair.openChatId||row.deleted!==false||row.updated!==false||row.sender?.id!==c.appId||row.sender.id_type!=='app_id'||row.sender.sender_type!=='app'||row.sender.tenant_key!==undefined&&row.sender.tenant_key!==c.tenantKey||!Number.isFinite(created)||created<start*1000||created>end*1000||typeof row.body?.content!=='string')continue;
   try{if(historyDigest(JSON.parse(row.body.content))===expected)found.add(row.message_id);}catch{}
  }
  if(!response.data.has_more){if(found.size!==1)throw deliveryNeedsReview();return [...found][0];}
  token=response.data.page_token;if(typeof token!=='string'||!token||token.length>2048||tokens.has(token))throw deliveryNeedsReview();tokens.add(token);
 }}catch{throw deliveryNeedsReview();}throw deliveryNeedsReview();
}
