import {hash, portableContext, safeText} from './io.mjs';
import {fingerprint, isWithin, largeProjectBytes, pathKey, pathsChanged, resumeSnapshot, todoChangesOutsideScope, todoMetadataMatches, todoSnapshot, validateTodoPath} from './project-fingerprint.mjs';
import {distributionOverview, itemDistribution} from './distribution.mjs';
import {changedInputs} from './check-contract.mjs';
import {canCarryCheck,checkReport,requireChecks,resetChecks,staleProjectCheck} from './required-checks.mjs';

const document = relative => /\.(?:md|rst|adoc)$/i.test(relative) ||
 /^docs\/.+\.txt$/i.test(relative);
const documentScope = relative => document(relative) || isWithin(pathKey(relative), 'docs');
const statuses = ['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'DEFERRED'];

export const todoEnabled = () => portableContext()?.projectBinding === 'BOUND_VERIFIED';

function text(value, label, limit) {
 if (typeof value !== 'string' || value.trim().length > limit) throw Error(label);
 return safeText(value).trim();
}

function newItem(todo, title) {
 if (todo.items.length >= 200) throw Error('TODO_LIST_LIMIT_REACHED');
 const item = {
  id: 'T' + todo.nextId++, title: text(title, 'TODO_TITLE_REQUIRED', 500),
  status: 'TODO', acceptance: null, scope: [], after: [], reason: null, evidence: null,
  updatedUtc: new Date().toISOString(),
 };
 todo.items.push(item);
 return item;
}

function findItem(todo, id) {
 const item = todo?.items.find(row => row.id === id);
 if (!item) throw Error('TODO_NOT_FOUND');
 return item;
}

export function initializeTodos(state, previous, queuedId) {
 const old = previous?.todo;
 state.todo = {
  nextId: old?.nextId ?? 1,
  items: (old?.items ?? []).filter(item => item.status === 'DEFERRED'),
  baseline: null,
 };
 for (const check of previous?.requiredChecks ?? []) {
  if (canCarryCheck(check) && state.todo.items.some(row=>row.id===check.todoId))
   state.requiredChecks.push({...check});
 }
 if (queuedId) {
  const item = findItem(state.todo, queuedId);
  Object.assign(item, {status: 'TODO', reason: null, after: [], updatedUtc: new Date().toISOString()});
  return item;
 }
 const goal = safeText(state.goal).trim();
 return newItem(state.todo, goal.length > 500 ? goal.slice(0, 499).trimEnd() + '…' : goal);
}

export function requireTodos(state) {
 if (!state?.todo) throw Error('TODO_PLAN_REQUIRED: run todo list or todo plan');
 return state.todo;
}

function stepInProgress(todo) {
 return todo.items.find(item => item.status === 'IN_PROGRESS');
}

function incomplete(todo) {
 return todo.items.filter(item => item.status !== 'DONE' && item.status !== 'DEFERRED');
}

function dependenciesMet(todo, item) {
 return item.after.every(id => todo.items.some(row => row.id === id && row.status === 'DONE'));
}

function setPlan(todo, item, project, {title, acceptance, scope, after, reason}) {
 if (item.status === 'DONE') throw Error('TODO_DONE_REQUIRES_REOPEN');
 if (item.status !== 'TODO' || item.acceptance) text(reason, 'TODO_CHANGE_REASON_REQUIRED', 1500);
 const nextAcceptance = text(acceptance, 'TODO_ACCEPTANCE_REQUIRED', 2000);
 if (!scope.length || scope.length > 40) throw Error('TODO_SCOPE_REQUIRED: supply --scope for each file or folder');
 const nextScope = [...new Set(scope.map(file => validateTodoPath(project, safeText(file))))];
 const nextAfter = [...new Set(after ?? item.after)];
 for (const id of nextAfter) {
  if (id === item.id || findItem(todo, id).status === 'DEFERRED') throw Error('INVALID_TODO_DEPENDENCY');
 }
 const seen = new Set();
 function reachesItem(id) {
  if (id === item.id) return true;
  if (seen.has(id)) return false;
  seen.add(id);
  return findItem(todo, id).after.some(reachesItem);
 }
 if (nextAfter.some(reachesItem)) throw Error('TODO_DEPENDENCY_CYCLE');
 if (item.status === 'IN_PROGRESS' && nextAfter.some(id => findItem(todo, id).status !== 'DONE'))
  throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 Object.assign(item, {
  title: title === undefined ? item.title : text(title, 'TODO_TITLE_REQUIRED', 500),
  acceptance: nextAcceptance,
  scope: nextScope, after: nextAfter, scopeRevision: (item.scopeRevision ?? 0) + 1,
  ...(item.status === 'DEFERRED' ? {status: 'TODO'} : {}),
  ...(reason ? {reason: text(reason, 'TODO_CHANGE_REASON_REQUIRED', 1500)} : {}),
 });
}

export function planFirstTodo(state, project, note, scope, reason) {
 const todo = requireTodos(state);
 const first = todo.items.find(item => item.status === 'TODO');
 if (!first) throw Error('NO_PENDING_TODO_TO_PLAN');
 setPlan(todo, first, project, {acceptance: note, scope, reason});
 resetChecks(state, first.id);
 first.updatedUtc = new Date().toISOString();
 return first;
}

function withinScope(file, scope) {
 return scope.some(target => isWithin(pathKey(file), pathKey(target)));
}

export function scopeHash(item, snapshot) {
 return hash(JSON.stringify(snapshot.entries.filter(([file]) => withinScope(file, item.scope))));
}

export function completedVerificationItem(state) {
 const verification = state?.verification;
 if (verification?.result !== 'PASS' || !verification.todoId) return null;
 return state.todo?.items.find(item => item.id === verification.todoId &&
  item.evidence?.kind === 'VERIFICATION' && item.evidence.id === verification.id) ?? null;
}

export function todoCompletionStale(item, snapshot, explicitHash) {
 if (changedInputs(item.evidence.testInputs,snapshot)) return true;
 if (item.evidence.kind === 'VERIFICATION' &&
     item.evidence.runtimeManifestSha256 !== portableContext()?.manifestSha256) return true;
 if (item.evidence.explicitScopeSha256 && item.evidence.explicitScopeSha256 !== explicitHash) return true;
 return item.evidence.scopeSha256 !== scopeHash(item, snapshot);
}

const needsVerificationScope = item => item.status === 'DONE' && item.evidence?.explicitScopeSha256;
export function explicitScopeHash(project, observedFiles, readFile) {
 try { return fingerprint(project, observedFiles, readFile).sha256; }
 catch (error) {
  if (/^(MISSING_SCOPE_INPUT|EMPTY_VERIFICATION_SCOPE)/.test(error.message)) return null;
  throw error;
 }
}

function staleTodos(todo, snapshot, project, observedFiles, readFile) {
 if (!snapshot) return [];
 const explicitHash = todo.items.some(needsVerificationScope) ? explicitScopeHash(project, observedFiles, readFile) : undefined;
 return todo.items.filter(item => item.status === 'DONE' && todoCompletionStale(item, snapshot, explicitHash));
}

function scopeDrift(todo, item, snapshot) {
 return pathsChanged(todo.baseline, snapshot)
  .filter(file => !item || !withinScope(file, item.scope));
}

export function rejectTodoDrift(paths) {
 if (paths.length) throw Error('TODO_SCOPE_DRIFT: ' + paths.slice(0, 8).join(', '));
}

function previousCheck(todo, item) {
 const check = todo.progressCheck;
 return item && check?.todoId === item.id && check.revision === item.scopeRevision ? check : undefined;
}

// Only committed work transitions save a reference for later read-only queries.
export function recordTodoCheck(project, todo, item, observedFiles) {
 const check = {};
 const snapshot = todoSnapshot(project, observedFiles, check, previousCheck(todo, item));
 delete todo.progressCheck;
 if (item) {
  // A time sample alone must never enable metadata-only progress.
  const ref = {todoId: item.id, revision: item.scopeRevision, contentCheckMs: check.contentCheckMs};
  todo.progressCheck = check.metadataSha256 && !todo.items.some(needsVerificationScope) && !staleTodos(todo, snapshot).length
   ? {...check, ...ref, snapshotSha256: snapshot.sha256} : ref;
 }
 return snapshot;
}

export function quickProgressCheck(state, project, {largeContentOnly=false}={}) {
 const check = state?.todo?.progressCheck;
 if (!check?.metadataSha256 || state.finished || !state.todo.baseline || state.todo.items.some(needsVerificationScope)) return null;
 const active = stepInProgress(state.todo);
 if (!active || active.id !== check.todoId || active.scopeRevision !== check.revision) return null;
 const last = state.verification;
 if (last && (last.result !== 'PASS' || last.todoId !== active.id || last.sourceScope?.scope ||
     last.todoSnapshotSha256 !== check.snapshotSha256))
  return null;
 // Older checkpoints may omit the byte count. A metadata walk can obtain
 // it without reopening any source file.
 if (largeContentOnly && Number.isFinite(check.contentBytes) && check.contentBytes<largeProjectBytes) return null;
 if (!todoMetadataMatches(project, check.metadataSha256, largeContentOnly?largeProjectBytes:0)) return null;
 const runtimeChanged=last&&last.runtimeManifestSha256!==portableContext()?.manifestSha256;
 return {mode: 'METADATA_ONLY', files: check.files, lastContentCheckUtc: check.checkedUtc,
  lastVerificationUtc: last?.endedUtc ?? null, lastVerificationResult: last?.result ?? 'NOT_RUN',
  ...(runtimeChanged?{staleReason:'RUNTIME_CHANGED_PREVIOUS_PASS_INVALID'}:{}),
  unchecked: ['FILE_CONTENT','TODO_SCOPE_DRIFT','CURRENT_VERIFICATION'],
  message: '경로와 파일 속성만 확인했습니다. 현재 내용과 검증 결과를 대조하려면 progress --full을 실행하세요.'};
}

function stageAllowsWork(state) {
 if (!['plan', 'implement', 'verify', 'handoff'].includes(state.stage) || !state.plan.length)
  throw Error('TODO_WORKFLOW_PLAN_REQUIRED');
}

// Deferred items can cross runs and retain paths planned under older settings.
// Check the current project before running a command or crediting its result.
function checkCurrentScope(project,item) {
 for (const scope of item.scope) validateTodoPath(project,scope);
}

export function startTodo(state, project, id) {
 stageAllowsWork(state);
 const todo = requireTodos(state);
 const active = stepInProgress(todo);
 const item = id ? findItem(todo, id) : (active ?? incomplete(todo).find(row => row.status === 'TODO' && dependenciesMet(todo, row)));
 if (!item) throw Error('NO_READY_TODO: run todo list');
 if (active && active.id !== item.id) throw Error('TODO_ALREADY_IN_PROGRESS: ' + active.id);
 if (!['TODO', 'IN_PROGRESS', 'BLOCKED'].includes(item.status)) throw Error('TODO_CANNOT_START');
 if (!item.acceptance || !item.scope.length) throw Error('TODO_SCOPE_AND_ACCEPTANCE_REQUIRED: ' + item.id);
 checkCurrentScope(project,item);
 if (!dependenciesMet(todo, item)) throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 const blockedWithChanges = todo.items.find(row => row.status === 'BLOCKED' && row.startedUtc && row.id !== item.id);
 const repeating = active === item && state.stage === 'implement' && item.startedUtc && todo.baseline &&
  item.distributionStart?.scopeRevision === item.scopeRevision && !blockedWithChanges;
 if (repeating) {
  // Edits inside this active scope are allowed. Never refresh the full check from a partial scan.
  rejectTodoDrift(todoChangesOutsideScope(project, todo.baseline, file => withinScope(file, item.scope)));
 } else {
  const snapshot = recordTodoCheck(project, todo, item);
  if (blockedWithChanges && pathsChanged(todo.baseline, snapshot).length)
   throw Error('TODO_BLOCKED_WORK_HAS_CHANGES: ' + blockedWithChanges.id);
  rejectTodoDrift(scopeDrift(todo, item, snapshot));
  todo.baseline ??= snapshot;
 }
 if (!item.distributionStart || item.distributionStart.scopeRevision !== (item.scopeRevision ?? 0)) {
  const check = itemDistribution(state, item);
  item.distributionStart = {status: check.status, scopeRevision: item.scopeRevision ?? 0, utc: new Date().toISOString(),
   selection: check.steps.map(({step,selectionRevision}) => ({step,selectionRevision})).sort((a,b) => a.step.localeCompare(b.step))};
 }
 Object.assign(item, {
  status: 'IN_PROGRESS', reason: null, evidence: null,
  startedUtc: item.startedUtc ?? new Date().toISOString(), updatedUtc: new Date().toISOString(),
 });
 state.stage = 'implement';
 return item;
}

export function todoVerificationContext(state, project, observedFiles) {
 const todo = requireTodos(state);
 const item = stepInProgress(todo);
 if (!item && incomplete(todo).length) throw Error('TODO_IN_PROGRESS_REQUIRED');
 if (item) checkCurrentScope(project,item);
 if (item && !dependenciesMet(todo, item)) throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 const snapshot = todoSnapshot(project, observedFiles, undefined, previousCheck(todo, item));
 rejectTodoDrift(scopeDrift(todo, item, snapshot));
 return {item, snapshot};
}

export function todoVerificationDrift(state, item, snapshot) {
 return scopeDrift(requireTodos(state), item, snapshot);
}

function completeTodo(state, project, item, {evidenceId, file}, checkVerification) {
 if(state.nativeReviewRequired)throw Error('NATIVE_REVIEW_ATTESTATION_UNAVAILABLE');
 if (item.status !== 'IN_PROGRESS') throw Error('TODO_IN_PROGRESS_REQUIRED');
 checkCurrentScope(project,item);
 if (Boolean(evidenceId) === Boolean(file)) throw Error('TODO_DONE_REQUIRES_EVIDENCE_ID_OR_FILE');
 const todo = requireTodos(state);
 if (!dependenciesMet(todo, item)) throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 // Completion must always start with fresh content, including after a recent PASS.
 const observedFiles = evidenceId ? new Map() : undefined;
 const snapshot = todoSnapshot(project, observedFiles, undefined, previousCheck(todo, item));
 rejectTodoDrift(scopeDrift(todo, item, snapshot));
 let evidence;
 if (file) {
  const relative = validateTodoPath(project, safeText(file));
  if (item.requiresVerification || !item.scope.every(documentScope) ||
      !document(relative) || !withinScope(relative, item.scope) ||
      pathsChanged(todo.baseline, snapshot).some(changed => !document(changed)))
   throw Error('TODO_FILE_EVIDENCE_FOR_DOCUMENT_CHANGES_ONLY');
  const observed = snapshot.entries.find(([name]) => pathKey(name) === pathKey(relative));
  if (!observed) throw Error('TODO_EVIDENCE_FILE_NOT_FOUND');
  evidence = {kind: 'FILE', path: observed[0], sha256: observed[1]};
 } else {
  const result = state.verification;
  if (!result || result.id !== evidenceId || result.runId !== state.runId || result.todoId !== item.id ||
      result.result !== 'PASS' || result.exitCode !== 0)
   throw Error('TODO_NEEDS_PASS_FOR_THIS_ITEM: 현재 Todo의 최신 통과 ID를 progress의 state.verification.id에서 확인하세요.');
  const stale = checkVerification(project, result, observedFiles);
  if (stale) throw Error(stale);
  if (result.todoSnapshotSha256 !== snapshot.sha256) throw Error('TODO_VERIFICATION_STALE');
  evidence = {kind: 'VERIFICATION', id: result.id, runtimeManifestSha256: result.runtimeManifestSha256};
  // A project may also verify generated inputs outside the Todo file list.
  if (result.sourceScope?.scope) evidence.explicitScopeSha256 = result.sourceAfter;
  item.requiresVerification = true;
 }
 requireChecks(state,item.id,file ? null : state.verification);
 const inputs=state.requiredChecks.filter(row=>row.todoId===item.id).flatMap(row=>row.inputs??[]);
 if (inputs.length) {
  if (changedInputs(inputs,snapshot)) throw Error('TEST_INPUT_CHANGED_REVIEW_REQUIRED');
  evidence.testInputs=inputs;
 }
 evidence.scopeSha256 = scopeHash(item, snapshot);
 const distribution = itemDistribution(state, item);
 Object.assign(item, {status: 'DONE', evidence, reason: null,
  distributionCompletion: {status: distribution.status, startConsistency: distribution.startConsistency, utc: new Date().toISOString()}});
 todo.baseline = snapshot;
 state.stage = 'verify';
}

export function applyTodoChange(state, project, action, options, checkVerification) {
 const todo = requireTodos(state);
 if (state.finished && !(action === 'add' && options.later)) throw Error('ACTIVE_WORKFLOW_REQUIRED');
 let item;
 if (action === 'add') {
  if (options.later) text(options.reason, 'TODO_DEFERRAL_REASON_REQUIRED', 1500);
  item = newItem(todo, options.title);
  if (options.later) Object.assign(item, {status: 'DEFERRED', reason: options.reason.trim()});
 } else {
  item = findItem(todo, options.id);
  if (action === 'plan') {
   setPlan(todo, item, project, options);
   resetChecks(state, item.id);
   if (state.verification?.todoId === item.id) state.verification = null;
  } else if (action === 'start') {
   return startTodo(state, project, item.id);
  } else if (action === 'done') {
   completeTodo(state, project, item, options, checkVerification);
  } else if (action === 'block' || action === 'defer') {
   if (!['TODO', 'IN_PROGRESS', 'BLOCKED'].includes(item.status)) throw Error('TODO_STATUS_CHANGE_REFUSED');
   const reason = text(options.reason, 'TODO_CHANGE_REASON_REQUIRED', 1500);
   if (action === 'block' && !['TODO', 'IN_PROGRESS'].includes(item.status)) throw Error('TODO_ALREADY_BLOCKED');
   if (action === 'defer' && state.adoptedGoal?.todoId === item.id) throw Error('ADOPTED_GOAL_REQUIRES_COMPLETION');
   if (action === 'defer' && item.startedUtc && pathsChanged(todo.baseline, todoSnapshot(project)).length)
    throw Error('TODO_UNFINISHED_FILE_CHANGES');
   if (action === 'defer' && incomplete(todo).some(row => row.after.includes(item.id)))
    throw Error('TODO_DEPENDENCY_REQUIRES_REPLAN');
   // Reopening clears startedUtc. A recorded failure or a stale proof still
   // belongs to this run, even when the item is back in the TODO queue.
   if (action === 'defer' && (item.startedUtc || state.requiredChecks?.some(row =>
    row.todoId === item.id && !canCarryCheck(row))))
    requireChecks(state,item.id,null);
   if (action === 'defer' && item.requiresVerification) throw Error('TODO_REOPENED_CHECK_REQUIRED: '+item.id);
   Object.assign(item, {status: action === 'block' ? 'BLOCKED' : 'DEFERRED', reason});
   if (action === 'defer') item.after = [];
  } else if (action === 'reopen') {
   if (item.status !== 'DONE' || stepInProgress(todo)) throw Error('TODO_REOPEN_REQUIRES_DONE_WITH_NO_ACTIVE_ITEM');
   resetChecks(state, item.id);
   Object.assign(item, {
    status: 'TODO', evidence: null, startedUtc: null, reason: text(options.reason, 'TODO_CHANGE_REASON_REQUIRED', 1500),
    scopeRevision: (item.scopeRevision ?? 0) + 1, distributionCompletion: null,
   });
   if (state.verification?.todoId === item.id) state.verification = null;
   state.stage = 'implement';
  } else {
   throw Error('UNKNOWN_TODO_ACTION');
  }
 }
 item.updatedUtc = new Date().toISOString();
 return item;
}

export async function resumeTodoList(state,project,observedFiles,{metadataPreview=false}={}) {
 const todo=state.todo;
 const resumeCheck=metadataPreview?quickProgressCheck(state,project,{largeContentOnly:true}):null;
 if(resumeCheck){
  const report=listWithSnapshot(state,project,{checkScope:false});
  return {...report,drift:{count:null,paths:[],checked:false},resumeCheck};
 }
 const snapshot=todo?.baseline&&!state.finished
  ? await resumeSnapshot(project,observedFiles,previousCheck(todo,stepInProgress(todo)),todo.baseline.entries.length)
  : null;
 return listWithSnapshot(state,project,{observedFiles},snapshot);
}

export function todoList(state, project, options) {
 return listWithSnapshot(state,project,options);
}

function listWithSnapshot(state, project, {includeItems = false, checkScope = true, observedFiles, readFile} = {}, fresh) {
 const pending = state?.finished === false && !state.todo;
 let todo = state?.todo;
 if (pending) {
  const preview = {...state};
  initializeTodos(preview);
  todo = preview.todo;
 }
 if (!todo) return {
  tracking: state ? 'LEGACY_WORKFLOW' : 'NO_WORKFLOW',
  nextAction: 'REGISTER_CURRENT_TASK',
  ...(includeItems ? {items: []} : {}),
 };
 const active = stepInProgress(todo);
 const open = incomplete(todo);
 const next = open.find(item => item.status === 'TODO' && dependenciesMet(todo, item));
 const unverified = todo.items.find(item => item.status==='DEFERRED' && item.requiresVerification ||
  (item.status==='DONE' || item.status==='DEFERRED') && state.requiredChecks?.some(row=>row.todoId===item.id &&
   (item.status==='DONE' ? row.status!=='PASS' : !canCarryCheck(row))));
 const nextAction = active ? 'VERIFY_OR_RESUME_CURRENT_TODO' : next ? (next.acceptance ? 'START_NEXT_TODO' : 'PLAN_NEXT_TODO')
  : open.length ? 'RESOLVE_TODO_BLOCKERS' : state.finished ? 'BEGIN_NEXT_WORKFLOW'
   : unverified?.status==='DEFERRED' ? 'REPLAN_DEFERRED_TODO'
   : unverified ? 'REVERIFY_COMPLETED_TODO'
   : state.finalVerification?.result === 'FAIL' || staleProjectCheck(state) || checkReport(state).pending.some(row=>!row.todoId)
    ? 'REVERIFY_PROJECT' : 'HANDOFF_WORKFLOW';
 const blocked = open.filter(item => item.status === 'BLOCKED');
 const snapshot = fresh ?? (checkScope && todo.baseline && !state.finished ? todoSnapshot(project, observedFiles, undefined, previousCheck(todo, active), readFile) : null);
 const drift = snapshot ? scopeDrift(todo, active ?? blocked.find(item => item.startedUtc), snapshot) : [];
 const stale = staleTodos(todo, snapshot, project, observedFiles, readFile);
 const compact = item => item ? {id: item.id, title: item.title, status: item.status, reason: item.reason} : null;
 const focus = active ?? next ?? blocked[0] ?? unverified ?? stale[0] ??
  todo.items.find(row=>row.id===state.adoptedGoal?.todoId) ?? todo.items.findLast(row=>row.status==='DONE');
 return {
  acceptance: focus ? {id:focus.id, criterion:focus.acceptance, status:focus.status,
   evidence:focus.evidence?.kind??null, verificationId:focus.evidence?.id??null} : null,
  tracking: pending ? 'RESUME_REQUIRED' : 'TRACKED', counts: Object.fromEntries(statuses.map(status => [status, todo.items.filter(item => item.status === status).length])),
  active: compact(active), next: compact(next), blocked: blocked.map(compact),
  nextAction: state.resumeReview ? 'REVIEW_CHANGED_REQUEST' : pending ? 'RESUME_WORKFLOW' : drift.length ? 'REVIEW_SCOPE_DRIFT'
   : stale.length && !active && !next ? 'REVERIFY_COMPLETED_TODO' : nextAction,
  stale: stale.map(compact),
  deferred: todo.items.filter(item => item.status === 'DEFERRED').map(compact),
  drift: {count: drift.length, paths: drift.slice(0, 8)},
  ...(snapshot && active && state.verification?.todoId === active.id &&
      state.verification.result === 'PASS' && state.verification.todoSnapshotSha256 !== snapshot.sha256 &&
      // A second change outside the task must not hide a stale in-scope file.
      // Older evidence without a per-task digest cannot rule out mixed edits.
      (!drift.length || state.verification.todoScopeSha256 !== scopeHash(active,snapshot))
    ? {activeEvidenceStale:true} : {}),
  distribution: distributionOverview(state, next?.id),
  ...(includeItems ? {items: todo.items} : {}),
 };
}

export function requireTodoCompletion(project, state) {
 if(state.nativeReviewRequired)throw Error('NATIVE_REVIEW_ATTESTATION_UNAVAILABLE');
 const todo = requireTodos(state);
 const open = incomplete(todo);
 if (open.length) throw Error('TODO_OPEN_ITEMS: ' + open.map(item => item.id).join(', '));
 const deferredCode = todo.items.find(item => item.status === 'DEFERRED' && item.requiresVerification);
 if (deferredCode) throw Error('TODO_REOPENED_CHECK_REQUIRED: '+deferredCode.id+' REPLAN_DEFERRED_TODO');
 const done = todo.items.filter(item => item.status === 'DONE');
 if (!done.length) throw Error('TODO_COMPLETED_EVIDENCE_REQUIRED');
 for (const item of done) checkCurrentScope(project,item);
 if (state.adoptedGoal && !done.some(item => item.id===state.adoptedGoal.todoId &&
     item.scopeRevision>=state.adoptedGoal.revision)) throw Error('ADOPTED_GOAL_REQUIRES_COMPLETION');
 for (const check of state.requiredChecks ?? []) {
  if (!check.todoId) continue;
  const item = findItem(todo,check.todoId);
  if (item.status === 'DEFERRED' && !canCarryCheck(check))
   throw Error('TODO_REQUIRED_CHECKS: '+check.todoId+' REPLAN_DEFERRED_TODO');
  if (item.status === 'DONE' && check.status !== 'PASS')
   throw Error('TODO_REQUIRED_CHECKS: '+check.todoId+' REOPEN_AND_REVERIFY');
 }
 const observedFiles = done.some(needsVerificationScope) ? new Map() : undefined;
 const snapshot = todoSnapshot(project, observedFiles);
 rejectTodoDrift(scopeDrift(todo, null, snapshot));
 const stale = staleTodos(todo, snapshot, project, observedFiles);
 if (stale.length) throw Error('TODO_COMPLETION_STALE: ' + stale.map(item => item.id).join(', '));
}
