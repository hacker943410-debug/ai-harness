import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';
import {withWorkflowLock} from './workflow-lock.mjs';
import {restoreChecks} from './required-checks.mjs';
import {portableContext,projectSlot,legacyProjectSlot,atomic,json,readJson,noLinks} from './io.mjs';
function makeEvent(runId, kind, data) {
 return {...data, runId, eventId: randomUUID(), utc: new Date().toISOString(), kind};
}

function readLedger(slot, pending = []) {
 const file = path.join(slot, 'events.jsonl');
 noLinks(file);
 const bytes = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
 const end = bytes.lastIndexOf(10) + 1;
 const complete = bytes.subarray(0, end);
 const rows = complete.toString('utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line.trim()));
 if (end === bytes.length) return {file, bytes, rows};
 const tail = bytes.subarray(end);
 const next = unlogged(rows, pending)[0];
 // A matching prefix can only be repaired from the saved pending event.
 if (next) {
  const expected = Buffer.from(JSON.stringify(next) + '\n');
  if (tail.length < expected.length && expected.subarray(0, tail.length).equals(tail))
   return {file, bytes: complete, rows};
 }
 const finalLine = tail.toString('utf8').trim();
 if (finalLine) rows.push(JSON.parse(finalLine));
 return {file, bytes, rows};
}

function appendRows(ledger, rows) {
 if (!rows.length) return;
 const newline = ledger.bytes.length && ledger.bytes.at(-1) !== 10 ? '\n' : '';
 const appended = Buffer.from(newline + rows.map(row => JSON.stringify(row) + '\n').join(''));
 saveWorkflowFile(ledger.file, Buffer.concat([ledger.bytes, appended]));
}

export const workflowStorage=channel('j-harness.workflow-storage');
function saveWorkflowFile(file, bytes) {
 try{atomic(file,bytes,{retrySharing:true});}
 catch(error){
  if(!['EACCES','EPERM','EBUSY'].includes(error.code))throw error;
  throw Object.assign(Error('WORKFLOW_SAVE_BLOCKED: '+path.basename(file)+' '+error.code+
   '. 파일을 열고 있는 프로세스와 쓰기 권한을 확인하세요.'),{code:'WORKFLOW_SAVE_BLOCKED',cause:error});
 }
}

function unlogged(rows, pending) {
 const logged = new Set(rows.map(row => row.eventId));
 return pending.filter(row => !logged.has(row.eventId));
}

// A state write carries its events until the next write. If the process
// exits after saving state, readers can still show the committed events.
export function commitWorkflow(h, project, state, changes) {
 const slot = projectSlot(h, project);
 const previous = projectState(h, project)?.pendingEvents ?? [];
 const ledger = readLedger(slot, previous);
 state.pendingEvents = changes.map(([kind, data]) => makeEvent(state.runId, kind, data));
 // Keep already committed previous events in both durable stores until the
 // new snapshot (which carries its own events) has replaced the old one.
 const missing = unlogged(ledger.rows, previous);
 appendRows(ledger, missing);
 saveProject(h, project, state);
 try{appendRows(missing.length ? readLedger(slot) : ledger, state.pendingEvents);}
 catch(error){
  if(error.code!=='WORKFLOW_SAVE_BLOCKED')throw error;
  // workflow.json already contains these exact event IDs. A later write
  // can reconcile them under the lock without redoing the state change.
  workflowStorage.publish({code:'WORKFLOW_EVENTS_PENDING',state:'SAVED',ledger:'PENDING',
   message:'작업 상태는 저장했습니다. 이력 파일에 쓸 수 없어 다음 저장 때 같은 이벤트를 동기화합니다.'});
 }
 return state;
}

export function event(h, project, kind, data = {}, existing) {
 return withWorkflowLock(h, project, () => {
  const state = projectState(h, project);
  const pending = state?.pendingEvents ?? [];
  const row = makeEvent(data.runId ?? state?.runId ?? null, kind, data);
  const ledger = readLedger(projectSlot(h, project), pending);
  const missing=unlogged(ledger.rows, pending);
  // Validate once-only imports under the same lock as the ledger append.
  const previous=existing?.([...ledger.rows,...missing]);
  if (previous) return previous;
  appendRows(ledger, [...missing, row]);
  return row;
 });
}

// A resume can load several policies at once. Check their identities and
// append the whole batch under one lock, including recoverable prior events.
export function recordPolicyBatch(h,project,runId,kind,items) {
 if(!['policy_loaded','policy_executed'].includes(kind))throw Error('POLICY_EVENTS_REQUIRED');
 return withWorkflowLock(h,project,()=>{
  const state=projectState(h,project);
  if(!state||state.finished||state.runId!==runId)throw Error('WORKFLOW_CHANGED_DURING_RESUME');
  const pending=state.pendingEvents??[];
  const ledger=readLedger(projectSlot(h,project),pending);
  const rows=unlogged(ledger.rows,pending);
  if(kind==='policy_loaded'){
   const old=portableContext()?[]:readLedger(legacyProjectSlot(h,project)).rows;
   const prior=runEvents(h,project,runId,[...old,...ledger.rows,...rows]);
   const loaded=new Set(prior.filter(r=>r.kind===kind).map(r=>r.policyId+'/'+r.contentSha256));
   for(const item of items){
    const key=item.policyId+'/'+item.contentSha256;
    if(loaded.has(key))continue;
    loaded.add(key);
    rows.push(makeEvent(runId,kind,item));
   }
  }else{
   for(const item of items)rows.push(makeEvent(runId,kind,item));
  }
  appendRows(ledger,rows);
 });
}

export function events(h, project) {
 return historyWithPending(h,project,projectState(h,project)?.pendingEvents ?? []);
}

function historyWithPending(h,project,pending) {
 const rows = [...(!portableContext() ? readLedger(legacyProjectSlot(h, project)).rows : []),
  ...readLedger(projectSlot(h, project), pending).rows];
 return [...rows, ...unlogged(rows, pending)];
}
export function runEvents(h,project,runId,history=events(h,project)){
 const start=history.findLastIndex(row=>row.kind==='workflow_begin'&&row.runId===runId);
 // Older events can lack runId. The enclosing workflow_begin identifies their run.
 // A truncated start marker cannot erase explicitly attributable failures.
 // Never infer ownership of untagged rows without an enclosing begin event.
 if(start<0)return runId ? history.filter(row=>row.runId===runId) : [];
 return history.slice(start).filter(row=>!row.runId||row.runId===runId);
}
// Before replacing a runtime, require the active run and each referenced
// verification to be attributable. A pending event is part of the committed
// snapshot even if the process exited before the append completed.
export function assertUpgradeHistory(slot,state,previousManifest){
 const pending=state.pendingEvents??[];
 const rows=readLedger(slot,pending).rows;
 const history=runEvents(undefined,undefined,state.runId,[...rows,...unlogged(rows,pending)]);
 const checks=new Map();
 for(const row of history){
  if(row.kind!=='verification')continue;
  if(!row.id || checks.has(row.id) || !['FAIL','PASS'].includes(row.result) ||
     (row.result==='FAIL'||row.runtimeManifestSha256===previousManifest) &&
      !/^[a-f0-9]{64}$/.test(row.commandSha256??''))throw Error('ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW');
  checks.set(row.id,row);
 }
 const proofs=[state.verification,state.finalVerification,
  ...(state.todo?.items??[]).filter(item=>item.evidence?.kind==='VERIFICATION').map(item=>item.evidence)];
 if(!history.some(row=>row.kind==='workflow_begin') || proofs.some(proof=>{
  if(!proof)return false;
  const row=checks.get(proof.id);
  return !row||['commandSha256','result','exitCode','sourceAfter','runtimeManifestSha256'].some(key=>
   Object.hasOwn(proof,key)&&proof[key]!==row[key]);
 }))
  throw Error('ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW');
 // The last successful test can hide an earlier failure if one line of
 // the ledger is lost. P06 retained the original ID, outcome and exit code.
 const attested=new Set();
 for(const row of history){
  if(row.kind!=='policy_executed'||row.policyId!=='P06'||row.operation!=='verify')continue;
  const check=checks.get(row.evidenceId);
  if(!check||check.result!==row.result||check.exitCode!==row.exitCode)
   throw Error('ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW');
  attested.add(row.evidenceId);
 }
 // Earlier runtimes may not have emitted P06. For the pinned source version,
 // every command with an exit code has a matching policy event.
 for(const check of checks.values()){
  if(check.runtimeManifestSha256===previousManifest && Number.isInteger(check.exitCode) && !attested.has(check.id))
   throw Error('ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW');
 }
}

export function projectState(h,project){
 const slot=projectSlot(h,project);
 const state=readJson(path.join(slot,'workflow.json'))??(!portableContext()?readJson(path.join(legacyProjectSlot(h,project),'workflow.json')):null);
 if(state && !state.finished && state.runId && state.requiredChecks===undefined){
  // Backfill active pre-upgrade workflows in memory. Read-only queries never write state.
  const pending=state.pendingEvents??[];
  const history=runEvents(h,project,state.runId,historyWithPending(h,project,pending));
  restoreChecks(state,history);
 }
 return state&&portableContext()?{...state,project:fs.realpathSync(project)}:state;
}
export function saveProject(h,project,value){saveWorkflowFile(path.join(projectSlot(h,project),'workflow.json'),json(value));}
