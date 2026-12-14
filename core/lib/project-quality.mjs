import {event,events} from './events.mjs';
import {requireOn} from './install.mjs';

const rate=(count,total)=>total ? Math.round(10000*count/total)/100 : null;
const validId=id=>typeof id==='string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const closed=row=>row.kind==='handoff' && row.result==='COMPLETE_LOCAL_VERIFIED';

// Use only this project's journal. Keep an incomplete launch separate from a
// test failure and distinguish repeated failures from reopening a closed Todo.
export function projectQuality(h,project,{pending=false}={}) {
 const history=events(h,project);
 const runs=new Set(),finished=new Set(),completed=new Set(),reopened=new Set();
 const started=new Set(),verified=new Set(),checks=new Map(),usage=new Map(),failedTodos=new Set();
 let failed=0,repeated=0,revisions=0,unattributed=0;
 const activity={plannedFailures:0,fromInitialGoal:0,automaticRetries:0,userCorrections:0,unclassified:0};
 for (const row of history) {
  if (row.kind==='workflow_begin' && validId(row.runId)) runs.add(row.runId);
  if (!runs.has(row.runId)) {
   if (row.kind==='verification') unattributed++;
   continue;
  }
  if (closed(row)) finished.add(row.runId);
  if (row.kind==='usage_recorded' && finished.has(row.runId)) usage.set(row.runId,row);
  if (row.kind==='usage_reconciled') {
   const entry=usage.get(row.runId);
   if(!matchesRecord(entry,row)||entry.actual.costMicrosUsd!=null||!validReceipt(row))
    throw Error('INVALID_COST_RECONCILIATION');
   usage.set(row.runId,{...entry,reconciled:true,actual:{...entry.actual,costMicrosUsd:row.costMicrosUsd}});
  }
  if (row.kind==='check_replaced') revisions++;
  if (row.kind==='todo_updated' && row.item?.id) {
   const key=row.runId+'/'+row.item.id;
   if (row.action==='done') completed.add(key);
   if (row.action==='reopen' && completed.has(key)) reopened.add(key);
  }
  if (row.kind==='verification_started') started.add(row.runId+'/'+row.verificationId);
  if (row.kind!=='verification' || !['PASS','FAIL'].includes(row.result)) continue;
  const id=row.runId+'/'+row.id;
  if (verified.has(id)) continue;
  verified.add(id);
  const itemKey=row.todoId&&row.runId+'/'+row.todoId;
  if(row.purpose==='user-correction'){
   activity.userCorrections++;
   if(itemKey)failedTodos.add(itemKey);
  }else if(row.purpose==='auto-retry')activity.automaticRetries++;
  else if(row.purpose!=='reproduce')activity.unclassified++;
  if (row.result==='FAIL') {
   failed++;
   if(row.purpose==='reproduce'){
    activity.plannedFailures++;
    if(row.purposeSource==='INITIAL_GOAL')activity.fromInitialGoal++;
   }
   else if(itemKey)failedTodos.add(itemKey);
  }
  if (!row.commandSha256) continue;
  const key=[row.runId,row.todoId??'project',row.commandSha256,row.contractSha256].join('/');
  const check=checks.get(key)??{first:row.result,failed:false};
  if (row.result==='FAIL' && check.failed) repeated++;
  check.failed=row.result==='FAIL';
  checks.set(key,check);
 }
 if(pending)return {
  missingUsage:[...finished].filter(id=>!usage.has(id)),
  missingCost:[...usage.values()].filter(row=>row.actual.costMicrosUsd==null)
   .map(({runId,eventId,actual})=>({runId,usageEventId:eventId,tokens:actual.tokens,attempts:actual.attempts})),
 };
 const incomplete=[...started].filter(id=>!verified.has(id)).length;
 const firstPass=[...checks.values()].filter(row=>row.first==='PASS').length;
 const reworked=[...completed].filter(id=>reopened.has(id)||failedTodos.has(id)).length;
 return {
  evidence:'PROJECT_LOCAL_HISTORY',workflows:{started:runs.size,completed:finished.size},
  verifications:{completed:verified.size,failed,failurePercent:rate(failed,verified.size),incomplete,unattributed},
  checks:{distinct:checks.size,firstPass,firstPassPercent:rate(firstPass,checks.size),repeatedFailures:repeated,revisions},
  todos:{completed:completed.size,reopened:reopened.size,reopenPercent:rate(reopened.size,completed.size),
   reworked,reworkPercent:rate(reworked,completed.size)},
  activity,usage:usageSummary([...usage.values()],finished.size),
  limits:'재작업은 계획한 재현 외 실패, 다시 열기 또는 사용자 수정 신고가 있는 완료 Todo입니다. 활동은 검증별 신고이며 미분류 기록에서 사용자 요청 횟수를 추정하지 않습니다.',
 };
}

