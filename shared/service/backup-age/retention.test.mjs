import {test} from 'node:test';import assert from 'node:assert/strict';
import {encryptedRetentionPlan} from './retention.mjs';
test('seven daily slots and four distinct weekly slots retain independent references',()=>{
 const rows=Array.from({length:45},(_,i)=>({date:new Date(Date.UTC(2026,10,1+i)).toISOString().slice(0,10),name:'fictional-'+i})),plan=encryptedRetentionPlan(rows);
 assert.equal(plan.daily.length,7);assert.equal(plan.weekly.length,4);assert(plan.keep.length>7&&plan.keep.length<=11);assert.equal(plan.obsolete.length+plan.keep.length,45);for(const name of [...plan.daily,...plan.weekly])assert(plan.keep.includes(name));
});
test('missing days do not become fabricated backups; duplicate dates use one daily slot and month/year boundaries work',()=>{
 const plan=encryptedRetentionPlan([{name:'a',date:'2026-12-27'},{name:'b',date:'2027-01-01'},{name:'c',date:'2027-01-01'},{name:'d',date:'2027-01-04'}]);assert.deepEqual(plan.daily,['d','c','a']);assert.deepEqual(plan.weekly,['d','c','a']);assert.deepEqual(plan.obsolete,['b']);
 assert.throws(()=>encryptedRetentionPlan([{name:'a',date:'2026-11-31'}]),/Invalid/);assert.throws(()=>encryptedRetentionPlan([{name:'a',date:'2026-11-01'},{name:'a',date:'2026-11-02'}]),/Invalid/);
});
