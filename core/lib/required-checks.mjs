import {hash, safeText} from './io.mjs';
import {bindContract,checkContract,namedTests} from './check-contract.mjs';

// Plan the exact argv without executing a command or persisting its arguments.
// After a first execution, the existing verification digest also pins the run,
// resolved Node identity (or strict search path) and verification scope.
function invocation(argv) {
 safeText(argv.join(' '));
 return hash(JSON.stringify(argv));
}

function digest(row) {
 return (row.commandSha256 ?? row.argvSha256 ?? row.namedSha256).slice(0,12);
}

export function planCheck(state, project, todoId, note, options) {
 const {check:argv,replaceCheck:replace,reason,expect,testFiles}=options;
 if (!argv?.length && replace !== undefined) throw Error('REPLACEMENT_CHECK_REQUIRED');
 if (!argv?.length && (expect!==undefined || testFiles?.length)) throw Error('PLANNED_COMMAND_REQUIRED');
 const argvSha256 = argv?.length && invocation(argv);
 if (!state.todo && (expect!==undefined || testFiles?.length)) throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 const fields = argvSha256 && state.todo ? checkContract(project,argv,options) : {};
 const rows = state.requiredChecks.filter(row => row.todoId === todoId);
 let event;
 if (replace !== undefined) {
  // A retired command (e.g. a renamed test) needs a deliberate, auditable
  // change of plan. Never reuse an earlier pass for its replacement.
  const ids=replace.split(',');
  const matches=ids.map(id=>{
   const hits=rows.filter(row=>row.verificationId===id || digest(row)===id);
   if(hits.length!==1 || !reason?.trim())throw Error('CHECK_REVISION_REQUIRES_ID_AND_REASON');
   return hits[0];
  });
  // Legacy PATH changes can leave multiple obligations with identical argv.
  // Retiring them together requires every ID, unchanged inputs and a fresh run.
  if(matches.length>1){
   if(new Set(matches).size!==matches.length||matches.some(row=>
    row.argvSha256!==argvSha256||!['FAIL','INCOMPLETE'].includes(row.status)||
    row.expectedSha256&&fields.expectedSha256&&row.expectedSha256!==fields.expectedSha256||
    row.inputs?.some(old=>!fields.inputs?.some(input=>input.key===old.key&&input.sha256===old.sha256))))
    throw Error('DUPLICATE_CHECK_REVIEW_REQUIRED');
   const expectations=matches.filter(row=>row.expectedSha256);
   if(new Set(expectations.map(row=>row.expectedSha256)).size>1)throw Error('DUPLICATE_CHECK_REVIEW_REQUIRED');
   if(expectations.length&&!fields.expectedSha256){
    fields.expectedSha256=expectations[0].expectedSha256;
    fields.expectedNumber=expectations[0].expectedNumber;
   }
  }
  const previous = matches[0];
  if (rows.some(row => !matches.includes(row) && row.argvSha256 === argvSha256))
   throw Error('CHECK_ALREADY_REQUIRED');
  for(const old of matches)state.requiredChecks.splice(state.requiredChecks.indexOf(old),1);
  if (previous.expectedSha256 && !fields.expectedSha256) {
   fields.expectedSha256=previous.expectedSha256;
   fields.expectedNumber=previous.expectedNumber;
  }
  state.requiredChecks.push({todoId, argvSha256, ...fields, status:'NOT_RUN'});
  event=['check_replaced',{todoId,previous: digest(previous),verificationId:previous.verificationId,
   ...(matches.length>1?{reviewedDuplicates:matches.map(row=>({verificationId:row.verificationId,
    commandSha256:row.commandSha256,inputs:row.inputs,expectedSha256:row.expectedSha256}))}:{}),
   previousInputs:previous.inputs,previousExpectation:previous.expectedSha256,inputs:fields.inputs,
   expectation:fields.expectedSha256,replacement:argvSha256.slice(0,12),reason:safeText(reason)}];
 } else if (argvSha256) {
  const prior=rows.find(row=>row.argvSha256===argvSha256);
  if (!prior) state.requiredChecks.push({todoId,argvSha256,...fields,status:'NOT_RUN'});
  else {
   if (fields.expectedSha256 && prior.expectedSha256 && fields.expectedSha256!==prior.expectedSha256 ||
       fields.inputs?.some(input=>prior.inputs?.some(old=>old.key===input.key && old.sha256 && old.sha256!==input.sha256)))
    throw Error('CHECK_REVISION_REQUIRES_ID_AND_REASON: '+digest(prior));
   if (fields.expectedSha256) {
    prior.expectedSha256=fields.expectedSha256;
    prior.expectedNumber=fields.expectedNumber;
   }
   if (fields.inputs) prior.inputs=[...new Map([...(prior.inputs??[]),...fields.inputs].map(input=>[input.key,input])).values()];
   if (prior.status==='PASS') prior.status='NOT_RUN';
  }
 }
 // One suite may later be registered for several previously named tests.
 // Keep their original digests until each has been matched, even on replan.
 if (fields.inputs) for (const pending of rows) {
  if (!pending.namedSha256 || !state.requiredChecks.includes(pending)) continue;
  const input=fields.inputs.find(item=>item.key===pending.namedSha256);
  if (!input) continue;
  const old=pending.inputs[0];
  if (old.sha256 && old.sha256!==input.sha256)
   throw Error('CHECK_REVISION_REQUIRES_ID_AND_REASON: '+digest(pending));
  state.requiredChecks.splice(state.requiredChecks.indexOf(pending),1);
 }
 // The first plan must also honor explicit verification instructions in the
 // task itself. A later reviewed replacement must not revive retired tests.
 const item=state.todo?.items.find(row=>row.id===todoId);
 const requested=item?.scopeRevision===1 ? namedTests(project,item.title) : [];
 if (state.todo) for (const input of [...requested,...namedTests(project,note)]) {
  if (state.requiredChecks.some(row=>row.todoId===todoId && row.inputs?.some(old=>old.key===input.key))) continue;
  state.requiredChecks.push({todoId,namedSha256:input.key,inputs:[input],status:'NOT_RUN'});
 }
 return event;
}

