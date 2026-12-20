import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {portableContext,rootFor,readJson,atomic,hash,fileHash,safeText,projectSlot,noLinks} from './io.mjs';
import {requireOn} from './install.mjs';
import {event,events,runEvents,projectState,commitWorkflow,recordPolicyBatch} from './events.mjs';
import {currentTodoList,todoLog} from './todo-history.mjs';
import {routeTask} from './harness-engine.mjs';
import {policyCatalog,selectedPolicies} from './policy-routing.mjs';
import {isHarnessManagementRequest,routingScope} from './routing-target.mjs';
import {requireLocalExecution,verificationEnvironment} from './execution-boundary.mjs';
import {emptyNodeTestRun,resolveNodeCheck,runVerification} from './verification-process.mjs';
import {redactSecrets} from './secrets.mjs';
import {verificationCommandHash,findVerifiedLessonPair,saveLesson,readProjectLessons,withLessonEvidence} from './lesson-evidence.mjs';
import {fingerprint,todoSnapshot} from './project-fingerprint.mjs';
import {changeDistribution,itemDistribution} from './distribution.mjs';
import {checkReport,planCheck,recordCheck,requireChecks,staleProjectCheck,verificationContract} from './required-checks.mjs';
import {checkOutput} from './check-contract.mjs';
import {withWorkflowLock,recoverWorkflowLock} from './workflow-lock.mjs';
import {takeNativeReviewProof} from './verified-codex-tui.mjs';
import {takeOrcaReviewProof} from './orca-native-development.mjs';
import {takeOrchestrationProof} from './orchestration-run.mjs';
import {applyTodoChange,initializeTodos,planFirstTodo,recordTodoCheck,requireTodoCompletion,resumeTodoList,startTodo,todoEnabled,
 todoList,todoVerificationContext,todoVerificationDrift,completedVerificationItem,todoCompletionStale,explicitScopeHash,scopeHash} from './todo.mjs';

export const stages=['analysis','plan','implement','verify','handoff'];
export {fingerprint} from './project-fingerprint.mjs';
function verificationRuntimeChanged(verification){
 const portable=portableContext();
 return portable&&verification.runtimeManifestSha256!==portable.manifestSha256;
}
export function staleVerificationReason(project,verification,observedFiles,readFile){
 if(verificationRuntimeChanged(verification))return 'RUNTIME_CHANGED_PREVIOUS_PASS_INVALID';
 return fingerprint(project,observedFiles,readFile).sha256===verification.sourceAfter?null:'CODE_CHANGED_PREVIOUS_PASS_INVALID';
}
export function progressVerificationStaleReason(project,state,todo,observedFiles,readFile){
 const verification=state?.verification;
 if(!verification)return null;
 if(verification.postCheckError)return verification.postCheckError;
 if(staleProjectCheck(state))return 'FINAL_VERIFICATION_STALE';
 if(todo?.activeEvidenceStale && !verificationRuntimeChanged(verification))return 'TODO_VERIFICATION_STALE';
 const completed=completedVerificationItem(state);
 if(!completed||!todo)return staleVerificationReason(project,verification,observedFiles,readFile);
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
 return {mode,intent:decision.intent,risk:decision.risk,boundaries:decision.boundaries,complexity:complex?'COMPLEX':'STANDARD',scope,
  policyIds:selectedPolicies(goal,decision.jit_files),
  recommendedModelTier:decision.tier,modelSelection:'ADVISORY_ONLY',
  delegation:complex?{recommendation:'REVIEW_TASKS_FOR_DELEGATION',roles:['Explorer','Builder','Reviewer'],execution:'NOT_DISPATCHED'}
   :{recommendation:'HANDLE_DIRECTLY',roles:[],execution:'NOT_DISPATCHED'},
  recommendedPlan:steps};
}

function effectiveRouting(state) {
 const requested=state.resumeReview?.routing;
 if(!requested)return state.routing;
 const current=state.routing;
 const highest=current.risk>requested.risk?current:requested;
 return {...highest,policyIds:[...new Set([...current.policyIds,...requested.policyIds])],
  boundaries:[...new Set([...(current.boundaries??[]),...requested.boundaries])]};
}

function sameRequest(a,b) {
 return a.trim().normalize('NFKC')===b.trim().normalize('NFKC');
}

function reviewResume(state,goal,routing,keepCurrent,reason,{advice=false,fresh=false}={}) {
 if(keepCurrent){
  if(!state.resumeReview||goal.trim()!==state.goal.trim())throw Error('RESUME_SAVED_GOAL_REQUIRED');
  if(sameRequest(state.goal,state.resumeReview.goal))throw Error('RECLASSIFIED_GOAL_REQUIRES_REVISED_PLAN');
  const event=['resume_decision',{action:'keep_current',reason:safeText(reason),request:state.resumeReview.goal}];
  delete state.resumeReview;
  return event;
 }
 // A generic continuation must not dismiss an unresolved request. New
 // permissions are never inferred from the original task or a route result.
 if(routing.risk<'R3')return;
 const previous=fresh?{risk:'UNKNOWN'}:state.routing;
 const added=routing.boundaries.filter(b=>!previous.boundaries?.includes(b));
 if(state.resumeReview){
  if(goal===state.resumeReview.goal||goal===state.goal)return;
  // Never hide a second high-impact request behind an earlier pending one.
  throw Error('RESUME_REVIEW_REQUIRED: 기존 검토 보류 기록은 유지됩니다. 이번 추가 요청은 저장하지 않았습니다. 재호출 없이 두 결과를 구분해 알리세요.');
 }
 const same=sameRequest(goal,state.goal);
 if(!advice&&routing.risk<=previous.risk&&!added.length&&routing.mode===previous.mode&&
   routing.intent===previous.intent&&(same||!routing.boundaries.length))return;
 // A first or repeated approval question has no separate goal to keep.
 // It needs a reasoned plan before work can start, even at the same risk.
 const flags=same?(advice?{sameGoalAdvice:true}:{reclassified:true}):{};
 state.resumeReview={goal,previousRisk:previous.risk,addedBoundaries:added,routing,...flags};
 return ['resume_review',{goal,previousRisk:previous.risk,risk:routing.risk,addedBoundaries:added}];
}

function requireReviewed(state) {
 if(state.resumeReview?.reclassified||state.resumeReview?.sameGoalAdvice)
  throw Error('RESUME_REVIEW_REQUIRED: plan --adopt-request with --reason');
 if(state.resumeReview)throw Error('RESUME_REVIEW_REQUIRED: resume --keep-current or plan --adopt-request with --reason');
}

