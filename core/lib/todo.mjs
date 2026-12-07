import {hash, portableContext, safeText} from './io.mjs';
import {isWithin, pathKey, pathsChanged, todoSnapshot, validateTodoPath} from './project-fingerprint.mjs';
import {distributionOverview, itemDistribution} from './distribution.mjs';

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
 first.updatedUtc = new Date().toISOString();
 return first;
}

function withinScope(file, scope) {
 return scope.some(target => isWithin(pathKey(file), pathKey(target)));
}

function scopeHash(item, snapshot) {
 return hash(JSON.stringify(snapshot.entries.filter(([file]) => withinScope(file, item.scope))));
}

export function completedVerificationItem(state) {
 const verification = state?.verification;
 if (verification?.result !== 'PASS' || !verification.todoId) return null;
 return state.todo?.items.find(item => item.id === verification.todoId &&
  item.evidence?.kind === 'VERIFICATION' && item.evidence.id === verification.id) ?? null;
}

export function todoCompletionStale(item, snapshot) {
 if (item.evidence.kind === 'VERIFICATION' &&
     item.evidence.runtimeManifestSha256 !== portableContext()?.manifestSha256) return true;
 return item.evidence.scopeSha256 !== scopeHash(item, snapshot);
}

function staleTodos(todo, snapshot) {
 if (!snapshot) return [];
 return todo.items.filter(item => item.status === 'DONE' && todoCompletionStale(item, snapshot));
}

function scopeDrift(todo, item, snapshot) {
 return pathsChanged(todo.baseline, snapshot)
  .filter(file => !item || !withinScope(file, item.scope));
}

export function rejectTodoDrift(paths) {
 if (paths.length) throw Error('TODO_SCOPE_DRIFT: ' + paths.slice(0, 8).join(', '));
}

