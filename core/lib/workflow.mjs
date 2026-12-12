import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {portableContext,rootFor,readJson,atomic,hash,fileHash,safeText,projectSlot,noLinks} from './io.mjs';
import {requireOn} from './install.mjs';
import {event,events,runEvents,projectState,commitWorkflow} from './events.mjs';
import {routeTask} from './harness-engine.mjs';
import {policyCatalog,selectedPolicies} from './policy-routing.mjs';
import {isHarnessManagementRequest,routingScope} from './routing-target.mjs';
import {requireLocalExecution,verificationEnvironment} from './execution-boundary.mjs';
import {runVerification} from './verification-process.mjs';
import {redactSecrets} from './secrets.mjs';
import {verificationCommandHash,findVerifiedLessonPair,saveLesson,readProjectLessons,withLessonEvidence} from './lesson-evidence.mjs';
import {fingerprint,todoSnapshot} from './project-fingerprint.mjs';
import {changeDistribution,itemDistribution} from './distribution.mjs';
import {withWorkflowLock,recoverWorkflowLock} from './workflow-lock.mjs';
import {applyTodoChange,initializeTodos,planFirstTodo,recordTodoCheck,requireTodoCompletion,startTodo,todoEnabled,
 todoList,todoVerificationContext,todoVerificationDrift,completedVerificationItem,todoCompletionStale,explicitScopeHash,scopeHash} from './todo.mjs';

export const stages=['analysis','plan','implement','verify','handoff'];
export {fingerprint} from './project-fingerprint.mjs';
function verificationRuntimeChanged(verification){
 const portable=portableContext();
 return portable&&verification.runtimeManifestSha256!==portable.manifestSha256;
}
export function staleVerificationReason(project,verification,observedFiles){
 if(verificationRuntimeChanged(verification))return 'RUNTIME_CHANGED_PREVIOUS_PASS_INVALID';
 return fingerprint(project,observedFiles).sha256===verification.sourceAfter?null:'CODE_CHANGED_PREVIOUS_PASS_INVALID';
}
export function progressVerificationStaleReason(project,state,todo,observedFiles){
 const verification=state?.verification;
 if(!verification)return null;
 if(todo?.activeEvidenceStale && !verificationRuntimeChanged(verification))return 'TODO_VERIFICATION_STALE';
 const completed=completedVerificationItem(state);
 if(!completed||!todo)return staleVerificationReason(project,verification,observedFiles);
 if(verificationRuntimeChanged(verification))return 'RUNTIME_CHANGED_PREVIOUS_PASS_INVALID';
 const stale=state.finished?todoCompletionStale(completed,todoSnapshot(project,observedFiles),
  completed.evidence.explicitScopeSha256?explicitScopeHash(project,observedFiles):undefined)
  :todo.stale.some(item=>item.id===completed.id);
 return stale?'CODE_CHANGED_PREVIOUS_PASS_INVALID':null;
}
function projectMode(project){
 if(portableContext()){
  const modes=[];
  for(const name of ['harness-state.json','harness-project.json']){
   const file=path.join(project,'.ai',name);noLinks(file);if(!fs.existsSync(file))continue;
   const document=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
   for(const owner of name==='harness-project.json'?[document,document.binding]:[document]){
    if(!owner||!Object.hasOwn(owner,'project_mode'))continue;
    const mode=owner.project_mode;
    if(!['GREENFIELD','MAINTENANCE','HOTFIX','MIGRATION'].includes(mode))throw Error('INVALID_CANONICAL_PROJECT_MODE');
    modes.push(mode);
   }
  }
  if(new Set(modes).size>1)throw Error('CONFLICTING_CANONICAL_PROJECT_MODE');
  if(modes.length)return modes[0];
 }
 return fs.existsSync(path.join(project,'package.json'))||fs.existsSync(path.join(project,'src'))?'MAINTENANCE':'GREENFIELD';
}
export function route(h,project,goal,{target}={}){
 requireOn(h);safeText(goal);
 const portable=portableContext();
 const scope=portable?routingScope(project,goal,target):{status:'RESOLVED',project,selectedBy:'PROJECT_ROOT'};
 if(!portable&&target!==undefined)throw Error('TARGET_SELECTION_REQUIRES_PORTABLE');
 if(scope.status==='TARGET_REQUIRED')return {mode:null,policyIds:[],scope};
 const detectedMode=projectMode(scope.project);
 const boundHere=portable?.projectBinding==='BOUND_VERIFIED'&&portable.project===scope.project;
 const installed=boundHere?portable.distributionVersion??portable.version:
  portable&&scope.project!==project&&isHarnessManagementRequest(goal)?portable.installedVersionFor(scope.project):null;
 const decision=routeTask(goal,{has_product:detectedMode!=='GREENFIELD',project_mode:detectedMode,
  ...(installed?{installed_version:installed,target_version:portable.distributionVersion??portable.version}:{})});
 const mode=decision.project_mode;
 const complex=Number(decision.risk.slice(1))>=3;
 const steps=complex?[
  '목표, 변경 범위, 영향받는 데이터와 권한을 확인하고 수용 기준을 적습니다.',
  '변경 전 상태를 기록하고 설계, 구현, 검증으로 나눕니다.',
  '첫 기능을 작게 구현하고 실패와 복구 흐름을 시험합니다.',
  '테스트 근거와 변경 내용을 별도로 검토하고 결과를 인계합니다.',
 ]:[
  '바꿀 파일과 기대 결과를 확인합니다.',
  '변경을 작게 적용하고 관련 테스트를 실행합니다.',
  '사용 방법과 확인 결과를 알려줍니다.',
 ];
 return {mode,intent:decision.intent,risk:decision.risk,complexity:complex?'COMPLEX':'STANDARD',scope,
  policyIds:selectedPolicies(goal,decision.jit_files),
  recommendedModelTier:decision.tier,modelSelection:'ADVISORY_ONLY',
  delegation:complex?{recommendation:'REVIEW_TASKS_FOR_DELEGATION',roles:['Explorer','Builder','Reviewer'],execution:'NOT_DISPATCHED'}
   :{recommendation:'HANDLE_DIRECTLY',roles:[],execution:'NOT_DISPATCHED'},
  recommendedPlan:steps};
}