export function verificationContract(state,project,task,argv) {
 return bindContract(state,project,task?.item?.id??null,argv,invocation(argv),task?.snapshot);
}

export function resetChecks(state, todoId) {
 for (const row of state.requiredChecks ?? []) {
  if (row.todoId === todoId && row.status === 'PASS') row.status = 'NOT_RUN';
 }
}

export function recordCheck(state, record, argv) {
 if (!record.commandSha256) return;
 const todoId = record.todoId ?? null;
 const argvSha256 = argv && invocation(argv);
 const pinned = state.requiredChecks.find(row => row.todoId === todoId && row.commandSha256 === record.commandSha256);
 const planned = argvSha256 && state.requiredChecks.find(row => row.todoId === todoId &&
  !row.commandSha256 && row.argvSha256 === argvSha256);
 // An old failure has no raw argv digest. Only the next actual invocation can
 // prove it is the command that was also explicitly registered after upgrade.
 if (pinned && planned) {
  Object.assign(pinned,planned);
  state.requiredChecks.splice(state.requiredChecks.indexOf(planned),1);
 }
 let check = pinned ?? planned;
 if (!check) {
  if (record.result !== 'FAIL' && record.result !== 'INCOMPLETE') return;
  check = {todoId, argvSha256};
  state.requiredChecks.push(check);
 }
 if (argvSha256) check.argvSha256 = argvSha256;
 // A bare Node launcher and a bundled absolute path are different checks.
 // Retain only a known launcher name. Never persist arbitrary test arguments.
 const executable=argv?.[0]??record.executable;
 if(typeof executable==='string'&&/^node(?:\.exe)?$/i.test(executable))check.launcher=executable;
 if (record.lookupSha256) check.lookupSha256=record.lookupSha256;
 if (check.expectedSha256) {
  check.output=record.outputCheck?.status;
  check.actualNumber=record.outputCheck?.actual;
 }
 Object.assign(check, {commandSha256:record.commandSha256, status:record.result, verificationId:record.id,
  sourceAfter:record.sourceAfter, snapshot:record.todoSnapshotSha256, runtime:record.runtimeManifestSha256});
}

// All required passes must refer to the same content as the completion proof.
// Comparing to that proof costs no additional reads of the source tree.
export function checkStatus(row, proof) {
 if (row.status !== 'PASS') return row.status;
 if (!proof || row.sourceAfter !== proof.sourceAfter || row.snapshot !== proof.todoSnapshotSha256 ||
     row.runtime !== proof.runtimeManifestSha256) return 'STALE';
 return 'PASS';
}

