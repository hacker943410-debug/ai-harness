import {portableContext} from './io.mjs';
import {clientSelection} from './client-selection.mjs';

// Summarize only the registered plan. The timeline, observed callbacks and
// current request have different scopes and must not certify each other.
export function workflowSummary(state, todo, host, verification) {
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
 const notice = [
  '등록한 작업 '+(DONE+remaining)+'개 중 '+DONE+'개 완료',
  BLOCKED && '진행 불가 '+BLOCKED+'개', DEFERRED && '보류 '+DEFERRED+'개',
  state?.resumeReview && (state.resumeReview.reclassified?'저장된 작업의 위험과 범위 재검토 필요':'새 요청의 위험과 범위 확인 필요'),
  state?.requestComparison && '저장된 목표와 새 요청 비교 필요',
  checks.pending.length && '필수 검사 '+checks.pending.length+'건 미해결',
  currentResult==='STALE' && '변경 후 재검증 필요',
  currentResult==='NOT_RECHECKED' && '최근 검사 결과 재확인 전',
  todo.distribution?.reviewCount && '담당 기록 확인 필요',
  planned && observation!=='WORKER_CALLBACKS_MATCHED' && '이번 요청의 작업자 실행 근거 확인 필요',
  state?.finished && '독립 검토는 별도 확인 필요',
 ].filter(Boolean).join(' · ');
 return {
  notice, verification:{currentResult,lastResult:last?.result??'NOT_RUN',verificationId:last?.id??null,
   exitCode:last?.exitCode??null,endedUtc:last?.endedUtc??null},
  progress:{total:DONE+remaining, done:DONE, remaining, blocked:BLOCKED, deferred:DEFERRED},
  next, acceptance:todo.acceptance??null, checks,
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
