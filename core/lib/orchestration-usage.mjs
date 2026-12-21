export function newTurnUsage() {
 const threads=new Map();
 return (thread,turn,cumulative,{fresh=false,reset=false}={})=>{
  const previous=threads.get(thread);
  const seen=previous?.seen??new Set();
  if(turn&&seen.has(turn))return null;
  if(turn)seen.add(turn);
  const total=cumulative?.totalTokens;
  if(!Number.isSafeInteger(total)||total<0){
   threads.set(thread,{total:previous?.total??null,uncertain:true,seen});
   return null;
  }
  if(!reset&&previous?.total!=null&&total<previous.total){
   // Retain the high-water mark until the counter has caught up. A lower
   // sample alone cannot prove that a counter reset has occurred.
   threads.set(thread,{total:previous.total,uncertain:true,seen});
   return null;
  }
  threads.set(thread,{total,seen});
  if(!reset&&previous?.uncertain)return null;
  const baseline=reset?0:previous?.total??(!previous&&fresh?0:null);
  if(baseline===null)return null;
  return {totalTokens:total-baseline,source:'THREAD_TOTAL_DELTA'};
 };
}

export function summarizeUsage(calls) {
 const hasUsage=call=>Number.isSafeInteger(call.usage?.totalTokens)&&call.usage.totalTokens>=0;
 const effective=call=>typeof call.providerEffectiveModel==='string'&&call.providerEffectiveModel&&call.providerEffectiveModel!=='UNKNOWN'?
  call.providerEffectiveModel:null;
 const observed=calls.filter(hasUsage);
 const complete=observed.length===calls.length;
 const sum=rows=>rows.reduce((total,row)=>total+row.usage.totalTokens,0);
 const primary=calls.filter(call=>['primary','primary_repair'].includes(call.role));
 const primaryModels=new Set(primary.map(effective));
 const primaryEffectiveModel=primaryModels.size===1?[...primaryModels][0]:null;
 const groups=new Map();
 if(complete&&calls.every(effective))for(const call of calls){
  const model=effective(call);
  groups.set(model,(groups.get(model)??0)+call.usage.totalTokens);
 }
 const effectiveModelTokens=groups.size?Object.fromEntries([...groups.entries()].sort(([a],[b])=>a<b?-1:1)):null;
 return {scope:'THIS_REQUEST',observedCalls:observed.length,requestedCalls:calls.length,
  observedTokens:observed.length?sum(observed):null,totalTokens:complete&&calls.length?sum(observed):null,
  primaryRoleTokens:primary.length&&primary.every(hasUsage)?sum(primary):null,
  primaryEffectiveModel,primaryModelTokens:primaryEffectiveModel?effectiveModelTokens?.[primaryEffectiveModel]??null:null,effectiveModelTokens,
  actualCost:null,subscriptionAllowance:null};
}
