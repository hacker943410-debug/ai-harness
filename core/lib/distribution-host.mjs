import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {isDeepStrictEqual} from 'node:util';
import {atomic, hash, json, noLinks, portableContext, projectSlot} from './io.mjs';
import {findDistributionTurn, itemDistribution} from './distribution.mjs';
import {projectState} from './events.mjs';
import {withWorkflowLock} from './workflow-lock.mjs';

const TAG = 'J Harness work distribution ';
const HOOK_PATH = '.codex/hooks.json';
export const disabledProjectHooks=Object.freeze({
 code:'HOOK_PROJECT_LAYER_DISABLED',
 message:'마지막 조회에서 Codex가 이 프로젝트의 .codex 설정을 비활성화해 프로젝트 훅을 불러오지 않았습니다. 프로젝트의 신뢰 상태와 /hooks에서 해당 정의를 검토한 뒤 distribution hooks inspect로 다시 확인하세요.',
});
const EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop'];
// Codex can flatten a namespaced tool into the concatenated namespace and
// tool name. Do not treat arbitrary suffixed tools (including MCP) as workers.
const DELEGATION_TOOLS = new Map([
 ['spawn_agent','spawn_agent'], ['Agent','spawn_agent'], ['followup_task','followup_task'],
 ['collaborationspawn_agent','spawn_agent'], ['collaborationfollowup_task','followup_task'],
]);
const DELEGATION_NAMES = [...DELEGATION_TOOLS.keys()].join('|');
const ENTRY = /^\s*(?:&\s*)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s+(resume|todo\s+start)(?=\s|$)/i;
const LABELS = {
 PLAN_REQUIRED: '배정 계획 또는 직접 처리 사유를 현재 요청에 연결하세요. JHarness.cmd distribution status로 대상 작업을 확인할 수 있습니다.',
 REQUEST_MISMATCH: '현재 배정 계획과 하위 작업 요청의 모델·강도 또는 재사용 대상을 대조하세요.',
 CLOSURE_REQUIRED: '현재 단계의 실제 분담과 검토 결과를 distribution close로 기록하거나 미완료 이유를 보고하세요.',
 RESULT_UNOBSERVED: '이 턴에서 계획에 맞는 일부 위임 요청이나 worker 결과를 관측하지 못했습니다. distribution status에서 workerLink와 시작·종료를 확인하고 호스트의 호출 ID와 검토자 ID를 대조하세요.',
 EVENT_LIMIT: '현재 요청의 분배 근거 한도를 넘겼습니다. 작업 단계와 확인 근거를 검토하세요.',
};

function safeId(value) {
 return typeof value === 'string' && /^[A-Za-z0-9._:/-]{1,160}$/.test(value) ? value : null;
}

function turnKey(event) {
 const session = safeId(event.session_id), turn = safeId(event.turn_id);
 return session && turn ? hash(JSON.stringify([hookProfileKey(), session, turn])) : null;
}

