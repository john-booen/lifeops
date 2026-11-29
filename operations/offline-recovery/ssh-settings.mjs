import assert from 'node:assert/strict';
import {lstat,realpath} from 'node:fs/promises';
import {isAbsolute,normalize} from 'node:path';
import {privateBytes} from '../morning-watch/private-files.mjs';
const fields=['fixtureOnly','format','host','port','user','identityFile','knownHostsFile','remoteNode','receiverCli','coreBundle'];
const remotePath=p=>{assert(typeof p==='string'&&/^\/[A-Za-z0-9_./-]+$/u.test(p)&&normalize(p)===p&&!p.split('/').includes('..'));return p;};
async function privatePath(path){assert(typeof path==='string'&&isAbsolute(path));const s=await lstat(path);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.uid===process.getuid?.()&&(s.mode&0o077)===0&&s.size>0&&s.size<=1000000);assert.equal(await realpath(path),path);return path;}
/** Fictional-only transport: no ssh config, proxy command or host-key bypass. */
export async function sshReceiverCommand(settings,destination){
 assert(settings&&typeof settings==='object'&&!Array.isArray(settings));assert.deepEqual(Object.keys(settings).sort(),[...fields].sort());assert.equal(settings.format,'lifeops-fictional-owner-ssh-v1');assert.equal(settings.fixtureOnly,true);assert(['127.0.0.1','::1'].includes(settings.host));assert(Number.isInteger(settings.port)&&settings.port>0&&settings.port<=65535);assert(/^[a-z_][a-z0-9_-]{0,31}$/u.test(settings.user));
 const identity=await privatePath(settings.identityFile),known=await privatePath(settings.knownHostsFile);assert((await privateBytes(known)).toString().includes('ssh-'),'Pinned known-host file required');
 const remote=[remotePath(settings.remoteNode),remotePath(settings.receiverCli),'--fictional',remotePath(destination),'--core-bundle',remotePath(settings.coreBundle)].map(p=>"'"+p+"'").join(' ');
 return{command:'/usr/bin/ssh',args:['-F','/dev/null','-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+known,'-o','GlobalKnownHostsFile=/dev/null','-o','ControlMaster=no','-o','ControlPath=none','-o','ConnectTimeout=10','-i',identity,'-p',String(settings.port),settings.user+'@'+settings.host,remote]};
}
