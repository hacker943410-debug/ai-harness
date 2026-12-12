import {hash, safeText} from './io.mjs';

// Plan the exact argv without executing a command or persisting its arguments.
// After a first execution, the existing verification digest also pins the run,
// executable search path and verification scope. Project and Todo checks differ.
function invocation(argv) {
 safeText(argv.join(' '));
 return hash(JSON.stringify(argv));
}

function digest(row) {
 return (row.commandSha256 ?? row.argvSha256).slice(0,12);
}

export function planCheck(state, todoId, argv, replace, reason) {
 if (!argv?.length && replace === undefined) return;
 if (!argv?.length) throw Error('REPLACEMENT_CHECK_REQUIRED');
 const argvSha256 = invocation(argv);
 const rows = state.requiredChecks.filter(row => row.todoId === todoId);
 if (replace !== undefined) {
  // A retired command (e.g. a renamed test) needs a deliberate, auditable
  // change of plan. Never reuse an earlier pass for its replacement.
  const matches = rows.filter(row => row.verificationId === replace || digest(row) === replace);
  if (matches.length !== 1 || !reason?.trim()) throw Error('CHECK_REVISION_REQUIRES_ID_AND_REASON');
  const previous = matches[0];
  if (rows.some(row => row !== previous && row.argvSha256 === argvSha256))
   throw Error('CHECK_ALREADY_REQUIRED');
  state.requiredChecks.splice(state.requiredChecks.indexOf(previous),1);
  state.requiredChecks.push({todoId, argvSha256, status:'NOT_RUN'});
  return ['check_replaced',{todoId,previous: digest(previous),verificationId:previous.verificationId,
   replacement:argvSha256.slice(0,12),reason:safeText(reason)}];
 }
 if (!rows.some(row => row.argvSha256 === argvSha256))
  state.requiredChecks.push({todoId, argvSha256, status:'NOT_RUN'});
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
 if (pinned && planned) state.requiredChecks.splice(state.requiredChecks.indexOf(planned),1);
 let check = pinned ?? planned;
 if (!check) {
  if (record.result !== 'FAIL' && record.result !== 'INCOMPLETE') return;
  check = {todoId, argvSha256};
  state.requiredChecks.push(check);
 }
 if (argvSha256) check.argvSha256 = argvSha256;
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
   ' '+status+' '+(row.verificationId ?? row.argvSha256.slice(0,12)));
 }
}

// Only a planned command that has never run can safely move to a later run.
// A legacy command digest by itself cannot be re-bound without executing it.
export function canCarryCheck(row) {
 return row.status === 'NOT_RUN' && !row.verificationId && !!row.argvSha256;
}

export function checkReport(state, todo) {
 const checks = state?.requiredChecks ?? [];
 const pending = [], passed = [];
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
   digest:digest(row)};
  if (status === 'PASS') passed.push(result);
  else pending.push(result);
 }
 return {required:passed.length+pending.length, pending, passed};
}
