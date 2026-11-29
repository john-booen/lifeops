import {createServer} from 'node:http';
import {WebSocketServer} from 'ws';
import protobuf from 'protobufjs';

// Field numbers follow the pinned SDK's pbbp2.Frame codec. The socket on the
// other side is the unmodified official WSClient, not a second mock client.
const Frame=protobuf.parse('syntax="proto2"; message Header { required string key=1; required string value=2; } message Frame { required uint64 SeqID=1; required uint64 LogID=2; required int32 service=3; required int32 method=4; repeated Header headers=5; optional string payloadEncoding=6; optional string payloadType=7; optional bytes payload=8; optional string LogIDNew=9; }').root.lookupType('Frame');
export async function startLoopbackSdkFixture({configuredApp=false,now=()=>new Date()}={}){
 const requests=[],acks=[],connections=[],messages=new Map(),sent=new Map(),historyItems=[],waiting=new Map();let origin,sequence=0,failCreates=0,failPatches=0,discoveryUrl,appId,creates=0,failCreateNumber=0,historyFailure=false,historyOverride;
 const server=createServer(async(request,response)=>{
  const json=(status,value)=>{response.writeHead(status,{'content-type':'application/json'});response.end(JSON.stringify(value));};
  try{let text='',size=0;for await(const chunk of request){size+=chunk.length;if(size>512000)throw Error('fixture request too large');text+=chunk;}
   const data=JSON.parse(text||'{}');requests.push({method:request.method,path:request.url,data});
   if(request.url==='/callback/ws/endpoint'){appId=data.AppID;return json(200,{code:0,data:{URL:discoveryUrl??origin.replace('http:','ws:')+'/fictional-ws?device_id=fictional-device&service_id=1',ClientConfig:{}}});}
   if(configuredApp&&request.url==='/open-apis/auth/v3/tenant_access_token/internal')return json(200,{code:0,expire:7200,tenant_access_token:'fictional-configured-tenant-token'});
   if(request.method==='POST'&&request.url==='/open-apis/im/v1/messages?receive_id_type=chat_id'){
    if(!messages.has(data.uuid)){const id=(configuredApp?'om_fixture_':'fictional-sent-')+(messages.size+1);messages.set(data.uuid,id);if(configuredApp)sent.set(id,{message_id:id,msg_type:data.msg_type,create_time:String(+new Date(now())),updated:false,deleted:false,chat_id:data.receive_id,sender:{id:appId,id_type:'app_id',sender_type:'app'},body:{content:data.content}});}
    creates++;return json(failCreates-->0||creates===failCreateNumber?503:200,{code:0,data:{message_id:messages.get(data.uuid)}});
   }
   if(request.method==='PATCH'&&(configuredApp?/^\/open-apis\/im\/v1\/messages\/om_/:/^\/open-apis\/im\/v1\/messages\/fictional-/).test(request.url)){const row=sent.get(request.url.split('/').at(-1));if(row){row.body.content=data.content;row.updated=true;}return json(failPatches-->0?503:200,{code:0});}
   if(configuredApp&&request.method==='GET'&&request.url.startsWith('/open-apis/im/v1/messages?')){if(historyFailure)return json(403,{code:230027});const q=new URL(request.url,origin).searchParams,items=[...sent.values(),...historyItems].filter(row=>row.chat_id===q.get('container_id')&&Number(row.create_time)>=Number(q.get('start_time'))*1000&&Number(row.create_time)<=Number(q.get('end_time'))*1000),offset=Number(q.get('page_token')?.slice(1)??0),limit=Number(q.get('page_size')??50),data={items:items.slice(offset,offset+limit),has_more:offset+limit<items.length,...(offset+limit<items.length?{page_token:'p'+(offset+limit)}:{})};return json(200,{code:0,data:historyOverride?historyOverride(data):data});}
   return json(404,{code:404});
  }catch{return json(400,{code:400});}
 });
 const ws=new WebSocketServer({server,path:'/fictional-ws'});
 ws.on('connection',socket=>{connections.push(socket);socket.on('message',bytes=>{const frame=Frame.decode(bytes);if(frame.method!==1)return;const id=frame.headers.find(row=>row.key==='message_id')?.value,ack=JSON.parse(Buffer.from(frame.payload).toString());acks.push({id,...ack});waiting.get(id)?.(ack);waiting.delete(id);});});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});origin='http://127.0.0.1:'+server.address().port;
 return{fixtureOnly:true,origin,requests,acks,connections,messages,sent,historyItems,
  set discoveryUrl(value){discoveryUrl=value;},set failCreates(value){failCreates=value;},set failPatches(value){failPatches=value;},
  set failCreateNumber(value){failCreateNumber=value;},set historyFailure(value){historyFailure=value;},set historyOverride(value){historyOverride=value;},
  send(body){const socket=connections.findLast(row=>row.readyState===1);if(!socket)throw Error('fixture has no connected SDK');const id='fictional-wire-'+(++sequence),payload=Buffer.from(JSON.stringify(body));
   return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{waiting.delete(id);reject(Error('fixture ACK timed out'));},5000);waiting.set(id,value=>{clearTimeout(timer);resolve(value);});socket.send(Frame.encode({SeqID:sequence,LogID:sequence,service:1,method:1,headers:[{key:'message_id',value:id},{key:'sum',value:'1'},{key:'seq',value:'0'},{key:'type',value:'event'}],payload}).finish());});
  },
  async close(){for(const socket of connections)socket.terminate();await new Promise(resolve=>ws.close(resolve));await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
 };
}
