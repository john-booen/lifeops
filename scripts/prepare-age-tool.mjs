import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,lstat,realpath} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const args=process.argv.slice(2);assert(args.length===3&&args[0]==='--fictional'&&args[1]==='--out'&&isAbsolute(args[2]),'Use --fictional --out /absolute/new-directory');
assert(['linux','darwin'].includes(process.platform)&&['x64','arm64'].includes(process.arch));
const version='v1.3.2',target=resolve(args[2]),name=`age-${version}-${process.platform}-${process.arch==='x64'?'amd64':'arm64'}.tar.gz`,sha=b=>createHash('sha256').update(b).digest('hex');
// Refuse an existing target before any network request or write to its contents.
await mkdir(target,{mode:0o700});
const headers={'User-Agent':'LifeOps-fictional-build-verifier','Accept':'application/vnd.github+json'};
if(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_TOKEN)headers.Authorization='Bearer '+process.env.GITHUB_TOKEN;
const response=await fetch('https://api.github.com/repos/FiloSottile/age/releases/tags/'+version,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});assert.equal(response.status,200,'Official release metadata unavailable');const release=await response.json();assert.equal(release.tag_name,version);const asset=release.assets.find(a=>a.name===name);assert(asset&&/^sha256:[a-f0-9]{64}$/u.test(asset.digest)&&asset.size>0&&asset.size<=64000000,'Official asset digest required');
assert(asset.browser_download_url==='https://github.com/FiloSottile/age/releases/download/'+version+'/'+name);
// No API token is forwarded to the asset download or its release-asset redirects.
const download=await fetch(asset.browser_download_url,{headers:{'User-Agent':'LifeOps-fictional-build-verifier'},signal:AbortSignal.timeout(60000)});assert.equal(download.status,200,'Official asset download unavailable');const chunks=[];let size=0;for await(const chunk of download.body){size+=chunk.length;assert(size<=asset.size&&size<=64000000);chunks.push(chunk);}const bytes=Buffer.concat(chunks);assert.equal(bytes.length,asset.size);assert.equal('sha256:'+sha(bytes),asset.digest,'Official release digest mismatch');const archive=join(target,name);await writeFile(archive,bytes,{flag:'wx',mode:0o600});
execFileSync('tar',['-xzf',archive,'-C',target,'age/age','age/age-keygen'],{stdio:'pipe',timeout:30000});
const age=join(target,'age/age'),keygen=join(target,'age/age-keygen');for(const path of[age,keygen]){const s=await lstat(path);assert(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size>0&&s.size<=64000000);assert.equal(await realpath(path),path);}
const descriptor={version,source:release.html_url,asset:name,assetId:asset.id,sha256:sha(bytes),githubDigestVerified:true,age,keygen,binarySha256:sha(await readFile(age)),keygenSha256:sha(await readFile(keygen)),platform:process.platform,arch:process.arch};
assert.equal(execFileSync(age,['--version'],{encoding:'utf8',timeout:10000}).trim(),version);await writeFile(join(target,'tool.json'),JSON.stringify(descriptor,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({fixtureOnly:true,verified:true,version,platform:process.platform,arch:process.arch,asset:name,descriptor:join(target,'tool.json'),privateIdentityCreated:false}));
