import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {hash, noLinks, safeText} from './io.mjs';
import {resolveModelTier} from './harness-engine.mjs';

const INPUT_LIMIT = 64 * 1024;
const TIERS = ['economy', 'balanced', 'frontier'];
export const distributionClasses = Object.freeze(['DETERMINISTIC', 'READ_ONLY', 'ANALYSIS', 'IMPLEMENTATION', 'REVIEW']);
const METHODS = ['spawn_agent', 'followup_task', 'codex_thread', 'isolated_process'];
const STEP = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const HEX_KEY = /^[a-f0-9]{64}$/;
const TARGET = /^\/?[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

function object(value, keys) {
 if (!value || typeof value !== 'object' || Array.isArray(value) ||
     Object.keys(value).some(key => !keys.includes(key))) throw Error('DISTRIBUTION_UNKNOWN_OR_INVALID_FIELD');
 return value;
}

function text(value, max = 500) {
 if (typeof value !== 'string' || value.length > max) throw Error('DISTRIBUTION_BOUNDED_TEXT_REQUIRED');
 return safeText(value).trim();
}

function identifier(value, pattern = VALUE) {
 if (typeof value !== 'string' || !pattern.test(value)) throw Error('DISTRIBUTION_INVALID_IDENTIFIER');
 return value;
}

function choice(value, values) {
 if (!values.includes(value)) throw Error('DISTRIBUTION_INVALID_CHOICE');
 return value;
}

function list(value, max) {
 if (!Array.isArray(value) || value.length > max) throw Error('DISTRIBUTION_LIST_LIMIT');
 return value;
}

export async function distributionInput(source, limit = INPUT_LIMIT) {
 const chunks = [];
 let bytes = 0;
 for await (const chunk of source) {
  bytes += chunk.length;
  if (bytes > limit) throw Error('DISTRIBUTION_INPUT_TOO_LARGE');
  chunks.push(chunk);
 }
 return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
}

export function readDistributionFile(project, relative) {
 if (!relative || /[:\r\n\0]/.test(relative) || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
  throw Error('DISTRIBUTION_PROJECT_RELATIVE_INPUT_REQUIRED');
 }
 const file = path.join(project, relative);
 noLinks(file);
 if (!fs.statSync(file).isFile()) throw Error('DISTRIBUTION_INPUT_FILE_REQUIRED');
 return distributionInput(fs.createReadStream(file));
}

function normalizeCatalog(input) {
 const catalog = object(input ?? {source: 'not observed', models: []}, ['source', 'models']);
 const models = list(catalog.models, 64).map(row => {
  const model = object(row, ['id', 'tier']);
  return {id: identifier(model.id), tier: choice(model.tier, TIERS)};
 });
 if (new Set(models.map(model => model.id)).size !== models.length) throw Error('DISTRIBUTION_DUPLICATE_MODEL');
 return {source: text(catalog.source), models};
}

function normalizePlan(input, state) {
 const fields = object(input, ['workClass', 'catalog', 'primary', 'directReason', 'assignments']);
 const primary = object(fields.primary, ['model', 'effort', 'reason']);
 const catalog = normalizeCatalog(fields.catalog);
 const assignments = list(fields.assignments ?? [], 16).map(row => {
  const task = object(row, ['worker', 'role', 'workClass', 'tier', 'model', 'effort', 'inherit', 'deferred', 'method', 'target', 'reason', 'scope', 'acceptance']);
  const worker = identifier(task.worker, STEP);
  const method = choice(task.method, METHODS);
  // A host may offer only inheritance. Never synthesize a model or tier
  // to pass catalog checks, or mix a concrete selection with inheritance.
  const inherited = task.inherit === true;
  const deferred = task.deferred === true;
  if(task.deferred!==undefined&&(!deferred||!['codex_thread','isolated_process'].includes(method)||inherited||
     task.model!=null||task.tier!=null||task.effort!=null))throw Error('DISTRIBUTION_INVALID_DEFERRED_SELECTION');
  const unresolved=inherited||deferred;
  if ((task.inherit !== undefined && typeof task.inherit !== 'boolean') ||
      (inherited && (task.tier != null || task.model != null || task.effort != null))) {
   throw Error('DISTRIBUTION_INVALID_INHERITANCE');
  }
  const tier = unresolved ? null : choice(task.tier, TIERS);
  const model = unresolved ? null : identifier(task.model);
  if (!unresolved && !catalog.models.some(entry => entry.id === model && entry.tier === tier)) throw Error('DISTRIBUTION_MODEL_NOT_IN_DECLARED_CATALOG');
  return {
   worker, role: text(task.role, 60), workClass: choice(task.workClass, distributionClasses), tier,
   model, effort: unresolved ? null : identifier(task.effort), method, ...(inherited ? {inherit:true} : {}), ...(deferred ? {deferred:true} : {}),
   target: method === 'followup_task' ? identifier(task.target, TARGET) : null,
   reason: text(task.reason), scope: text(task.scope), acceptance: text(task.acceptance),
  };
 });
 if (new Set(assignments.map(task => task.worker)).size !== assignments.length) throw Error('DISTRIBUTION_DUPLICATE_WORKER');
 return {
  workClass: choice(fields.workClass, distributionClasses),
  risk: state.routing?.risk ?? null,
  recommendation: TIERS.includes(state.routing?.recommendedModelTier)
   ? resolveModelTier(state.routing.recommendedModelTier, catalog.models) : null,
  catalog,
  primary: {model: primary.model == null ? null : identifier(primary.model),
   effort: primary.effort == null ? null : identifier(primary.effort), reason: text(primary.reason)},
  directReason: assignments.length && fields.directReason == null ? null : text(fields.directReason),
  assignments,
 };
}

function scopeKey(state, item, step) {
 return hash(JSON.stringify([state.runId, item.id, step, item.title, item.acceptance, item.scope,
  item.after, item.scopeRevision ?? 0]));
}

function currentStep(state, item, plan) {
 return Boolean(plan && plan.scopeKey === scopeKey(state, item, plan.step));
}

export function findDistributionTurn(state, key) {
 if (!state) return null;
 for (const item of state.todo?.items ?? []) {
  if (!['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE'].includes(item.status)) continue;
  const plan = item.distribution?.steps.find(step => step.turn === key && currentStep(state, item, step));
  if (plan) return {item, plan};
 }
 return null;
}

function closureIssues(plan) {
 const actual = plan.closure?.actual ?? [];
 const issues = plan.closure?.review === 'ACCEPTED' ? [] : ['PRIMARY_REVIEW_REQUIRED'];
 for (const expected of plan.selection.assignments) {
  const row = actual.find(result => result.worker === expected.worker);
  if (!row) issues.push('WORKER_RESULT_MISSING:' + expected.worker);
  else if (row.method !== expected.method || row.model !== expected.model || row.effort !== expected.effort) {
   issues.push('WORKER_REQUEST_MISMATCH:' + expected.worker);
  } else if (row.outcome !== 'COMPLETE') issues.push('WORKER_RESULT_INCOMPLETE:' + expected.worker);
 }
 if (actual.some(result => !plan.selection.assignments.some(task => task.worker === result.worker))) {
  issues.push('UNPLANNED_WORKER');
 }
 return issues;
}

export function itemDistribution(state, item, {detail = false} = {}) {
 if (!item) return null;
 const steps = (item.distribution?.steps ?? []).map(plan => {
  let status = 'PLAN_STALE';
  let issues = ['TODO_SCOPE_CHANGED'];
  if (currentStep(state, item, plan)) {
   issues = plan.closure ? closureIssues(plan) : [];
   status = plan.closure ? (issues.length ? 'REVIEW_REQUIRED' : 'DECLARATION_MATCHED') : 'PLANNED';
  }
  return {step: plan.step, revision: plan.revision, selectionRevision: plan.selectionRevision ?? plan.revision,
   status, issues, turnBound: Boolean(plan.turn), assigned: plan.selection.assignments.length,
   ...(detail ? {selection: plan.selection, closure: plan.closure} : {})};
 });
 const status = !steps.length ? (item.status === 'DONE' && !item.distributionStart ? 'LEGACY_UNOBSERVED' : 'PLAN_REQUIRED')
  : steps.some(step => ['PLAN_STALE', 'REVIEW_REQUIRED'].includes(step.status)) ? 'REVIEW_REQUIRED'
   : steps.every(step => step.status === 'DECLARATION_MATCHED') ? 'DECLARATION_MATCHED' : 'PLANNED';
 const next = status === 'PLAN_REQUIRED' || steps.some(step => step.status === 'PLAN_STALE')
  ? 'distribution plan ' + item.id
  : status === 'REVIEW_REQUIRED' || status === 'PLANNED' ? 'distribution close ' + item.id : null;
 const start = item.distributionStart ?? null;
 const selection = steps.map(({step,selectionRevision}) => ({step,selectionRevision})).sort((a,b) => a.step.localeCompare(b.step));
 const startConsistency = !start ? 'NOT_STARTED' : start.status !== 'PLANNED' ? 'PLAN_MISSING_AT_START'
  : isDeepStrictEqual(start.selection, selection) && !steps.some(row => row.status === 'PLAN_STALE')
   ? 'MATCHED_AT_START' : 'PLAN_CHANGED_AFTER_START';
 return {todoId: item.id, status, next, steps, start, startConsistency,
  completion: item.distributionCompletion ?? null, evidence: 'DECLARED_RECORD_ONLY', effectiveProviderModel: null};
}

export function distributionOverview(state, nextId) {
 const items = (state?.todo?.items ?? []).filter(item => item.status !== 'DEFERRED');
 const checks = items.map(item => itemDistribution(state, item));
 const activeId = items.find(row => row.status === 'IN_PROGRESS')?.id ?? nextId;
 const review = checks.filter(item => item.status !== 'DECLARATION_MATCHED' ||
  ['PLAN_MISSING_AT_START','PLAN_CHANGED_AFTER_START'].includes(item.startConsistency));
 return {tracking: state?.todo ? 'CHECKS_AVAILABLE' : 'NO_TRACKED_WORK',
  reviewCount: review.length, current: checks.find(item => item.todoId === activeId) ?? review[0] ?? checks.at(-1) ?? null};
}

function bindTurn(state, item, plan, value) {
 const turn = identifier(value, HEX_KEY);
 const owners = (state.todo?.items ?? []).some(row => row.distribution?.steps.some(other =>
  other.turn === turn && currentStep(state, row, other) && (row !== item || other.step !== plan.step)));
 if (owners) throw Error('DISTRIBUTION_TURN_ALREADY_BOUND');
 plan.turn = turn;
}

function normalizeClosure(input) {
 const result = object(input, ['actual', 'review', 'reason']);
 const actual = list(result.actual, 16).map(row => {
  const value = object(row, ['worker', 'method', 'model', 'effort', 'outcome']);
  return {worker: identifier(value.worker, STEP), method: choice(value.method, METHODS),
   model: value.model == null ? null : identifier(value.model),
   effort: value.effort == null ? null : identifier(value.effort),
   outcome: choice(value.outcome, ['COMPLETE', 'PARTIAL', 'FAILED', 'STOPPED'])};
 });
 if (new Set(actual.map(row => row.worker)).size !== actual.length) throw Error('DISTRIBUTION_DUPLICATE_RESULT');
 return {actual, review: choice(result.review, ['ACCEPTED', 'PENDING']), reason: text(result.reason)};
}

export function changeDistribution(state, action, {todoId, step, revision, input, turn}) {
 if (!state || state.finished) throw Error('ACTIVE_WORKFLOW_REQUIRED');
 const item = state.todo?.items.find(row => row.id === todoId);
 if (!item?.acceptance || !item.scope.length || item.status === 'DEFERRED') throw Error('DISTRIBUTION_TODO_PLAN_REQUIRED');
 identifier(step, STEP);
 if (item.distribution && (item.distribution.schema !== 1 || !Array.isArray(item.distribution.steps))) {
  throw Error('DISTRIBUTION_UNSUPPORTED_RECORD');
 }
 const steps = item.distribution?.steps ?? [];
 const previous = steps.find(row => row.step === step);
 let plan;
 if (action === 'plan') {
  if (item.status === 'DONE') throw Error('TODO_DONE_REQUIRES_REOPEN');
  if (!previous && steps.length >= 16) throw Error('DISTRIBUTION_STEP_LIMIT');
  if (previous && Number(revision) !== previous.revision) throw Error('DISTRIBUTION_REVISION_MISMATCH');
  plan = {step, revision: (previous?.revision ?? 0) + 1,
   selectionRevision: (previous?.selectionRevision ?? previous?.revision ?? 0) + 1, scopeKey: scopeKey(state, item, step),
   selection: normalizePlan(input, state), turn: null, closure: null};
  if (turn !== undefined) bindTurn(state, item, plan, turn);
 } else {
  if (!currentStep(state, item, previous) || Number(revision) !== previous.revision) {
   throw Error('DISTRIBUTION_REVISION_MISMATCH_OR_SCOPE_CHANGED');
  }
  if (action === 'bind') {
   if (item.status === 'DONE') throw Error('TODO_DONE_REQUIRES_REOPEN');
   plan = {...previous};
   bindTurn(state, item, plan, turn);
   if (previous.turn !== plan.turn) {
    plan.revision++;
    plan.closure = null;
   }
  } else if (action === 'close') {
   const closure = normalizeClosure(input);
   if (previous.closure && closureIssues(previous).length === 0) {
    if (!isDeepStrictEqual(previous.closure, closure)) throw Error('DISTRIBUTION_ACCEPTED_CLOSURE_IMMUTABLE');
    return {item, plan: previous, changed: false};
   }
   plan = {...previous, closure};
  } else throw Error('DISTRIBUTION_ACTION_INVALID');
 }
 item.distribution = {schema: 1, steps: [...steps.filter(row => row.step !== step), plan]};
 return {item, plan, changed: true};
}
