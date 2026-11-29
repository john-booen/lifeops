import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,writeFile,rm,chmod,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sshReceiverCommand} from '../../operations/offline-recovery/ssh-settings.mjs';
test('SSH receiver command pins the peer and never accepts shell/config escape inputs',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-r47-ssh-')));t.after(()=>rm(root,{recursive:true,force:true}));const identityFile=join(root,'auth'),knownHostsFile=join(root,'known');await writeFile(identityFile,'fictional-ssh-auth',{mode:0o600});await writeFile(knownHostsFile,'[127.0.0.1]:22 ssh-ed25519 fictional-pinned-public-key\n',{mode:0o600});const settings={format:'lifeops-fictional-owner-ssh-v1',fixtureOnly:true,host:'127.0.0.1',port:22,user:'fictional',identityFile,knownHostsFile,remoteNode:'/private/node',receiverCli:'/private/kit/operations/offline-recovery/receiver-cli.mjs',coreBundle:'/private/kit/Runtime/core'},command=await sshReceiverCommand(settings,'/private/New');assert.equal(command.command,'/usr/bin/ssh');assert(command.args.includes('StrictHostKeyChecking=yes'));assert(command.args.includes('ControlPath=none'));assert(!JSON.stringify(command).includes('AGE-SECRET-KEY'));
 for(const patch of[{host:'example.com'},{host:'-oProxyCommand=bad'},{user:'bad;touch'},{port:0},{fixtureOnly:false},{remoteNode:'/node;touch'},{receiverCli:'/private/../bad'},{coreBundle:'/private/kit\nmalicious'},{proxyCommand:'bad'},{identityFile:identityFile+'missing'}])await assert.rejects(sshReceiverCommand({...settings,...patch},'/private/New'));
 for(const destination of['relative','/private/../bad','/private/New;touch','/private/New$(touch)','/private/New\ncommand'])await assert.rejects(sshReceiverCommand(settings,destination));
 await chmod(knownHostsFile,0o644);await assert.rejects(sshReceiverCommand(settings,'/private/New'));await chmod(knownHostsFile,0o600);const link=join(root,'link');await symlink(identityFile,link);await assert.rejects(sshReceiverCommand({...settings,identityFile:link},'/private/New'));
});
