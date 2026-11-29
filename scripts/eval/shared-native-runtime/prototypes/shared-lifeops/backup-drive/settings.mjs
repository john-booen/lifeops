import{dirname,basename,resolve}from'node:path';import{privateRoot,privateBytes,privateJson,exact,check,sha}from'./private.mjs';
export const DRIVE_MARKER='LIFEOPS_FICTIONAL_DRIVE_API_V1\n';
export function credentialsValid(v){check(exact(v,['accessToken','refreshToken','clientId','clientSecret','expiresAt'])&&['accessToken','refreshToken','clientId','clientSecret'].every(k=>typeof v[k]==='string'&&/^fictional-[A-Za-z0-9_-]{8,200}$/.test(v[k]))&&typeof v.expiresAt==='string'&&Number.isFinite(Date.parse(v.expiresAt))&&!JSON.stringify(v).includes('AGE-SECRET-KEY-'));return v;}
export async function loadFictionalDriveSettings(path){
 check(typeof path==='string'&&path===resolve(path)&&basename(path)==='drive.json');const root=await privateRoot(dirname(path));check((await privateBytes(root+'/FICTIONAL_ONLY',128)).toString()===DRIVE_MARKER);
 let c;try{c=JSON.parse(await privateBytes(path,8192));}catch{throw Error('虚构Drive配置无效，不显示摘录。');}
 check(exact(c,['fixtureOnly','origin','rootFolderId','namespace','scope'])&&c.fixtureOnly===true&&typeof c.origin==='string'&&/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(c.origin)&&Number(new URL(c.origin).port)<=65535&&/^fictional_[A-Za-z0-9_-]{8,160}$/.test(c.rootFolderId??'')&&/^[a-f0-9]{32}$/.test(c.namespace??'')&&c.scope==='drive.file','仅接受显式回环Drive协议夹具，真实账号不在本轮范围。');
 const ca=(await privateBytes(root+'/fixture-ca.pem',65536)).toString(),credentials=credentialsValid(await privateJson(root+'/credentials.json',16384));
 const targetSha256=sha(JSON.stringify({backend:'google-drive-fictional-v1',rootFolderId:c.rootFolderId,namespace:c.namespace})),binding={fixtureOnly:true,targetSha256,origin:c.origin,caSha256:sha(ca)};
 return{root,configuration:c,ca,credentials,targetSha256,binding};
}
