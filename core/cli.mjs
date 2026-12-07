#!/usr/bin/env node
import path from 'node:path';import fs from 'node:fs';import process from 'node:process';import {spawn} from 'node:child_process';import {createInterface} from 'node:readline/promises';
import {home,version,portableContext} from './lib/io.mjs';import {install,status,toggle,uninstall} from './lib/install.mjs';import {resolveCodex} from './lib/codex.mjs';
import * as hub from './lib/skills.mjs';import * as flow from './lib/workflow.mjs';import {events,runEvents,projectState} from './lib/events.mjs';
import {inspectEnvironment,planEnvironment,quickStart} from './environment/doctor.mjs';
import {executionBoundary,requireLocalExecution} from './lib/execution-boundary.mjs';
import {clientChecks,connectClaude,projectBadge,projectGuidance} from './lib/client-guidance.mjs';
import {clientSelection,selectClient} from './lib/client-selection.mjs';
import {pathToFileURL} from 'node:url';
import {todoEnabled,todoList} from './lib/todo.mjs';
import {distributionInput,distributionOverview,itemDistribution,readDistributionFile} from './lib/distribution.mjs';
import {distributionHostStatus,distributionHookDefinition,distributionTurnEvidence,handleDistributionHook,installDistributionHooks} from './lib/distribution-host.mjs';
import {inspectDistributionHooks} from './lib/codex-distribution-inspect.mjs';
const argv=process.argv.slice(2),tail=argv.indexOf('--'),commandArgs=tail<0?[]:argv.splice(tail+1);if(tail>=0)argv.pop();
function option(name,fallback){const i=argv.indexOf('--'+name);if(i<0)return fallback;const value=argv[i+1];if(value===undefined||value.startsWith('--'))throw Error('OPTION_VALUE_REQUIRED_'+name);argv.splice(i,2);return value;}
function repeatedOption(name){
 const values=[];
 while(argv.includes('--'+name))values.push(option(name));
 return values;
}
function onboarding(project,context,selection,client){
 const guidance=projectGuidance(project,context);
 return quickStart({projectBinding:context.projectBinding,client,selection,guidance,checks:clientChecks(context,guidance)});
}
function flag(name){const i=argv.indexOf('--'+name);if(i<0)return false;argv.splice(i,1);return true;}
const print=value=>console.log(typeof value==='string'?value:JSON.stringify(value,null,2));
const workflowHelp={
 begin:'begin "<만들고 싶은 프로그램 또는 변경할 작업>"',
 resume:'resume "<진행 중인 프로젝트 작업>"',
 advance:'advance plan --note "<구현 계획과 테스트 기준>" [--scope <경로> ...] [--reason "<변경 이유>"]\nadvance implement\nadvance handoff',
 todo:'todo list | add "<할 일>" [--later --reason "<이유>"] | plan <ID> --accept "<완료 기준>" --scope <경로> [--scope <경로> ...] [--title "<이름>"] [--after <ID> ...] [--reason "<변경 이유>"] | start <ID> | done <ID> --evidence <검증 ID> | done <ID> --file <문서> | block <ID> --reason "<이유>" | defer <ID> --reason "<이유>" | reopen <ID> --reason "<이유>" | recover',
 distribution:'distribution status [<Todo ID>] | plan <ID> [--step <단계>] [--revision <번호>] [--turn <키>] [--file <JSON>] | bind <ID> [--step <단계>] --revision <번호> --turn <키> | close <ID> [--step <단계>] --revision <번호> [--file <JSON>] (파일 생략 시 stdin) | hooks plan|install|inspect',
 verify:"verify '--' <테스트 실행 파일> [인수 ...]",
 finish:'finish --guide <프로젝트 내의 사용 안내 파일>',
};
try{
 const h=home(option('codex-home')),project=path.resolve(option('project',process.cwd())),cmd=argv.shift();
 if(argv.length===1&&argv[0]==='--help'&&commandArgs.length===0&&Object.hasOwn(workflowHelp,cmd))print(workflowHelp[cmd]);
 else if(cmd==='install')print(install(h));
 else if(cmd==='status')print(status(h));
 else if(cmd==='badge'&&portableContext()){
  if(argv.length||commandArgs.length)throw Error('USAGE: badge');
  const badge=projectBadge(version,projectGuidance(project,portableContext()));
  if(!badge)throw Error('PROJECT_AGENTS_GUIDANCE_REQUIRES_REVIEW');
  print(badge);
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
  print({...status(h),runtimeIntegrity:'VERIFIED',cli:{required:false},globalHomeRequired:false,
   clientGuidance:guidance,clientChecks:clientChecks(portableContext(),guidance),
   clientSelection:clientSelection(portableContext()),
   ...(todoEnabled()?{todo:todoList(projectState(h,project),project,{checkScope:false}), distributionHost:await distributionHostStatus(h,project)}:{}),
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
  const target=option('target'),queuedTodo=cmd==='begin'?option('todo'):undefined;
  if(commandArgs.length||argv.some(value=>value.startsWith('--')))throw Error('ROUTING_EXPECTS_REQUEST_TEXT');
  const outcome=cmd==='route'?flow.route(h,project,argv.join(' '),{target}):
   flow.begin(h,project,argv.join(' '),{target,queuedTodo,resume:cmd==='resume'});
  print(outcome);
  if(cmd!=='route'&&['TARGET_PROJECT_REQUIRED','USE_TARGET_PROJECT_RUNTIME'].includes(outcome.result))process.exitCode=3;
 }
 else if(cmd==='advance'){
  const stage=argv.shift(),note=option('note');
  const scope=stage==='plan'?repeatedOption('scope'):[],reason=stage==='plan'?option('reason'):undefined;
  if(argv.length||commandArgs.length||(stage==='plan'&&!note?.trim())||(reason&&!scope.length))throw Error(workflowHelp.advance);
  print(flow.advance(h,project,stage,note,{scope,reason}));
 }
 else if(cmd==='todo'){
  const action=argv.shift();
  const options={};
  if(action==='add'){
   options.later=flag('later');
   options.reason=options.later?option('reason'):undefined;
   options.title=argv.shift();
  }else if(['plan','start','done','block','defer','reopen'].includes(action)){
   options.id=argv.shift();
   if(!/^T[1-9]\d*$/.test(options.id??''))throw Error(workflowHelp.todo);
   if(action==='plan'){
    options.title=option('title');
    options.acceptance=option('accept');
    options.scope=repeatedOption('scope');
    if(argv.includes('--after')) options.after=repeatedOption('after');
   }else if(action==='done'){
    options.evidenceId=option('evidence');
    options.file=option('file');
   }
   if(['plan','block','defer','reopen'].includes(action))options.reason=option('reason');
  }else if(!['list','recover'].includes(action))throw Error(workflowHelp.todo);
  if(argv.length||commandArgs.length)throw Error(workflowHelp.todo);
  print(flow.updateTodo(h,project,action,options));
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
  }else if(action==='hooks'){
   const sub=argv.shift();
   if(argv.length)throw Error(workflowHelp.distribution);
   if(sub==='plan')print(distributionHookDefinition(project));
   else if(sub==='install')print(await installDistributionHooks(h,project));
   else if(sub==='inspect')print(await inspectDistributionHooks(h,project));
   else throw Error(workflowHelp.distribution);
  }else if(action==='status'&&argv.length<=1){
   const todoId=argv.shift(),state=projectState(h,project);
   const item=state?.todo?.items.find(row=>row.id===todoId);
   if(todoId&&!item)throw Error('TODO_NOT_FOUND');
   const host=await distributionHostStatus(h,project);
   print(todoId?{...itemDistribution(state,item,{detail:true}),host,turnEvidence:distributionTurnEvidence(h,project,state,item)}:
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
  const requireSupervisor=flag('require-supervisor');
  if(argv.length)throw Error('VERIFY_OPTIONS_REQUIRE_TEST_ARGV_AFTER_SEPARATOR');
  const result=await flow.verify(h,project,commandArgs,{requireSupervisor});print(result);
  if(result.result!=='PASS')process.exitCode=1;
 }
 else if(cmd==='finish'){
  const guide=option('guide','README.md');
  if(argv.length||commandArgs.length)throw Error(workflowHelp.finish);
  print(flow.finish(h,project,guide));
 }
 else if(cmd==='progress'){
  const history=flag('history');
  if(argv.length||commandArgs.length)throw Error('USAGE: progress [--history]');
  const state=projectState(h,project);
  const todo=todoEnabled()?todoList(state,project):null;
  const stale=flow.progressVerificationStaleReason(project,state,todo);
  const records=events(h,project);
  const current=state?runEvents(h,project,state.runId,records):[];
  const recent=history?records:current.slice(-8).map(({kind,eventId,runId,utc,result,policyId,stage,action,item})=>
    ({kind,eventId,runId,utc,result,policyId,stage,action,todoId:item?.id,todoStatus:item?.status}));
  let policyEvidence=flow.policyEvidence(h,project,state,current);
  if(!history && policyEvidence){
   policyEvidence={...policyEvidence,executedCount:policyEvidence.executed.length,executed:policyEvidence.executed.slice(-8)};
   if(state.policyEvidence) state.policyEvidence=policyEvidence;
  }
  print({state:flow.publicWorkflow(state),...(todo?{todo}:{}),verificationCurrent:state?.verification?stale===null:null,
    currentVerificationResult:stale?'STALE':state?.verification?.result??'NOT_RUN',
    ...(stale?{staleVerificationReason:stale}:{}),policyEvidence,
    ...(todo?{distributionHost:await distributionHostStatus(h,project)}:{}), events:recent});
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
 else if(cmd==='learn')print(flow.learn(h,project,option('cause'),option('fix')));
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
}catch(error){console.error(JSON.stringify({product:'J Harness Core',result:'ERROR',reason:error.message}));process.exitCode=1;}
