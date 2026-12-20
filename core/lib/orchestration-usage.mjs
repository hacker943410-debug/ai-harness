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

export function summarizeUsage(calls,primaryModel) {
 const observed=calls.filter(call=>Number.isSafeInteger(call.usage?.totalTokens));
 const complete=observed.length===calls.length;
 const sum=rows=>rows.reduce((total,row)=>total+row.usage.totalTokens,0);
 const effectiveModelsKnown=complete&&calls.every(call=>call.providerEffectiveModel&&call.providerEffectiveModel!=='UNKNOWN');
 return {scope:'THIS_REQUEST',observedCalls:observed.length,requestedCalls:calls.length,
  observedTokens:observed.length?sum(observed):null,totalTokens:complete&&calls.length?sum(observed):null,
  primaryModelTokens:effectiveModelsKnown&&primaryModel?sum(observed.filter(call=>call.providerEffectiveModel===primaryModel)):null,
  actualCost:null,subscriptionAllowance:null};
}
