import assert from 'node:assert/strict';
import {resolve} from 'node:path';
const path=p=>typeof p==='string'&&/^\/[A-Za-z0-9_./-]+$/u.test(p)&&resolve(p)===p&&!p.includes('/../');
/** Credentials live in the referenced private files, never in the unit. */
export function serviceUnit({node,code,data,user,port=18777,modelSettings,appSettings,backupSettings,tlsSettings,serviceOrigin,host,businessFolder}){
 for(const p of [node,code,data])assert(path(p),'Use an absolute canonical system path');
 assert(/^lifeops(?:_[a-z0-9]{1,20})?$/u.test(user));assert(Number.isInteger(port)&&port>=1024&&port<65536);
 assert(!code.startsWith(data+'/')&&!data.startsWith(code+'/')&&code!==data);
 const business=businessFolder??data+'/Core';assert(path(business)&&business.startsWith(data+'/'),'Business data must stay under the writable root');
 const args=['--fictional','--core-bundle',code+'/core','--data-dir',business,'--port',String(port)];
 for(const [flag,value]of [['--model-settings',modelSettings],['--feishu-app-settings',appSettings],['--backup-settings',backupSettings],['--tls-settings',tlsSettings]])if(value!==undefined){assert(path(value)&&value.startsWith(data+'/'),'Keep private settings under the service data directory');args.push(flag,value);}
 if(host!==undefined||serviceOrigin!==undefined){assert(tlsSettings&&host&&serviceOrigin,'Remote access requires explicit TLS, listener and service origin');assert(/^[A-Za-z0-9.:-]+$/u.test(host));const origin=new URL(serviceOrigin);assert(origin.protocol==='https:'&&origin.origin===serviceOrigin&&!origin.username&&!origin.password);args.push('--host',host,'--origin',serviceOrigin);}
 return `[Unit]\nDescription=LifeOps shared service (fictional acceptance)\nAfter=network-online.target\nWants=network-online.target\nStartLimitIntervalSec=60\nStartLimitBurst=5\n\n[Service]\nType=simple\nUser=${user}\nGroup=${user}\nUMask=0077\nWorkingDirectory=${code}\nExecStartPre=${node} ${code}/verify-runtime.mjs\nExecStart=${node} ${code}/prototypes/shared-lifeops/server.mjs ${args.join(' ')}\nRestart=on-failure\nRestartSec=1\nTimeoutStopSec=20\nKillMode=control-group\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\nReadWritePaths=${data}\nRestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX\nCapabilityBoundingSet=\nRestrictSUIDSGID=true\n\n[Install]\nWantedBy=multi-user.target\n`;
}