// Old versions could close an item with a different test on newer bytes.
// Compare each replayed pass to the actual event used to close that item.
export function restoreChecks(state, history) {
 state.requiredChecks=[];
 const proofs = new Map();
 for (const row of history) {
  if (row.kind !== 'verification') continue;
  proofs.set(row.id,row);
  recordCheck(state,row);
 }
 const last = state.verification;
 if (last?.result === 'FAIL' && !proofs.has(last.id)) recordCheck(state,last);
 for (const item of state.todo?.items ?? []) {
  if (item.status !== 'DONE') continue;
  const proof = item.evidence?.kind === 'VERIFICATION' && proofs.get(item.evidence.id);
  for (const check of state.requiredChecks) {
   if (check.todoId !== item.id || check.status !== 'PASS') continue;
   if (!proof || proof.result !== 'PASS' || proof.todoId !== item.id || !proof.todoSnapshotSha256 ||
       checkStatus(check,proof) !== 'PASS') check.status = 'STALE';
  }
 }
 const final = state.finalVerification;
 if (final && !final.todoSnapshotSha256) final.todoSnapshotSha256 = proofs.get(final.id)?.todoSnapshotSha256;
}

export function staleProjectCheck(state) {
 const proof = state?.finalVerification;
 return proof?.result === 'PASS' && !!state.todo?.baseline && proof.todoSnapshotSha256 !== state.todo.baseline.sha256;
}

export function requireChecks(state, todoId, proof) {
 for (const row of state.requiredChecks ?? []) {
  if (row.todoId !== todoId) continue;
  const status = checkStatus(row, proof);
  if (status !== 'PASS') throw Error((todoId ? 'TODO_REQUIRED_CHECKS: '+todoId : 'FINAL_VERIFICATION_REQUIRED_BEFORE_HANDOFF') +
   ' '+status+' '+(row.verificationId ?? digest(row)));
 }
}

// Only a planned command that has never run can safely move to a later run.
// A legacy command digest by itself cannot be re-bound without executing it.
export function canCarryCheck(row) {
 return row.status === 'NOT_RUN' && !row.verificationId && !!(row.argvSha256 || row.namedSha256);
}

export function checkReport(state, todo) {
 const checks = state?.requiredChecks ?? [];
 const pending = [], passed = [];
 const counts=new Map();
 for(const row of checks)if(row.argvSha256){
  const key=row.todoId+'/'+row.argvSha256;
  counts.set(key,(counts.get(key)??0)+1);
 }
 const staleItems = new Set(todo?.stale?.map(item=>item.id));
 if (todo?.activeEvidenceStale) staleItems.add(todo.active.id);
 const finalProof = staleProjectCheck(state) ? null : state.finalVerification ?? state.verification;
 for (const row of checks) {
  const item = row.todoId && state.todo?.items.find(x => x.id === row.todoId);
  if (item?.status === 'DEFERRED' && canCarryCheck(row)) continue;
  const last = state.verification;
  const proof = row.todoId ? last?.todoId === row.todoId && last : finalProof;
  // A closed Todo has already checked the entire set against the same proof.
  const status = row.status === 'PASS' && staleItems.has(row.todoId) ? 'STALE'
   : item?.status === 'DONE' ? row.status : checkStatus(row, item?.status === 'DEFERRED' ? null : proof);
  const result = {todoId:row.todoId, status, verificationId:row.verificationId,
   ...(typeof row.launcher==='string'&&/^node(?:\.exe)?$/i.test(row.launcher)?{launcher:row.launcher}:{}),
   ...(row.argvSha256&&counts.get(row.todoId+'/'+row.argvSha256)>1?
    {requiresReview:'DUPLICATE_INVOCATION',invocation:row.argvSha256.slice(0,12)}:{}),
   digest:digest(row),...(row.namedSha256?{needs:'NAMED_TEST'}:{}),
   ...(row.inputs?{pinnedInputs:row.inputs.filter(input=>input.sha256).length}:{}),
   ...(row.expectedNumber!==undefined?{expected:row.expectedNumber,actual:status==='NOT_RUN'?null:row.actualNumber??null}:{}),
   ...(row.expectedSha256?{output:status==='NOT_RUN'?'NOT_RUN':row.output??'UNCONFIRMED'}:{})};
  if (status === 'PASS') passed.push(result);
  else pending.push(result);
 }
 return {required:passed.length+pending.length, pending, passed};
}
