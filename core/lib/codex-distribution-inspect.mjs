import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {resolveCodex} from './codex.mjs';
import {disabledProjectHooks, distributionHookDefinition, distributionHostStatus, hookInspectionSession, hookProfileKey, saveHookInspection} from './distribution-host.mjs';

// For an existing app-server client. The client owns the verified project
// launcher and the JSON-RPC stream. No second session or extra hook is needed.
export function createCodexActivityHandler({threadId,turnId,marker,run}) {
 if (!threadId || !turnId || !/^[a-f0-9]{16}$/.test(marker) || typeof run !== 'function') {
  throw Error('DISTRIBUTION_ACTIVITY_CONTEXT_REQUIRED');
 }
 return event => {
  const params=event?.params;
  if (event?.method !== 'item/completed' || params?.threadId !== threadId || params.turnId !== turnId ||
      params.item?.type !== 'subAgentActivity' || params.item.kind !== 'started') return;
  return run(['distribution','activity','--definition',marker],event);
 };
}

function unavailable(error) {
 return {status:['EPERM','EACCES'].includes(error?.code)?'APP_SERVER_PERMISSION_DENIED':'APP_SERVER_UNAVAILABLE'};
}

async function listCodexHooks(project) {
 const cli = resolveCodex();
 if (!cli) return {status: 'CODEX_UNAVAILABLE'};
 let child;
 try {
  child = spawn(cli.file, [...cli.prefix, 'app-server', '--stdio'], {
   cwd: project, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
 } catch(error) {
  // Windows can reject process creation synchronously in a restricted CLI.
  return unavailable(error);
 }
 const lines = createInterface({input: child.stdout, crlfDelay: Infinity});
 let bytes = 0;
 let listed;
 let result = {status: 'HOOKS_LIST_UNAVAILABLE'};
 const send = value => child.stdin.write(JSON.stringify(value) + '\n');
 const timeout = setTimeout(() => {
  result = {status: 'HOOKS_LIST_TIMEOUT'};
  child.kill();
 }, 7000);
 const onError = error => {
  if(result.status!=='APP_SERVER_PERMISSION_DENIED')result=unavailable(error);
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
   if (bytes > 1024 * 1024) return listed ?? {status: 'HOOKS_LIST_OUTPUT_LIMIT'};
   let message;
   try { message = JSON.parse(line); } catch { continue; }
   if (message?.id === 1 && message.result) {
    send({method: 'initialized'});
    send({id: 2, method: 'hooks/list', params: {cwds: [project]}});
   } else if (message?.id === 2 && !listed) {
    if (!Array.isArray(message.result?.data)) return {status:'HOOKS_LIST_UNSUPPORTED'};
    listed={status:'DISCOVERED',data:message.result.data};
    const entry=listed.data.find(row=>samePath(row?.cwd,project));
    if (Array.isArray(entry?.hooks) && entry.hooks.some(hook=>hook?.source==='project' &&
        samePath(hook.sourcePath,path.join(project,'.codex','hooks.json')))) return listed;
    // Only inspect the exact local layer when the project hook file is absent
    // from the listing. Never persist configuration values or reason text.
    send({id:3,method:'config/read',params:{cwd:project,includeLayers:true}});
   } else if (message?.id === 3 && listed) {
    const layers=message.result?.layers;
    if (Array.isArray(layers) && layers.some(layer=>layer?.name?.type==='project' &&
        samePath(layer.name.dotCodexFolder,path.join(project,'.codex')) &&
        typeof layer.disabledReason==='string' && layer.disabledReason.trim())) {
     listed.projectLayer='DISABLED';
    }
    return listed;
   }
  }
  return listed??result;
 } catch {
  return listed??result;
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
 const entry = observed.data?.find(row => samePath(row?.cwd, project));
 const config = path.join(project,'.codex','hooks.json');
 const expected = Object.keys(definition.hooks);
 const groups = expected.map(event => {
  const {matcher,hooks:[handler]} = definition.hooks[event][0];
  const candidates = Array.isArray(entry?.hooks) ? entry.hooks.filter(hook => hook?.source === 'project' &&
   samePath(hook.sourcePath,config) && hook.statusMessage === definition.statusMessage &&
   typeof hook.eventName==='string' && hook.eventName.toLowerCase() === event.toLowerCase()) : [];
  const hook = candidates.length===1 ? candidates[0] : null;
  const row = hook?.handlerType==='command' &&
   (hook.command === handler.command || (handler.commandWindows && hook.command === handler.commandWindows)) &&
   (matcher ? hook.matcher === matcher : [null,undefined,'','*'].includes(hook.matcher)) &&
   /^sha256:[a-f0-9]{64}$/.test(hook.currentHash ?? '') ? hook : null;
  const trust = ['trusted', 'untrusted', 'modified', 'managed'].includes(row?.trustStatus) ? row.trustStatus : null;
  return {event, discovered: Boolean(row), enabled: row?.enabled === true, trust, definitionHash: row?.currentHash ?? null};
 });
 let trust = 'NOT_OBSERVED';
 if (observed.status === 'DISCOVERED') {
  if (groups.some(group => !group.discovered)) trust = 'NOT_DISCOVERED_OR_PARTIAL';
  else if (groups.some(group => !group.enabled)) trust = 'DISABLED';
  else if (entry?.errors?.length || groups.some(group => ['modified','untrusted'].includes(group.trust))) trust = 'REVIEW_REQUIRED';
  else if (groups.every(group => ['managed','trusted'].includes(group.trust))) trust = 'TRUSTED_AT_INSPECTION';
 }
 const result = {marker: definition.marker, profileKey: hookProfileKey(), utc: new Date().toISOString(), trust,
  inspectionSession:hookInspectionSession(),account:'NOT_VERIFIED',
  discovery: observed.status, groups, execution: 'NOT_TESTED_BY_INSPECTION',
  ...(observed.projectLayer==='DISABLED'?{projectLayer:'DISABLED',message:disabledProjectHooks.message}:{}),
  ...(observed.status==='APP_SERVER_PERMISSION_DENIED'?{
   message:'현재 세션에서 Codex 조회 프로세스를 시작할 권한이 없어 프로젝트 훅의 발견과 신뢰를 확인하지 못했습니다. 권한이 있는 기존 터미널에서 distribution hooks inspect로 확인하세요.',
  }:{})};
 try {
  saveHookInspection(h, project, result);
 } catch(error) {
  if(!['EPERM','EACCES','EROFS'].includes(error?.code))throw error;
  // Keep this observation visible, without implying that later sessions can
  // rely on it or replacing the previously saved inspection.
  return {...result,inspectionSaved:false,saveNotice:'HOOK_INSPECTION_NOT_SAVED',
   saveMessage:'조회 결과를 저장할 권한이 없습니다. 이후 상태 조회에는 이전 기록이 남아 있을 수 있습니다.'};
 }
 return result;
}
