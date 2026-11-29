import {claimCoreWriter} from './writer-lock.mjs';
const [folder,reported]=process.argv.slice(2),actualPid=process.pid,pid=Number(reported);
if(!folder||!Number.isSafeInteger(pid)||pid<=0)throw Error('Explicit fictional lock fixture required');
Object.defineProperty(process,'pid',{value:pid});
await claimCoreWriter(folder);
process.stdout.write(JSON.stringify({ready:true,actualPid,reportedPid:process.pid})+'\n');
setInterval(()=>{},1000);