export function publicWorkflow(state) {
 if (!state) return state;
 const {pendingEvents, todo, ...visible} = state;
 return visible;
}

export function begin(h,project,goal,{target,queuedTodo,resume=false,resumeFiles}={}){
 if(resume&&!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 const routing=route(h,project,goal,{target});
 if(routing.scope.status==='TARGET_REQUIRED')return {result:'TARGET_PROJECT_REQUIRED',scope:routing.scope};
 if(routing.scope.project!==project)return {result:'USE_TARGET_PROJECT_RUNTIME',scope:routing.scope,
  next:'대상 앱 폴더에서 JHarness.cmd '+(resume?'resume':'begin')+'을 실행하세요.'};
 return withWorkflowLock(h,project,()=>{
  const prior=projectState(h,project);
  if(prior&&!prior.finished){
   if(!resume)throw Error('ACTIVE_WORKFLOW_EXISTS_USE_PROGRESS_OR_FINISH');
   if(!prior.todo){
    const item=initializeTodos(prior);
    commitWorkflow(h,project,prior,[['todo_updated',{action:'resume_existing',item}]]);
   }
   return {...publicWorkflow(prior),todo:todoList(prior,project,{observedFiles:resumeFiles}),resumed:true,next:'policy load'};
  }
  if(queuedTodo&&!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
  const state={schema:1,runId:crypto.randomUUID(),project:fs.realpathSync(project),goal,stage:'analysis',mode:routing.mode,
   routing,assumptions:['기존 스택을 보존하고 새 앱은 로컬에서 작게 시작합니다.',
    '외부 설치, 인증정보, 삭제, 비용, 배포는 필요한 승인을 받습니다.'],
   acceptance:['요청 기능이 동작한다','실제 테스트와 오류 수정 결과를 기록한다','초보자용 실행/사용 안내가 있다'],
   plan:[],finished:false,verification:null,modelApplication:'AGENT_EXECUTED_WORKFLOW_NOT_INDEPENDENT_MODEL_OBSERVATION'};
  const entries=[['workflow_begin',{goal,mode:routing.mode,risk:routing.risk,selectedPolicies:routing.policyIds}]];
  if(todoEnabled()){
   const item=initializeTodos(state,prior,queuedTodo);
   entries.push(['todo_updated',{action:queuedTodo?'resume_deferred':'create',item}]);
  }
  commitWorkflow(h,project,state,entries);
  return {...publicWorkflow(state),...(state.todo?{todo:todoList(state,project)}:{}),recommendedPlan:routing.recommendedPlan,next:'policy load'};
 });
}

function requireHandoffEvidence(project,state){
 // Per-Todo evidence has its own pinned scope and is checked below with all completed items.
 const final=state.finalVerification;
 if(state.verification?.result==='PASS'&&portableContext()&&state.verification.id!==final?.id&&!completedVerificationItem(state)){
  const stale=staleVerificationReason(project,state.verification);
  if(stale)throw Error(stale);
 }
 const tracked=todoEnabled();
 if(tracked)requireTodoCompletion(project,state);
 if((!tracked||state.verification)&&state.verification?.result!=='PASS')
  throw Error('REAL_VERIFICATION_REQUIRED_BEFORE_HANDOFF');
 if(final){
  if(final.result!=='PASS')throw Error('FINAL_VERIFICATION_REQUIRED_BEFORE_HANDOFF');
  const stale=staleVerificationReason(project,final);
  if(stale)throw Error(stale);
 }
}

export function advance(h,project,stage,note,{scope=[],reason}={}){
 requireOn(h);
 return withWorkflowLock(h,project,()=>{
  const state=projectState(h,project);
  if(!state||state.finished)throw Error('ACTIVE_WORKFLOW_REQUIRED');
  const current=stages.indexOf(state.stage),next=stages.indexOf(stage);
  const recovering=state.stage==='verify'&&stage==='implement'&&state.verification?.result==='FAIL';
  const starting=todoEnabled()&&stage==='implement'&&['plan','implement','verify','handoff'].includes(state.stage);
  if(next<0||next>current+1||(next<current&&!recovering&&!starting))throw Error('SEQUENTIAL_WORKFLOW_STAGE_REQUIRED');
  const changes=[];
  if(stage==='plan'){
   safeText(note??'');
   if(todoEnabled()&&!state.todo)changes.push(['todo_updated',{action:'import_plan',item:initializeTodos(state)}]);
   if(scope.length){
    if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
    const item=planFirstTodo(state,project,note,scope,reason);
    changes.push(['todo_updated',{action:'plan',item}]);
   }
   state.plan=[note];
  }else if(note?.trim())safeText(note);
  if(starting){
   const item=startTodo(state,project);
   changes.push(['todo_updated',{action:'start',item}]);
  }
  if(stage==='handoff'){
   requireLocalExecution(project);
   requireHandoffEvidence(project,state);
  }
  state.stage=stage;
  changes.push(['stage',{stage,note:note??null}]);
  commitWorkflow(h,project,state,changes);
  return {...publicWorkflow(state),...(state.todo?{todo:todoList(state,project,{checkScope:false})}:{})};
 });
}

export function updateDistribution(h,project,action,options){
 requireOn(h);
 if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 return withWorkflowLock(h,project,()=>{
  const state=projectState(h,project);
  const {item,plan,changed}=changeDistribution(state,action,options);
  const distribution=itemDistribution(state,item,{detail:true});
  if(changed)commitWorkflow(h,project,state,[['distribution_updated',{action,todoId:item.id,step:plan.step,
   revision:plan.revision,status:distribution.status}]]);
  return {runId:state.runId,todoId:item.id,step:plan.step,revision:plan.revision,distribution};
 });
}

export function updateTodo(h,project,action,options={}){
 requireOn(h);
 if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 if(action==='list')return todoList(projectState(h,project),project,{includeItems:true});
 if(action==='recover')return recoverWorkflowLock(h,project);
 return withWorkflowLock(h,project,()=>{
  const state=projectState(h,project);
  if(!state)throw Error('ACTIVE_WORKFLOW_REQUIRED');
  if(!state.todo){
   if(state.finished)throw Error('BEGIN_WORKFLOW_TO_TRACK_TODOS');
   initializeTodos(state);
  }
  const item=applyTodoChange(state,project,action,options,staleVerificationReason);
  const change={action,item,...(options.reason?{reason:options.reason.trim()}:{})};
  commitWorkflow(h,project,state,[['todo_updated',change]]);
  return {runId:state.runId,item,stage:state.stage,distribution:itemDistribution(state,item),todo:todoList(state,project,{checkScope:false})};
 });
}
// Each side of the test process owns a fresh set of observations. No file hashes
// collected before executing the command can stand in for the post-test read.
function verificationPass(state,project,priorTask){
 if(!todoEnabled())return {task:null,source:fingerprint(project)};
 const observedFiles=new Map();
 const task=priorTask
  ? {item:priorTask.item,snapshot:recordTodoCheck(project,state.todo,priorTask.item,observedFiles)}
  : todoVerificationContext(state,project,observedFiles);
 return {task,source:fingerprint(project,observedFiles)};
}
export async function verify(h,project,argv,{requireSupervisor=false}={}){
 requireOn(h);
 const boundary=requireLocalExecution(project,requireSupervisor);
 const state=projectState(h,project);
 if(!state||state.finished||stages.indexOf(state.stage)<2)throw Error('PLAN_AND_IMPLEMENT_STAGE_REQUIRED');
 if(!argv.length||argv.some(a=>typeof a!=='string'))throw Error('EXECUTABLE_ARGV_REQUIRED');
 safeText(argv.join(' '));
 const [executable,...args]=argv;
 if(/^(?:rm|del|rmdir|curl|wget|powershell|cmd|npx)(?:\.exe)?$/i.test(path.basename(executable)))throw Error('VERIFIER_EXPECTS_TEST_COMMAND_NOT_ADMIN_OR_DOWNLOAD_SHELL');
 const {task,source:before}=verificationPass(state,project);
 const stateHash=hash(JSON.stringify(state));
 const id=crypto.randomUUID(),startedUtc=new Date().toISOString(),clock=performance.now();
 const logs=path.join(projectSlot(h,project),'logs');
 const env=verificationEnvironment();
 const commandSha256=verificationCommandHash({runId:state.runId,project,executable,args,env,sourceScope:before});
 const result=await runVerification(executable,args,{project,env,logs});
 const {task:checked,source:after}=verificationPass(state,project,task);
 const checkedSnapshot=checked?.snapshot;
 const driftPaths=task?todoVerificationDrift(state,task.item,checkedSnapshot):[];
 const stdout=redactSecrets((result.stdout??Buffer.alloc(0)).toString('utf8'));
 const stderr=redactSecrets((result.stderr??Buffer.alloc(0)).toString('utf8'));
 atomic(path.join(logs,id+'.stdout.txt'),stdout);
 atomic(path.join(logs,id+'.stderr.txt'),stderr);
 const sourceChanged=before.sha256!==after.sha256||Boolean(task&&task.snapshot.sha256!==checkedSnapshot.sha256);
 const record={id,runId:state.runId,commandSha256,result:result.status===0&&!result.error&&!sourceChanged?'PASS':'FAIL',
  executable,argumentCount:args.length,executableSha256:fs.existsSync(executable)?fileHash(executable):null,
  exitCode:result.status,error:result.error?.code??null,captureMode:result.captureMode??'PIPE',startedUtc,endedUtc:new Date().toISOString(),
  elapsedMs:performance.now()-clock,sourceBefore:before.sha256,sourceAfter:after.sha256,sourceChanged,
  sourceScope:before,stdoutSha256:hash(stdout),stderrSha256:hash(stderr),logDirectory:logs,
  evidenceScope:'LOCAL_ACTUAL_COMMAND_NOT_OS_TAMPER_PROOF',executionBoundary:boundary.mode,
  runtimeManifestSha256:portableContext()?.manifestSha256??null,
  ...(task?{todoId:task.item?.id??null,todoSnapshotSha256:checkedSnapshot.sha256,
   ...(task.item?{todoScopeSha256:scopeHash(task.item,checkedSnapshot)}:{}),
   ...(driftPaths.length?{todoDrift:driftPaths.slice(0,8)}:{})}:{}),
  tokenUsage:{actual:null,estimate:null,reason:'This local command has no provider token telemetry.'}};
 withWorkflowLock(h,project,()=>{
  if(hash(JSON.stringify(projectState(h,project)))!==stateHash)throw Error('WORKFLOW_CHANGED_DURING_VERIFICATION');
  state.stage='verify';state.verification=record;
  if(task&&!task.item){
   state.finalVerification={id:record.id,result:record.result,exitCode:record.exitCode,
    sourceAfter:record.sourceAfter,runtimeManifestSha256:record.runtimeManifestSha256};
  }
  const entries=[['verification',record]];
  if(Number.isInteger(result.status)){
   entries.push(['policy_executed',{policyId:'P06',operation:'verify',evidenceId:id,result:record.result,exitCode:record.exitCode}]);
  }
  commitWorkflow(h,project,state,entries);
 });
 // Preserve immediate argv feedback for existing callers. Durable evidence omits raw arguments.
 return {...record,arguments:args.map(redactSecrets),stdoutTail:stdout.slice(-2000),stderrTail:stderr.slice(-2000)};
}
export function policy(h,project,id,{full=false}={}){requireOn(h);if(!/^P\d{2}$/.test(id))throw Error('POLICY_ID_REQUIRED');const root=path.join(rootFor(h),'runtime'),name=fs.readdirSync(path.join(root,'policies')).find(n=>n.startsWith(id.slice(1)+'_'));if(!name)throw Error('POLICY_NOT_FOUND');const file=path.join(root,'policies',name),notes=readJson(path.join(root,'core/knowledge/policy-notes.json'));const content=full?fs.readFileSync(file,'utf8'):notes[id];if(!content)throw Error('NO_CURATED_NOTE_USE_EXPLICIT_FULL_SOURCE');return{id,queryOnly:true,source:file,sourceSha256:fileHash(file),kind:full?'ORIGINAL_V7_SOURCE':'CURATED_GUIDANCE_WITH_ORIGINAL_REFERENCE',content,tokenEstimate:{kind:'ESTIMATE_NOT_PROVIDER_USAGE',formula:'UTF-8 bytes / 4 (rough; Korean/code varies)',value:Math.ceil(Buffer.byteLength(content)/4)}};}

export function listPolicies(h){
 requireOn(h);
 return policyCatalog;
}

export function loadPolicies(h,project,id){
 requireOn(h);
 const state=projectState(h,project);
 if(!state||state.finished)throw Error('ACTIVE_WORKFLOW_REQUIRED');
 const selected=state.routing?.policyIds??[];
 if(id&&!selected.includes(id))throw Error('POLICY_NOT_SELECTED_FOR_WORKFLOW: '+id);
 const rows=(id?[id]:selected).map(key=>policy(h,project,key));
 const prior=runEvents(h,project,state.runId);
 for(const row of rows){
  const contentSha256=hash(row.content);
  if(!prior.some(entry=>entry.kind==='policy_loaded'&&entry.policyId===row.id&&entry.contentSha256===contentSha256)){
   event(h,project,'policy_loaded',{runId:state.runId,policyId:row.id,sourceSha256:row.sourceSha256,contentSha256});
  }
 }
 return {runId:state.runId,policies:rows.map(({id,content})=>({id,content})),claim:'GUIDANCE_RETURNED_NOT_MODEL_COMPLIANCE'};
}

export function recordCodeMap(project,result,testMatch=false){
 const state=projectState(undefined,project);
 if(!state||state.finished)return;
 const data={runId:state.runId,operation:'map find',result:result.status,hitCount:result.hits.length};
 event(undefined,project,'policy_executed',{...data,policyId:'P01'});
 if(result.hits.some(hit=>hit.test)){
  event(undefined,project,'policy_executed',{...data,policyId:'P26',result:'RELATED_TEST_LOCATION_RETURNED'});
 }else if(testMatch){
  event(undefined,project,'policy_executed',{...data,policyId:'P26',result:'TEST_LOCATION_RETURNED'});
 }
}

export function policyEvidence(h,project,state,records){
 if(!state)return null;
 const history=records??runEvents(h,project,state.runId);
 return {
  selected:history.find(row=>row.kind==='workflow_begin')?.selectedPolicies??state.routing?.policyIds??[],
  loaded:history.filter(row=>row.kind==='policy_loaded'),
  executed:history.filter(row=>row.kind==='policy_executed'),
  claim:'LOCAL_RUNTIME_EVIDENCE_NOT_MODEL_COMPLIANCE',
 };
}
export function finish(h,project,guide){
 requireOn(h);requireLocalExecution(project);
 return withWorkflowLock(h,project,()=>{
  const state=projectState(h,project);
  if(!state||state.finished||state.stage!=='handoff'||!state.plan.length||(!todoEnabled()&&state.verification?.result!=='PASS'))
   throw Error('PLANNED_VERIFIED_HANDOFF_REQUIRED');
  if(todoEnabled())requireHandoffEvidence(project,state);
  else{
   const stale=staleVerificationReason(project,state.verification);
   if(stale)throw Error(stale);
  }
  if(!guide||path.isAbsolute(guide)||guide.split(/[\\/]/).includes('..'))throw Error('PROJECT_RELATIVE_GUIDE_REQUIRED');
  const file=path.join(project,guide);noLinks(file);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()||fs.statSync(file).size<80)throw Error('USABLE_GUIDE_REQUIRED');
  state.finished=true;state.guide=guide;state.result='COMPLETE_LOCAL_VERIFIED';
  state.releaseReadiness='INDEPENDENT_REVIEW_NOT_ATTESTED';
  state.notRun=['REAL_CODEX_MODEL_TEST','BROWSER_INTERACTION_UNLESS_SEPARATELY_RECORDED','DEPLOYMENT'];
  state.policyEvidence=policyEvidence(h,project,state);
  commitWorkflow(h,project,state,[['handoff',{guide,sha256:fileHash(file),result:state.result}]]);
  const history=runEvents(h,project,state.runId);
  return {...publicWorkflow(state),...(state.todo?{todo:todoList(state,project)}:{}),
   appliedPolicies:[...new Set(state.policyEvidence.executed.map(row=>row.policyId))].map(id=>({id,kind:'policy_executed'})),
   skills:history.filter(e=>e.kind==='skill_result')};
 });
}
export function learn(h,project,cause,fix){
 requireOn(h);safeText(cause);safeText(fix);
 const state=projectState(h,project);
 const verification=state?.verification;
 if(verification?.result!=='PASS')throw Error('FAILED_REPRO_AND_SUCCESSFUL_RECHECK_REQUIRED');
 if(staleVerificationReason(project,verification))throw Error('STALE_VERIFICATION');
 const pair=findVerifiedLessonPair(runEvents(h,project,state.runId),verification);
 if(!pair)throw Error('FAILED_REPRO_AND_SUCCESSFUL_RECHECK_REQUIRED: SAME_COMMAND_AND_SCOPE');
 const row=saveLesson(projectSlot(h,project),{
  runId:state.runId,cause,fix,verificationId:verification.id,sourceHash:verification.sourceAfter,
  scope:'VERIFIED_LOCAL_CASE_NOT_UNIVERSAL_RULE',utc:new Date().toISOString(),
  evidence:{schema:1,...pair},
 });
 event(h,project,'policy_executed',{runId:state.runId,policyId:'P08',operation:'learn',
  evidenceId:verification.id,failedVerificationId:pair.failedVerificationId,result:'MATCHED_VERIFICATION'});
 event(h,project,'policy_executed',{runId:state.runId,policyId:'P13',operation:'learn',
  evidenceId:row.id,result:'LOCAL_LESSON_SAVED'});
 return {...row,evidenceStatus:'MATCHED_VERIFICATION'};
}

export function lessons(h,project,query=''){
 const rows=[
  ...(!portableContext()?readJson(path.join(rootFor(h),'lessons.json'),[]):[]),
  ...readProjectLessons(projectSlot(h,project)),
 ];
 return withLessonEvidence(rows,()=>events(h,project))
  .filter(row=>JSON.stringify(row).toLowerCase().includes(query.toLowerCase()));
}
