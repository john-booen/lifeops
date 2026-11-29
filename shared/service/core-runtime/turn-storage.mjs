import {createHash} from 'node:crypto';

export const TURN_INDEX='Runtime/fictional-turn-mailbox.json';
const FOLDER='Runtime/FictionalTurns';
const copy=v=>structuredClone(v),check=(v,m)=>{if(!v)throw Error('Fictional mailbox '+m);};
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(key=>[key,stable(v[key])])):v;
const digest=v=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const text=v=>JSON.stringify(v)+'\n';
const statuses=new Set(['queued','running','complete','interrupted','reviewed']);
export const turnFile=id=>FOLDER+'/'+createHash('sha256').update(id).digest('hex')+'.json';
function validJob(job){
  check(job&&typeof job.request?.id==='string'&&/^[A-Za-z0-9:_-]{1,180}$/u.test(job.request.id)&&statuses.has(job.status)&&digest(job.request)===job.requestHash&&Array.isArray(job.calls),'job cannot be verified');
  return job;
}
function validIndex(index){
  check(index?.fixtureOnly===true&&index.version===1&&Array.isArray(index.jobs)&&new Set(index.jobs.map(row=>row.id)).size===index.jobs.length,'index cannot be verified');
  for(const row of index.jobs)check(row&&Object.keys(row).length===3&&typeof row.id==='string'&&/^[A-Za-z0-9:_-]{1,180}$/u.test(row.id)&&row.file===turnFile(row.id)&&/^[a-f0-9]{64}$/u.test(row.requestHash),'index target cannot be verified');
  return index;
}
function decodeJob(raw,entry){
  check(typeof raw==='string'&&Buffer.byteLength(raw)<=20_000_000,'job is missing or too large');
  const document=JSON.parse(raw);check(document?.fixtureOnly===true&&document.version===1,'job file cannot be verified');
  const job=validJob(document.job);check(job.request.id===entry.id&&job.requestHash===entry.requestHash,'job differs from its index');return job;
}

/** The same materialized transport view is used live and in independent backups. */
export function turnMailboxFromFiles(files){
  const raw=files.get(TURN_INDEX);check(raw!==undefined,'index is missing');const index=JSON.parse(raw.toString('utf8'));
  validIndex(index);return {fixtureOnly:true,version:1,jobs:index.jobs.map(entry=>decodeJob(files.get(entry.file)?.toString('utf8'),entry))};
}

/** Only a new request changes the small index; a transition changes one job file. */
export async function openTurnStorage(host){
  const {vault}=host.files.app;await host.store.ensureFolder('Runtime');await host.store.ensureFolder(FOLDER);
  let file=vault.getFileByPath(TURN_INDEX);if(!file)file=await vault.create(TURN_INDEX,text({fixtureOnly:true,version:1,jobs:[]}));
  let raw=await vault.read(file),index=JSON.parse(raw);const document={fixtureOnly:true,version:1,jobs:[]},positions=new Map(),rawJobs=new Map();
  validIndex(index);
  for(let offset=0;offset<index.jobs.length;offset+=32){
    const loaded=await Promise.all(index.jobs.slice(offset,offset+32).map(async entry=>{const child=vault.getFileByPath(entry.file);check(child,'indexed request is missing');const body=await vault.read(child);return {entry,body,job:decodeJob(body,entry)};}));
    for(const {entry,body,job}of loaded){positions.set(entry.id,document.jobs.length);rawJobs.set(entry.id,body);document.jobs.push(job);}
  }
  return {document,
    async add(input){
      let job=validJob(copy(input));check(!positions.has(job.request.id),'request already exists');
      const entry={id:job.request.id,requestHash:job.requestHash,file:turnFile(job.request.id)},existing=vault.getFileByPath(entry.file);
      let body=text({fixtureOnly:true,version:1,job});
      if(existing){
        // A crash may leave the durable queued job before the index commit. It was never dispatched.
        body=await vault.read(existing);job=decodeJob(body,entry);check(job.status==='queued'&&job.calls.length===0&&!job.result&&!job.review,'unindexed request may already have executed');
      }else await vault.create(entry.file,body);
      const next={...index,jobs:[...index.jobs,entry]},nextRaw=text(next);
      await vault.process(file,current=>{check(current===raw,'index changed outside its writer');return nextRaw;});
      index=next;raw=nextRaw;positions.set(entry.id,document.jobs.length);rawJobs.set(entry.id,body);document.jobs.push(job);return copy(job);
    },
    async update(input){
      const job=validJob(copy(input)),position=positions.get(job.request.id);check(position!==undefined,'request does not exist');
      const prior=document.jobs[position];check(job.requestHash===prior.requestHash,'original request changed');
      const child=vault.getFileByPath(turnFile(job.request.id));check(child,'indexed request is missing');const body=text({fixtureOnly:true,version:1,job}),expected=rawJobs.get(job.request.id);check(Buffer.byteLength(body)<=20_000_000,'request is too large');
      await vault.process(child,current=>{check(current===expected,'request changed outside its writer');return body;});
      rawJobs.set(job.request.id,body);document.jobs[position]=job;return copy(job);
    }
  };
}
