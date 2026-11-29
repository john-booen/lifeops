import{test}from'node:test';import assert from'node:assert/strict';
import{proactiveWindow}from'../morning.mjs';import{reserveProactiveNotification,validateProactiveReservations}from'./proactive-delivery.mjs';
const policy={enabled:true,timeZone:'Asia/Shanghai',quietStart:'22:00',quietEnd:'07:00'},at=new Date('2026-11-28T13:00:00+08:00');
const row=id=>({id,status:'outbox'});
test('morning and evening each keep a slot; the unused morning reservation is released after eleven',()=>{
 const clock=new Date('2026-11-28T08:00:00+08:00'),rows=[reserveProactiveNotification(row('early'),[],policy,clock).row];assert.equal(reserveProactiveNotification(row('second'),rows,policy,clock),null);assert(reserveProactiveNotification({...row('morning'),kind:'morning'},rows,policy,clock));const afternoon=reserveProactiveNotification(row('second'),rows,policy,at);assert(afternoon);rows.push(afternoon.row);assert.equal(reserveProactiveNotification(row('third'),rows,policy,at),null);assert(reserveProactiveNotification({...row('evening'),kind:'evening'},rows,policy,new Date('2026-11-28T21:00:00+08:00')));
});
test('proactive quiet hours cover both midnight and the exact opening boundary',()=>{
 for(const time of['2026-11-28T22:00:00+08:00','2026-11-29T06:59:59+08:00'])assert.equal(proactiveWindow(policy,new Date(time)).eligible,false);
 assert.equal(proactiveWindow(policy,new Date('2026-11-29T07:00:00+08:00')).eligible,true);assert.equal(proactiveWindow({...policy,enabled:false},at).reason,'disabled');assert.equal(proactiveWindow({...policy,quietStart:'12:00',quietEnd:'14:00'},new Date('2026-11-28T13:00:00+08:00')).eligible,false);
});
test('three distinct notifications reserve durably shaped slots and a fourth waits',()=>{
 const rows=[];for(let i=0;i<3;i++){const reserved=reserveProactiveNotification(i===2?{...row('n'+i),kind:'evening'}:row('n'+i),rows,policy,at);assert(reserved.changed);rows.push(reserved.row);}assert.equal(reserveProactiveNotification(row('fourth'),rows,policy,at),null);validateProactiveReservations(rows);
 const retry=reserveProactiveNotification(rows[0],rows,policy,new Date(+at+60000));assert.equal(retry.changed,false);assert.equal(retry.row.deliveryReservations.length,1);assert.equal(reserveProactiveNotification(rows[0],rows,policy,new Date(+at+55*60000)),null);
 const next=reserveProactiveNotification(row('fourth'),rows,policy,new Date(+at+86400000));assert(next);assert.equal(next.row.deliveryReservations[0].date,'2026-11-29');
});
test('a time-zone change reprojects actual attempts instead of resetting current-day allowance',()=>{
 const rows=[];for(let i=0;i<3;i++)rows.push(reserveProactiveNotification(i===2?{...row('n'+i),kind:'evening'}:row('n'+i),rows,policy,at).row);assert.equal(reserveProactiveNotification(row('fourth'),rows,{...policy,timeZone:'Asia/Tokyo'},at),null);
});
test('a retry crossing midnight reserves that new day once and preserves its first provider attempt',()=>{
 const p={...policy,quietStart:'12:00',quietEnd:'13:00'},first=new Date('2026-11-28T23:59:00+08:00'),one=reserveProactiveNotification(row('late'),[],p,first).row,second=reserveProactiveNotification(one,[one],p,new Date(+first+120000)).row;assert.equal(second.firstPushAt,one.firstPushAt);assert.equal(second.deliveryReservations.length,2);validateProactiveReservations([second]);
});
test('missing, forged dates and excess proactive reservations are rejected',()=>{
 const first=reserveProactiveNotification(row('one'),[],policy,at).row;
 for(const patch of[{deliveryReservations:[]},{deliveryReservations:[{...first.deliveryReservations[0],date:'2026-11-27'}]},{status:'delivered',firstPushAt:undefined}])assert.throws(()=>validateProactiveReservations([{...first,...patch}]));
 assert.throws(()=>validateProactiveReservations(Array.from({length:4},(_,i)=>({...structuredClone(first),id:'forged-'+i}))));
});
