import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {resolveCodex} from './codex.mjs';
import {distributionHookDefinition, distributionHostStatus, hookProfileKey, saveHookInspection} from './distribution-host.mjs';

async function listCodexHooks(project) {
 const cli = resolveCodex();
 if (!cli) return {status: 'CODEX_UNAVAILABLE'};
 const child = spawn(cli.file, [...cli.prefix, 'app-server', '--stdio'], {
  cwd: project, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
 });
 const lines = createInterface({input: child.stdout, crlfDelay: Infinity});
 let bytes = 0;
 let result = {status: 'HOOKS_LIST_UNAVAILABLE'};
 const send = value => child.stdin.write(JSON.stringify(value) + '\n');
 const timeout = setTimeout(() => {
  result = {status: 'HOOKS_LIST_TIMEOUT'};
  child.kill();
 }, 7000);
 const onError = () => {
  result = {status: 'APP_SERVER_UNAVAILABLE'};
  lines.close();
 };
 child.on('error', onError);
 child.stdin.on('error', onError);
 try {
  send({id: 1, method: 'initialize', params: {
   clientInfo: {name: 'j_harness_distribution', version: '1'},
   capabilities: {experimentalApi: true},
  }});
  for await (const line of lines) {
   bytes += Buffer.byteLength(line);
   if (bytes > 1024 * 1024) return {status: 'HOOKS_LIST_OUTPUT_LIMIT'};
   let message;
   try { message = JSON.parse(line); } catch { continue; }
   if (message?.id === 1 && message.result) {
    send({method: 'initialized'});
    send({id: 2, method: 'hooks/list', params: {cwds: [project]}});
   } else if (message?.id === 2) {
    if (Array.isArray(message.result?.data)) return {status: 'DISCOVERED', data: message.result.data};
    return {status: 'HOOKS_LIST_UNSUPPORTED'};
   }
  }
  return result;
 } catch {
  return result;
 } finally {
  clearTimeout(timeout);
  lines.close();
  child.stdin.end();
  child.kill();
 }
}

function samePath(a, b) {
 if (typeof a !== 'string' || !path.isAbsolute(a)) return false;
 return !path.relative(a,b);
}

export async function inspectDistributionHooks(h, project) {
 const definition = distributionHookDefinition(project);
 if (distributionHostStatus(h,project).configuration !== 'CONFIGURED') {
  return {discovery:'CONFIGURATION_REQUIRED', trust:'NOT_OBSERVED', execution:'NOT_OBSERVED'};
 }
 const observed = await listCodexHooks(project);
 const entry = observed.data?.find(row => samePath(row.cwd, project));
 const config = path.join(project,'.codex','hooks.json');
 const expected = Object.keys(definition.hooks);
 const groups = expected.map(event => {
  const matcher = definition.hooks[event][0].matcher;
  const row = entry?.hooks?.find(hook => hook.source === 'project' && samePath(hook.sourcePath, config) &&
   hook.statusMessage === definition.statusMessage && hook.eventName?.toLowerCase() === event.toLowerCase() &&
   (matcher ? hook.matcher === matcher : [null,undefined,'','*'].includes(hook.matcher)) &&
   /^sha256:[a-f0-9]{64}$/.test(hook.currentHash ?? ''));
  const trust = ['trusted', 'untrusted', 'modified', 'managed'].includes(row?.trustStatus) ? row.trustStatus : null;
  return {event, discovered: Boolean(row), enabled: row?.enabled === true, trust, definitionHash: row?.currentHash ?? null};
 });
 let trust = 'NOT_OBSERVED';
 if (observed.status === 'DISCOVERED') {
  if (groups.some(group => !group.discovered)) trust = 'NOT_DISCOVERED_OR_PARTIAL';
  else if (groups.some(group => !group.enabled)) trust = 'DISABLED';
  else if (groups.some(group => ['modified','untrusted'].includes(group.trust))) trust = 'REVIEW_REQUIRED';
  else if (groups.every(group => ['managed','trusted'].includes(group.trust))) trust = 'TRUSTED_AT_INSPECTION';
 }
 const result = {marker: definition.marker, profileKey: hookProfileKey(), utc: new Date().toISOString(), trust,
  discovery: observed.status, groups, execution: 'NOT_TESTED_BY_INSPECTION'};
 saveHookInspection(h, project, result);
 return result;
}
