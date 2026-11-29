import {it,expect,afterEach,vi} from 'vitest';
import {mkdtemp,realpath,rm,readdir,stat,writeFile,readFile,symlink,mkdir} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';import {createHash} from 'node:crypto';import {spawn} from 'node:child_process';import {once} from 'node:events';
import {durableSharedClientStorage} from '../src/features/sharedClient/device-storage.mjs';
import {readSharedMode,SHARED_MODE_KEY,SHARED_MODE_GUARD,FICTIONAL_MARKER} from '../src/features/sharedClient/config';
const roots:string[]=[];
afterEach(async()=>{vi.unstubAllGlobals();for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});
async function fixture(){const root=await realpath(await mkdtemp(join(tmpdir(),'lifeops-device-setting-')));roots.push(root);return{root,vault:join(root,'fictional-vault')};}
it('durably saves isolated device settings with private file permissions and no vault writes',async()=>{
 const f=await fixture(),storage=durableSharedClientStorage(f.root,f.vault);expect(await storage.load()).toBeNull();await storage.save({format:1,client:'mac-a',origin:'http://127.0.0.1:1234'});expect(await storage.load()).toMatchObject({client:'mac-a'});const names=await readdir(join(f.root,'lifeops-shared-client'));expect(names.length).toBe(1);expect((await stat(join(f.root,'lifeops-shared-client',names[0]))).mode&0o777).toBe(0o600);expect(await readdir(f.root)).toEqual(['lifeops-shared-client']);expect(await durableSharedClientStorage(f.root,f.vault+'-other').load()).toBeNull();
});
it('reads the acknowledged original setting after an actual writer process is killed',async()=>{
 const f=await fixture(),module=new URL('../src/features/sharedClient/device-storage.mjs',import.meta.url).href;
 const code=`import {durableSharedClientStorage} from ${JSON.stringify(module)};await durableSharedClientStorage(${JSON.stringify(f.root)},${JSON.stringify(f.vault)}).save({format:1,client:'mac-a',origin:'http://127.0.0.1:1234'});console.log('saved');setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','pipe']});let timer:ReturnType<typeof setTimeout>|undefined;
 try{await Promise.race([once(child.stdout!,'data'),once(child,'error').then(([e])=>{throw e;}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Device setting acknowledgement timeout')),4000);})]);const exit=once(child,'exit');child.kill('SIGKILL');const [status,signal]=await exit;expect(status).toBeNull();expect(signal).toBe('SIGKILL');expect(await durableSharedClientStorage(f.root,f.vault).load()).toMatchObject({client:'mac-a',origin:'http://127.0.0.1:1234'});}
 finally{if(timer)clearTimeout(timer);if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}
});
it('refuses corrupted or symlinked device settings without changing an outside original',async()=>{
 const f=await fixture(),storage=durableSharedClientStorage(f.root,f.vault),folder=join(f.root,'lifeops-shared-client');await mkdir(folder);const path=join(folder,createHash('sha256').update(f.vault).digest('hex')+'.json');await writeFile(path,'broken-json');await expect(storage.load()).rejects.toThrow('无法核对');expect(await readFile(path,'utf8')).toBe('broken-json');await rm(path);const outside=join(f.root,'outside-original');await writeFile(outside,'fictional outside original');await symlink(outside,path);await expect(storage.load()).rejects.toThrow();await expect(storage.save({format:1})).rejects.toThrow();expect(await readFile(outside,'utf8')).toBe('fictional outside original');
});
it('the actual mode gate adopts a matching old cache durably before that browser cache is lost',async()=>{
 const f=await fixture(),id='11111111-1111-4111-8111-111111111111',cache=new Map<string,unknown>();
 vi.stubGlobal('electron',{remote:{app:{getPath:()=>f.root}}});
 const app:any={loadLocalStorage:(k:string)=>cache.get(k),saveLocalStorage:(k:string,v:unknown)=>cache.set(k,v),vault:{adapter:{getBasePath:()=>f.vault,exists:async(p:string)=>p===SHARED_MODE_GUARD,read:async(p:string)=>p==='FICTIONAL_LAB_ONLY'?FICTIONAL_MARKER:JSON.stringify({format:1,fixtureOnly:true,client:'mac-a',instanceId:id})}}};
 cache.set(SHARED_MODE_KEY,{format:1,client:'mac-a',origin:'http://127.0.0.1:1234',instanceId:id});const mode=await readSharedMode(app);if(mode.kind!=='shared')throw Error('Expected protected fixture');expect(mode.config?.instanceId).toBe(id);cache.clear();expect(await readSharedMode(app)).toMatchObject({config:{origin:'http://127.0.0.1:1234',instanceId:id}});expect(cache.has(SHARED_MODE_KEY)).toBe(false);
});
