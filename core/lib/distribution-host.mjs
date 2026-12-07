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
const EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'Stop'];
const DELEGATION_MATCHER = '^(spawn_agent|Agent|followup_task)$';
const ENTRY = /^\s*(?:&\s*)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s+(resume|todo\s+start)(?=\s|$)/i;
const LABELS = {
 PLAN_REQUIRED: '배정 계획 또는 직접 처리 사유를 현재 요청에 연결하세요. JHarness.cmd distribution status로 대상 작업을 확인할 수 있습니다.',
 REQUEST_MISMATCH: '현재 배정 계획과 하위 작업 요청의 모델·강도 또는 재사용 대상을 대조하세요.',
 CLOSURE_REQUIRED: '현재 단계의 실제 분담과 검토 결과를 distribution close로 기록하거나 미완료 이유를 보고하세요.',
 RESULT_UNOBSERVED: '이 턴에서 계획에 맞는 일부 위임 요청이나 worker 결과를 관측하지 못했습니다. 관측 범위와 실제 수용 증거를 대조하세요.',
 EVENT_LIMIT: '현재 요청의 분배 근거 한도를 넘겼습니다. 작업 단계와 확인 근거를 검토하세요.',
};

function safeId(value) {
 return typeof value === 'string' && /^[A-Za-z0-9._:/-]{1,160}$/.test(value) ? value : null;
}

function turnKey(event) {
 const session = safeId(event.session_id), turn = safeId(event.turn_id);
 return session && turn ? hash(JSON.stringify([session, turn])) : null;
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
  ...(event === 'PreToolUse' ? {matcher: '^(Bash|apply_patch|spawn_agent|Agent|followup_task)$'}
   : event === 'PostToolUse' ? {matcher: DELEGATION_MATCHER} : {}),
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
   const next = json({...config, hooks});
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
   return {configuration: existing ? 'REVIEW_REQUIRED' : 'NOT_CONFIGURED', trust: 'NOT_OBSERVED', execution: 'NOT_OBSERVED'};
  }
  const check = boundedState(hostFile(h, project, 'inspection'));
  const observed = boundedState(hostFile(h, project, 'callback'));
  const applicable = check?.marker === definition.marker && check.profileKey === hookProfileKey();
  return {configuration: 'CONFIGURED', trust: applicable ? check.trust : 'NOT_INSPECTED',
   inspection: applicable ? check : null,
   execution: observed?.marker === definition.marker ? 'CALLBACK_RECORDED' : 'NOT_OBSERVED',
   hostRunEvidence: 'NOT_ATTESTED', effectiveProviderModel: null};
 } catch {
  return {configuration: 'REVIEW_REQUIRED', trust: 'NOT_OBSERVED', execution: 'NOT_OBSERVED'};
 }
}

export function saveHookInspection(h, project, value) {
 const file = hostFile(h, project, 'inspection');
 atomic(file, json(value));
}

function targetName(event) {
 const name = event.tool_name;
 if (name === 'spawn_agent' || name === 'Agent') return 'spawn_agent';
 if (name === 'followup_task') return 'followup_task';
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
 return {schema: 1, runId, marker, sessionKey, requests: [], signals: [], issues: [], warned: [], work: false, sequence: 0};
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
 const match = Boolean(assignment && (method === 'followup_task' || assignment.model === model && assignment.effort === effort));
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
 if (!row || row.acknowledgment) return;
 let response = event.tool_response;
 if (typeof response === 'string' && Buffer.byteLength(response) <= 16 * 1024) {
  try { response = JSON.parse(response); } catch { return; }
 }
 if (!response || typeof response !== 'object' || response.isError || response.error) return;
 const result = response.structuredContent ?? response.structured_content ?? response;
 if (!result || typeof result !== 'object' || result.isError || result.error) return;
 const worker = safeId(result.agent_id ?? result.agentId);
 const name = safeId(result.task_name);
 if (worker || (row.method === 'spawn_agent' && name && name === row.worker)) {
  row.acknowledgment = true;
  row.workerKey = worker ? hash(worker) : null;
 }
}

function recordSignal(state, binding, event) {
 const worker = safeId(event.agent_id);
 if (!worker || state.signals.length >= 64) return 'EVENT_LIMIT';
 const key = hash(worker), plan = planIdentity(binding), kind = event.hook_event_name;
 if (state.signals.some(row => row.key === key && row.plan === plan && row.kind === kind)) return null;
 state.signals.push({key, plan, kind, sequence: state.sequence++});
 return null;
}

function crossTurnSignals(h, project, state, row) {
 if (!row?.workerKey || row.method !== 'spawn_agent') return {started: false, stopped: false};
 const file = hostFile(h, project, 'worker-' + hash(JSON.stringify([state.sessionKey, row.workerKey])));
 const worker = boundedState(file);
 if (worker?.marker !== state.marker || worker.runId !== state.runId) return {started: false, stopped: false};
 const matchingStarts = worker.signals.filter(signal =>
  signal.kind === 'SubagentStart' && signal.at >= row.requestedAt);
 if (matchingStarts.length !== 1) return {started: false, stopped: false};
 const start = matchingStarts[0];
 return {started: true, stopped: worker.signals.some(signal =>
  signal.kind === 'SubagentStop' && signal.turn === start.turn && signal.at >= start.at)};
}

