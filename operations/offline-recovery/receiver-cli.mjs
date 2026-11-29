import {receiveRecoveryStream} from './receive.mjs';
import {checkRecoveryRuntime} from './kit-guard.mjs';
const args=process.argv.slice(2);let input;
try{if(args.length!==4||args[0]!=='--fictional'||args[2]!=='--core-bundle')throw Error('Explicit fictional target and core required');await checkRecoveryRuntime(args[3]);const chunks=[];let size=0;for await(const b of process.stdin){size+=b.length;if(size>128000000)throw Error('Recovery stream exceeds its bound');chunks.push(b);}input=Buffer.concat(chunks);const stream=JSON.parse(input);console.log(JSON.stringify(await receiveRecoveryStream(stream,{destination:args[1],bundleDirectory:args[3]})));}catch{console.error(JSON.stringify({fixtureOnly:true,error:'独立恢复未完成；目标未获成功确认，请保留原材料核对。'}));process.exitCode=1;}finally{input?.fill(0);}
