import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {decodeOfflineRecoveryPair} from './pair.mjs';
import {sshReceiverCommand} from './ssh-settings.mjs';
/** Only the bounded private stdin stream contains decrypted material. */
async function receive(command,args,input){
 return new Promise((resolve,reject)=>{
  const p=spawn(command,args,{stdio:['pipe','pipe','pipe']}),chunks=[];let size=0,settled=false,timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;p.kill('SIGKILL');},60000);
  p.stderr.resume();p.stdin.on('error',()=>{});
  p.stdout.on('data',b=>{size+=b.length;if(size>32768)p.kill('SIGKILL');else chunks.push(b);});
  p.once('error',()=>{settled=true;clearTimeout(timer);reject(Error('Private recovery receiver could not start'));});
  p.once('close',code=>{clearTimeout(timer);if(settled)return;if(code!==0||size>32768||timedOut)return reject(Error('Private recovery receiver did not report success'));try{const receipt=JSON.parse(Buffer.concat(chunks));if(receipt.restored!==true||receipt.privateIdentityReceived!==false||receipt.deviceCredentialsRestored!==false)throw Error();resolve(receipt);}catch{reject(Error('Private recovery receipt is invalid'));}});p.stdin.end(input);
 });
}
/** Owner decrypts in memory; identity path never enters receiver arguments or payload. */
export async function restoreOfflineRecoveryPair({pairDirectory,destination,identityPath,bundleDirectory,ageTool}={}){
 const stream=await decodeOfflineRecoveryPair({pairDirectory,identityPath,bundleDirectory,ageTool}),input=Buffer.from(JSON.stringify(stream)+'\n');
 try{return await receive(process.execPath,[fileURLToPath(new URL('./receiver-cli.mjs',import.meta.url)),'--fictional',destination,'--core-bundle',bundleDirectory],input);}finally{input.fill(0);}
}
export async function restoreOfflineRecoveryOverSsh({pairDirectory,destination,identityPath,bundleDirectory,ageTool,sshSettings}={}){
 const {command,args}=await sshReceiverCommand(sshSettings,destination);
 const stream=await decodeOfflineRecoveryPair({pairDirectory,identityPath,bundleDirectory,ageTool}),input=Buffer.from(JSON.stringify(stream)+'\n');
 try{return await receive(command,args,input);}finally{input.fill(0);}
}