function withinProject(project, cwd) {
 if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
 const relative = path.relative(fs.realpathSync(project), fs.realpathSync(cwd));
 return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function definitionMarker(context) {
 return hash(JSON.stringify([context.manifestSha256,context.project,context.root,process.execPath])).slice(0,16);
}

export function hookProfileKey() {
 const directory = path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
 return hash(process.platform === 'win32' ? directory.toLowerCase() : directory);
}

// Identifies an inspection context, never an account. Do not inspect credentials.
export function hookInspectionSession() {
 const id = safeId(process.env.CODEX_SESSION_ID) ?? safeId(process.env.CODEX_THREAD_ID);
 return id ? hash(JSON.stringify([hookProfileKey(),id])) : null;
}

export function distributionHookDefinition(project) {
 const context = portableContext();
 if (context?.projectBinding !== 'BOUND_VERIFIED' || fs.realpathSync(project) !== context.project) {
  throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 }
 const marker = definitionMarker(context);
 const statusMessage = TAG + marker;
 const args = [process.execPath, path.join(context.root, 'portable.mjs'), '--project', context.project,
  'distribution', 'hook', '--definition', marker];
 const sh = value => "'" + value.replaceAll("'", "'\\''") + "'";
 let windows = {};
 if (process.platform === 'win32') {
  if (args.some(value => /[%!$"`\r\n]/.test(value))) throw Error('DISTRIBUTION_HOOK_PATH_REQUIRES_SHELL_REVIEW');
  const literal = value => "'" + value.replaceAll("'", "''") + "'";
  windows = {commandWindows: 'powershell.exe -NoProfile -NonInteractive -Command "& ' +
   args.map(literal).join(' ') + '"'};
 }
 const command = args.map(sh).join(' ');
 const hooks = Object.fromEntries(EVENTS.map(event => [event, [{
  ...(event === 'PreToolUse' ? {matcher: '^(Bash|apply_patch|' + DELEGATION_NAMES + ')$'}
   : event === 'PostToolUse' ? {matcher: '^(' + DELEGATION_NAMES + ')$'} : {}),
  hooks: [{type: 'command', command, ...windows, timeout: 10, statusMessage}],
 }]]));
 return {marker, statusMessage, hooks};
}

function isJHarnessGroup(group) {
 return Array.isArray(group?.hooks) && group.hooks.some(handler => typeof handler?.statusMessage === 'string' &&
  handler.statusMessage.startsWith(TAG) && typeof handler.command === 'string' && handler.command.includes('distribution'));

}

function boundedBytes(file) {
 noLinks(file);
 if (!fs.existsSync(file)) return null;
 const fd = fs.openSync(file, 'r');
 try {
  const stat = fs.fstatSync(fd);
  const limit = 64 * 1024;
  if (!stat.isFile() || stat.size > limit) throw Error('DISTRIBUTION_HOST_FILE_INVALID');
  const buffer = Buffer.allocUnsafe(limit + 1);
  let bytes = 0;
  while (bytes < buffer.length) {
   const read = fs.readSync(fd, buffer, bytes, buffer.length - bytes, null);
   if (!read) break;
   bytes += read;
  }
  if (bytes > limit) throw Error('DISTRIBUTION_HOST_FILE_INVALID');
  return buffer.subarray(0, bytes);
 } finally { fs.closeSync(fd); }
}

const parseBytes = bytes => JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));

function configuration(project) {
 const target = path.join(project, HOOK_PATH);
 const bytes = boundedBytes(target);
 const config = bytes ? parseBytes(bytes) : {};
 if (!config || Array.isArray(config) || typeof config !== 'object' ||
     (config.hooks !== undefined && (!config.hooks || Array.isArray(config.hooks) || typeof config.hooks !== 'object'))) {
  throw Error('DISTRIBUTION_HOOK_CONFIGURATION_INVALID');
 }
 return {target, config, previous: bytes ? hash(bytes) : null};
}

export function installDistributionHooks(h, project) {
 const definition = distributionHookDefinition(project);
 const {target, config, previous} = configuration(project);
 const hooks = {...config.hooks};
 let changed = false;
 for (const [event, expected] of Object.entries(definition.hooks)) {
  const groups = hooks[event] ?? [];
  if (!Array.isArray(groups)) throw Error('DISTRIBUTION_HOOK_CONFIGURATION_INVALID');
  const existing = groups.filter(isJHarnessGroup);
  if (existing.length) {
   if (!isDeepStrictEqual(existing, expected)) throw Error('DISTRIBUTION_EXISTING_HOOK_REVIEW_REQUIRED');
  } else {
   hooks[event] = [...groups, ...expected];
   changed = true;
  }
 }
 if (changed) {
  withWorkflowLock(h, project, () => {
   const bytes = boundedBytes(target);
   const current = bytes ? hash(bytes) : null;
   if (current !== previous) throw Error('DISTRIBUTION_HOOK_CONFIGURATION_CHANGED');
   // Re-encoding someone else's configuration must not silently round IDs
   // outside JavaScript's exact integer range or convert overflow to null.
   const next = JSON.stringify({...config, hooks}, (_key,value) => {
    if (typeof value === 'number' && (!Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
     throw Error('DISTRIBUTION_HOOK_UNSAFE_NUMBER');
    }
    return value;
   }, 2) + '\n';
   if (Buffer.byteLength(next) > 64 * 1024) throw Error('DISTRIBUTION_HOOK_CONFIGURATION_TOO_LARGE');
   atomic(target, next);
  });
 }
 return {configuration: HOOK_PATH, changed, trust: 'REVIEW_IN_CODEX', execution: 'NOT_YET_VERIFIED'};
}

function hostFile(h, project, basename) {
 if (!/^(?:inspection|callback|(?:turn|session|worker)-[a-f0-9]{64})$/.test(basename)) throw Error('DISTRIBUTION_HOST_KEY_INVALID');
 return path.join(projectSlot(h, project), 'distribution-host', basename + '.json');
}

function boundedState(file) {
 const bytes = boundedBytes(file);
 return bytes ? parseBytes(bytes) : null;
}

function reviewHooks() {
 return {configuration:'REVIEW_REQUIRED',trust:'NOT_OBSERVED',execution:'NOT_OBSERVED',
  notice:{code:'HOOK_CONFIGURATION_REVIEW',message:'프로젝트 훅을 현재 런타임에서 확인할 수 없습니다. 사용자 설정을 보존하고 distribution hooks plan과 기존 정의를 대조하세요.'}};
}

export function distributionHostStatus(h, project) {
 if (portableContext()?.projectBinding !== 'BOUND_VERIFIED') {
  return {configuration: 'UNAVAILABLE', trust: 'NOT_OBSERVED', execution: 'NOT_OBSERVED'};
 }
 try {
  const definition = distributionHookDefinition(project);
  const {config} = configuration(project);
  const present = Object.entries(definition.hooks).every(([event, expected]) =>
   isDeepStrictEqual(config.hooks?.[event]?.filter?.(isJHarnessGroup), expected));
  if (!present) {
   const existing = Object.values(config.hooks ?? {}).some(groups => Array.isArray(groups) && groups.some(isJHarnessGroup));
   return existing ? reviewHooks() : {configuration: 'NOT_CONFIGURED', trust: 'NOT_OBSERVED', execution: 'NOT_OBSERVED'};
  }
  const check = boundedState(hostFile(h, project, 'inspection'));
  const observed = boundedState(hostFile(h, project, 'callback'));
  const profile = hookProfileKey();
  const applies = row => row?.marker === definition.marker && row.profileKey === profile;
  const session = hookInspectionSession();
  const changedSession = applies(check) && check.trust === 'TRUSTED_AT_INSPECTION' &&
   (check.inspectionSession ?? null) !== session;
  const applicable = applies(check) && !changedSession;
  const layerDisabled = applicable && check.projectLayer === 'DISABLED';
  const otherProfile = [check,observed].some(row => row?.marker === definition.marker && !applies(row));
  return {configuration: 'CONFIGURED', trust: applicable ? check.trust : 'NOT_INSPECTED', account:'NOT_VERIFIED',
   inspection: applicable ? check : null,
   execution: applies(observed) ? 'CALLBACK_RECORDED' : 'NOT_OBSERVED',
   ...(otherProfile && layerDisabled ? {layerNotice:disabledProjectHooks} : {}),
   ...(otherProfile ? {notice:{code:'HOOK_PROFILE_CHANGED',
    message:'현재 프로필과 연결되지 않은 훅 기록은 제외했습니다. distribution hooks inspect로 신뢰 상태를 확인하고 현재 요청의 실행 기록을 따로 확인하세요.'}}
    : changedSession ? {notice:{code:'HOOK_SESSION_CHANGED',
    message:'이전 세션의 훅 신뢰 기록을 제외했습니다. distribution hooks inspect로 현재 설정을 확인한 뒤 이번 요청의 실행 근거를 대조하세요.'}}
    : layerDisabled ? {notice:disabledProjectHooks}
    : !applicable || check.trust !== 'TRUSTED_AT_INSPECTION' ? {notice:{code:'HOOK_TRUST_REVIEW',
    message:'훅은 등록됐지만 현재 프로필에서 신뢰를 확인하지 못했습니다. distribution hooks inspect 결과와 이번 요청의 실행 기록을 확인하세요.'}} : {}),
   hostRunEvidence: 'NOT_ATTESTED', effectiveProviderModel: null};
 } catch {
  return reviewHooks();
 }
}

export function saveHookInspection(h, project, value) {
 const file = hostFile(h, project, 'inspection');
 atomic(file, json(value));
}

function targetName(event) {
 const name = event.tool_name;
 if (DELEGATION_TOOLS.has(name)) return DELEGATION_TOOLS.get(name);
 if (name === 'apply_patch') return 'edit';
 if (name === 'Bash' && typeof event.tool_input?.command === 'string') {
  const cmd = ENTRY.exec(event.tool_input.command);
  if (cmd && /^jharness(?:\.(?:cmd|ps1))?$/i.test(path.win32.basename(cmd[1] ?? cmd[2] ?? cmd[3]))) {
   return cmd[4].toLowerCase() === 'resume' ? 'entry' : 'start';
  }
 }
 return null;
}

function newAudit(runId, marker, sessionKey) {
 return {schema: 1, runId, marker, profileKey: hookProfileKey(), sessionKey, requests: [], signals: [], issues: [], warned: [], work: false, sequence: 0};
}

function planIdentity(binding) {
 return JSON.stringify([binding.item.id, binding.plan.step, binding.plan.revision, binding.plan.scopeKey]);
}

function recordRequest(state, binding, event, method) {
 const id = safeId(event.tool_use_id);
 if (!id || state.requests.length >= 32) return 'EVENT_LIMIT';
 const key = hash(id);
 const prior = state.requests.find(row => row.key === key);
 const input = event.tool_input;
 const model = safeId(input?.model), effort = safeId(input?.reasoning_effort);
 const name = method === 'spawn_agent' ? safeId(input?.task_name) : safeId(input?.target);
 const assignment = binding.plan.selection.assignments.find(worker => worker.method === method &&
  (method === 'spawn_agent' ? worker.worker === name : worker.target === name));
 const match = Boolean(assignment && (assignment.inherit === true
  ? input.model == null && input.reasoning_effort == null
  : method === 'followup_task' || (assignment.model === model && assignment.effort === effort)));
 if (prior) return prior.plan === planIdentity(binding) && prior.method === method &&
  prior.worker === (assignment?.worker ?? null) && prior.model === model && prior.effort === effort && prior.match === match
   ? null : 'REQUEST_MISMATCH';
 state.requests.push({key, plan: planIdentity(binding), method, worker: assignment?.worker ?? null,
  model, effort, match, sequence: state.sequence++, requestedAt: Date.now(), acknowledgment: false, workerKey: null});
 return match ? null : 'REQUEST_MISMATCH';
}

function recordPost(state, binding, event, method) {
 const id = safeId(event.tool_use_id);
 if (!id) return;
 const row = state.requests.find(request => request.key === hash(id) && request.plan === planIdentity(binding) && request.method === method);
 if (!row || row.identityConflict) return;
 let response = event.tool_response;
 if (typeof response === 'string' && Buffer.byteLength(response) <= 16 * 1024) {
  try { response = JSON.parse(response); } catch { return; }
 }
 if (!response || typeof response !== 'object' || response.isError || response.error) return;
 const result = response.structuredContent ?? response.structured_content ?? response;
 if (!result || typeof result !== 'object' || result.isError || result.error) return;
 const idValue = result.agent_id ?? result.agentId;
 const worker = safeId(idValue);
 const name = safeId(result.task_name);
 const target = method === 'followup_task'
  ? binding.plan.selection.assignments.find(entry=>entry.worker===row.worker && entry.method===method)?.target
  : row.worker;
 const expectedName = target && (name === target || (!target.startsWith('/') && name === '/root/' + target));
 const workerKey = worker ? hash(worker) : null;
 // A contradictory first reply is just as ambiguous as a later duplicate.
 // No subsequent name-only reply can resolve the conflicting identities.
 if ((idValue != null && !worker) ||
     (result.task_name != null && !expectedName) ||
     (method === 'followup_task' && worker && worker !== target && !expectedName) ||
     (result.agent_id != null && result.agentId != null && result.agent_id !== result.agentId) ||
     (workerKey && ((row.workerKey && row.workerKey !== workerKey) ||
                    (row.activityKey && row.activityKey !== workerKey)))) {
  row.identityConflict = true;
  return;
 }
 if (worker || (row.method === 'spawn_agent' && expectedName)) {
  row.acknowledgment = true;
  if (workerKey) row.workerKey = workerKey;
 }
}

// Some Codex hosts return only the canonical task name from spawn_agent.
// The host's started activity has the *same call ID* as PreToolUse. Record
// only that join. It cannot supply an acknowledgment or lifecycle signal.
export function linkDistributionActivity(h, project, event, marker) {
 const {threadId,turnId,item} = event?.params ?? {};
 const key = turnKey({session_id:threadId,turn_id:turnId});
 const ignored = {linked:false};
 if (event?.method !== 'item/completed' || item?.type !== 'subAgentActivity' || item.kind !== 'started' ||
     !key || !safeId(item.id) || !safeId(item.agentThreadId) || item.agentThreadId === threadId ||
     distributionHookDefinition(project).marker !== marker) return ignored;
 return withWorkflowLock(h, project, () => {
  const state = projectState(h, project);
  const binding = findDistributionTurn(state, key);
  if (!binding) return ignored;
  const file = hostFile(h, project, 'turn-' + key);
  const audit = boundedState(file);
  const profile = hookProfileKey();
  if (audit?.schema !== 1 || audit.runId !== state.runId || audit.marker !== marker ||
      audit.profileKey !== profile || audit.sessionKey !== hash(JSON.stringify([profile,threadId]))) return ignored;
  const row = audit.requests.find(request => request.key === hash(item.id) &&
   request.plan === planIdentity(binding) && request.method === 'spawn_agent' && request.match);
  if (!row || item.agentPath !== '/root/' + row.worker || row.identityConflict) return ignored;
  const worker = hash(item.agentThreadId);
  if ((row.activityKey && row.activityKey !== worker) || (row.workerKey && row.workerKey !== worker)) {
   row.identityConflict = true;
  } else if (row.activityKey === worker) {
   return {linked:true};
  } else {
   row.activityKey = worker;
  }
  atomic(file, json(audit));
  return {linked:!row.identityConflict};
 });
}

function recordSignal(state, binding, event) {
 const worker = safeId(event.agent_id);
 if (!worker || state.signals.length >= 64) return 'EVENT_LIMIT';
 const key = hash(worker), plan = planIdentity(binding), kind = event.hook_event_name;
 if (state.signals.some(row => row.key === key && row.plan === plan && row.kind === kind)) return null;
 state.signals.push({key, plan, kind, sequence: state.sequence++});
 return null;
}

function crossTurnSignals(h, project, state, row, workerKey, parentTurn) {
 if (row.method !== 'spawn_agent') return {started: false, stopped: false};
 const file = hostFile(h, project, 'worker-' + hash(JSON.stringify([state.sessionKey, workerKey])));
 const worker = boundedState(file);
 if (worker?.marker !== state.marker || worker.runId !== state.runId) return {started: false, stopped: false};
 const matchingStarts = worker.signals.filter(signal =>
  signal.parentTurn === parentTurn && signal.kind === 'SubagentStart' && signal.at >= row.requestedAt);
 if (matchingStarts.length !== 1) return {started: false, stopped: false};
 const start = matchingStarts[0];
 return {started: true, stopped: worker.signals.slice(worker.signals.indexOf(start)+1).some(signal =>
  signal.parentTurn === parentTurn && signal.kind === 'SubagentStop' && signal.turn === start.turn && signal.at >= start.at)};
}

// A child callback can identify its own turn rather than the parent's turn.
// Retain only its identity and time. Join it after an acknowledged spawn gives
// us the same worker ID under the same parent session and runtime definition.
function keepChildSignal(h, project, state, event, marker, sessionKey, turn) {
 const session = boundedState(hostFile(h, project, 'session-' + sessionKey));
 const agentId = safeId(event.agent_id);
 if (!agentId || !state || session?.marker !== marker || session.runId !== state.runId || !session.parentTurn) return;
 const file = hostFile(h, project, 'worker-' + hash(JSON.stringify([sessionKey, hash(agentId)])));
 const previous = boundedState(file);
 const worker = previous?.marker === marker && previous.runId === state.runId ? previous
  : {marker, runId: state.runId, signals: []};
 const kind = event.hook_event_name;
 if (worker.signals.length >= 32 || worker.signals.some(signal => signal.kind === kind && signal.turn === turn)) return;
 worker.signals.push({kind, turn, parentTurn:session.parentTurn, at: Date.now()});
 atomic(file, json(worker));
}

function workerViews(h, project, state, binding) {
 const plan = planIdentity(binding);
 const requests = state?.requests.filter(row => row.plan === plan) ?? [];
 const signals = state?.signals.filter(row => row.plan === plan) ?? [];
 return binding.plan.selection.assignments.map(assignment => {
  const matches = requests.filter(row => row.worker === assignment.worker && row.match);
  const row = matches.length === 1 ? matches[0] : null;
  const workerKey = row?.workerKey ?? row?.activityKey;
  const conflict = row?.identityConflict || (workerKey && (row.activityKey && row.activityKey !== workerKey ||
   requests.some(req => req !== row && (req.workerKey === workerKey || req.activityKey === workerKey))));
  const uniqueWorker = row?.acknowledgment && workerKey && !conflict;
  const workerLink = conflict ? 'CONFLICT' : !row?.acknowledgment ? 'NOT_OBSERVED' :
   row.workerKey ? 'TOOL_RESPONSE' : row.activityKey ? 'SUBAGENT_ACTIVITY' : 'ID_UNAVAILABLE';
  const start = uniqueWorker && signals.find(item =>
   item.key === workerKey && item.kind === 'SubagentStart' && item.sequence > row.sequence);
  const stopped = Boolean(start && signals.some(item =>
   item.key === workerKey && item.kind === 'SubagentStop' && item.sequence > start.sequence));
  const child = uniqueWorker ? crossTurnSignals(h, project, state, row, workerKey, binding.plan.turn) : {started: false, stopped: false};
  return {worker: assignment.worker, workerLink, request: row ? 'MATCHED_CALLBACK' : 'UNOBSERVED_OR_AMBIGUOUS',
   acknowledged: row?.acknowledgment ?? false, observedRequestedModel: row?.model ?? null,
   observedRequestedEffort: row?.effort ?? null, workerStarted: Boolean(start) || child.started,
   workerStopped: stopped || child.stopped, effectiveProviderModel: null};
 });
}

export function requestEvidence(h, project, turn, state=projectState(h,project), todoId, rows) {
 if (!turn) return;
 const binding=findDistributionTurn(state,turn);
 if (!binding || (todoId && binding.item.id !== todoId)) return {evidence:'NO_CURRENT_BINDING'};
 const row=(rows??distributionTurnEvidence(h,project,state,binding.item,turn)).find(entry=>entry.step===binding.plan.step);
 const observed=row?.evidence==='CALLBACK_PAYLOAD_ONLY';
 const step=itemDistribution(state,binding.item).steps.find(entry=>entry.step===binding.plan.step);
 const assigned=binding.plan.selection.assignments.length;
 const paired=observed?row.workers.filter(worker=>worker.acknowledged&&worker.workerStarted&&worker.workerStopped).length:0;
 // Keep the audit intact. Stop may have preceded closure or the last child callback.
 const issues=(row?.issues??[]).filter(code=>{
  if(code==='CLOSURE_REQUIRED')return assigned>0&&step.status!=='DECLARATION_MATCHED';
  if(code==='RESULT_UNOBSERVED')return paired<assigned;
  return true;
 });
 return {evidence:observed?row.evidence:'NOT_OBSERVED',issues,
  todoId:binding.item.id,step:binding.plan.step,declaration:step.status,assigned,paired};
}

// A Todo can have one turn per step. An accepted, fully paired older step
// needs no reminder, but its callbacks never count towards the current turn.
export function resumeDistribution(h, project, outcome, host, turn) {
 const current=outcome.todo?.distribution?.current;
 const selected=outcome.todo?.active??outcome.todo?.next;
 const delegated=current&&current.todoId===selected?.id
  ? current.steps.filter(step=>step.assigned>0&&step.status!=='PLAN_STALE') : [];
 if(!turn&&!delegated.length)return;
 const state=projectState(h,project);
 if(state?.runId!==outcome.runId)return;
 if(turn)host.request=requestEvidence(h,project,turn,state);
 if(!delegated.length)return;
 const plans=state.todo.items.find(item=>item.id===current.todoId)?.distribution?.steps;
 const missing=delegated.filter(step=>{
  if(current.todoId===host.request?.todoId&&step.step===host.request.step)return false;
  if(step.status!=='DECLARATION_MATCHED'||!step.turnBound)return true;
  const previous=plans?.find(row=>row.step===step.step&&row.revision===step.revision);
  if(!previous?.turn)return true;
  const history=requestEvidence(h,project,previous.turn,state,current.todoId);
  return history.step!==step.step||history.declaration!=='DECLARATION_MATCHED'||
   history.paired!==step.assigned||history.issues.length>0;
 });
 if(missing.length)host.unbound={todoId:current.todoId,steps:missing.map(step=>step.step)};
}

export function distributionTurnEvidence(h, project, state, item, turn) {
 return (item?.distribution?.steps ?? []).filter(step => step.turn && (!turn || step.turn===turn)).map(plan => {
  const binding = findDistributionTurn(state, plan.turn);
  if (!binding || binding.item !== item || binding.plan !== plan) return {step: plan.step, evidence: 'STALE_BINDING'};
  try {
   const audit = boundedState(hostFile(h, project, 'turn-' + plan.turn));
   const current = audit?.runId === state.runId && audit.marker === definitionMarker(portableContext()) &&
    audit.profileKey === hookProfileKey() ? audit : null;
   if (current && (current.schema!==1 || !Array.isArray(current.issues))) throw Error('INVALID_CALLBACK_RECORD');
   return {step: plan.step, evidence: current ? 'CALLBACK_PAYLOAD_ONLY' : 'NOT_OBSERVED',
    issues: current?.issues ?? [], workers: workerViews(h, project, current, binding)};
  } catch {
   // Evidence is optional for resume. Keep damaged bytes for review.
   return {step:plan.step,evidence:'NOT_OBSERVED',issues:['CALLBACK_RECORD_UNREADABLE'],
    workers:workerViews(h,project,null,binding)};
  }
 });
}

function hint(event, text) {
 return {hookSpecificOutput: {hookEventName: event, additionalContext: text}};
}

export function handleDistributionHook(h, project, event, marker) {
 if (!EVENTS.includes(event?.hook_event_name) || !withinProject(project, event.cwd)) return {};
 const definition = distributionHookDefinition(project);
 if (definition.marker !== marker) return {systemMessage: 'J Harness 분배 훅 정의가 변경되었습니다. 현재 프로젝트 훅을 검토하세요.'};
 const kind = event.hook_event_name;
 const method = ['PreToolUse','PostToolUse'].includes(kind) ? targetName(event) : null;
 if (['PreToolUse','PostToolUse'].includes(kind) && !method) return {};
 const key = turnKey(event);
 if (!key) return {systemMessage: 'J Harness 분배 점검에 필요한 Codex 요청 식별자가 없습니다.'};
 if (kind === 'UserPromptSubmit') {
  return hint(kind, '분배 기록 요청 키 ' + key + ' · 실제 작업에서만 현재 Todo의 배정 계획에 연결하세요.');
 }
 const file = hostFile(h, project, 'turn-' + key);
 if (kind === 'Stop' && !fs.existsSync(file) && !findDistributionTurn(projectState(h, project), key)) return {};
 return withWorkflowLock(h, project, () => {
  const state = projectState(h, project);
  const binding = findDistributionTurn(state, key);
  const sessionKey = hash(JSON.stringify([hookProfileKey(), event.session_id]));
  if (!binding && ['SubagentStart','SubagentStop'].includes(kind)) {
   keepChildSignal(h,project,state,event,marker,sessionKey,key);
   return {};
  }
  const previous = boundedState(file);
  const runId = state?.runId ?? null;
  const audit = previous?.runId === runId && previous.marker === marker && previous.profileKey === hookProfileKey()
   ? previous : newAudit(runId,marker,sessionKey);
  let issue;
  if (kind === 'PreToolUse') {
   audit.work = true;
   if (method !== 'entry') {
    issue = !binding ? 'PLAN_REQUIRED'
     : ['spawn_agent', 'followup_task'].includes(method) ? recordRequest(audit, binding, event, method) : null;
    if (method === 'spawn_agent' || method === 'followup_task') {
     // A reused worker can emit another child turn. Never attach that turn to
     // a previous spawn just because the worker ID is the same.
     const parentTurn = binding && !issue && method === 'spawn_agent' ? key : null;
     atomic(hostFile(h, project, 'session-' + sessionKey), json({marker,runId,parentTurn}));
    }
   }
  } else if (kind === 'Stop') {
   if (!binding) issue = audit.work ? 'PLAN_REQUIRED' : null;
   else {
    const check = itemDistribution(state, binding.item).steps.find(step => step.step === binding.plan.step);
    if (check.status !== 'DECLARATION_MATCHED') issue = 'CLOSURE_REQUIRED';
    else if (workerViews(h, project, audit, binding).some(row => !row.acknowledged || !row.workerStarted || !row.workerStopped)) {
     issue = 'RESULT_UNOBSERVED';
    }
   }
  } else {
   if (!binding) return {};
   if (kind === 'PostToolUse') recordPost(audit, binding, event, method);
   else issue = recordSignal(audit, binding, event);
  }
  if (issue && !audit.issues.includes(issue)) audit.issues.push(issue);
  const alert = issue && !audit.warned.includes(issue);
  if (alert) audit.warned.push(issue);
  atomic(file, json(audit));
  atomic(hostFile(h, project, 'callback'), json({marker, profileKey: audit.profileKey, utc: new Date().toISOString(), evidence: 'CALLBACK_PAYLOAD_ONLY'}));
  if (!alert) return {};
  return kind === 'PreToolUse' ? hint(kind, LABELS[issue]) : {systemMessage: LABELS[issue]};
 });
}