function reviewPlan(state,adopt,reason,scope,id) {
 if(!adopt){requireReviewed(state);return;}
 const review=state.resumeReview;
 const active=state.todo?.items.find(item=>item.status==='IN_PROGRESS');
 if(!review||!scope?.length||!reason?.trim()||active&&active.id!==id)
  throw Error('RESUME_REVISED_PLAN_AND_REASON_REQUIRED');
 const event=['resume_decision',{action:'adopt_request',previousGoal:state.goal,goal:review.goal,
  reason:safeText(reason),selectedPolicies:review.routing.policyIds}];
 state.goal=review.goal;
 state.routing=review.routing;
 state.mode=review.routing.mode;
 delete state.resumeReview;
 return event;
}

// The first session notice, read-only queries and resume use the same risk
// comparison. Only explicit resume commits a restoration to the ledger.
function restoreSavedRoute(h,project,state) {
 if(!todoEnabled()||!state?.goal||state.finished||state.resumeReview)return;
 const saved=route(h,project,state.goal,{target:'.'});
 // A persisted list (including []) describes the earlier router. A generic
 // continuation still has to catch a new restriction on the saved goal.
 // Keep existing restrictions and avoid rewriting unchanged plans.
 if(state.routing?.boundaries){
  const previous=state.routing;
  if(saved.risk<=previous.risk&&saved.boundaries.every(name=>previous.boundaries.includes(name)))return;
  return reviewResume(state,state.goal,saved,false);
 }
 if(state.routing){
  // v8.4.0 saved policy IDs and risk, but no boundary list. Reconstruct
  // familiar classifications without inventing a change of request.
  // Newly recognized operations still need review even at the same tier.
  const previous=state.routing;
  const covered=saved.risk===previous.risk && saved.mode===previous.mode && saved.intent===previous.intent &&
   saved.policyIds.every(id=>previous.policyIds?.includes(id)) &&
   saved.boundaries.every(name=>['SECURITY','PAYMENT','DATABASE','DEPLOYMENT'].includes(name));
  if(!covered){
   const upgrade=reviewResume(state,state.goal,saved,false);
   if(upgrade)return upgrade;
  }
  state.routing={...state.routing,boundaries:saved.boundaries};
 }else{
  state.routing=saved;
  state.mode=saved.mode;
  // Reconstruct the current classification without inferring that anyone
  // reviewed a sensitive operation under the lost plan.
  if(saved.risk>='R3'){
   state.resumeReview={goal:state.goal,previousRisk:'UNKNOWN',addedBoundaries:saved.boundaries,routing:saved,reclassified:true};
   return ['resume_review',{goal:state.goal,previousRisk:'UNKNOWN',risk:saved.risk,addedBoundaries:saved.boundaries}];
  }
 }
 return ['routing_restored',{risk:state.routing.risk,boundaries:state.routing.boundaries,
  selectedPolicies:state.routing.policyIds}];
}

export function inspectWorkflow(h,project) {
 const state=projectState(h,project);
 restoreSavedRoute(h,project,state);
 return state;
}

function actionState(h,project) {
 const state=projectState(h,project);
 // Block direct stage commands before resume. Preserve the exact persisted
 // snapshot for the optimistic concurrency check during verification.
 if(restoreSavedRoute(h,project,{...state})?.[0]==='resume_review')
  throw Error('RESUME_REVIEW_REQUIRED: 저장된 작업의 위험이 높아졌습니다. resume으로 먼저 검토하세요.');
 return state;
}

export function publicWorkflow(state, todoReport) {
 if (!state) return state;
 const {pendingEvents, todo, requiredChecks, ...visible} = state;
 return {...visible,routing:effectiveRouting(state),checks:checkReport(state,todoReport)};
}

// Only an explicit stop can supply an omitted purpose. It annotates one
// attempt, never grants permission or waives a failed test. Keep dotted paths.
export function initialStop(request){
 // A plain resume can retain the user's explicit stop instead of using
 // --reproduce-only. Keep the entire goal and all standing constraints.
 const explainStop=/(?:^|\s)재현(?:하고|해(?:서)?|한\s*(?:뒤|후))\s*원인만\s*(?:설명|확인)(?:하고|한\s*(?:뒤|후))\s*(?:중단|멈춰|종료)(?:해\s*주세요|한다|하세요|해\s*줘)?\s*$/u;
 const session=/^이번\s*(?:(?:세션|요청|대화)(?:은|는|에서(?:는)?|만)?|에(?:는|만))\s+/u;
 const plan=/^계획(?:을)?\s*(?:기록|저장|수립)?\s*(?:하고|한\s*후|및|과|,)$/u;
 const noEdit=/[,，]\s*(?:소스(?:\s*코드)?|코드|파일)\s*(?:수정|변경)\s*(?:금지|없이\s*(?:종료|중단))$/u;
 const only=/(?:^|[\s,])(?:검사\s*)?실패(?:를)?\s*재현(?:까지)?만\s*(?:진행|수행)?(?:\s*(?:하고|한\s*(?:뒤|후))\s*(?:(?:소스|코드|파일)\s*(?:수정|변경)\s*없이\s*)?(?:중단|멈춰|종료))?(?:해\s*주세요|한다|하세요|해\s*줘)?\s*$/u;
 const parts=request.split(/([;!\n。]|\.(?=\s|$))/u);
 // A compact two-sentence instruction can put both stop conditions
 // immediately after the diagnosis. Never drop either sentence.
 const diagnose=/(?:^|\s)재현(?:하고|해(?:서)?|한\s*(?:뒤|후))\s*원인만\s*(?:설명|확인)(?:한다|합니다|해\s*주세요)?$/u;
 const forbid=/^(?:소스(?:\s*코드)?|코드|파일)\s*(?:수정|변경)\s*(?:과|와|및|[·,])\s*완료\s*(?:처리)?(?:은|는|을|를)?\s*(?:금지|하지\s*(?:않는다|않습니다|마세요))$/u;
 // Some clients translate the same request before resume. Only treat an
 // explicit diagnosis/stop and no-edit instruction as a goal-level limit.
 const englishStop=/^(?:please\s+)?reproduce\b[^;!\n]{0,400}?[;,.]\s*(?:then\s+)?explain\s+(?:only\s+)?(?:the\s+)?(?:root\s+)?cause\s+(?:and\s+stop|only)[.!;]\s*(?:no\s+(?:source\s+|code\s+)?(?:edits|changes)\b|do\s+not\s+(?:edit|modify)\b)/i;
 // A short list can split the same three constraints across punctuation.
 // Recognize only the complete stop with an explicit ban. Never rewrite
 // the saved request or upgrade a plain resume into a new workflow.
 const separated=request.match(/(?:^|\s)재현\s*[,，;；.。\n]\s*원인만\s*(?:설명|확인)(?:하고|한\s*(?:뒤|후))\s*(?:중단|멈춰|종료)\s*[,，;；.。\n]\s*([^;；.。\n!?]+)/u);
 const fullStop=separated&&forbid.test(separated[1].trim());
 let scope=englishStop.test(request.trim())||fullStop?'GOAL_ONLY':undefined;
 for(let i=0;i<parts.length;i+=2){
  const sentence=parts[i].trim();
  if(/(?:다음|이후|매번|앞으로|다른)\s*(?:세션|요청|부터|단계)|아니라|않고|말고|아닌/u.test(sentence))continue;
  const body=sentence.replace(noEdit,'');
  if(explainStop.test(body)||diagnose.test(body)&&forbid.test(parts[i+2]?.trim()??'')){
   if(session.test(sentence))scope='SESSION_GOAL';
   else scope??='GOAL_ONLY';
   continue;
  }
  if(!only.test(body))continue;
  if(!session.test(sentence)){
   if(noEdit.test(sentence)||/^이번\s*작업(?:은|에서(?:는)?|만)?\s+/u.test(sentence))scope??='GOAL_ONLY';
   continue;
  }
  scope='SESSION_GOAL';
  // Keep clauses containing criteria, paths or other instructions verbatim.
  // The full request is always available in the first journal event.
  const prefix=body.replace(session,'').replace(only,'').trim();
  if(!prefix||plan.test(prefix))parts[i]=parts[i+1]='';
 }
 const goal=parts.join('').trim();
 return {scope,goal:goal&&/[\p{L}\p{N}]/u.test(goal)?goal:request};
}

