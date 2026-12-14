#!/usr/bin/env node
import path from 'node:path';import fs from 'node:fs';import process from 'node:process';import {spawn} from 'node:child_process';import {createInterface} from 'node:readline/promises';
import {home,version,portableContext} from './lib/io.mjs';import {install,status,toggle,uninstall} from './lib/install.mjs';import {resolveCodex} from './lib/codex.mjs';
import * as hub from './lib/skills.mjs';import * as flow from './lib/workflow.mjs';import {events,runEvents,projectState,workflowStorage} from './lib/events.mjs';
import {inspectEnvironment,planEnvironment,quickStart} from './environment/doctor.mjs';
import {executionBoundary,requireLocalExecution} from './lib/execution-boundary.mjs';
import {clientChecks,connectClaude,projectBadge,projectGuidance} from './lib/client-guidance.mjs';
import {clientSelection,selectClient} from './lib/client-selection.mjs';
import {pathToFileURL} from 'node:url';
import {quickProgressCheck,todoEnabled,todoList} from './lib/todo.mjs';
import {leanProgressReads} from './lib/lean-progress-reads.mjs';
import {distributionClasses,distributionInput,distributionOverview,itemDistribution,readDistributionFile} from './lib/distribution.mjs';
import {distributionHostStatus,distributionHookDefinition,distributionTurnEvidence,handleDistributionHook,installDistributionHooks,linkDistributionActivity,requestEvidence,resumeDistribution} from './lib/distribution-host.mjs';
import {inspectDistributionHooks} from './lib/codex-distribution-inspect.mjs';
import {fileChecks,checkNotice} from './lib/check-diagnostics.mjs';
import {projectReadiness} from './lib/project-readiness.mjs';
import {afterEditCommand,inspectedEdit,leanWorkflow,nextCommand,reproduceCommand,workflowSummary} from './lib/workflow-summary.mjs';
import {blocksEditPreview,diagnosticSource,permitsDiagnosis,taskFiles,taskReadme} from './lib/task-files.mjs';
import {projectQuality,recordUsage,reconcileUsage} from './lib/project-quality.mjs';
const argv=process.argv.slice(2),tail=argv.indexOf('--'),commandArgs=tail<0?[]:argv.splice(tail+1);if(tail>=0)argv.pop();
function option(name,fallback){const i=argv.indexOf('--'+name);if(i<0)return fallback;const value=argv[i+1];if(value===undefined||value.startsWith('--'))throw Error('OPTION_VALUE_REQUIRED_'+name);argv.splice(i,2);return value;}
function repeatedOption(name){
 const values=[];
 while(argv.includes('--'+name))values.push(option(name));
 return values;
}
function checkOptions(){
 return {expect:option('expect'),testFiles:repeatedOption('test-file')};
}
function onboarding(project,context,selection,client){
 const guidance=projectGuidance(project,context);
 return quickStart({projectBinding:context.projectBinding,client,selection,guidance,checks:clientChecks(context,guidance)});
}
async function sessionReadiness(host,state){
 const context=portableContext();
 if(context?.projectBinding!=='BOUND_VERIFIED')return;
 const {readinessSettings}=await import(pathToFileURL(path.join(context.root,'lib/structure.mjs')).href);
 return projectReadiness(context,readinessSettings,host,clientSelection(context),state?.verification,state);
}
async function sessionSearchWarning(resumeFiles,metadataOnly=false){
 const context=portableContext();
 if(context?.projectBinding!=='BOUND_VERIFIED')return;
 const {codeMapWarningAsync}=await import(pathToFileURL(path.join(context.root,'lib/code-map.mjs')).href);
 const start=performance.now(),scan={kind:'search',files:0,reused:0};
 const warning=await codeMapWarningAsync(context.project,resumeFiles,scan,{metadataOnly});
 if(scan.files||warning)scans.push({...scan,ms:Math.round(performance.now()-start)});
 return warning;
}
function flag(name){const i=argv.indexOf('--'+name);if(i<0)return false;argv.splice(i,1);return true;}
function briefMode(){
 const lean=flag('lean'),brief=flag('brief');
 if(lean&&brief)throw Error('CHOOSE_ONE_OUTPUT_MODE: --brief or --lean');
 if((brief||lean)&&!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 return lean?'lean':brief;
}
function printSummary(mode,value){print(mode==='lean'?leanWorkflow(value):value,true);}
function compactChecks(checks){
 return {required:checks.required,pendingCount:checks.pending.length,pending:checks.pending.slice(0,3)};
}
function briefWorkflow(outcome){
 const {runId,goal,finished,stage,result,todo,summary,resumed,requestComparison,resumeReview,
  warning,hookNotice,readiness,releaseReadiness}=outcome;
 return {runId,goal,finished,stage,result,resumed,requestComparison,resumeReview,releaseReadiness,activeScope:outcome.activeScope,
  current:todo.active??todo.next,drift:todo.drift,blocked:todo.blocked?.slice(0,3),stale:todo.stale?.slice(0,3),
  warning,hookNotice,resumeCheck:todo.resumeCheck,readiness:readiness&&{issues:readiness.issues},
  nextCommand:nextCommand(summary,todo,outcome),summary:{...summary,checks:compactChecks(summary.checks)}};
}
function closeWorkflow(h,project,guide,todoId,evidenceId,turn){
 const outcome=flow.finish(h,project,guide,{todoId,evidenceId});
 if(outcome.todo){
  const host=distributionHostStatus(h,project);
  if(turn){
   const saved=projectState(h,project);
   if(saved?.runId===outcome.runId)host.request=requestEvidence(h,project,turn,saved);
  }
  outcome.summary=workflowSummary(outcome,outcome.todo,host);
 }
 return outcome;
}
const scans=[];
const onScan=scan=>scans.push(scan);
let storageNotice;
const onStorage=notice=>{storageNotice=notice;};
function print(value,compact=false){
 const notice=checkNotice(scans);
 if(notice&&value&&typeof value==='object'&&!Array.isArray(value))value={...value,checkNotice:notice};
 if(storageNotice&&value&&typeof value==='object'&&!Array.isArray(value))value={...value,storageNotice};
 console.log(typeof value==='string'?value:JSON.stringify(value,null,compact?0:2));
}
const workflowHelp={
 quality:'quality [record] | quality pending | quality reconcile (pending은 누락된 사용량과 청구액을 조회합니다. record와 reconcile은 완료한 runId의 재시도 포함 실측 JSON을 표준 입력으로 받습니다. 예시는 PORTABLE.md에 있습니다.)',
 route:'route [--target "<등록된 앱 이름>"] "<작업 요청>" (PROJECT_ROOT이면 루트에서 resume을 실행하세요)',
 progress:'progress [--lean | --brief | --history] [--full] [--turn <현재 요청 키>] (--lean은 다음 행동 중심, --brief는 다음 작업 요약, --full은 파일 내용 재확인)',
 begin:'begin "<만들고 싶은 프로그램 또는 변경할 작업>"',
 resume:'resume "<진행 중인 프로젝트 작업>" [--lean [--no-echo] [--advice [--receipt [--short]] | --inspect] [--readme] | --brief] [--find "<기능>"] [--turn <현재 요청 키>] [--keep-current --reason "<기존 목표를 유지할 이유>"]\n--no-echo는 새 저위험 작업에서 요청과 동일한 목표의 반복 표시만 줄입니다.\n--advice는 승인 판단 전용입니다. --receipt는 같은 질문을 보류했을 때만 출력의 질문 반복을 줄입니다. --short는 단순 보류 확인만 더 줄입니다.\n--inspect는 허용된 구현 작업에서만 짧은 소스와 검사를 표시합니다. --readme는 열람이 허용된 작은 README.md를 로컬에 표시합니다.\n새 작업에서 이번 요청만 실패 재현 후 중단하려면 resume --lean --reproduce-only [--diagnose] "<계속 유지할 목표와 제약>"',
 advance:'advance plan --note "<구현 계획과 테스트 기준>" [--scope <경로> ...] [--start] [--lean [--inspect] | --brief] [--reason "<변경 이유>"] [--adopt-request] [--project-check] [--replace-check <검사 ID>] [--expect "<한 줄 표준 출력>"] [--test-file <검사 파일> ...] [-- <필수 검사 명령과 인수>]\n--inspect는 --lean --start와 함께 작은 소스와 검사 파일을 로컬 화면에 표시합니다.\nadvance implement\nadvance handoff',
 todo:'todo list [--all] | log [<ID>] [--limit 1..20] [--before <eventId>] | add "<할 일>" [--later --reason "<이유>"] | plan <ID> --accept "<완료 기준>" --scope <경로> [--scope <경로> ...] [--title "<이름>"] [--after <ID> ...] [--reason "<변경 이유>"] [--adopt-request] [--project-check] [--replace-check <검사 ID>] [--expect "<한 줄 표준 출력>"] [--test-file <검사 파일> ...] [-- <필수 검사 명령과 인수>] | start <ID> | done <ID> --evidence <검증 ID> | done <ID> --file <문서> | block <ID> --reason "<이유>" | defer <ID> --reason "<이유>" | reopen <ID> --reason "<이유>" | recover\n기존 계획에 검사를 추가하거나 다시 계획할 때는 --reason이 필요합니다. 완료 근거는 현재 Todo의 최신 통과 ID(progress의 state.verification.id)입니다.',
 distribution:'distribution status [<Todo ID>] [--turn <현재 요청 키>] | plan <ID> [--step <단계>] [--revision <번호>] [--turn <키>] [--file <JSON>] | bind <ID> [--step <단계>] --revision <번호> --turn <키> | close <ID> [--step <단계>] --revision <번호> [--file <JSON>] (파일 생략 시 stdin) | hooks plan|install|inspect | activity --definition <marker> (호스트 전용, 실제 item/completed 알림을 stdin으로 전달)',
 verify:"verify '--' <테스트 실행 파일> [인수 ...]\nverify [--lean | --brief] [--purpose reproduce|auto-retry|user-correction] [--finish <ID> [--guide <안내 문서>]] '--' <테스트 실행 파일> [인수 ...]\n새 작업에서 resume --reproduce-only 후 계획 등록과 재현 검사를 한 번에 실행하려면 verify --lean --purpose reproduce --start <ID> --note <기준> --scope <경로> [--diagnose] -- <검사 명령과 인수>\n--diagnose는 명시적으로 열람을 허용한 소스 하나를 실패 후 로컬에 표시합니다.",
 learn:'learn --cause "<원인>" --fix "<수정>" [--evidence <실패 후 같은 명령으로 재검증한 통과 ID>] (다른 검사도 실행했다면 checks.passed에서 해당 검사의 verificationId를 선택하세요)',
 finish:'finish --guide <프로젝트 내의 사용 안내 파일> [--turn <현재 요청 키>] [--lean | --brief] [--todo <ID> --evidence <검증 ID>]',
};
const subcommands={
 advance:['plan','implement','handoff'],
 todo:['list','log','add','plan','start','done','block','defer','reopen','recover'],
 distribution:['status','plan','bind','close','hooks','activity'],
};
const distributionHelp={
 plan:'계획과 assignments의 workClass는 '+distributionClasses.join(', ')+' 중 하나입니다. 독립 검토는 REVIEW입니다. 각 배정의 role, reason, scope, acceptance는 각각 문자열입니다. 여러 경로는 "scope":"src/main.mjs, tests/main.test.mjs"처럼 적습니다. 모델과 강도를 상속하면 assignments의 해당 항목에 "inherit":true, "model":null, "tier":null, "effort":null을 사용합니다. followup_task는 기존 작업자의 target도 필요합니다. 가상의 모델 ID를 만들지 마세요. 자세한 형식은 PORTABLE.md를 확인하세요.',
 close:'실제 결과를 대조한 경우에만 review를 ACCEPTED로 기록하고, 미확인은 PENDING으로 둡니다. 상속한 경우 actual의 model과 effort는 null입니다.',
 status:'현재 요청 키가 없으면 이전 콜백과 선언만으로 이번 요청의 실행을 판정할 수 없습니다.',
};
fileChecks.subscribe(onScan);
workflowStorage.subscribe(onStorage);
function requestKey(){
 const key=option('turn');
 if(key!==undefined&&!/^[a-f0-9]{64}$/.test(key))throw Error('INVALID_DISTRIBUTION_TURN');
 return key;
}
try{
 const h=home(option('codex-home')),project=path.resolve(option('project',process.cwd())),cmd=argv.shift();
 if(argv.length===1&&argv[0]==='--help'&&commandArgs.length===0&&Object.hasOwn(workflowHelp,cmd))print(workflowHelp[cmd]);
 else if(argv.length===2&&argv[1]==='--help'&&!commandArgs.length&&Object.hasOwn(subcommands,cmd)&&subcommands[cmd].includes(argv[0])){
  const detail=cmd==='distribution'&&distributionHelp[argv[0]];
  print(detail?workflowHelp[cmd]+'\n'+detail:workflowHelp[cmd]);
 }
 else if(cmd==='install')print(install(h));
 else if(cmd==='status')print(status(h));
 else if(cmd==='badge'&&portableContext()){
  if(argv.length||commandArgs.length)throw Error('USAGE: badge');
  const badge=projectBadge(version,projectGuidance(project,portableContext()));
  if(!badge)throw Error('PROJECT_AGENTS_GUIDANCE_REQUIRES_REVIEW');
  print(badge);
  // The badge on stdout must remain a single, reusable label.
  const warning=await sessionSearchWarning();
  const notice=checkNotice(scans);
  const active=todoEnabled()?flow.inspectWorkflow(h,project):null;
  const issues=(await sessionReadiness(distributionHostStatus(h,project),active?.finished?undefined:flow.publicWorkflow(active)))?.issues;
  if(warning||notice||issues?.length)console.error(JSON.stringify({
   ...(warning?{...warning,checkNotice:notice}:notice),...(issues?.length?{issues}:{})}));
 }
 else if(cmd==='doctor'&&portableContext()){
  const boundary=executionBoundary(project);
  let structure=null;
  if(portableContext().projectBinding==='BOUND_VERIFIED'){
   const module=await import(pathToFileURL(path.join(portableContext().root,'lib/structure.mjs')).href);
   try { structure=module.runStructure(portableContext().project,'check'); }
   catch(error){structure={status:'REVIEW_REQUIRED',reason:error.message};}
  }
  const guidance=projectGuidance(project,portableContext());
  const host=distributionHostStatus(h,project);
  const state=todoEnabled()?flow.inspectWorkflow(h,project):undefined;
  print({...status(h),runtimeIntegrity:'VERIFIED',cli:{required:false},globalHomeRequired:false,
   readiness:await sessionReadiness(host,flow.publicWorkflow(state)),
   clientGuidance:guidance,clientChecks:clientChecks(portableContext(),guidance),
   clientSelection:clientSelection(portableContext()),
   ...(todoEnabled()?{todo:todoList(state,project,{checkScope:false}), distributionHost:host}:{}),
   structure,
   next:'.\\JHarness.cmd quickstart',...(boundary.mode==='SUPERVISOR_REQUIRED'?{supervisor:boundary}:{})});
 }
 else if(cmd==='doctor'){const observed=status(h);const located=resolveCodex();print({...observed,cli:{installed:!!located,version:observed.codexVersion??null,versionSource:'CACHED_AT_INSTALL_NOT_LIVE_EXECUTION',execution:located},environmentHome:home(),profileMismatch:home()!==h,projectHasAgents:fs.existsSync(path.join(project,'AGENTS.md')),projectHasOverride:fs.existsSync(path.join(project,'AGENTS.override.md')),notes:['Global instructions apply to new Codex sessions. Project guidance can override them.','No config.toml, authentication, MCP registration, service, or OS account changes are needed.','A linked file alone is not proof of model behavior.']});}
 else if(cmd==='environment'){
  const mode=argv.shift()||'inspect',client=option('client'),profile=option('profile','general');
  if(!['inspect','plan'].includes(mode)||argv.length||commandArgs.length)throw Error('ENVIRONMENT_READONLY_INSPECT_OR_PLAN_ONLY');
  const context=portableContext();
  const selected=client??(context?clientSelection(context).client:null)??'codex';
  const examined=inspectEnvironment({client:selected,profile});
  print(mode==='plan'?planEnvironment(examined):examined);
  if(mode==='inspect'&&examined.blocked.length)process.exitCode=3;
 }
 else if(cmd==='quickstart'&&portableContext()){
  const client=option('client');
  if(argv.length||commandArgs.length)throw Error('USAGE: quickstart [--client codex|claude|agy]');
  const context=portableContext();
  print(onboarding(project,context,clientSelection(context),client));
 }
 else if(cmd==='select'&&portableContext()){
  if(argv.length!==1||commandArgs.length)throw Error('USAGE: select codex|claude|agy');
  const context=portableContext();
  const selection=selectClient(context,argv[0]);
  print(selection.client+' 선택을 이 프로젝트에 저장했습니다.\n'+
   onboarding(project,context,selection));
 }
 else if(cmd==='connect'&&portableContext()){
  if(argv.length!==1||argv[0]!=='claude'||commandArgs.length)throw Error('USAGE: connect claude');
  print(connectClaude(project,portableContext()));
 }
 else if(cmd==='supervisor'){
  const required=flag('required');
  if(argv.shift()!=='status'||argv.length||commandArgs.length)throw Error('SUPERVISOR_STATUS_ONLY');
  const observed=executionBoundary(project,required);print(observed);
  if(observed.state==='BLOCKED')process.exitCode=1;
 }
 else if(cmd==='on'||cmd==='off')print(toggle(h,cmd.toUpperCase()));
 else if(cmd==='uninstall')print(uninstall(h));
 else if(['route','begin','resume'].includes(cmd)){
  const brief=cmd==='resume'&&briefMode();
  const advice=cmd==='resume'&&flag('advice');
  const receipt=cmd==='resume'&&flag('receipt');
  const short=cmd==='resume'&&flag('short');
  if(short&&!receipt)throw Error('SHORT_REQUIRES_ADVICE_RECEIPT');
  const diagnose=cmd==='resume'&&flag('diagnose');
  const readme=cmd==='resume'&&flag('readme');
  const inspect=cmd==='resume'&&flag('inspect');
  if(receipt&&!advice)throw Error('RECEIPT_REQUIRES_ADVICE');
  if(readme&&(brief!=='lean'||advice||argv.includes('--keep-current')||argv.includes('--find')))
   throw Error('README_REQUIRES_LEAN_TASK');
  if(advice&&(brief!=='lean'||inspect||['--keep-current','--reproduce-only','--find'].some(f=>argv.includes(f))))
   throw Error('ADVICE_REQUIRES_LEAN: resume --lean --advice "<승인 질문>"');
  if(inspect&&brief!=='lean')throw Error('INSPECT_REQUIRES_LEAN: resume --lean --inspect "<구현 요청>"');
  const noEcho=cmd==='resume'&&flag('no-echo');
  if(noEcho&&brief!=='lean')throw Error('NO_ECHO_REQUIRES_LEAN: resume --lean --no-echo "<요청>"');
  const find=brief?option('find'):undefined;
  if(find!==undefined&&!find.trim())throw Error('MAP_QUERY_REQUIRED');
  const badge=brief?projectBadge(version,projectGuidance(project,portableContext())):undefined;
  if(brief&&!badge)throw Error('PROJECT_AGENTS_GUIDANCE_REQUIRES_REVIEW');
  const target=option('target'),queuedTodo=cmd==='begin'?option('todo'):undefined;
  const turn=cmd==='resume'?requestKey():undefined;
  const reproduceOnly=cmd==='resume'&&flag('reproduce-only');
  if(diagnose&&(!reproduceOnly||brief!=='lean'||inspect||advice))
   throw Error('DIAGNOSE_REQUIRES_LEAN_REPRODUCTION');
  const keepCurrent=cmd==='resume'&&flag('keep-current');
  const reason=keepCurrent?option('reason'):undefined;
  // A single quoted request after the option terminator is data. Never
  // reinterpret its contents as flags, a decision or an executable.
  if(cmd==='resume'&&tail>=0){
   if(argv.length||commandArgs.length!==1||!commandArgs[0].trim()||commandArgs[0].trimStart().startsWith('--'))
    throw Error('ROUTING_EXPECTS_REQUEST_TEXT: resume --lean "<요청 한 개>"');
   argv.push(commandArgs.shift());
  }
  if(keepCurrent&&!reason?.trim())throw Error('RESUME_DECISION_REASON_REQUIRED');
  if(keepCurrent&&!argv.join(' ').trim())throw Error('RESUME_SAVED_GOAL_REQUIRED: resume "<저장된 원래 목표>" --keep-current --reason "<기존 목표를 유지할 근거>"');
  if(commandArgs.length||argv.some(value=>value.startsWith('--')))throw Error('ROUTING_EXPECTS_REQUEST_TEXT');
  // Only this resume may share its fresh Todo hashes with the code map.
  const resumeFiles=cmd==='resume'?new Map():undefined;
  const outcome=cmd==='route'?flow.route(h,project,argv.join(' '),{target}):
   await flow.begin(h,project,argv.join(' '),{target,queuedTodo,resume:cmd==='resume',resumeFiles,keepCurrent,reason,reproduceOnly,advice,
    metadataPreview:brief==='lean'&&!inspect&&!keepCurrent&&!advice});
  if(cmd!=='route'&&outcome.runId){
   const resumeCheck=outcome.todo?.resumeCheck;
   const warning=await sessionSearchWarning(resumeFiles,Boolean(resumeCheck));
   if(resumeCheck)resumeCheck.unchecked.push('CODE_MAP_CONTENT_WITH_UNCHANGED_METADATA');
   if(warning)outcome.warning=warning;
   const host=distributionHostStatus(h,project);
   if(cmd==='resume')resumeDistribution(h,project,outcome,host,turn);
   if(host.notice)outcome.hookNotice=host.notice;
   outcome.readiness=await sessionReadiness(host,outcome);
   if(outcome.todo)outcome.summary=workflowSummary(outcome,outcome.todo,host,undefined,{leanResume:brief==='lean'});
  }
  if(brief&&outcome.runId&&outcome.todo){
   const guidance=flow.loadPolicies(h,project);
   if(guidance.runId!==outcome.runId)throw Error('WORKFLOW_CHANGED_DURING_RESUME');
   let map;
   if(find!==undefined&&!outcome.resumeReview){
    const {findCode,isCurrentTest}=await import(pathToFileURL(path.join(portableContext().root,'lib/code-map.mjs')).href);
    const start=performance.now();
    map=findCode(project,find,2);
    scans.push({kind:'map',files:map.indexed,ms:Math.round(performance.now()-start)});
    map.recording=flow.recordCodeMap(project,map,map.hits.some(hit=>!hit.archived&&(hit.configuredTest||isCurrentTest(hit.path))),outcome.runId);
   }
   const previewScope=outcome.activeScope?.length===1?outcome.activeScope[0]:undefined;
   printSummary(brief,{badge,...briefWorkflow(outcome),map,risk:outcome.routing.risk,boundaries:outcome.routing.boundaries,
    submittedGoal:noEcho&&argv.length===1?argv[0]:undefined,advice,short,
    diagnose:diagnose&&permitsDiagnosis(outcome.goal)&&permitsDiagnosis(argv.join(' ')),
    receiptGoal:receipt&&argv.length===1?argv[0]:undefined,
    readme:readme?()=>taskReadme(project):undefined,
    adviceStatus:advice?(!outcome.resumeReview?'NOT_HELD':outcome.resumeReview.goal===argv.join(' ')?'HELD':'OTHER_HOLD'):undefined,
    inspect:inspect&&!keepCurrent&&!reproduceOnly&&find===undefined&&
     !blocksEditPreview(outcome.goal,previewScope)&&!blocksEditPreview(argv.join(' '),previewScope)?
     ()=>taskFiles(project,projectState(h,project),outcome):undefined,
    policies:guidance.policies,claim:guidance.claim});
  }else print(outcome);
  if(cmd!=='route'&&['TARGET_PROJECT_REQUIRED','USE_TARGET_PROJECT_RUNTIME'].includes(outcome.result))process.exitCode=3;
 }
 else if(cmd==='advance'){
  const brief=briefMode();
  const stage=argv.shift(),note=option('note');
  const start=stage==='plan'&&flag('start');
  const inspect=stage==='plan'&&flag('inspect');
  if(inspect&&(!start||brief!=='lean'))throw Error('INSPECT_REQUIRES_LEAN: advance plan --lean --start --inspect');
  const scope=stage==='plan'?repeatedOption('scope'):[],reason=stage==='plan'?option('reason'):undefined;
  const adoptRequest=stage==='plan'&&flag('adopt-request'),projectCheck=stage==='plan'&&flag('project-check');
  const replaceCheck=stage==='plan'?option('replace-check'):undefined;
  const contract=stage==='plan'?checkOptions():{};
  if(argv.length||stage!=='plan'&&commandArgs.length||projectCheck&&!commandArgs.length||
    stage==='plan'&&(!note?.trim()||tail>=0&&!commandArgs.length)||reason&&!scope.length)throw Error(workflowHelp.advance);
  const outcome=flow.advance(h,project,stage,note,{scope,reason,check:commandArgs,start,projectCheck,replaceCheck,adoptRequest,...contract});
  const current=outcome.todo?.active??outcome.todo?.next;
  const afterEdit=brief==='lean'&&start?afterEditCommand(outcome):undefined;
  const files=inspect&&afterEdit&&!adoptRequest&&!replaceCheck?
   taskFiles(project,projectState(h,project),outcome):undefined;
  if(brief)print({runId:outcome.runId,stage:outcome.stage,finished:outcome.finished,
   files,beforeEdit:files?inspectedEdit:undefined,afterEdit,
   ...(brief==='lean'&&outcome.initialReproduction&&outcome.stage==='implement'
    ?{initialReproduction:outcome.initialReproduction,nextCommand:reproduceCommand}:{}),
   current:brief==='lean'&&current?.title===outcome.goal?{...current,title:undefined}:current,
   checks:compactChecks(outcome.checks)},true);
  else print(outcome);
 }
 else if(cmd==='todo'){
  const action=argv.shift();
  const options={};
  if(action==='list')options.all=flag('all');
  else if(action==='log'){
   options.before=option('before');
   options.limit=option('limit');
   options.id=argv.shift();
  }else if(action==='add'){
   options.later=flag('later');
   options.reason=options.later?option('reason'):undefined;
   options.title=argv.shift();
  }else if(['plan','start','done','block','defer','reopen'].includes(action)){
   options.id=argv.shift();
   if(!/^T[1-9]\d*$/.test(options.id??''))throw Error(workflowHelp.todo);
   if(action==='plan'){
    options.adoptRequest=flag('adopt-request');
    options.projectCheck=flag('project-check');
    if((options.projectCheck||tail>=0)&&!commandArgs.length)throw Error(workflowHelp.todo);
    options.check=commandArgs;
    Object.assign(options,checkOptions());
    options.replaceCheck=option('replace-check');
    options.title=option('title');
    options.acceptance=option('accept');
    options.scope=repeatedOption('scope');
    if(argv.includes('--after')) options.after=repeatedOption('after');
   }else if(action==='done'){
    options.evidenceId=option('evidence');
    options.file=option('file');
   }
   if(['plan','block','defer','reopen'].includes(action))options.reason=option('reason');
  }else if(action!=='recover')throw Error(workflowHelp.todo);
  if(argv.length||action!=='plan'&&commandArgs.length)throw Error(workflowHelp.todo);
  print(flow.updateTodo(h,project,action,options),action==='log'||action==='list'&&!options.all);
 }
 else if(cmd==='distribution'){
  const action=argv.shift();
  if(commandArgs.length)throw Error(workflowHelp.distribution);
  if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
  if(action==='hook'){
   const definition=option('definition');
   if(argv.length||!definition)throw Error(workflowHelp.distribution);
   try { print(handleDistributionHook(h,project,await distributionInput(process.stdin,1024*1024),definition)); }
   catch { print({systemMessage:'J Harness 분배 점검이 현재 요청을 확인하지 못했습니다. 대상 작업과 훅 상태를 확인하세요.'}); }
  }else if(action==='activity'){
   const definition=option('definition');
   if(argv.length||!definition)throw Error(workflowHelp.distribution);
   print(linkDistributionActivity(h,project,await distributionInput(process.stdin),definition));
  }else if(action==='hooks'){
   const sub=argv.shift();
   if(argv.length)throw Error(workflowHelp.distribution);
   if(sub==='plan')print(distributionHookDefinition(project));
   else if(sub==='install')print(await installDistributionHooks(h,project));
   else if(sub==='inspect'){
    const inspection=await inspectDistributionHooks(h,project);
    print(inspection);
    if(inspection.inspectionSaved===false)process.exitCode=1;
   }
   else throw Error(workflowHelp.distribution);
  }else if(action==='status'){
   const turn=option('turn');
   if(turn!==undefined&&!/^[a-f0-9]{64}$/.test(turn))throw Error('INVALID_DISTRIBUTION_TURN');
   if(argv.length>1||argv[0]?.startsWith('--'))throw Error(workflowHelp.distribution);
   const todoId=argv.shift(),state=projectState(h,project);
   const item=state?.todo?.items.find(row=>row.id===todoId);
   if(todoId&&!item)throw Error('TODO_NOT_FOUND');
   const host=distributionHostStatus(h,project);
   const turnEvidence=item?distributionTurnEvidence(h,project,state,item,turn):undefined;
   if(turn)host.request=requestEvidence(h,project,turn,state,todoId,turnEvidence);
   host.currentRequest=host.request?.evidence??'TURN_KEY_REQUIRED';
   print(todoId?{...itemDistribution(state,item,{detail:true}),host,turnEvidence}:
    {...distributionOverview(state),host});
  }else if(['plan','bind','close'].includes(action)){
   const todoId=argv.shift();
   if(!/^T[1-9]\d*$/.test(todoId??''))throw Error(workflowHelp.distribution);
   const step=option('step','work'),revision=option('revision'),turn=option('turn'),file=option('file');
   if(argv.length||revision!==undefined&&!/^[1-9]\d*$/.test(revision)||
       action!=='plan'&&!revision||action==='bind'&&(!turn||file)||action==='close'&&turn)throw Error(workflowHelp.distribution);
   const input=action==='bind'?undefined:file?await readDistributionFile(project,file):await distributionInput(process.stdin);
   print(flow.updateDistribution(h,project,action,{todoId,step,revision,input,turn}));
  }else throw Error(workflowHelp.distribution);
 }
 else if(cmd==='verify'){
  const brief=briefMode(),purpose=option('purpose');
  const diagnose=flag('diagnose');
  const requireSupervisor=flag('require-supervisor');
  const finishTodo=option('finish');
  const startId=option('start');
  const startPlan=startId===undefined?undefined:{id:startId,note:option('note'),scope:repeatedOption('scope')};
  if(diagnose&&(brief!=='lean'||purpose!=='reproduce'||!startPlan||startPlan.scope.length!==1||finishTodo!==undefined))
   throw Error('DIAGNOSE_REQUIRES_LEAN_REPRODUCTION_START_WITH_ONE_SCOPE');
  const guide=finishTodo!==undefined?option('guide','README.md'):undefined;
  const turn=finishTodo!==undefined?requestKey():undefined;
  if(finishTodo!==undefined&&(!todoEnabled()||!/^T[1-9]\d*$/.test(finishTodo)))throw Error('FINISH_REQUIRES_CURRENT_TODO: --finish 뒤에는 current.id를 그대로 사용하세요. 예시 --finish T1');
  if(argv.length)throw Error('VERIFY_OPTIONS_REQUIRE_TEST_ARGV_AFTER_SEPARATOR');
  const result=await flow.verify(h,project,commandArgs,{requireSupervisor,purpose,finishTodo,startPlan});
  // Even a failed test could have altered the installed runtime.
  if(finishTodo||diagnose)portableContext().revalidate();
  if(finishTodo&&result.result==='PASS'){
   // Repeat the normal portable entry checks after the test process exits.
   // A successful test is retained even if a separate handoff gate refuses.
   const context=portableContext();
   const {runStructure,interruptedLayout}=await import(pathToFileURL(path.join(context.root,'lib/structure.mjs')).href);
   if(interruptedLayout(project))throw Error('LAYOUT_RECOVERY_REQUIRED');
   if(runStructure(project,'check').status!=='CONFORMING')throw Error('PROJECT_STRUCTURE_REQUIRES_REVIEW: run JHarness.cmd structure plan');
   const outcome=closeWorkflow(h,project,guide,finishTodo,result.id,turn);
   if(brief)printSummary(brief,{...briefWorkflow(outcome),verified:{todoId:finishTodo,id:result.id,result:result.result,
    exitCode:result.exitCode,environmentChanged:result.environmentChanged,outputCheck:result.outputCheck}});
   else print(outcome);
  }else if(brief){
   const {id,todoId,exitCode,outputCheck,error,postCheckError,sourceChanged,todoDrift,stdoutTail,stderrTail,
    environmentChanged,identityReview}=result;
   const excerpt=diagnose?diagnosticSource(project,projectState(h,project),result,startPlan.scope[0]):undefined;
   print({id,todoId,result:result.result,...(finishTodo?{finished:false}:{}),purpose:result.purpose,purposeSource:result.purposeSource,
    ...(brief==='lean'&&result.requestLimited?{requestLimited:true}:{}),
    ...(brief==='lean'&&result.purpose==='reproduce'&&result.result==='FAIL'&&
       Number.isInteger(exitCode)&&exitCode!==0&&!error&&!postCheckError&&!sourceChanged?{
      diagnosticSource:excerpt,
      diagnosis:excerpt?'diagnosticSource는 실패 당시 소스 전문입니다. 재조회 없이 문제의 연산과 처리 규칙을 결과에 연결하세요. 근거가 부족하면 원인 미확인. 수정·완료 금지.':
       '원인 설명을 요청받았다면 허용된 소스에서 문제의 연산과 실제 처리 규칙을 확인해 실패 결과와 연결하세요. 근거가 없으면 원인 미확인으로 표시하세요.'
    }:{}),
    exitCode,outputCheck,error,postCheckError,sourceChanged,todoDrift,
    ...(error==='NODE_TESTS_NOT_FOUND'?{notice:'실행한 테스트가 0건입니다. 재현·통과 근거가 없습니다. README의 원래 검사 명령과 등록된 계획을 확인하세요.'}:{}),
    environmentChanged,identityReview,checks:compactChecks(result.checks),
    stdoutTail:stdoutTail.slice(-600),stderrTail:stderrTail.slice(-600)},true);
  }else print(result);
  if(result.result!=='PASS')process.exitCode=1;
 }
 else if(cmd==='finish'){
  const brief=briefMode(),todoId=option('todo'),evidenceId=option('evidence');
  const guide=option('guide','README.md'),turn=requestKey();
  if(argv.length||commandArgs.length)throw Error(workflowHelp.finish);
  const outcome=closeWorkflow(h,project,guide,todoId,evidenceId,turn);
  if(brief)printSummary(brief,briefWorkflow(outcome));
  else print(outcome);
 }
 else if(cmd==='quality'){
  if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
  if(tail>=0||argv.length>1||argv.length&&!['record','pending','reconcile'].includes(argv[0]))throw Error(workflowHelp.quality);
  if(!argv.length) print(projectQuality(h,project));
  else if(argv[0]==='pending') print(projectQuality(h,project,{pending:true}));
  else {
   if(process.stdin.isTTY)throw Error('QUALITY_JSON_STDIN_REQUIRED');
   let input;
   try { input=await distributionInput(process.stdin,256*1024); }
   catch { throw Error('INVALID_MEASURED_USAGE'); }
   print(argv[0]==='reconcile'?reconcileUsage(h,project,input):recordUsage(h,project,input));
  }
 }
 else if(cmd==='progress'){
  const history=flag('history'),full=flag('full'),brief=briefMode(),turn=requestKey();
  if(argv.length||commandArgs.length||brief&&history)throw Error('USAGE: '+workflowHelp.progress);
  const state=flow.inspectWorkflow(h,project);
  const preview=todoEnabled()&&!full?quickProgressCheck(state,project):null;
  const reads=brief==='lean'&&!full&&!preview&&todoEnabled()?leanProgressReads(h,project,state):null;
  const readFile=reads?.read;
  // Verification can share file observations from the Todo pass.
  const observedFiles=!preview&&state?.verification&&!state.finished?new Map():undefined;
  const todo=todoEnabled()?todoList(state,project,{checkScope:!preview,observedFiles,readFile}):null;
  if(preview)todo.drift={count:null,paths:[],checked:false};
  const stale=preview?preview.staleReason??null:flow.progressVerificationStaleReason(project,state,todo,observedFiles,readFile);
  const readSummary=reads?.save();
  const records=brief?[]:events(h,project);
  const current=state?runEvents(h,project,state.runId,records):[];
  const recent=history?records:current.slice(-8).map(({kind,eventId,runId,utc,result,policyId,stage,action,item})=>
    ({kind,eventId,runId,utc,result,policyId,stage,action,todoId:item?.id,todoStatus:item?.status}));
  let policyEvidence=brief?undefined:flow.policyEvidence(h,project,state,current);
  if(!history && policyEvidence){
   policyEvidence={...policyEvidence,executedCount:policyEvidence.executed.length,executed:policyEvidence.executed.slice(-8)};
   if(state.policyEvidence) state.policyEvidence=policyEvidence;
  }
  const visible=flow.publicWorkflow(state,todo),host=todo?distributionHostStatus(h,project):undefined;
  if(turn&&host)host.request=requestEvidence(h,project,turn,state);
  const pending=visible?.checks.pending??[];
  const unresolved=pending.some(row=>row.status==='FAIL')?'FAIL'
   :todo?.stale?.length||pending.some(row=>row.status==='STALE')?'STALE'
   :pending.some(row=>row.status!=='INCOMPLETE'||state.verification)?'REQUIRED_CHECKS_PENDING':null;
  const lastResult=state?.verification?.result??'NOT_RUN';
  const partiallyChecked=Boolean(preview||readSummary?.reusedFiles);
  const currentVerificationResult=unresolved??(stale?'STALE'
   : partiallyChecked&&lastResult==='PASS'?'NOT_RECHECKED':lastResult);
  const summary=todo?workflowSummary(visible,todo,host,currentVerificationResult):undefined;
  const verificationCurrent=!partiallyChecked&&state?.verification?stale===null&&!todo?.stale?.length&&!pending.some(row=>row.status==='INCOMPLETE'):null;
  const progressCheck=preview??readSummary;
  const common={currentVerificationResult,verificationCurrent,...(progressCheck?{progressCheck}:{}),
    ...(stale?{staleVerificationReason:stale}:{})};
  if(brief) printSummary(brief,{runId:state?.runId??null,stage:state?.stage??null,finished:!!state?.finished,current:todo.active??todo.next,
    ...(brief==='lean'?{goal:state?.goal,resumeReview:state?.resumeReview}:{}),
    nextCommand:nextCommand(summary,todo,state),
    blocked:todo.blocked?.slice(0,3),drift:todo.drift,stale:todo.stale?.slice(0,3),...common,
    summary:{...summary,checks:compactChecks(summary.checks)}});
  else print({summary,state:visible,...(todo?{todo,distributionHost:host}:{}),...common,policyEvidence,events:recent},!history);
 }
 else if(cmd==='policy'){
  const action=argv.shift(),id=argv.shift();
  const full=action==='read'&&flag('full');
  if(argv.length||commandArgs.length||action==='list'&&id||action==='load'&&id&&!/^P\d{2}$/.test(id)){
   throw Error('USAGE: policy list | read <ID> [--full] | load [ID]');
  }
  if(action==='list')print(flow.listPolicies(h));
  else if(action==='read')print(flow.policy(h,project,id,{full}));
  else if(action==='load')print(flow.loadPolicies(h,project,id));
  else throw Error('USAGE: policy list | read <ID> [--full] | load [ID]');
 }
 else if(cmd==='learn'){
  const cause=option('cause'),fix=option('fix'),evidence=option('evidence');
  if(argv.length||tail>=0)throw Error('USAGE: '+workflowHelp.learn);
  print(flow.learn(h,project,cause,fix,evidence));
 }
 else if(cmd==='lessons'){const query=argv.join(' ').toLowerCase();print(flow.lessons(h,project,query));}
 else if(cmd==='skills'){
  const action=argv.shift();
  if(action==='list')print(hub.list(h,project));
  else if(action==='search')print(hub.search(h,project,argv.join(' ')));
  else if(action==='read')print(hub.readSkill(h,project,argv.shift()));
  else if(action==='inspect')print(hub.inspect(path.resolve(option('path'))));
  else if(action==='register')print(hub.register(h,path.resolve(option('path')),option('source'),option('review-sha256'),flag('approve')));
  else if(action==='record')print(hub.record(h,project,argv.shift(),option('result'),option('note')));
  else throw Error('SKILLS_list_search_read_inspect_register_record');
 }
 else if(cmd==='start'){
  requireLocalExecution(project,flag('require-supervisor'));
  const cli=resolveCodex();if(!cli)throw Error('CODEX_NOT_INSTALLED');const s=status(h);if(!['CONNECTED_FOR_NEW_SESSIONS','OFF_FOR_NEW_SESSIONS'].includes(s.effective))throw Error('CHECK_JH_DOCTOR_BEFORE_START');
  console.error('[J Harness] '+s.effective+' · new Codex session · no model/auth overrides');
  const child=spawn(cli.file,[...cli.prefix,...(argv.length?[argv.join(' ')]:[])],{cwd:project,env:{...process.env,CODEX_HOME:h},stdio:'inherit',windowsHide:false});child.on('error',e=>{console.error(e.message);process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
 }
 else if(cmd===undefined){if(!process.stdin.isTTY)print({product:'J Harness Core',version,...status(h),menu:['ON','OFF'],help:'jh on | jh off | jh status | jh doctor | jh start'});else{const rl=createInterface({input:process.stdin,output:process.stdout});print(status(h));try{const value=(await rl.question('J Harness: 1 ON / 2 OFF / Enter 종료: ')).trim();if(value==='1'||value==='2')print(toggle(h,value==='1'?'ON':'OFF'));}finally{rl.close();}}}
 else throw Error('Usage: jh [environment inspect|environment plan|on|off|status|doctor|start|begin|resume|advance|todo|distribution|verify|skills|policy|progress|finish|uninstall]');
}catch(error){console.error(JSON.stringify({product:'J Harness Core',result:'ERROR',reason:error.message,checkNotice:checkNotice(scans),storageNotice}));process.exitCode=1;}
finally{fileChecks.unsubscribe(onScan);workflowStorage.unsubscribe(onStorage);}