function stageAllowsWork(state) {
 if (!['plan', 'implement', 'verify', 'handoff'].includes(state.stage) || !state.plan.length)
  throw Error('TODO_WORKFLOW_PLAN_REQUIRED');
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
 if (!dependenciesMet(todo, item)) throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 const snapshot = todoSnapshot(project);
 const blockedWithChanges = todo.items.find(row => row.status === 'BLOCKED' && row.startedUtc && row.id !== item.id);
 if (blockedWithChanges && pathsChanged(todo.baseline, snapshot).length)
  throw Error('TODO_BLOCKED_WORK_HAS_CHANGES: ' + blockedWithChanges.id);
 rejectTodoDrift(scopeDrift(todo, item, snapshot));
 todo.baseline ??= snapshot;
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

export function todoVerificationContext(state, project) {
 const todo = requireTodos(state);
 const item = stepInProgress(todo);
 if (!item && incomplete(todo).length) throw Error('TODO_IN_PROGRESS_REQUIRED');
 if (item && !dependenciesMet(todo, item)) throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 const snapshot = todoSnapshot(project);
 rejectTodoDrift(scopeDrift(todo, item, snapshot));
 return {item, snapshot};
}

export function todoVerificationDrift(state, item, snapshot) {
 return scopeDrift(requireTodos(state), item, snapshot);
}

function completeTodo(state, project, item, {evidenceId, file}, checkVerification) {
 if (item.status !== 'IN_PROGRESS') throw Error('TODO_IN_PROGRESS_REQUIRED');
 if (Boolean(evidenceId) === Boolean(file)) throw Error('TODO_DONE_REQUIRES_EVIDENCE_ID_OR_FILE');
 const todo = requireTodos(state);
 if (!dependenciesMet(todo, item)) throw Error('TODO_DEPENDENCIES_INCOMPLETE: ' + item.id);
 const snapshot = todoSnapshot(project);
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
   throw Error('TODO_NEEDS_PASS_FOR_THIS_ITEM');
  const stale = checkVerification(project, result);
  if (stale) throw Error(stale);
  if (result.todoSnapshotSha256 !== snapshot.sha256) throw Error('TODO_VERIFICATION_STALE');
  evidence = {kind: 'VERIFICATION', id: result.id, runtimeManifestSha256: result.runtimeManifestSha256};
  item.requiresVerification = true;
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
   if (state.verification?.todoId === item.id) state.verification = null;
  } else if (action === 'start') {
   return startTodo(state, project, item.id);
  } else if (action === 'done') {
   completeTodo(state, project, item, options, checkVerification);
  } else if (action === 'block' || action === 'defer') {
   if (!['TODO', 'IN_PROGRESS', 'BLOCKED'].includes(item.status)) throw Error('TODO_STATUS_CHANGE_REFUSED');
   const reason = text(options.reason, 'TODO_CHANGE_REASON_REQUIRED', 1500);
   if (action === 'block' && !['TODO', 'IN_PROGRESS'].includes(item.status)) throw Error('TODO_ALREADY_BLOCKED');
   if (action === 'defer' && item.startedUtc && pathsChanged(todo.baseline, todoSnapshot(project)).length)
    throw Error('TODO_UNFINISHED_FILE_CHANGES');
   if (action === 'defer' && incomplete(todo).some(row => row.after.includes(item.id)))
    throw Error('TODO_DEPENDENCY_REQUIRES_REPLAN');
   Object.assign(item, {status: action === 'block' ? 'BLOCKED' : 'DEFERRED', reason});
   if (action === 'defer') item.after = [];
  } else if (action === 'reopen') {
   if (item.status !== 'DONE' || stepInProgress(todo)) throw Error('TODO_REOPEN_REQUIRES_DONE_WITH_NO_ACTIVE_ITEM');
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

export function todoList(state, project, {includeItems = false, checkScope = true} = {}) {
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
 const nextAction = active ? 'VERIFY_OR_RESUME_CURRENT_TODO' : next ? (next.acceptance ? 'START_NEXT_TODO' : 'PLAN_NEXT_TODO')
  : open.length ? 'RESOLVE_TODO_BLOCKERS' : state.finished ? 'BEGIN_NEXT_WORKFLOW'
   : state.finalVerification?.result === 'FAIL' ? 'REVERIFY_PROJECT' : 'HANDOFF_WORKFLOW';
 const blocked = open.filter(item => item.status === 'BLOCKED');
 const snapshot = checkScope && todo.baseline && !state.finished ? todoSnapshot(project) : null;
 const drift = snapshot ? scopeDrift(todo, active ?? blocked.find(item => item.startedUtc), snapshot) : [];
 const stale = staleTodos(todo, snapshot);
 const compact = item => item ? {id: item.id, title: item.title, status: item.status, reason: item.reason} : null;
 return {
  tracking: pending ? 'RESUME_REQUIRED' : 'TRACKED', counts: Object.fromEntries(statuses.map(status => [status, todo.items.filter(item => item.status === status).length])),
  active: compact(active), next: compact(next), blocked: blocked.map(compact),
  nextAction: pending ? 'RESUME_WORKFLOW' : drift.length ? 'REVIEW_SCOPE_DRIFT'
   : stale.length && !active && !next ? 'REVERIFY_COMPLETED_TODO' : nextAction,
  stale: stale.map(compact),
  deferred: todo.items.filter(item => item.status === 'DEFERRED').map(compact),
  drift: {count: drift.length, paths: drift.slice(0, 8)},
  distribution: distributionOverview(state),
  ...(includeItems ? {items: todo.items} : {}),
 };
}

export function requireTodoCompletion(project, state) {
 const todo = requireTodos(state);
 const open = incomplete(todo);
 if (open.length) throw Error('TODO_OPEN_ITEMS: ' + open.map(item => item.id).join(', '));
 const done = todo.items.filter(item => item.status === 'DONE');
 if (!done.length) throw Error('TODO_COMPLETED_EVIDENCE_REQUIRED');
 const snapshot = todoSnapshot(project);
 rejectTodoDrift(scopeDrift(todo, null, snapshot));
 const stale = staleTodos(todo, snapshot);
 if (stale.length) throw Error('TODO_COMPLETION_STALE: ' + stale.map(item => item.id).join(', '));
}