// A child callback can identify its own turn rather than the parent's turn.
// Retain only its identity and time. Join it after an acknowledged spawn gives
// us the same worker ID under the same parent session and runtime definition.
function keepChildSignal(h, project, state, event, marker, sessionKey, turn) {
 const session = boundedState(hostFile(h, project, 'session-' + sessionKey));
 const agentId = safeId(event.agent_id);
 if (!agentId || !state || session?.marker !== marker || session.runId !== state.runId) return;
 const file = hostFile(h, project, 'worker-' + hash(JSON.stringify([sessionKey, hash(agentId)])));
 const previous = boundedState(file);
 const worker = previous?.marker === marker && previous.runId === state.runId ? previous
  : {marker, runId: state.runId, signals: []};
 const kind = event.hook_event_name;
 if (worker.signals.length >= 32 || worker.signals.some(signal => signal.kind === kind && signal.turn === turn)) return;
 worker.signals.push({kind, turn, at: Date.now()});
 atomic(file, json(worker));
}

function workerViews(h, project, state, binding) {
 const plan = planIdentity(binding);
 const requests = state?.requests.filter(row => row.plan === plan) ?? [];
 const signals = state?.signals.filter(row => row.plan === plan) ?? [];
 return binding.plan.selection.assignments.map(assignment => {
  const matches = requests.filter(row => row.worker === assignment.worker && row.match);
  const row = matches.length === 1 ? matches[0] : null;
  const uniqueWorker = Boolean(row?.workerKey && requests.filter(req => req.workerKey === row.workerKey).length === 1);
  const signal = name => Boolean(uniqueWorker && signals.some(item =>
   item.key === row.workerKey && item.kind === name && item.sequence > row.sequence));
  const child = uniqueWorker ? crossTurnSignals(h, project, state, row) : {started: false, stopped: false};
  return {worker: assignment.worker, request: row ? 'MATCHED_CALLBACK' : 'UNOBSERVED_OR_AMBIGUOUS',
   acknowledged: row?.acknowledgment ?? false, observedRequestedModel: row?.model ?? null,
   observedRequestedEffort: row?.effort ?? null, workerStarted: signal('SubagentStart') || child.started,
   workerStopped: signal('SubagentStop') || child.stopped, effectiveProviderModel: null};
 });
}

export function distributionTurnEvidence(h, project, state, item) {
 return (item?.distribution?.steps ?? []).filter(step => step.turn).map(plan => {
  const binding = findDistributionTurn(state, plan.turn);
  if (!binding || binding.item !== item || binding.plan !== plan) return {step: plan.step, evidence: 'STALE_BINDING'};
  const audit = boundedState(hostFile(h, project, 'turn-' + plan.turn));
  const current = audit?.runId === state.runId && audit.marker === definitionMarker(portableContext()) ? audit : null;
  return {step: plan.step, evidence: current ? 'CALLBACK_PAYLOAD_ONLY' : 'NOT_OBSERVED',
   issues: current?.issues ?? [], workers: workerViews(h, project, current, binding)};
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
  const sessionKey = hash(event.session_id);
  if (!binding && ['SubagentStart','SubagentStop'].includes(kind)) {
   keepChildSignal(h,project,state,event,marker,sessionKey,key);
   return {};
  }
  const previous = boundedState(file);
  const runId = state?.runId ?? null;
  const audit = previous?.runId === runId && previous.marker === marker ? previous : newAudit(runId,marker,sessionKey);
  let issue;
  if (kind === 'PreToolUse') {
   audit.work = true;
   if (method !== 'entry') {
    issue = !binding ? 'PLAN_REQUIRED'
     : ['spawn_agent', 'followup_task'].includes(method) ? recordRequest(audit, binding, event, method) : null;
    if (binding && method === 'spawn_agent' && !issue) {
     atomic(hostFile(h, project, 'session-' + sessionKey), json({marker,runId}));
    }
   }
  } else if (kind === 'Stop') {
   if (!binding) issue = audit.work ? 'PLAN_REQUIRED' : null;
   else {
    const check = itemDistribution(state, binding.item).steps.find(step => step.step === binding.plan.step);
    if (check.status !== 'DECLARATION_MATCHED') issue = 'CLOSURE_REQUIRED';
    else if (workerViews(h, project, audit, binding).some(row => !row.acknowledged || !row.workerStopped)) {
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
  atomic(hostFile(h, project, 'callback'), json({marker, utc: new Date().toISOString(), evidence: 'CALLBACK_PAYLOAD_ONLY'}));
  if (!alert) return {};
  return kind === 'PreToolUse' ? hint(kind, LABELS[issue]) : {systemMessage: LABELS[issue]};
 });
}
