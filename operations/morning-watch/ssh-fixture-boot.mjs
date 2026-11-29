import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,lstat} from 'node:fs/promises';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
assert(process.argv[2]==='--fictional'&&process.getuid()===0);
await mkdir('/run/sshd',{mode:0o755});await mkdir('/run/lifeops-ssh',{mode:0o755});
execFileSync('/usr/bin/ssh-keygen',['-q','-t','ed25519','-N','','-f','/run/lifeops-ssh/host_key'],{stdio:'ignore'});
await writeFile('/run/lifeops-ssh/sshd_config',`Port 2222
ListenAddress 0.0.0.0
HostKey /run/lifeops-ssh/host_key
PidFile /run/lifeops-ssh/sshd.pid
AuthorizedKeysFile /run/lifeops-ssh/authorized_keys
AllowUsers fixtureop
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
UsePAM no
StrictModes yes
AllowAgentForwarding no
AllowTcpForwarding no
X11Forwarding no
PermitTTY no
PermitUserEnvironment no
PrintMotd no
PrintLastLog no
LogLevel ERROR
MaxAuthTries 3
LoginGraceTime 10
`,{mode:0o600});
for(let i=0;;i++){try{assert((await lstat('/run/lifeops-ssh/authorized_keys')).size>0);break;}catch{assert(i<600);await delay(100);}}
const app=spawn(process.execPath,['/app/operations/morning-watch/ssh-fixture-driver.mjs','--fictional'],{uid:10001,gid:10001,stdio:['ignore','pipe','pipe']});let appLog='';app.stdout.on('data',b=>appLog+=b);app.stderr.on('data',b=>appLog+=b);app.on('exit',code=>{if(code&& !closing){process.stderr.write('Fictional app exited before completion\n');process.exitCode=1;}});
const sshd=spawn('/usr/sbin/sshd',['-D','-e','-f','/run/lifeops-ssh/sshd_config'],{stdio:['ignore','pipe','pipe']});let sshLog='';sshd.stderr.on('data',b=>sshLog+=b);let closing=false;
for(let i=0;;i++){try{const ready=JSON.parse(await readFile('/data/READY.json'));assert(ready.uid===10001);break;}catch{assert(i<600);await delay(100);}}
await writeFile('/run/lifeops-ssh/BOOT_READY.json',JSON.stringify({fixtureOnly:true,businessUid:10001,operatorUid:10002,sshdPid:sshd.pid,appPid:app.pid}),{mode:0o600});
const close=async()=>{if(closing)return;closing=true;sshd.kill('SIGTERM');app.kill('SIGTERM');await writeFile('/run/lifeops-ssh/fixture.log',sshLog+appLog,{mode:0o600});};process.once('SIGTERM',close);process.once('SIGINT',close);