const invalid=()=>{throw Error('INVALID_MEASURED_USAGE');};
const count=n=>Number.isSafeInteger(n)&&n>=0;
function fields(row,allowed) {
 if (!row || typeof row!=='object' || Array.isArray(row) || Object.keys(row).some(key=>!allowed.includes(key))) invalid();
}
function sum(rows,key) {
 if (!rows.length || rows.some(row=>row[key]==null)) return null;
 const n=rows.reduce((total,row)=>total+row[key],0);
 if (!count(n)) invalid();
 return n;
}

const units=['inputTokens','outputTokens','cachedInputTokens','reasoningOutputTokens','costMicrosUsd','estimatedCreditsMicros'];
function measured(attempts) {
 if (!Array.isArray(attempts) || attempts.length<1 || attempts.length>1000) invalid();
 for (const row of attempts) {
  fields(row,units);
  if (!count(row.inputTokens)||!count(row.outputTokens)||Object.values(row).some(n=>!count(n))||
   row.cachedInputTokens>row.inputTokens || row.reasoningOutputTokens>row.outputTokens) invalid();
 }
 // Cached and reasoning tokens are subsets. Do not charge for them twice.
 const totals=Object.fromEntries(units.map(key=>[key,sum(attempts,key)]));
 // Preserve the exact shape of reports recorded before estimates existed.
 if(totals.estimatedCreditsMicros===null)delete totals.estimatedCreditsMicros;
 const tokens=totals.inputTokens+totals.outputTokens;
 if (!count(tokens)) invalid();
 return {...totals,tokens,attempts:attempts.length};
}

export function recordUsage(h,project,input) {
 requireOn(h);
 fields(input,['runId','source','attempts','includesRetries','baseline']);
 if (!validId(input.runId)||!['HOST_REPORT','PROVIDER_EXPORT'].includes(input.source)||input.includesRetries!==true) invalid();
 const data={runId:input.runId,source:input.source,actual:measured(input.attempts)};
 if (input.baseline!==undefined) {
  const base=input.baseline;
  fields(base,['sameTaskModelAndConditions','completed','includesRetries','attempts']);
  if (base.sameTaskModelAndConditions!==true||base.completed!==true||base.includesRetries!==true) invalid();
  data.baseline=measured(base.attempts);
 }
 const saved=event(h,project,'usage_recorded',data,history=>{
  const run=history.filter(row=>row.runId===input.runId);
  if (!run.some(row=>row.kind==='workflow_begin')||!run.some(closed)) throw Error('COMPLETED_PROJECT_RUN_REQUIRED');
  const prior=run.find(row=>row.kind==='usage_recorded');
  if (prior && (prior.source!==data.source || JSON.stringify(prior.actual)!==JSON.stringify(data.actual) ||
      JSON.stringify(prior.baseline)!==JSON.stringify(data.baseline))) throw Error('USAGE_ALREADY_RECORDED');
  return prior;
 });
 return {result:'RECORDED',eventId:saved.eventId,runId:saved.runId,source:saved.source,actual:saved.actual};
}

// A provider may report a run total after the host already supplied token
// data. Preserve the original event, including the estimate and any baseline.
function validReceipt(row){
 return validId(row.runId)&&validId(row.usageEventId)&&row.source==='PROVIDER_EXPORT'&&
  row.includesRetries===true&&count(row.costMicrosUsd)&&count(row.tokens)&&
  count(row.attempts)&&row.attempts>0&&typeof row.receiptSha256==='string'&&/^[a-f0-9]{64}$/.test(row.receiptSha256);
}
function matchesRecord(entry,row){
 return entry?.eventId===row.usageEventId&&entry?.runId===row.runId&&
  entry.actual.tokens===row.tokens&&entry.actual.attempts===row.attempts;
}
export function reconcileUsage(h,project,input){
 requireOn(h);
 fields(input,['runId','usageEventId','tokens','attempts','source','includesRetries','costMicrosUsd','receiptSha256']);
 if(!validReceipt(input))invalid();
 const saved=event(h,project,'usage_reconciled',input,history=>{
  const run=history.filter(row=>row.runId===input.runId);
  const record=run.find(row=>row.kind==='usage_recorded');
  if(!run.some(closed)||!matchesRecord(record,input))throw Error('MATCHING_COMPLETED_USAGE_REQUIRED');
  if(record.actual.costMicrosUsd!=null)throw Error('COST_ALREADY_RECORDED');
  const prior=history.find(row=>row.kind==='usage_reconciled'&&
   (row.runId===input.runId||row.receiptSha256===input.receiptSha256));
  if(prior&&Object.keys(input).some(key=>prior[key]!==input[key]))throw Error('COST_RECEIPT_CONFLICT');
  return prior;
 });
 return {result:'COST_RECONCILED',eventId:saved.eventId,runId:saved.runId,costMicrosUsd:saved.costMicrosUsd};
}

