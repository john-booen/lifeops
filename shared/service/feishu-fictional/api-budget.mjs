const check=(value,message)=>{if(!value)throw Error(message);};
const count=value=>Number.isSafeInteger(value)&&value>=0;
const zone='Asia/Shanghai';
export function apiUsageState(monthlyBudget=10000){
 check(Number.isSafeInteger(monthlyBudget)&&monthlyBudget>0&&monthlyBudget<=10_000_000,'Invalid project API budget');
 return{version:1,timeZone:zone,monthlyBudget,months:{}};
}
export function validateApiUsage(state){
 check(state?.version===1&&state.timeZone===zone&&Object.keys(state).sort().join(',')==='monthlyBudget,months,timeZone,version','Invalid API usage state');
 apiUsageState(state.monthlyBudget);
 check(state.months&&typeof state.months==='object'&&!Array.isArray(state.months)&&Object.keys(state.months).length<=2400,'Invalid API usage months');
 for(const[month,calls]of Object.entries(state.months))check(/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)&&count(calls),'Invalid monthly API reservation count');
 return state;
}
export function apiBudgetStatus(state,instant){
 validateApiUsage(state);check(instant instanceof Date&&Number.isFinite(+instant),'Invalid API usage clock');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit'}).formatToParts(instant).map(row=>[row.type,row.value]));
 const month=parts.year+'-'+parts.month,attempts=state.months[month]??0,budget=state.monthlyBudget,threshold=Math.ceil(budget*0.7);
 return{month,timeZone:zone,budget,attempts,threshold,warning:attempts>=threshold,scope:'this-service-reserved-api-attempts'};
}
export function validateApiBudgetSnapshot(snapshot,state){
 check(snapshot&&Object.keys(snapshot).sort().join(',')==='attempts,budget,month,scope,threshold,timeZone,warning'
  &&snapshot.timeZone===zone&&/^\d{4}-(?:0[1-9]|1[0-2])$/.test(snapshot.month)&&snapshot.scope==='this-service-reserved-api-attempts'
  &&Number.isSafeInteger(snapshot.budget)&&snapshot.budget>0&&snapshot.budget<=10_000_000&&count(snapshot.attempts)
  &&snapshot.threshold===Math.ceil(snapshot.budget*0.7)&&snapshot.warning===(snapshot.attempts>=snapshot.threshold),'Invalid frozen project API budget');
 if(state){validateApiUsage(state);check(snapshot.budget===state.monthlyBudget&&snapshot.attempts<=(state.months[snapshot.month]??0),'API budget snapshot exceeds retained service reservations');}
 return snapshot;
}
export function reserveApiBudget(state,instant){
 const status=apiBudgetStatus(state,instant);
 check(status.attempts<Number.MAX_SAFE_INTEGER,'API reservation counter exhausted');
 state.months[status.month]=status.attempts+1;return apiBudgetStatus(state,instant);
}
export function apiBudgetWarning(snapshot){
 validateApiBudgetSnapshot(snapshot);
 return snapshot.warning?`\n\n项目API预算提醒：本服务本月已预留/发起 ${snapshot.attempts}/${snapshot.budget} 次请求（达到70%）。这不是租户总用量或实际账单，请核对开放平台后台；其他应用与未记录的恢复后缺口不在本数内。`:'';
}