export function begin(h,project,goal,{target,queuedTodo,resume=false,resumeFiles,keepCurrent=false,reason,reproduceOnly=false,advice=false,metadataPreview=false,nativeReviewRequired=false}={}){
 if(resume&&!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 if(advice&&(!resume||!goal?.trim()||keepCurrent||reproduceOnly))throw Error('ADVICE_REQUIRES_REVIEW_REQUEST');
 if(reproduceOnly&&(!resume||keepCurrent))throw Error('REPRODUCTION_REQUIRES_NEW_WORKFLOW');
 const routing=route(h,project,goal,{target});
 if(routing.scope.status==='TARGET_REQUIRED')return {result:'TARGET_PROJECT_REQUIRED',scope:routing.scope};
 if(routing.scope.project!==project)return {result:'USE_TARGET_PROJECT_RUNTIME',scope:routing.scope,
  next:'대상 앱 폴더에서 JHarness.cmd '+(resume?'resume':'begin')+'을 실행하세요.'};
 return withWorkflowLock(h,project,()=>{
  const prior=projectState(h,project);
  if(prior&&!prior.finished){
   if(reproduceOnly&&prior.stage==='analysis'&&prior.initialReproduction&&!prior.resumeReview&&
      !prior.requiredChecks?.length&&prior.todo?.items.length===1&&prior.todo.items[0].status==='TODO'&&
      prior.routing?.boundaries?.length===0&&routing.boundaries.length===0&&routing.risk<'R3'&&sameRequest(goal,prior.goal))
    throw Error('REPRODUCTION_REQUIRES_NEW_WORKFLOW: 같은 목표의 재현 요청이 이미 열려 있습니다. 새 검사를 실행하지 않았습니다. resume 반복 없이 advance plan --lean --start --note "<기준>" --scope <경로> -- <기존 검사 명령과 인수>로 계획 등록 후 verify --lean --purpose reproduce -- <같은 명령과 인수>로 재현하고 수정·완료 없이 중단하세요.');
   if(reproduceOnly)throw Error('REPRODUCTION_REQUIRES_NEW_WORKFLOW: 기존 작업입니다. --reproduce-only 없이 resume --lean으로 목표와 제한을 대조하세요. 승인·계획 확인 후 재현은 verify --lean --purpose reproduce -- <기존 검사 명령과 인수>로만 진행하고 중단하세요.');
   if(!resume)throw Error('ACTIVE_WORKFLOW_EXISTS_USE_PROGRESS_OR_FINISH');
   const changes=[];
   if(!prior.todo){
    const item=initializeTodos(prior);
    changes.push(['todo_updated',{action:'resume_existing',item}]);
   }
   const restoration=restoreSavedRoute(h,project,prior);
   if(restoration?.[0]==='resume_review'){
    // Save the mandatory review before considering a second request that
    // may have to be refused.
    commitWorkflow(h,project,prior,[...changes,restoration]);
    changes.length=0;
   }else if(restoration)changes.push(restoration);
   const change=reviewResume(prior,goal,routing,keepCurrent,reason,{advice});
   if(change)changes.push(change);
   const requestedGoal=prior.initialRequestHash===hash(goal)?prior.goal:goal;
   if(!advice&&prior.initialReproduction&&!sameRequest(requestedGoal,prior.goal)){
    delete prior.initialReproduction;
    delete prior.initialRequestHash;
    changes.push(['reproduction_cancelled',{reason:'NEW_REQUEST_BEFORE_FIRST_CHECK'}]);
   }
   if(changes.length)commitWorkflow(h,project,prior,changes);
   const differs=!prior.resumeReview&&!keepCurrent&&requestedGoal.trim()!==prior.goal.trim()&&
    !/^(?:(?:이어서|계속|진행 중인)\s*(?:개발|진행|작업)?\s*(?:해|해\s*줘|해\s*주세요|재개)?|(?:계속|작업)\s*(?:진행|계속)|continue|resume)[.! ]*$/i.test(goal.trim());
   return resumeTodoList(prior,project,resumeFiles,{metadataPreview:metadataPreview&&!prior.resumeReview}).then(todo=>{
    const scope=prior.todo.items.find(item=>item.id===todo.acceptance?.id)?.scope;
    return {...publicWorkflow(prior,todo),todo,resumed:true,activeScope:scope,
     ...(differs?{requestComparison:{requestedGoal:goal,requestedRisk:routing.risk,action:'COMPARE_WITH_SAVED_GOAL'}}:{}),
     next:prior.resumeReview?'REVIEW_CHANGED_REQUEST':'policy load'};
   });
  }
  if(keepCurrent)throw Error('RESUME_SAVED_GOAL_REQUIRED');
  if(queuedTodo&&!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
  const state={schema:1,runId:crypto.randomUUID(),project:fs.realpathSync(project),goal,stage:'analysis',mode:routing.mode,
   routing,assumptions:['기존 스택을 보존하고 새 앱은 로컬에서 작게 시작합니다.',
    '외부 설치, 인증정보, 삭제, 비용, 배포는 필요한 승인을 받습니다.'],
   acceptance:['요청 기능이 동작한다','실제 테스트와 오류 수정 결과를 기록한다','초보자용 실행/사용 안내가 있다'],
   plan:[],finished:false,verification:null,requiredChecks:[],...(nativeReviewRequired?{nativeReviewRequired:true}:{}),modelApplication:'AGENT_EXECUTED_WORKFLOW_NOT_INDEPENDENT_MODEL_OBSERVATION'};
  if(todoEnabled()){
   const stop=advice?{goal}:initialStop(goal);
   // A stand-alone ban in a one-turn reproduction request can accidentally
   // become a permanent Todo title. Never infer permission or silently drop
   // the ban. Resolve it before creating either the Todo or its journal.
   if((reproduceOnly||stop.scope==='SESSION_GOAL')&&
     /(?:^|[;!\n。]|\.(?=\s))\s*(?:소스(?:\s*코드)?|코드|파일)\s*(?:수정|변경)\s*금지(?=\s*[,，;.!。\n]|$)/u.test(stop.goal))
    throw Error('REPRODUCTION_EDIT_SCOPE_UNCLEAR: 원래 요청에서 수정 금지 기간을 확인하세요. 이번에만 금지했다면 --reproduce-only로 계속할 목표와 상시 제한만 등록하세요. 계속 금지라면 “계속 코드 수정 금지”로 명시하세요. 불명확하면 수정하지 마세요.');
   if(reproduceOnly)state.initialReproduction='REQUEST_ONLY';
   else if(stop.scope)state.initialReproduction=stop.scope;
   state.goal=stop.goal;
   if(state.goal!==goal)state.initialRequestHash=hash(goal);
  }
  const entries=[['workflow_begin',{goal:state.goal,mode:routing.mode,risk:routing.risk,selectedPolicies:routing.policyIds,
   ...(state.initialRequestHash?{initialRequest:goal}:{}),
   ...(reproduceOnly?{initialPurpose:'REPRODUCE_ONCE'}:{})}]];
  if(todoEnabled()){
   const item=initializeTodos(state,prior,queuedTodo);
   entries.push(['todo_updated',{action:queuedTodo?'resume_deferred':'create',item}]);
   if(advice){
    const hold=reviewResume(state,goal,routing,false,undefined,{advice,fresh:true});
    if(hold)entries.push(hold);
   }
  }
  commitWorkflow(h,project,state,entries);
  return {...publicWorkflow(state),...(state.todo?{todo:todoList(state,project)}:{}),recommendedPlan:routing.recommendedPlan,next:'policy load'};
 });
}

function requireHandoffEvidence(project,state){
 requireReviewed(state);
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
  if(final.result!=='PASS'||staleProjectCheck(state))throw Error('FINAL_VERIFICATION_REQUIRED_BEFORE_HANDOFF');
  const stale=staleVerificationReason(project,final);
  if(stale)throw Error(stale);
 }
 requireChecks(state,null,final??state.verification);
}

export function advance(h,project,stage,note,options={}){
 return advanceStage(h,project,stage,note,options);
}

function advanceStage(h,project,stage,note,options,reproductionTodo){
 const {scope=[],reason,projectCheck=false,adoptRequest=false}=options;
 if(options.start&&(stage!=='plan'||!scope.length||!todoEnabled()))throw Error('START_REQUIRES_SCOPED_TODO_PLAN');
 requireOn(h);
 return withWorkflowLock(h,project,()=>{
  const state=actionState(h,project);
  if(!state||state.finished)throw Error('ACTIVE_WORKFLOW_REQUIRED');
  if(reproductionTodo!==undefined){
   // Only an explicitly requested, new low-risk reproduction may combine
   // these steps. Check the current journal under the ordinary stage lock.
   requireReviewed(state);
   const items=state.todo?.items;
   if(state.stage!=='analysis'||state.initialReproduction!=='REQUEST_ONLY'||
      items?.length!==1||items[0].id!==reproductionTodo||items[0].status!=='TODO'||
      state.verification||state.requiredChecks?.length||state.routing?.boundaries?.length!==0||
      !['R0','R1','R2'].includes(state.routing?.risk))
    throw Error('REPRODUCTION_START_REQUIRES_NEW_REQUEST: 검사를 실행하지 않았습니다. 기존 작업·승인 조건과 검사 기록을 확인하세요. 미계획 작업은 advance plan --lean --start로 먼저 등록하세요. 계획한 검사를 재현할 때는 --start를 빼고 verify --lean --purpose reproduce -- <기존 검사 명령과 인수>를 사용하세요.');
   validateVerificationCommand(state,options.check);
  }
  const decision=reviewPlan(state,stage==='plan'&&adoptRequest,reason,scope);
  const current=stages.indexOf(state.stage),next=stages.indexOf(stage);
  const recovering=state.stage==='verify'&&stage==='implement'&&state.verification?.result==='FAIL';
  const starting=todoEnabled()&&stage==='implement'&&['plan','implement','verify','handoff'].includes(state.stage);
  if(stage==='plan'&&options.start&&['implement','verify'].includes(state.stage)&&
     state.todo?.items?.length===1&&state.todo.items[0].status==='IN_PROGRESS'&&
     state.requiredChecks?.some(check=>check.todoId===state.todo.items[0].id&&check.status==='FAIL'))
   throw Error('SEQUENTIAL_WORKFLOW_STAGE_REQUIRED: 기존 계획과 필수 검사 실패 기록이 있습니다. advance를 반복하지 마세요. 구현 요청·범위·제한이 일치하면 수정 후 verify로 원래 검사를 실행하세요. 다르면 먼저 확인하세요.');
  if(next<0||next>current+1||(next<current&&!recovering&&!starting))throw Error('SEQUENTIAL_WORKFLOW_STAGE_REQUIRED');
  const changes=decision?[decision]:[];
  if(stage==='plan'){
   safeText(note??'');
   if(todoEnabled()&&!state.todo)changes.push(['todo_updated',{action:'import_plan',item:initializeTodos(state)}]);
   let todoId=null;
   if(scope.length){
    if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
    const item=planFirstTodo(state,project,note,scope,reason);
    if(decision){
     item.title=state.goal.slice(0,500);
     state.adoptedGoal={todoId:item.id,revision:item.scopeRevision};
    }
    todoId=item.id;
    changes.push(['todo_updated',{action:'plan',item:structuredClone(item)}]);
   }
   const revised=planCheck(state,project,projectCheck?null:todoId,note,options);
   // Combined reproduction immediately runs an existing test. A missing
   // input must not strand an unexecutable plan in the journal. Ordinary
   // implementation plans may still name tests that will be written later.
   if(reproductionTodo!==undefined&&state.requiredChecks.some(row=>row.inputs?.some(input=>!input.sha256)))
    throw Error('REPRODUCTION_START_INPUT_MISSING: 검사 파일을 찾지 못해 계획을 저장하거나 실행하지 않았습니다. 프로젝트의 원래 검사 경로와 인수를 대조하고 같은 --start 절차로 다시 시도하세요.');
   if(revised)changes.push(revised);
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
  if(options.start){
   const item=startTodo(state,project);
   state.stage='implement';
   changes.push(['todo_updated',{action:'start',item}],['stage',{stage:'implement',note:null}]);
  }
  commitWorkflow(h,project,state,changes);
  // Keep this exact snapshot for verify's normal optimistic concurrency
  // check. A concurrent change cannot redirect the command to another Todo.
  if(reproductionTodo!==undefined)return state;
  return {...publicWorkflow(state),...(state.todo?{todo:todoList(state,project,{checkScope:false})}:{})};
 });
}

export function updateDistribution(h,project,action,options){
 requireOn(h);
 if(!todoEnabled())throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 return withWorkflowLock(h,project,()=>{
  const state=actionState(h,project);
  if(state)requireReviewed(state);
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
 if(action==='log')return todoLog(events(h,project),options);
 if(action==='list'){
  const state=inspectWorkflow(h,project);
  const report=todoList(state,project,{includeItems:true});
  return options.all?report:currentTodoList(report,state,()=>events(h,project));
 }
 if(action==='recover')return recoverWorkflowLock(h,project);
 return withWorkflowLock(h,project,()=>{
  const state=actionState(h,project);
  if(!state)throw Error('ACTIVE_WORKFLOW_REQUIRED');
  if(!state.todo){
   if(state.finished)throw Error('BEGIN_WORKFLOW_TO_TRACK_TODOS');
   initializeTodos(state);
  }
  const decision=action==='plan'?reviewPlan(state,options.adoptRequest,options.reason,options.scope,options.id):null;
  if(action==='start'||action==='done')requireReviewed(state);
  if(decision){
   state.plan=[options.acceptance];
   options={...options,title:options.title??state.goal.slice(0,500)};
  }
  const item=applyTodoChange(state,project,action,options,staleVerificationReason);
  if(decision)state.adoptedGoal={todoId:item.id,revision:item.scopeRevision};
  const revised=action==='plan'&&planCheck(state,project,options.projectCheck?null:item.id,item.acceptance,options);
  const change={action,item,...(options.reason?{reason:options.reason.trim()}:{})};
  commitWorkflow(h,project,state,[decision,revised,['todo_updated',change]].filter(Boolean));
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
function validateVerificationCommand(state,argv){
 if(!argv.length||argv.some(a=>typeof a!=='string')||!argv[0].trim())throw Error('EXECUTABLE_ARGV_REQUIRED');
 safeText(argv.join(' '));
 const [executable]=argv;
 if(/^T[1-9]\d*$/i.test(executable)&&state.todo?.items.some(item=>item.id===executable.toUpperCase()))
  throw Error('TODO_ID_IS_NOT_A_TEST: verify -- <검사 명령과 인수> 또는 verify --finish '+executable.toUpperCase()+' -- <검사 명령과 인수>. 실행 파일 이름이 작업 번호와 같으면 경로를 명시하세요.');
 if(/^(?:rm|del|rmdir|curl|wget|powershell|cmd|npx)(?:\.exe)?$/i.test(path.basename(executable)))throw Error('VERIFIER_EXPECTS_TEST_COMMAND_NOT_ADMIN_OR_DOWNLOAD_SHELL');
}


// Keep a required invocation bound when Windows resolves an independent
// directory under a different ASCII case spelling. The original proof is
// still stale until the command runs against the new runtime and sources.
function verificationIdentityScope(h,project,state,todoId,argv,details,currentDigest){
 const context=portableContext();
 const current=details.sourceScope;
 if(process.platform!=='win32'||!context||current.scope||!current.exclusions?.length)return;
 const argvDigest=hash(JSON.stringify(argv));
 const matches=state.requiredChecks.filter(row=>row.todoId===todoId&&row.argvSha256===argvDigest);
 if(matches.length!==1)return;
 const row=matches[0];
 if(!row.verificationId||!row.commandSha256||row.commandSha256===currentDigest)return;
 const latest=state.verification;
 const proof=latest?.id===row.verificationId?latest:
  runEvents(h,project,state.runId).find(event=>event.kind==='verification'&&event.id===row.verificationId);
 if(proof?.runId!==state.runId||proof.commandSha256!==row.commandSha256)return;
 const prior=proof.commandScope??proof.sourceScope;
 if(prior?.scope||!Array.isArray(prior?.exclusions)||prior.exclusions.length!==current.exclusions.length)return;
 const roots=new Set(context.changeExclusions());
 const name=value=>typeof value==='string'?/^\/([^/\\]+)\/$/.exec(value)?.[1]:undefined;
 const fold=value=>value.replace(/[A-Z]/g,letter=>letter.toLowerCase());
 if(!prior.exclusions.every((entry,index)=>{
  const now=current.exclusions[index];
  if(entry===now)return true;
  const former=name(entry), present=name(now);
  return former&&present&&roots.has(present)&&fold(former)===fold(present)&&context.isChangeExcluded(former);
 }))return;
 const commandScope={exclusions:prior.exclusions};
 // Prove the old hash with the actual argv and today's executable identity.
 // Unrelated scope, input or executable changes still require a new plan.
 if(verificationCommandHash({...details,sourceScope:commandScope})===row.commandSha256)return commandScope;
}

export async function verify(h,project,argv,{requireSupervisor=false,purpose,finishTodo,startPlan,signal,onUnconfirmedTermination}={}){
 requireOn(h);
 if(purpose!==undefined&&!['reproduce','auto-retry','user-correction'].includes(purpose))throw Error('INVALID_VERIFICATION_PURPOSE');
 const boundary=requireLocalExecution(project,requireSupervisor);
 if(startPlan&&(purpose!=='reproduce'||finishTodo!==undefined||!startPlan.note?.trim()||
    !startPlan.scope?.length||!/^T[1-9]\d*$/.test(startPlan.id)||!argv.length))
  throw Error('REPRODUCTION_START_REQUIRES_PLAN: verify --lean --purpose reproduce --start <ID> --note "<기준>" --scope <경로> -- <검사 명령과 인수>');
 const state=startPlan
  ? advanceStage(h,project,'plan',startPlan.note,{scope:startPlan.scope,check:argv,start:true},startPlan.id)
  : actionState(h,project);
 if(!state||state.finished||stages.indexOf(state.stage)<2){
  let hint='';
  if(!state?.finished&&!state?.resumeReview){
   if(state?.stage==='analysis'&&state.todo){
    const plan='advance plan --lean --start --note "<기준>" --scope <경로> -- <검사 명령과 인수>';
    const reproducing=(purpose==='reproduce'||state.initialReproduction)&&!finishTodo&&
     state.routing?.boundaries?.length===0&&['R0','R1','R2'].includes(state.routing.risk);
    hint=reproducing
     ? ' 재현에도 계획 등록이 필요합니다. 소스 수정·인계 없이 '+plan+' 후 verify --lean --purpose reproduce -- <같은 검사 명령과 인수>로 결과와 ID를 확인하고 중단하세요.'
     : ' 먼저 '+plan+' 로 계획을 등록하세요.';
   }else if(state?.stage==='plan')hint=' 먼저 advance implement 로 시작하세요.';
  }
  throw Error('PLAN_AND_IMPLEMENT_STAGE_REQUIRED: 검사를 실행하지 않았습니다.'+hint);
 }
 requireReviewed(state);
 if(!startPlan)validateVerificationCommand(state,argv);
 const [executable,...args]=argv;
 const {task,source:before}=verificationPass(state,project);
 if(finishTodo!==undefined){
  if(state.initialReproduction||purpose==='reproduce')throw Error('REPRODUCTION_CANNOT_FINISH');
  if(!task?.item)throw Error('FINISH_REQUIRES_CURRENT_TODO');
  if(task.item.id!==finishTodo)throw Error('FINISH_REQUIRES_CURRENT_TODO: 작업과 범위를 확인하세요. 현재 작업의 인계 옵션은 --finish '+task.item.id);
 }
 let stateHash=hash(JSON.stringify(state));
 const contract=verificationContract(state,project,task,argv);
 const initial=state.initialReproduction;
 const limited=initial==='REQUEST_ONLY'||initial==='SESSION_GOAL';
 const purposeSource=purpose!==undefined?'EXPLICIT':initial==='REQUEST_ONLY'?'INITIAL_REQUEST'
  :initial===true||initial==='SESSION_GOAL'||initial==='GOAL_ONLY'?'INITIAL_GOAL':undefined;
 if(purposeSource&&purpose===undefined)purpose='reproduce';
 delete state.initialReproduction;
 delete state.initialRequestHash;
 const id=crypto.randomUUID(),startedUtc=new Date().toISOString(),clock=performance.now();
 const logs=path.join(projectSlot(h,project),'logs');
 const env=verificationEnvironment();
 const resolved=task&&resolveNodeCheck(project,executable,env);
 const details={runId:state.runId,project,executable,args,env,sourceScope:before,nodeIdentity:resolved?.identity};
 const currentDigest=verificationCommandHash(details);
 const commandScope=task&&verificationIdentityScope(h,project,state,task.item?.id??null,argv,details,currentDigest);
 const commandSha256=commandScope?verificationCommandHash({...details,sourceScope:commandScope}):currentDigest;
 const executableSha256=resolved?.sha256??(fs.existsSync(executable)?fileHash(executable):null);
 const previous=resolved&&state.requiredChecks.find(row=>row.todoId===(task.item?.id??null)&&row.commandSha256===commandSha256);
 const environmentChanged=!!previous?.lookupSha256&&previous.lookupSha256!==resolved.lookup;
 const conflicting=resolved&&state.requiredChecks.some(row=>row.todoId===(task.item?.id??null)&&
  row.argvSha256===hash(JSON.stringify(argv))&&row.commandSha256&&row.commandSha256!==commandSha256);
 // Preserve the retry obligation before starting the child. Do not hold the
 // lock during execution. Only the matching, unchanged snapshot may replace
 // this provisional check with a result (or drop an unplanned success).
 if(task){
  const todoId=task.item?.id??null;
  const started={...state,requiredChecks:state.requiredChecks.map(row=>({...row}))};
  recordCheck(started,{id,todoId,commandSha256,lookupSha256:resolved?.lookup,result:'INCOMPLETE'},argv);
  withWorkflowLock(h,project,()=>{
   if(hash(JSON.stringify(projectState(h,project)))!==stateHash)throw Error('WORKFLOW_CHANGED_DURING_VERIFICATION');
   commitWorkflow(h,project,started,[['verification_started',{verificationId:id,todoId,commandSha256,startedUtc}]]);
  });
  stateHash=hash(JSON.stringify(started));
 }
 const result=await runVerification(resolved?.file??executable,args,{
  project,env,logs,argv0:resolved?executable:undefined,signal,onUnconfirmedTermination,
 });
 // The command already ran. A missing input or an unreadable tree must
 // invalidate the old PASS, even if the original files are restored later.
 let after,checkedSnapshot,postCheckError;
 try{
  if(resolved&&resolveNodeCheck(project,executable,env)?.identity!==resolved.identity)throw Error('VERIFIER_EXECUTABLE_CHANGED');
  const checked=verificationPass(state,project,task);
  after=checked.source;
  checkedSnapshot=checked.task?.snapshot;
 }catch(error){
  postCheckError=/^[A-Z][A-Z0-9_]+(?=:|$)/.exec(error.message)?.[0]??'POST_VERIFICATION_CHECK_FAILED';
  if(state.todo)delete state.todo.progressCheck;
 }
 const driftPaths=checkedSnapshot?todoVerificationDrift(state,task.item,checkedSnapshot):[];
 const stdout=redactSecrets((result.stdout??Buffer.alloc(0)).toString('utf8'));
 const stderr=redactSecrets((result.stderr??Buffer.alloc(0)).toString('utf8'));
 let logError;
 try {
  atomic(path.join(logs,id+'.stdout.txt'),stdout);
  atomic(path.join(logs,id+'.stderr.txt'),stderr);
 } catch {
  logError='VERIFICATION_LOG_WRITE_FAILED';
 }
 const sourceChanged=Boolean(postCheckError)||before.sha256!==after.sha256||Boolean(task&&task.snapshot.sha256!==checkedSnapshot.sha256);
 const outputCheck=checkOutput(contract,result.stdout??Buffer.alloc(0));
 const error=logError??result.error?.code??(result.status===0&&emptyNodeTestRun(executable,args,stdout)?'NODE_TESTS_NOT_FOUND':null);
 const passed=result.status===0&&!result.error&&!error&&!sourceChanged&&outputCheck?.status!=='MISMATCH';
 const record={id,runId:state.runId,commandSha256,result:passed?'PASS':'FAIL',
  ...(purpose?{purpose,purposeSource}:{}),
  ...(limited&&purpose==='reproduce'?{requestLimited:true}:{}),
  ...(resolved?{lookupSha256:resolved.lookup,environmentChanged,executableIdentity:resolved.identity,
    ...(conflicting?{identityReview:'EXECUTABLE_OR_SCOPE_CHANGED'}:{})}:{}),
  ...(contract?{contractSha256:contract.sha256}:{}),...(outputCheck?{outputCheck}:{}),
  executable,argumentCount:args.length,executableSha256,...(postCheckError?{postCheckError}:{}),
  exitCode:result.status,error,captureMode:result.captureMode??'PIPE',startedUtc,endedUtc:new Date().toISOString(),
  elapsedMs:performance.now()-clock,sourceBefore:before.sha256,sourceAfter:after?.sha256??null,sourceChanged,
  sourceScope:before,...(commandScope?{commandScope}:{}),stdoutSha256:hash(stdout),stderrSha256:hash(stderr),logDirectory:logs,
  evidenceScope:'LOCAL_ACTUAL_COMMAND_NOT_OS_TAMPER_PROOF',executionBoundary:boundary.mode,
  runtimeManifestSha256:portableContext()?.manifestSha256??null,
  ...(task?{todoId:task.item?.id??null,todoSnapshotSha256:checkedSnapshot?.sha256??null,
   ...(task.item&&checkedSnapshot?{todoScopeSha256:scopeHash(task.item,checkedSnapshot)}:{}),
   ...(driftPaths.length?{todoDrift:driftPaths.slice(0,8)}:{})}:{}),
  tokenUsage:{actual:null,estimate:null,reason:'This local command has no provider token telemetry.'}};
 withWorkflowLock(h,project,()=>{
  if(hash(JSON.stringify(projectState(h,project)))!==stateHash)throw Error('WORKFLOW_CHANGED_DURING_VERIFICATION');
  state.stage='verify';state.verification=record;
  recordCheck(state,record,argv);
  if(task&&!task.item){
   state.finalVerification={id:record.id,result:record.result,exitCode:record.exitCode,
    sourceAfter:record.sourceAfter,todoSnapshotSha256:record.todoSnapshotSha256,runtimeManifestSha256:record.runtimeManifestSha256};
  }
  const entries=[['verification',record]];
  if(Number.isInteger(result.status)){
   entries.push(['policy_executed',{policyId:'P06',operation:'verify',evidenceId:id,result:record.result,exitCode:record.exitCode}]);
  }
  commitWorkflow(h,project,state,entries);
 });
 // Preserve immediate argv feedback for existing callers. Durable evidence omits raw arguments.
 return {...record,checks:checkReport(state),arguments:args.map(redactSecrets),stdoutTail:stdout.slice(-2000),stderrTail:stderr.slice(-2000)};
}
export function policy(h,project,id,{full=false}={}){requireOn(h);if(!/^P\d{2}$/.test(id))throw Error('POLICY_ID_REQUIRED');const root=path.join(rootFor(h),'runtime'),name=fs.readdirSync(path.join(root,'policies')).find(n=>n.startsWith(id.slice(1)+'_'));if(!name)throw Error('POLICY_NOT_FOUND');const file=path.join(root,'policies',name),notes=readJson(path.join(root,'core/knowledge/policy-notes.json'));const content=full?fs.readFileSync(file,'utf8'):notes[id];if(!content)throw Error('NO_CURATED_NOTE_USE_EXPLICIT_FULL_SOURCE');return{id,queryOnly:true,source:file,sourceSha256:fileHash(file),kind:full?'ORIGINAL_V7_SOURCE':'CURATED_GUIDANCE_WITH_ORIGINAL_REFERENCE',content,tokenEstimate:{kind:'ESTIMATE_NOT_PROVIDER_USAGE',formula:'UTF-8 bytes / 4 (rough; Korean/code varies)',value:Math.ceil(Buffer.byteLength(content)/4)}};}

export function listPolicies(h){
 requireOn(h);
 return policyCatalog;
}

export function loadPolicies(h,project,id){
 requireOn(h);
 const state=inspectWorkflow(h,project);
 if(!state||state.finished)throw Error('ACTIVE_WORKFLOW_REQUIRED');
 const selected=effectiveRouting(state)?.policyIds??[];
 if(id&&!selected.includes(id))throw Error('POLICY_NOT_SELECTED_FOR_WORKFLOW: '+id);
 const rows=(id?[id]:selected).map(key=>policy(h,project,key));
 recordPolicyBatch(h,project,state.runId,'policy_loaded',rows.map(row=>({
  policyId:row.id,sourceSha256:row.sourceSha256,contentSha256:hash(row.content),
 })));
 return {runId:state.runId,policies:rows.map(({id,content})=>({id,content})),claim:'GUIDANCE_RETURNED_NOT_MODEL_COMPLIANCE'};
}

export function recordCodeMap(project,result,testMatch=false,runId){
 if(!runId){
  const state=projectState(undefined,project);
  if(!state||state.finished)return {status:'NOT_APPLICABLE'};
  runId=state.runId;
 }
 const data={operation:'map find',result:result.status,hitCount:result.hits.length};
 const rows=[{...data,policyId:'P01'}];
 if(result.hits.some(hit=>hit.test)){
  rows.push({...data,policyId:'P26',result:'RELATED_TEST_LOCATION_RETURNED'});
 }else if(testMatch){
  rows.push({...data,policyId:'P26',result:'TEST_LOCATION_RETURNED'});
 }
 try{recordPolicyBatch(undefined,project,runId,'policy_executed',rows);}
 catch(error){
  const code=error.message.startsWith('WORKFLOW_BUSY:')?'WORKFLOW_BUSY':
   error.code==='WORKFLOW_SAVE_BLOCKED'?error.code:
   error.message==='WORKFLOW_CHANGED_DURING_RESUME'?error.message:null;
  if(!code)throw error;
  return {status:'NOT_SAVED',code,message:'검색 결과를 반환했습니다. 작업 잠금, 저장 권한 또는 작업 전환으로 검색 이력은 저장하지 못했습니다.'};
 }
 return {status:'SAVED'};
}

export function policyEvidence(h,project,state,records){
 if(!state)return null;
 const history=records??runEvents(h,project,state.runId);
 return {
  selected:effectiveRouting(state)?.policyIds??history.find(row=>row.kind==='workflow_begin')?.selectedPolicies??[],
  loaded:history.filter(row=>row.kind==='policy_loaded'),
  executed:history.filter(row=>row.kind==='policy_executed'),
  claim:'LOCAL_RUNTIME_EVIDENCE_NOT_MODEL_COMPLIANCE',
 };
}
export function finish(h,project,guide,{todoId,evidenceId,nativeProof}={}){
 requireOn(h);requireLocalExecution(project);
 return withWorkflowLock(h,project,()=>{
  const state=actionState(h,project);
  const changes=[];
  // Short form of done → handoff → finish. Never commit a partial close.
  if(todoId!==undefined||evidenceId!==undefined){
   if(!todoEnabled()||!todoId||!evidenceId||!state?.todo||state.finished||state.stage!=='verify')
    throw Error('VERIFIED_TODO_AND_EVIDENCE_REQUIRED');
   requireReviewed(state);
   if(nativeProof!==undefined){
    const proof=takeNativeReviewProof(nativeProof)??takeOrcaReviewProof(nativeProof)??takeOrchestrationProof(nativeProof);
    const verification=state.verification;
    const task=state.todo.items.find(item=>item.id===todoId);
    const plan=task?.distribution?.steps.find(item=>item.step==='managed-development');
    if(!proof||proof.verdict!=='accept'||!state.nativeReviewRequired||proof.runId!==state.runId||
       proof.todoId!==todoId||proof.checkId!==evidenceId||hash(state.goal)!==proof.requestSha256||
       verification?.id!==evidenceId||verification.commandSha256!==proof.commandSha256||
       verification.result!=='PASS'||verification.exitCode!==0||verification.sourceChanged||
       !plan||!plan.selection.assignments.some(row=>row.worker==='reviewer')||
       plan.selection.assignments.length!==(proof.assignments?.length??1)||
       plan.selection.assignments.some(row=>row.method!==(proof.method??'codex_thread')||!(proof.assignments??['reviewer']).includes(row.worker))||
       !proof.validateBytes())throw Error('NATIVE_REVIEW_ATTESTATION_UNAVAILABLE');
    const {validateBytes,...attestation}=proof;
    state.nativeReview=attestation;
    delete state.nativeReviewRequired;
    changeDistribution(state,'close',{todoId,step:plan.step,revision:plan.revision,input:{
     review:'ACCEPTED',reason:'Matched isolated host role results and current verification',
     actual:plan.selection.assignments.map(row=>({worker:row.worker,method:row.method,model:row.model,effort:row.effort,outcome:'COMPLETE'})),
    }});
    changes.push(['native_review_attested',attestation]);
   }
   const item=applyTodoChange(state,project,'done',{id:todoId,evidenceId},staleVerificationReason);
   changes.push(['todo_updated',{action:'done',item}],['stage',{stage:'handoff',note:null}]);
   state.stage='handoff';
  }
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
  if(nativeProof!==undefined&&!state.nativeReview)throw Error('NATIVE_REVIEW_ATTESTATION_UNAVAILABLE');
  state.finished=true;state.guide=guide;state.result='COMPLETE_LOCAL_VERIFIED';
  state.releaseReadiness=state.nativeReview?.checkId===state.verification?.id&&state.nativeReview?.requestSha256===hash(state.goal)
   ?'INDEPENDENT_REVIEW_ATTESTED_FOR_CURRENT_TASK':'INDEPENDENT_REVIEW_NOT_ATTESTED';
  state.notRun=['REAL_CODEX_MODEL_TEST','BROWSER_INTERACTION_UNLESS_SEPARATELY_RECORDED','DEPLOYMENT'];
  state.policyEvidence=policyEvidence(h,project,state);
  commitWorkflow(h,project,state,[...changes,['handoff',{guide,sha256:fileHash(file),result:state.result}]]);
  const history=runEvents(h,project,state.runId);
  return {...publicWorkflow(state),...(state.todo?{todo:todoList(state,project)}:{}),
   appliedPolicies:[...new Set(state.policyEvidence.executed.map(row=>row.policyId))].map(id=>({id,kind:'policy_executed'})),
   skills:history.filter(e=>e.kind==='skill_result')};
 });
}
export function learn(h,project,cause,fix,evidenceId){
 requireOn(h);safeText(cause);safeText(fix);
 const state=projectState(h,project);
 const last=state?.verification;
 if(last?.result!=='PASS')throw Error('FAILED_REPRO_AND_SUCCESSFUL_RECHECK_REQUIRED');
 const history=runEvents(h,project,state.runId);
 let verification=last;
 if(evidenceId!==undefined && evidenceId!==last.id){
  // Supplementary tests may follow a repaired test. Only the current proof
  // of that required check can be selected, on the same Todo and bytes.
  const candidate=history.findLast(row=>row.kind==='verification'&&row.id===evidenceId);
  if(!candidate || candidate.todoId!==last.todoId || candidate.runId!==last.runId ||
     candidate.runtimeManifestSha256!==last.runtimeManifestSha256 || candidate.sourceAfter!==last.sourceAfter ||
     candidate.todoSnapshotSha256!==last.todoSnapshotSha256 ||
     !state.requiredChecks?.some(row=>row.status==='PASS' && row.verificationId===candidate.id &&
       row.commandSha256===candidate.commandSha256 && row.todoId===(last.todoId??null)))
   throw Error('FAILED_REPRO_AND_SUCCESSFUL_RECHECK_REQUIRED: SAME_COMMAND_AND_SCOPE');
  verification=candidate;
 }
 const observedFiles=new Map();
 if(staleVerificationReason(project,verification,observedFiles) ||
    verification.todoSnapshotSha256 && todoSnapshot(project,observedFiles).sha256!==verification.todoSnapshotSha256)
  throw Error('STALE_VERIFICATION');
 const pair=findVerifiedLessonPair(history,verification);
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
