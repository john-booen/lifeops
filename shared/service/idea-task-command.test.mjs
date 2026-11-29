import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateIdeaTaskCommand} from './idea-task-command.mjs';
import {makeClientBackup,verifyClientBackup,mergeClientBackup,commandOriginalText,validateClientCommand} from './client-backup.mjs';

const command=()=>({id:'idea-task-offline',client:'phone',type:'createIdeaTask',ideaId:'idea-fictional-blue',ideaTitle:'虚构蓝纸原想法',expectedIdeaRevision:'a'.repeat(64),input:{title:'虚构整理蓝纸',date:'2026-11-29',endDate:'2026-12-06',scheduleMode:'window',dueDate:'2026-12-08',dueTime:'17:30',note:'虚构原备注\n保留换行'}});
const snapshot=c=>({fixtureOnly:true,client:'phone',serviceRealm:null,queue:c?[{id:c.id,command:c,status:'pending',at:'2026-11-29T08:00:00Z',sequence:1}]:[],drafts:[]});
test('an offline linked-task request retains its exact source revision, period and original text through independent client backup and merge',async()=>{
 const c=command();assert.equal(validateClientCommand(c,'phone'),c);const b=await makeClientBackup(snapshot(c)),v=await verifyClientBackup(b);assert.deepEqual(v.snapshot.queue[0].command,c);
 const merged=mergeClientBackup(snapshot(),v);assert.deepEqual(merged.snapshot.queue[0].command,c);assert.equal(merged.stats.newPending,1);assert.equal(mergeClientBackup(merged.snapshot,v).stats.newPending,0);
 const text=commandOriginalText(c);for(const s of[c.ideaTitle,c.input.title,'2026-12-06','2026-12-08','17:30',c.input.note])assert(text.includes(s));assert(!text.includes('已保存'));assert(!text.includes(c.expectedIdeaRevision));
});
test('cross-client, malformed or privately supplied association fields cannot enter the portable command queue',async()=>{
 const c=command();assert.throws(()=>validateClientCommand(c,'mac-b'));
 for(const patch of[{ideaId:''},{expectedIdeaRevision:'unknown'},{ideaPath:'Private/original.md'},{input:{...c.input,ideaId:'idea-other'}},{input:{...c.input,sourceNotePath:'Private/original.md'}},{input:{...c.input,source:'pretend'}},{input:{...c.input,parentTaskId:'task-other'}},{input:{...c.input,repeatInterval:0}}]){const bad={...c,...patch};assert.throws(()=>validateIdeaTaskCommand(bad));await assert.rejects(makeClientBackup(snapshot(bad)));}
});
test('merging a restored request never silently replaces a different source or task under the same original number',async()=>{
 const c=command(),other={...c,expectedIdeaRevision:'b'.repeat(64)},verified=await verifyClientBackup(await makeClientBackup(snapshot(other)));
 const original=structuredClone(snapshot(c));assert.throws(()=>mergeClientBackup(original,verified));assert.deepEqual(original,snapshot(c));assert.equal(c.expectedIdeaRevision,'a'.repeat(64));
});
