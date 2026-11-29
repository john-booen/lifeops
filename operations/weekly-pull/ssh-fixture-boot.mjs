import assert from'node:assert/strict';import{mkdir,readFile,writeFile,lstat}from'node:fs/promises';import{spawn,execFileSync}from'node:child_process';import{setTimeout as delay}from'node:timers/promises';
assert(process.argv[2]==='--fictional'&&process.getuid()===0);await mkdir('/run/sshd',{mode:0o755});await mkdir('/run/lifeops-ssh',{mode:0o755});execFileSync('/usr/bin/ssh-keygen',['-q','-t','ed25519','-N','','-f','/run/lifeops-ssh/host_key'],{stdio:'ignore'});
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
`,{mode:0o600});for(let i=0;;i++){try{assert((await lstat('/run/lifeops-ssh/authorized_keys')).size>0);break;}catch{assert(i<600);await delay(100);}}
let closing=false;const app=spawn(process.execPath,['/app/operations/weekly-pull/ssh-fixture-driver.mjs','--fictional'],{uid:10001,gid:10001,stdio:['ignore','inherit','inherit']}),sshd=spawn('/usr/sbin/sshd',['-D','-e','-f','/run/lifeops-ssh/sshd_config'],{stdio:['ignore','inherit','inherit']});app.on('exit',code=>{if(!closing&&code){process.stderr.write('Fictional weekly source exited before ready\n');process.exitCode=1;}});
for(let i=0;;i++){try{const r=JSON.parse(await readFile('/data/READY.json'));assert(r.uid===10001);break;}catch{assert(i<600);await delay(100);}}await writeFile('/run/lifeops-ssh/BOOT_READY.json',JSON.stringify({fixtureOnly:true,businessUid:10001,operatorUid:10002,sshdPid:sshd.pid,appPid:app.pid}),{mode:0o600});const close=()=>{if(closing)return;closing=true;sshd.kill('SIGTERM');app.kill('SIGTERM');};process.once('SIGTERM',close);process.once('SIGINT',close);
