const body=`
const fixtureFs=await import('node:fs/promises'),fixtureRoot='/data/fixture',fixtureMarkerText='LIFEOPS_LINUX_LEASE_FIXTURE'+String.fromCharCode(10);
await fixtureFs.mkdir(fixtureRoot,{recursive:true});
const fixtureMarker=fixtureRoot+'/FICTIONAL_ONLY';
try{await fixtureFs.writeFile(fixtureMarker,fixtureMarkerText,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
if(await fixtureFs.readFile(fixtureMarker,'utf8')!==fixtureMarkerText)throw Error('Not a fictional lease fixture');
const fixtureRelease=await claimCoreWriter(fixtureRoot),fixtureOriginal=JSON.stringify({fixtureOnly:true,original:'virtual-blue-index'})+String.fromCharCode(10),fixtureFacts=fixtureRoot+'/Facts.json';
try{await fixtureFs.writeFile(fixtureFacts,fixtureOriginal,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
if(await fixtureFs.readFile(fixtureFacts,'utf8')!==fixtureOriginal)throw Error('Original fixture facts changed');
let fixtureBoot=0;try{fixtureBoot=Number(await fixtureFs.readFile(fixtureRoot+'/Boots','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
if(!Number.isSafeInteger(fixtureBoot)||fixtureBoot<0||fixtureBoot>5)throw Error('Invalid fictional boot counter');
const fixtureFile=await fixtureFs.open(fixtureRoot+'/Boots','w');try{await fixtureFile.writeFile(String(fixtureBoot+1));await fixtureFile.sync();}finally{await fixtureFile.close();}
const fixtureHash=(await import('node:crypto')).createHash('sha256').update(fixtureOriginal).digest('hex');
process.stdout.write(JSON.stringify({fixtureOnly:true,ready:true,pid:process.pid,boot:fixtureBoot+1,factsSha256:fixtureHash,node:process.version,kernel:(await import('node:os')).release()})+String.fromCharCode(10));
process.once('SIGTERM',async()=>{await fixtureRelease();process.exit(0);});setInterval(()=>{},1000);
`;
export const leaseProgram=source=>source+'\n'+body;
export const context='colima-lifeops-fictional';
export const image='node@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530';
