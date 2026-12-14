import {portableContext} from './io.mjs';
import {clientSelection} from './client-selection.mjs';

const actions={
 REGISTER_CURRENT_TASK:'resume으로 이 폴더에서 할 일을 등록하세요.',
 REVIEW_CHANGED_REQUEST:'저장된 목표와 새 요청의 위험과 범위를 비교하세요.',
 REVIEW_SCOPE_DRIFT:'작업 범위 밖에서 달라진 파일을 먼저 확인하세요.',
 RUN_REQUIRED_CHECKS:'미해결 필수 검사를 확인하고 같은 명령으로 재검증하세요.',
 PLAN_NEXT_TODO:'다음 작업의 범위와 완료 기준을 정하세요.',
 START_NEXT_TODO:'다음 작업의 계획을 확인하고 시작하세요.',
 VERIFY_OR_RESUME_CURRENT_TODO:'진행 중인 작업의 완료 기준에 맞춰 구현과 검증을 이어가세요.',
 RESOLVE_TODO_BLOCKERS:'진행을 막는 이유와 선행 작업을 확인하세요.',
 REVERIFY_COMPLETED_TODO:'파일이 바뀐 작업을 다시 열고 검증하세요.',
 REVERIFY_PROJECT:'전체 프로젝트의 필수 검사를 다시 실행하세요.',
 REPLAN_DEFERRED_TODO:'보류 항목의 범위와 검증 계획을 다시 정하세요.',
 HANDOFF_WORKFLOW:'결과와 사용 안내를 확인하고 인계를 마무리하세요.',
 BEGIN_NEXT_WORKFLOW:'등록한 작업을 마쳤습니다. 새 요청은 begin으로 시작하세요.',
 RESUME_WORKFLOW:'resume으로 이전 작업을 불러오세요.',
};

export function nextCommand(summary,todo,state) {
 if(summary.checkReview)return 'progress --full';
 if(state?.stage==='analysis'&&!state.resumeReview&&todo.nextAction==='PLAN_NEXT_TODO')
  return 'advance plan --start --brief --note "<기능과 검사 기준>" --scope <경로> -- <검사 명령과 인수>';
 const id=summary.acceptance?.id;
 const commands={
  REGISTER_CURRENT_TASK:'resume "<목표>"',RESUME_WORKFLOW:'resume "<목표>"',
  REVIEW_CHANGED_REQUEST:'progress --full',REVIEW_SCOPE_DRIFT:'progress --full',
  PLAN_NEXT_TODO:'todo plan --help',START_NEXT_TODO:'todo start '+id,
  RESOLVE_TODO_BLOCKERS:'todo list',REPLAN_DEFERRED_TODO:'todo list',
  REVERIFY_COMPLETED_TODO:'todo reopen '+(todo.stale?.[0]?.id??id)+' --reason "<이유>"',
  RUN_REQUIRED_CHECKS:'verify -- <계획한 명령과 인수>',
  REVERIFY_PROJECT:'verify -- <프로젝트 검사 명령과 인수>',
  VERIFY_OR_RESUME_CURRENT_TODO:summary.verification.currentResult==='PASS'&&state?.verification?.todoId===id&&summary.verification.verificationId
   ? 'todo done '+id+' --evidence '+summary.verification.verificationId : 'verify -- <검사 명령과 인수>',
  HANDOFF_WORKFLOW:state?.stage==='handoff'?'finish --guide <안내 문서>':'advance handoff',
  BEGIN_NEXT_WORKFLOW:'begin "<다음 목표>"',
 };
 return commands[summary.next]??'todo list';
}

export const reproduceCommand='verify --lean --purpose reproduce -- <기존 검사 명령과 인수>';
export const inspectedEdit='files는 소스·검사 전문입니다. 계획 일치 시 재조회 없이 apply_patch로 수정 후 verify로만 검사하세요.';
const finishCommand=id=>'verify --lean --finish '+id+' -- <기존 검사 명령과 인수>';