function comparison(pairs,key) {
 const actual=sum(pairs.map(row=>row.actual),key);
 const baseline=sum(pairs.map(row=>row.baseline),key);
 if (actual===null||baseline===null) return null;
 const saved=baseline-actual;
 return {pairs:pairs.length,actual,baseline,saved,savedPercent:rate(saved,baseline)};
}

// Derive this at read time so older receipts and identical resubmissions keep
// their exact shape. Missing cache telemetry is different from zero hits.
function uncached({inputTokens,cachedInputTokens}) {
 return inputTokens==null||cachedInputTokens==null ? null : inputTokens-cachedInputTokens;
}

function tokenComparison(pairs) {
 const tokenCounts={lower:0,equal:0,higher:0},cachePairs=[];
 for(const {actual,baseline} of pairs){
  const diff=actual.tokens-baseline.tokens;
  tokenCounts[diff<0?'lower':diff>0?'higher':'equal']++;
  const current=uncached(actual),prior=uncached(baseline);
  if(current!==null&&prior!==null){
   cachePairs.push({actual:{uncached:current},baseline:{uncached:prior}});
  }
 }
 return {tokenCounts,uncachedInputTokens:comparison(cachePairs,'uncached')};
}

function usageSummary(rows,completed) {
 const actual=rows.map(row=>row.actual);
 const ordered=actual.map(row=>row.tokens).sort((a,b)=>a-b);
 const mid=Math.floor(ordered.length/2);
 const median=ordered.length ? (ordered[mid]+ordered[Math.floor((ordered.length-1)/2)])/2 : null;
 const inputTokens=sum(actual,'inputTokens'),cachedInputTokens=sum(actual,'cachedInputTokens');
 const costs=actual.filter(row=>row.costMicrosUsd!=null);
 const estimates=actual.filter(row=>row.estimatedCreditsMicros!=null);
 const pairs=rows.filter(row=>row.baseline);
 const chargedPairs=pairs.filter(row=>row.actual.costMicrosUsd!=null && row.baseline.costMicrosUsd!=null);
 const cost=sum(costs,'costMicrosUsd');
 const estimate=sum(estimates,'estimatedCreditsMicros');
 return {
  evidence:rows.length?'REPORTED_TOTALS':'UNKNOWN',completed,measured:rows.length,withCost:costs.length,
  missingUsage:completed-rows.length,missingCost:rows.length-costs.length,
  reconciled:rows.filter(row=>row.reconciled).length,
  costCoverage:!costs.length?'UNKNOWN':costs.length===completed?'COMPLETE':'PARTIAL',
  attempts:sum(actual,'attempts'),tokens:sum(actual,'tokens'),
  inputTokens,outputTokens:sum(actual,'outputTokens'),
  cachedInputTokens,uncachedInputTokens:uncached({inputTokens,cachedInputTokens}),
  medianTokensPerMeasuredRun:median,reasoningOutputTokens:sum(actual,'reasoningOutputTokens'),
  costMicrosUsd:cost,tokensPerMeasuredRun:rows.length?sum(actual,'tokens')/rows.length:null,
  withEstimate:estimates.length,estimatedCreditsMicros:estimate,
  estimatedCreditsPerReportedRun:estimates.length?estimate/estimates.length/1e6:null,
  usdPerPricedRun:costs.length?cost/costs.length/1e6:null,
  comparison:{tokens:comparison(pairs,'tokens'),...tokenComparison(pairs),costMicrosUsd:comparison(chargedPairs,'costMicrosUsd'),
   estimatedCreditsMicros:comparison(pairs.filter(p=>p.actual.estimatedCreditsMicros!=null&&p.baseline.estimatedCreditsMicros!=null),'estimatedCreditsMicros')},
  limits:'금액은 재시도 포함으로 신고된 완료 작업 중 실제 금액이 있는 건의 합입니다. 제공자 자료의 진위와 비교 조건은 입력자의 확인에 따릅니다.',
 };
}