// Only offer the shortcut for the initial, single scoped plan. A later
// verify still matches the current Todo and rechecks every handoff gate.
export function afterEditCommand(state) {
 const {todo,checks}=state;
 if(state.stage!=='implement'||state.initialReproduction||state.verification||state.resumeReview||
    todo?.nextAction!=='VERIFY_OR_RESUME_CURRENT_TODO'||!todo.active||
    Object.values(todo.counts).reduce((n,v)=>n+v,0)!==1||
    checks.required!==1||checks.pending.length!==1||checks.pending[0].todoId!==todo.active.id||
    checks.pending[0].requiresReview||state.routing.boundaries.length||
    !['R0','R1','R2'].includes(state.routing.risk))return;
 return finishCommand(todo.active.id);
}

// A projection of the already checked brief result. Never do a second
// read, decide what is allowed, or infer completion from a passing command.
export function leanWorkflow(view) {
 const {summary:s,current,resumeReview:review,requestComparison,readiness,map,policies,verified}=view;
 const {checks,verification,distribution,automation,acceptance}=s;
 const last=s.progress.remaining===1 && current?.status==='IN_PROGRESS' &&
  !s.checkReview && !s.initialReproduction && ['RUN_REQUIRED_CHECKS','VERIFY_OR_RESUME_CURRENT_TODO'].includes(s.next)
  && checks.required===1 && checks.pendingCount===1 && checks.pending[0].todoId===current.id;
 const reproduce=s.initialReproduction&&view.stage==='implement'&&!s.checkReview&&
  ['RUN_REQUIRED_CHECKS','VERIFY_OR_RESUME_CURRENT_TODO'].includes(s.next);
 const plan=view.nextCommand?.replace(' --brief ',' --lean ');
 const unstarted=s.next==='PLAN_NEXT_TODO'&&view.stage==='analysis'&&current?.status==='TODO'&&
  !checks.required&&!verification.verificationId&&!s.checkReview&&!review;
 const newPlan=view.badge&&unstarted&&s.progress.total===1&&!s.progress.deferred&&
  view.boundaries?.length===0&&['R0','R1','R2'].includes(view.risk);
 const initial=newPlan&&s.initialReproduction==='REQUEST_ONLY';
 // Only an exact echo is dispensable. Existing work, normalized goals,
 // stops and reviews must still show the saved text for comparison.
 const cleanPlan=newPlan&&!requestComparison&&
  !view.warning&&!view.hookNotice&&!readiness?.issues?.length&&!view.drift?.count&&
  !view.blocked?.length&&!view.stale?.length;
 const safeFirstPlan=cleanPlan&&!view.resumed&&!s.initialReproduction;
 const initialEcho=safeFirstPlan&&view.submittedGoal===view.goal&&!!view.goal;
 // Keep an explicit file inspection opt-in through the first plan only.
 // Do not render file data on resume until the plan and inputs are pinned.
 const inspectPlan=safeFirstPlan&&view.inspect;
 const next=initial?'verify --lean --purpose reproduce --start '+current.id+' --note "<기준>" --scope <경로>'+
   (view.diagnose?' --diagnose':'')+' -- <원래 검사 명령과 인수>'
  :reproduce?reproduceCommand:last?finishCommand(current.id):inspectPlan?plan?.replace(' --lean ',' --lean --inspect '):plan;
 // A pending decision is already fully described on resume. Keep the
 // detailed lookup for standalone progress and unresolved check reviews.
 const hold=view.badge&&review&&s.next==='REVIEW_CHANGED_REQUEST'&&!s.checkReview;
 const activeFailure=view.resumed&&last&&s.next==='RUN_REQUIRED_CHECKS'&&
  verification.currentResult==='FAIL'&&!review&&!view.drift?.count&&!view.stale?.length&&
  view.boundaries?.length===0&&['R0','R1','R2'].includes(view.risk);
 const failure=activeFailure&&view.badge&&!verified&&!s.expectedOutput.registered&&
  readiness?.issues?.find(i=>i.code==='PROJECT_CHECK_FAILED');
 const record=failure?.evidence;
 // Only collapse the same failed invocation. A pending check and the last
 // command can belong to different attempts, even within the same Todo.
 const sameFailure=record&&record.todoId===current.id&&record.sourceChanged===false&&
  !record.error&&!record.postCheckError&&record.currentResult==='NOT_RECHECKED'&&
  record.lastResult==='FAIL'&&verification.lastResult==='FAIL'&&
  record.endedUtc===verification.endedUtc&&record.exitCode===verification.exitCode&&
  Number.isInteger(record.exitCode)&&record.exitCode>0&&verification.verificationId&&
  checks.pending[0].status==='FAIL'&&checks.pending[0].verificationId===verification.verificationId;
 // Scope is a location hint only. Never infer a test command from a
 // launcher, a path, or the digest of a previously executed command.
 const scopedRetry=activeFailure&&view.badge&&view.activeScope?.length&&!verified&&
  !view.warning&&!view.hookNotice&&!view.blocked?.length&&!s.expectedOutput.registered&&
  checks.pending[0].status==='FAIL'&&checks.pending[0].verificationId&&
  readiness?.issues?.length===1&&(sameFailure||
   readiness.issues[0].code==='REQUIRED_CHECKS_PENDING'&&verification.lastResult==='PASS'&&
   verification.verificationId&&verification.verificationId!==checks.pending[0].verificationId);
 const issues=readiness?.issues?.map(issue=>{
  const {code,key,impact,decision,evidence}=issue;
  if(sameFailure&&issue===failure)return {code,key,impact,decision:'수정 후 원래 검사를 다시 실행하세요.'};
  // Keep resolution commands in the detailed view. A question asking
  // for a judgment must not be mistaken for a request to change the plan.
  if(hold&&code==='RESUME_REVIEW_REQUIRED'&&view.adviceStatus!=='OTHER_HOLD')
   return {code,key,impact:review.reclassified?impact:'보류 기록 저장',
    decision:'판단만 요청 시 재호출 없이 보류 사유 안내 후 중단. 실행은 별도 승인.'};
  return {code,key,impact,decision,
   evidence:code==='REQUIRED_CHECKS_PENDING'||code==='RESUME_REVIEW_REQUIRED'&&review?undefined:evidence};
 });
 // A single unassigned Todo already has an assignment notice. Preserve any
 // actual assignment, observation, multiple reviews or host request.
 const noticeOnly=view.badge&&(hold||activeFailure||unstarted)&&s.progress.total===1&&!s.progress.deferred&&
  distribution.status==='PLAN_REQUIRED'&&distribution.todoId===current?.id&&
  distribution.reviewCount===1&&distribution.planned===0&&distribution.observation==='NOT_OBSERVED'&&
  distribution.requestTodoId==null&&distribution.requestStep==null&&distribution.requested==null&&
  distribution.observedPairs==null&&distribution.evidence==='DECLARED_RECORD_ONLY';
 const advice=view.adviceStatus==='HELD'&&hold&&noticeOnly&&!checks.required&&!verification.verificationId&&
  !current?.reason&&(!current?.title||current.title===view.goal)&&
  (!acceptance?.criterion||acceptance.criterion===view.goal)&&
  !s.initialReproduction&&!review.reclassified&&!view.warning&&!view.hookNotice&&!view.drift?.count&&
  !view.blocked?.length&&!view.stale?.length&&issues?.length===1&&issues[0].code==='RESUME_REVIEW_REQUIRED';
 // Only a simple, exact hold can reference a single submitted question.
 // The saved goal, policies, decision boundary and journal stay intact.
 const receipt=advice&&view.receiptGoal===review.goal&&!!review.goal&&
  !s.checkReview&&!s.expectedOutput.registered;
 // A first approval question can be both the saved goal and the hold.
 // Only a receipt for that very question may reference it in both places.
 const omitGoal=initialEcho||receipt&&review.sameGoalAdvice===true&&view.goal===review.goal;
 const retry=scopedRetry&&(!requestComparison||['R0','R1','R2'].includes(requestComparison.requestedRisk));
 const files=retry?view.inspect?.():undefined;
 // Explicit read-only document preview is independent of scoped code
 // inspection. No data is read when review or scope checks are pending.
 const readme=!view.advice&&!view.finished&&(retry||cleanPlan)?view.readme?.():undefined;
 const searchReview=map&&['CURRENT_SOURCE_CANDIDATES','CURRENT_SOURCE_NOT_FOUND','ARCHIVE_LOOKUP'].includes(map.guidance?.code);
 const response={
  badge:view.badge,runId:view.runId,adviceStatus:view.adviceStatus,readme,files,
  ...(!advice&&{stage:view.stage,finished:view.finished,resumed:view.resumed}),
  next:view.finished?undefined:s.next,
  manualPlan:initial&&!view.advice?plan:undefined,
  initialReproduction:s.initialReproduction,
  beforeEdit:view.advice?undefined:searchReview
   ?map.guidance.next??'검색에서 찾은 후보와 연결된 검사를 확인한 뒤 수정 대상과 범위를 정하세요.'
   :s.next==='PLAN_NEXT_TODO'?(s.initialReproduction
   ?(initial&&readme&&view.diagnose?'허용된 소스 한 경로를 --scope에 넣고 readme의 원래 검사로 재현하세요. nextCommand 값의 verify부터 ./JHarness.cmd 뒤에 붙이세요. 실패 후 diagnosticSource에서 원인을 확인하세요. 수정 없이 결과·ID를 보고하고 중단하세요.'
     :initial&&readme?'readme의 검사 명령·인수를 그대로 쓰세요. 원인 요청 시 허용된 소스를 읽고 실패를 일으킨 코드 동작을 설명하세요. nextCommand 값의 verify부터 ./JHarness.cmd 뒤에 붙이세요. 수정하지 말고 결과·ID 확인 후 중단하세요.'
     :initial?'먼저 README의 원래 검사 명령·인수를 읽으세요. 추측 금지. 원인 설명 시 허용된 소스에서 근거를 확인하세요. nextCommand 값의 verify부터 ./JHarness.cmd 뒤에 붙여 <...>만 채우세요. 수정하지 말고 결과·ID 확인 후 중단하세요.'
     :'다시 resume하지 말고 nextCommand 값의 advance부터 ./JHarness.cmd 뒤에 붙여 계획 등록 후 verify --lean --purpose reproduce -- <원래 검사 명령과 인수>로 기록하세요. 수정하지 말고 결과와 ID를 확인한 뒤 중단하세요.')
   :inspectPlan&&readme?'readme에 범위·검사가 있으면 조회 없이 바로 계획 등록. --scope는 수정할 소스만. files를 받으면 재조회 없이 수정하세요.'
   :inspectPlan?'계획 등록 후 files가 있으면 재조회 없이 수정하세요.':'계획·검사 등록 후 implement에서 수정하세요.')
   :files&&readme?'readme와 files는 문서·소스·검사 전문입니다. 기존 계획 일치 시 재조회 없이 advance 생략. apply_patch로 files[0]만 수정 후 verify로 files[1]의 원래 필수 검사를 실행하세요.'
   :files?'files는 소스·검사 전문입니다. 계획 일치 시 재조회 없이 advance 생략. apply_patch로 수정 후 verify로만 검사하세요.'
   :scopedRetry?'구현 요청과 기존 계획 일치 시 advance 생략. scope·검사 경로를 알면 추가 조회 없이 수정 후 원래 검사 실행.'
   :activeFailure?'구현 요청·제한 확인 후 기존 계획이 유효하면 advance 없이 수정하고 원래 검사를 실행하세요.':undefined,
  nextCommand:view.finished||hold||view.advice?undefined:next,
  goal:view.finished||omitGoal?undefined:view.goal,goalSource:omitGoal?'REQUEST':undefined,
  scope:view.activeScope,risk:view.risk,boundaries:view.boundaries,
  current:advice?undefined:current&&{id:current.id,status:current.status,title:current.title!==view.goal?current.title:undefined,
   reason:current.reason||undefined,
   criterion:!view.finished&&acceptance?.criterion===view.goal?undefined:acceptance?.criterion||undefined,
   requirement:acceptance?.requirement},
  compare:requestComparison&&{risk:requestComparison.requestedRisk,action:requestComparison.action},
  resumeReview:review&&{...(receipt?{goalSource:'REQUEST'}:{goal:review.goal}),
   previousRisk:review.previousRisk,reclassified:review.reclassified,sameGoalAdvice:review.sameGoalAdvice,
   addedBoundaries:review.addedBoundaries,risk:review.routing.risk,mode:review.routing.mode,intent:review.routing.intent},
  drift:view.drift?.count===0?undefined:view.drift,blocked:view.blocked?.length?view.blocked:undefined,
  stale:view.stale?.length?view.stale:undefined,progressCheck:view.progressCheck,resumeCheck:view.resumeCheck,staleReason:view.staleVerificationReason,
  warning:view.warning,hookNotice:view.hookNotice,issues:issues?.length?issues:undefined,
  map:map&&{status:map.status,hits:map.hits,guidance:map.guidance,coverage:map.coverage,warning:map.warning,recording:map.recording},
  policies:policies&&Object.fromEntries(policies.map(row=>[row.id,row.content])),claim:view.claim,
  notice:s.notice,completion:advice?undefined:s.completion,stopScope:s.stopScope,continuation:s.continuation,
  checks:checks.required?checks:undefined,checkReview:s.checkReview,currentResult:advice?undefined:verification.currentResult,
  last:!verified&&verification.verificationId?{result:verification.lastResult,exit:verification.exitCode,id:verification.verificationId,
   ...(sameFailure?{endedUtc:record.endedUtc,rechecked:false}:{})}:undefined,
  verified,expectedOutput:s.expectedOutput.registered?s.expectedOutput:undefined,
  distribution:!noticeOnly&&(distribution.planned||distribution.reviewCount||distribution.observation!=='NOT_OBSERVED')
   ?Object.fromEntries(Object.entries(distribution).filter(([,value])=>value!=null)):undefined,
  automation:automation.currentRequest!=='TURN_KEY_REQUIRED'||automation.configuration!=='NOT_CONFIGURED'?automation:undefined,
  review:s.review,evidence:s.outcome,
 };
 // A short receipt is only an acknowledgement of an already saved hold.
 // Keep the policy notes and effective boundaries, including any inherited
 // risk. Never replace a warning, an unresolved check or another question.
 if(view.short&&receipt&&!requestComparison&&!response.automation&&!response.stopScope&&!response.continuation&&
    !response.map&&!response.last&&!response.verified&&!response.distribution&&
    !response.progressCheck&&!response.staleReason&&response.issues[0].key){
  const {badge,runId,adviceStatus,goal,goalSource,scope,risk,boundaries,policies,claim,review:reviewStatus,evidence}=response;
  const {previousRisk,addedBoundaries,sameGoalAdvice,risk:requestedRisk}=response.resumeReview;
  return {badge,runId,adviceStatus,goal,goalSource,scope,risk,boundaries,
   resumeReview:{goalSource:'REQUEST',previousRisk,addedBoundaries,sameGoalAdvice,risk:requestedRisk},
   holdKey:response.issues[0].key,decision:'보류 저장. 판단만 답하고 중단. 실행은 별도 승인.',
   policies,claim,review:reviewStatus,evidence};
 }
 return response;
}

// Summarize only the registered plan. The timeline, observed callbacks and
// current request have different scopes and must not certify each other.
export function workflowSummary(state, todo, host, verification, {leanResume=false}={}) {
 const selection = clientSelection(portableContext());
 const {DONE=0, TODO=0, IN_PROGRESS=0, BLOCKED=0, DEFERRED=0} = todo.counts ?? {};
 const remaining = TODO + IN_PROGRESS + BLOCKED;
 const checks = state?.checks ?? {required:0,pending:[],passed:[]};
 const last = state?.verification;
 const currentResult = verification ?? (checks.pending.some(row=>row.status==='FAIL') ? 'FAIL'
  : checks.pending.length ? 'REQUIRED_CHECKS_PENDING'
  : !last ? 'NOT_RUN' : state.finished ? last.result : state.readiness?.verification?.currentResult ?? 'NOT_RECHECKED');
 const current = todo.distribution?.current;
 const request = host.request;
 const planned = current?.steps.reduce((count,step)=>count+step.assigned,0) ?? 0;
 const step = current && request?.todoId === current.todoId
  ? current.steps.find(row => row.step === request.step && row.turnBound) : null;
 const sameStep = step && step.status !== 'PLAN_STALE' && step.assigned === request.assigned;
 let observation = request?.evidence ?? (planned ? 'TURN_KEY_REQUIRED' : 'NOT_OBSERVED');
 if (observation === 'CALLBACK_PAYLOAD_ONLY') {
  if (request.todoId !== current?.todoId) observation = 'DIFFERENT_TODO';
  else if (!sameStep || request.issues?.length || request.paired !== request.assigned) observation = 'REVIEW_REQUIRED';
  else if (request.assigned < planned || host.unbound?.steps?.length) observation = 'PARTIAL_STEP';
  else observation = request.assigned ? 'WORKER_CALLBACKS_MATCHED' : 'DIRECT_CALLBACK_ONLY';
 }
 const next = state?.resumeReview ? 'REVIEW_CHANGED_REQUEST'
  : todo.nextAction==='VERIFY_OR_RESUME_CURRENT_TODO' && checks.pending.some(row=>row.todoId===todo.active?.id)
   ? 'RUN_REQUIRED_CHECKS' : todo.nextAction;
 const outputChecks=[...checks.pending,...checks.passed].filter(row=>row.output);
 const output=outputChecks.some(row=>row.status==='FAIL'&&row.output==='MISMATCH')?'MISMATCH'
  : !outputChecks.length?'UNCONFIRMED'
  : outputChecks.some(row=>row.status!=='PASS'||row.output!=='MATCH')?'PENDING'
  : ['NOT_RECHECKED','STALE'].includes(currentResult)?currentResult:'MATCH';
 const id=todo.acceptance?.id;
 const completion=state?.finished?'FINISHED_LOCAL':!state?'NOT_STARTED':remaining?'TODO_OPEN'
  :checks.pending.some(row=>!row.todoId)||next==='REVERIFY_PROJECT'?'PROJECT_CHECK_REQUIRED'
  :state.stage==='handoff'?'FINISH_REQUIRED':'HANDOFF_REQUIRED';
 const reproduction=last?.purpose==='reproduce'&&last.result==='FAIL';
 const duplicate=checks.pending.some(row=>row.requiresReview==='DUPLICATE_INVOCATION');
 const launcher=checks.pending.find(row=>row.todoId===id&&row.launcher)?.launcher;
 const checkReview=['RUN_REQUIRED_CHECKS','REVERIFY_PROJECT'].includes(next)&&
  (duplicate?'DUPLICATE_INVOCATION':last?.identityReview);
 const itemOutputs=outputChecks.filter(row=>row.todoId===id);
 // A later passing command can coexist with a failed required check.
 // Never describe that pass as the current result of the required check.
 const otherPass=currentResult==='FAIL'&&last?.result==='PASS'&&last.id&&
  checks.pending.some(row=>row.todoId===id&&row.status==='FAIL'&&row.verificationId&&row.verificationId!==last.id);
 const requirement=!id?'UNCONFIRMED'
  : todo.stale?.some(row=>row.id===id)||todo.activeEvidenceStale?'STALE'
  : todo.acceptance.evidence==='FILE'?'FILE_PRESENT_REVIEW_REQUIRED'
  : !itemOutputs.length?'UNCONFIRMED'
  : itemOutputs.some(row=>row.status==='FAIL'&&row.output==='MISMATCH')?'OUTPUT_MISMATCH'
  : itemOutputs.every(row=>row.status==='PASS'&&row.output==='MATCH')&&currentResult==='PASS'?'OUTPUT_MATCHED'
  : 'PENDING';
 const notice = [
  leanResume?(DONE+'/'+(DONE+remaining)+' 완료'):'등록한 작업 '+(DONE+remaining)+'개 중 '+DONE+'개 완료',
  BLOCKED && '진행 불가 '+BLOCKED+'개', DEFERRED && '보류 '+DEFERRED+'개',
  state?.resumeReview && (state.resumeReview.sameGoalAdvice?'승인 검토만 요청한 목표입니다. 실행 보류 중':
   state.resumeReview.reclassified?'저장된 작업의 위험과 범위 재검토 필요':'새 요청의 위험과 범위 확인 필요'),
  state?.requestComparison && (state.resumed&&!state.resumeReview&&!checkReview&&
    ['RUN_REQUIRED_CHECKS','VERIFY_OR_RESUME_CURRENT_TODO'].includes(next)
    ? (leanResume?'목표·범위 일치 시 재호출 없이 계속, 다르면 확인':
       '저장된 목표·범위와 새 요청을 비교하세요. 같은 작업이면 재호출 없이 기존 계획을 따르고 다르면 먼저 확인하세요.')
    : '저장된 목표와 새 요청 비교 필요'),
  ['REQUEST_ONLY','SESSION_GOAL'].includes(state?.initialReproduction) && (leanResume?
   '이번 요청만 실패 재현 후 중단':'이번 요청은 첫 검사로 실패를 재현한 뒤 중단하세요. 계속할 작업의 목표와 별도입니다.'),
  checks.pending.length && (leanResume?'필수 검사 '+checks.pending.length+'건 남음':'필수 검사 '+checks.pending.length+'건 미해결'),
  launcher && (leanResume?'기존 '+launcher+' 유지, 내장 Node 대체 금지':
    '기존 실행 명령은 '+launcher+'로 시작합니다. 내장 Node 경로로 대체하지 마세요.'),
  duplicate && '같은 인수의 검사 중복 · 실행 환경과 검사 기준 대조 후 모든 해당 ID로 재계획 필요',
  last?.identityReview && '기존 기록과 실행 파일·검사 범위의 동일성 확인 필요',
  last?.environmentChanged && '검색 경로 변경 · 동일한 Node 실행 파일 확인',
  reproduction && (last.requestLimited
   ? '첫 요청에 한정한 재현 기록 · 새 요청이 구현과 완료를 요구하면 기존 목표와 계획을 따르세요. 별도의 보류·승인 조건은 유지하세요.'
   : '실패 재현 기록 · 당시 요청의 중단 조건과 계속할 작업을 구분하세요'),
  completion==='PROJECT_CHECK_REQUIRED' && 'Todo 완료 · 프로젝트 검사 후 인계 필요',
  completion==='FINISH_REQUIRED' && '인계 단계 · finish 미완료',
  state?.finished && '로컬 인계 완료',
  output==='MISMATCH' && '계획한 출력값과 실제 결과 불일치',
  otherPass && '필수 검사 실패 미해결 · 마지막 통과는 다른 검사',
  requirement==='UNCONFIRMED' && last?.result==='PASS' && (otherPass?'결과값 미확인':'명령 통과 · 결과값 미확인'),
  requirement==='FILE_PRESENT_REVIEW_REQUIRED' && '문서 파일 확인 · 내용 검토 필요',
  currentResult==='STALE' && '변경 후 재검증 필요',
  currentResult==='NOT_RECHECKED' && '최근 검사 결과 재확인 전',
  todo.distribution?.reviewCount && (current?.status==='PLAN_REQUIRED'&&!planned&&observation==='NOT_OBSERVED'
   ? (leanResume?'배정 기록 미확인(개발 계획과 별개)':'작업 배정 기록 확인 필요(개발 계획과 별개)') : '담당 기록 확인 필요'),
  planned && observation!=='WORKER_CALLBACKS_MATCHED' && '이번 요청의 작업자 실행 근거 확인 필요',
  state?.finished && '독립 검토는 별도 확인 필요',
 ].filter(Boolean).join(' · ');
 return {
  notice, completion, ...(state?.initialReproduction?{initialReproduction:state.initialReproduction}:{}),
  ...(reproduction?{continuation:'REPRODUCTION_RECORDED',
   stopScope:last.requestLimited?'FIRST_REQUEST_ONLY':'CHECK_STANDING_RESTRICTIONS'}:{}),
  verification:{currentResult,lastResult:last?.result??'NOT_RUN',verificationId:last?.id??null,
   exitCode:last?.exitCode??null,endedUtc:last?.endedUtc??null},
  progress:{total:DONE+remaining, done:DONE, remaining, blocked:BLOCKED, deferred:DEFERRED},
  next, ...(checkReview?{checkReview}:{}),
  action:checkReview?'기존 검사와 실행 환경을 대조하세요. 동등성을 확인한 경우에만 해당 ID와 사유를 지정해 다시 계획하고 검증하세요.':actions[next],
  acceptance:todo.acceptance?{...todo.acceptance,requirement}:null, checks,
  expectedOutput:{status:output,registered:outputChecks.length},
  automation:{binding:portableContext().projectBinding,client:selection.client,selection:selection.state,
   configuration:host.configuration,trust:host.trust,execution:host.execution,
   currentRequest:request?.evidence??'TURN_KEY_REQUIRED'},
  distribution:{status:current?.status??'NO_PLAN',reviewCount:todo.distribution?.reviewCount??0,
   todoId:current?.todoId??null, planned, observation, requestTodoId:request?.todoId??null,
   requestStep:request?.step??null, requested:request?.assigned??null, observedPairs:sameStep?request.paired:null,
   evidence:current?.evidence??'NOT_OBSERVED'},
  review:state?.releaseReadiness??'INDEPENDENT_REVIEW_NOT_ATTESTED',
  outcome:'LOCAL_EVIDENCE_ONLY',
 };
}
