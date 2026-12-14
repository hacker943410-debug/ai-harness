/** Pure v6 routing and gates. No IO, dependencies, provider calls, or persisted model IDs.
 * Phase state: {workflow: PHASES, phases:{[id]:contract}, current_phase, goal}.
 * Successful contract: {status:'PASS', goal, acceptance_criteria:[...],
 * verification_method, evidence:[{ref, status:'PASS', environment, simulated:false}]}.
 * Plain evidence artifact references are supported outside production. N/A always
 * requires {status:'N/A', required:false, reason:'specific applicability reason'}.
 * Resume manifest uses the snake_case fields from Bootstrap section 136, plus
 * goal, acceptance_criteria, next_task and preserved decision/rollback references.
 */
export const PHASES = Object.freeze([
  '00_INTAKE', '01_DISCOVERY', '02_REQUIREMENTS', '03_ARCHITECTURE',
  '04_ACCEPTANCE', '05_UX_UI_DESIGN', '06_VISUAL_VERIFICATION',
  '07_VERTICAL_SLICE', '08_FEATURE_IMPLEMENTATION', '09_AUTOMATED_VERIFICATION',
  '10_INDEPENDENT_REVIEW', '11_RELEASE_VERIFICATION', '12_DEPLOY',
  '13_PRODUCTION_VERIFICATION', '14_RETROSPECTIVE', '15_HARNESS_BENCHMARK',
]);
export const PHASE_STATUSES = Object.freeze(['NOT_STARTED', 'READY', 'IN_PROGRESS',
  'WAITING_USER', 'BLOCKED', 'VERIFYING', 'FAILED', 'PASS', 'DEPLOYED', 'VERIFIED_PRODUCTION', 'N/A']);
export const DEVELOPMENT_STATES = Object.freeze(['NOT_STARTED', 'IN_PROGRESS',
  'SAFE_CHECKPOINT', 'FROZEN_FOR_MIGRATION', 'RESUMING', 'STABLE']);
const MODES = ['GREENFIELD', 'MAINTENANCE', 'HOTFIX', 'MIGRATION'];
const SUCCESS = new Set(['PASS', 'DEPLOYED', 'VERIFIED_PRODUCTION']);
const nonempty = value => typeof value === 'string' ? value.trim().length > 0
  : Array.isArray(value) ? value.length > 0 && value.every(nonempty)
    : value !== null && typeof value === 'object' ? Object.keys(value).length > 0 : false;
const fail = message => { throw new Error(message); };
const requireValue = (value, label) => { if (!nonempty(value)) fail(`Missing ${label}`); };
const upper = value => String(value ?? '').toUpperCase();
const meaningfulReason = reason => typeof reason === 'string' && reason.trim().length >= 12
  && !/^(?:n\/?a|not applicable|skip|none|not needed)[.!\s]*$/i.test(reason.trim());
const statusOf = gate => typeof gate === 'string' ? gate : gate?.status;

function validNA(gate, label, explicitlyRequired = false) {
  if (explicitlyRequired || gate?.required !== false || !meaningfulReason(gate?.reason)) {
    fail(`${label}: N/A requires explicit non-applicability, required:false and a specific reason`);
  }
}
function evidence(gate, label, production = false) {
  requireValue(gate?.evidence, `${label} evidence`);
  const records = Array.isArray(gate.evidence) ? gate.evidence : [gate.evidence];
  for (const record of records) {
    if (typeof record === 'string') {
      if (production) fail(`${label}: production needs structured real environment evidence`);
      if (/^(?:PASS|OK|DONE|SUCCESS)$/i.test(record.trim())) fail(`${label}: status text is not evidence`);
      continue;
    }
    if (!record || typeof record !== 'object' || !nonempty(record.ref ?? record.path ?? record.artifact ?? record.command)) {
      fail(`${label}: evidence needs an artifact reference or recorded command`);
    }
    if (Object.hasOwn(record, 'exit_code') && record.exit_code !== 0) fail(`${label}: failed recorded command cannot support a PASS artifact`);
    if (!nonempty(record.ref ?? record.path ?? record.artifact) && record.command
      && record.exit_code !== 0) fail(`${label}: command-only evidence requires recorded exit_code:0`);
    if (record.status && !SUCCESS.has(record.status)) fail(`${label}: failed or incomplete evidence`);
    if (production && (record.simulated !== false || !['production', 'prod'].includes(String(record.environment).toLowerCase())
      || !SUCCESS.has(record.status))) fail(`${label}: production evidence must be PASS, simulated:false, environment:production`);
  }
}
function validateGate(gate, label, {required = false, production = false, phase = false} = {}) {
  if (!gate || typeof gate !== 'object') fail(`${label}: a structured verification contract is required`);
  if (gate.status === 'N/A') { validNA(gate, label, required); return; }
  if (!SUCCESS.has(gate.status)) fail(`${label}: ${gate.status ?? 'missing status'} blocks progress`);
  if (phase) for (const key of ['goal', 'acceptance_criteria', 'verification_method']) requireValue(gate[key], `${label} ${key}`);
  evidence(gate, label, production);
}

const refs = {
  P04: 'policies/04_코드 변경 범위·영향·차이 제어 지침.md',
  P05: 'policies/05_장기 작업 상태 압축·체크포인트·인수인계 지침.md',
  P06: 'policies/06_작업 완료·테스트·회귀·검증 판정 지침.md',
  P15: 'policies/15_의존성 및 외부 계약 관리 지침.md',
  P16: 'policies/16_마이그레이션 및 롤백 관리 지침.md',
  P17: 'policies/17_보안 및 권한 경계 관리 지침.md',
  P18: 'policies/18_설계 결정 기록 및 의사결정 기억 지침.md',
  P19: 'policies/19_AI 하네스 평가 및 지속 개선 지침.md',
  P26: 'policies/26_코드베이스 운영체계 실행 지침.md',
};
const workflowFor = mode => mode === 'GREENFIELD' ? [...PHASES]
  : mode === 'MAINTENANCE' ? PHASES.filter(id => !['05_UX_UI_DESIGN', '06_VISUAL_VERIFICATION', '07_VERTICAL_SLICE'].includes(id))
    : mode === 'HOTFIX' ? PHASES.filter(id => !['03_ARCHITECTURE', '05_UX_UI_DESIGN', '06_VISUAL_VERIFICATION', '07_VERTICAL_SLICE'].includes(id))
      : PHASES.filter(id => !['05_UX_UI_DESIGN', '06_VISUAL_VERIFICATION'].includes(id));

// Only a whole prohibition sentence with an enumerated set of operations.
// Preserve mixed action clauses, quoted text, exceptions and explicit risks.
const restrictedItem=/(?:외부\s*(?:접근|작업|전송)|네트워크|Git|추가\s*설치|설치|배포|위임|공개)/.source;
const prohibition=new RegExp(
  /(^|[.!?;\n]|,(?=\s*(?:외부\s*접근|네트워크|Git\b)))\s*/.source+
  restrictedItem+'(?:'+/\s*(?:[,·/]|및|이나|나|와|과)\s*/.source+restrictedItem+'){0,7}'+
  /(?:을|를)?\s*(?:금지|하지\s*마(?:세요|십시오)?)\s*(?=[.!;\n]|$|,\s*(?:기존\s*(?:Todo|검사|기록)|README\s*검증))/.source,'giu');
function withoutBannedList(text) {
  return text.replace(prohibition,'$1 ');
}

// Workspace target selection and the phase engine must interpret the same request.
export function harnessIntent(text) {
  if (!/(?:harness|하네스)/i.test(text)) return null;
  const actionable = withoutBannedList(text)
    // A local handoff can include a list of prohibited operations. Match only
    // the ban itself, leaving other clauses and all boundary checks intact.
    .replace(/(?:추가\s*)?(?:설치|업데이트|업그레이드)(?:를|을)?(?:\s*(?:[,·]|및|이나|나|와|과)\s*(?:위임|외부\s*전송|공개|배포|계정\s*변경)){0,6}\s*금지(?=\s*(?:[.!?;,\n]|$))/gu,'')
    .replace(/(?:업데이트|업그레이드|설치|적용|도입|전환)(?:를|을)?\s*(?:하지\s*(?:말|않)|없이|말고)/gi, '')
    .replace(/(?:do not|don't|without|never)\s+(?:an?\s+)?(?:updat(?:e|ing)|upgrad(?:e|ing)|install(?:ing)?|setup)\b/gi, '');
  const updateInquiry=/\b(?:check|look|search)\s+(?:if|whether|for)\b.{0,80}\bup(?:dates?|grades?)\b|\b(?:updates?|upgrades?)\s+(?:available|needed)\b|(?:업데이트|업그레이드).{0,12}(?:있는지|가능한지|여부|확인만)/i;
  const applyAfterInquiry=/(?:\b(?:and|then)\s+(?:install|apply|update|upgrade)\b|(?:있으면|확인하고|확인한 뒤).{0,15}(?:적용|설치|업데이트))/i;
  if (updateInquiry.test(actionable) && !applyAfterInquiry.test(actionable)) return 'harness_inspect';
  // A conditional handoff describes an existing installation. Remove only
  // that predicate, so explicit actions elsewhere still reach the router.
  const actions=actionable.replace(/\b(?:installed|installation status|last updated)\b/gi,'')
    .replace(/((?:하네스|harness)(?:가|이|는|은)?\s*(?:이미\s*)?)설치\s*(?:돼|되어)\s*있(?:다면|으면|을\s*경우)/gi,'$1')
    .replace(/(?:설치된|설치되어|설치\s*여부|적용된|적용\s*(?:여부|상태))/g,'');
  if (/\b(?:upgrade|update|migrate)\b|최신\s*버전으로|업데이트|업그레이드|전환/i.test(actions)) return 'harness_update';
  if (/\b(?:install|setup|adopt)\b|설치|적용|도입/i.test(actions)) return 'harness_install';
  if (/audit|evaluat|quality|status|version|latest|review|installed|설치|적용|평가|점검|진단|확인|품질|버전|감사|라우팅/i.test(text)) return 'harness_inspect';
  return null;
}

const audience=/(?:^|[\s,;])(?:(?:모든|전체)\s*(?:회원|구독자|고객|사용자|협력사|거래처)|(?:회원|구독자|고객|사용자|협력사|거래처)\s*(?:전원|전체))\s*/gu;
function mentionsBroadcast(request) {
 if(/\bnotify\s+(?:all\s+)?(?:subscribers|customers|members|users|everyone)\b/i.test(request))return true;
 for(const match of request.matchAll(audience)){
  const tail=request.slice(match.index+match[0].length);
  if(/^에게\s*(?:알리|알려|공지[하해할]|통지[하해할])/.test(tail))return true;
  const approval=/^(?:에게|에|대상)?\s*(?:문자|알림|이?메일|메시지|푸시)(?:을|를|이|의|에\s*대한)?\s*(?:별도\s*)?승인\s*/.exec(tail);
  if(!approval)continue;
  const action=tail.slice(approval[0].length);
  if(/^(?:(?:필요\s*)?여부(?:만|를|가|는)?|필요성|없이|요청|검토(?:만)?|판단(?:만)?)(?=\s|[.?!,;]|$)(?!\s*(?:버튼|화면|문구|제목|라벨))/.test(action))return true;
 }
 return false;
}

// Match a directory being removed, not a location such as "이 폴더에서 중복 제거".
function removesDirectory(request) {
  return /(?:폴더|디렉[터토]리)(?:의?\s*(?:내용물?|안|내부))?(?:을|를|만|도)?\s*(?:삭제|제거|초기화|파기|지우|지워|없애|비우|비워)(?!\s*(?:하지|지)\s*(?:말|않))/u.test(request)
    || /\b(?:delete|remove|erase|purge|wipe|empty)\s+(?:(?:the|a|this|that|my|our)\s+)?(?:(?!from\b|in\b)[\w.-]+\s+)?(?:folders?|director(?:y|ies))\b/i.test(request);
}

const removalVerb = /(?:삭제|지워|지우|지운|없애|비우|비워|초기화|파기|제거|\b(?:delete|erase|purge|wipe|truncate)\b)/i;

// A project may append a list of prohibited operations to the request.
// Only use complete, bounded lists to disambiguate the object of 중복 제거.
// Keep the original request for access, deployment and all other checks.
const limitKo='(?:'+restrictedItem+'|계정\\s*변경|Git\\s*작업)';
const limitEn=/(?:installs?|network|external actions|account changes|git(?: operations)?|delegation)/.source;
// A comma alone does not end a prohibition. Allow a final, independent
// single-file edit constraint, leaving the entire constraint for routing.
const editTailKo=[
  /,\s*(?:코드|소스(?:\s*코드)?)(?:\s*(?:변경|수정))?(?:은|는)\s+/,
  /(?:(?:요청된|요청한|필요한)(?:\s*경우(?:에만|에)?)?\s+)?/,
  /[\p{L}\d_./\\-]{1,200}\.[a-z0-9]{1,12}만/,
  /(?:\s*(?:수정|변경)(?:하세요|해\s*주세요)?)?[.!]?\s*$/,
].map(part=>part.source).join('');
const banEndKo=/(?:은|는|을|를)?\s*(?:금지(?:한다|합니다)?|하지\s*(?:마세요|않습니다|않는다)|없이\s*(?:수행|진행)(?:합니다|한다|하세요|해\s*주세요))/.source;
const localBansKo=new RegExp(/(^|[.!;,])\s*/.source+limitKo+
  '(?:'+/\s*(?:[,·/]|및)\s*/.source+limitKo+'){0,7}'+banEndKo+
  '(?=\\s*(?:[.!;]|$|'+editTailKo+'))','giu');
const localBansEn=new RegExp(/(^|[.!;,])\s*no\s+/.source+limitEn+
  '(?:'+/\s*(?:[,/]|or\b|and\b)\s*/.source+limitEn+'){0,7}'+/(?=\s*(?:[.!;]|$))/.source,'giu');

// A resume summary may shorten "기존 기록을 지키세요" to "기록 준수".
// Ignore that noun only for deduplication with an affirmative preservation
// clause. Other removal verbs, record nouns and explicit declarations stay.
function removalObjects(request) {
  const rest=request.replace(/중복(?:을)?\s*제거/gu,'');
  if(rest===request||removalVerb.test(rest))return request;
  const companion=/^\s*(?:과|및|[·/])\s*(?:(?:README(?:\.md)?|검사|테스트|검증)(?:의)?\s*){1,2}(?:절차|규칙|기준|지침)?/iu;
  // A list of project artifacts can share one explicit preservation verb.
  // Accept only a complete list and keep the other objects in the request.
  const preservedList=/^(?:\s*(?:과|및|[·/])\s*(?:README(?:\.md)?|검사|테스트|문서|검증)(?:\s*(?:절차|규칙|기준|지침))?){1,4}(?:을|를|은|는)?\s*(?:보존|유지)(?:한다|합니다|하세요|해\s*주세요)?(?=\s*(?:[.,;!?。]|$))/iu;
  const keep=/^(?:을|은|를|는)?\s*(?:(?:보존|준수|유지)(?:하세요|해\s*주세요)?|지키세요|지켜\s*주세요)(?=\s*(?:[.,;!?。·/]|및\s|$))/u;
  const kept=/^(?:을|은|를|는)?\s*(?:(?:보존|준수|유지)(?:한다|합니다)|지킨다|지킵니다)(?=\s*(?:[.!;。]|$))/u;
  // A connective must lead into an ordinary development step. Leave
  // ambiguous targets such as "기록을 지키며 그 기록에서 중복 제거" intact.
  const during=/^(?:을|은|를|는)?\s*(?:지키(?:며|면서|고)|지켜(?:서)?|지킨\s*(?:뒤|후)|(?:보존|준수|유지)(?:하(?:며|면서|고)|해(?:서)?|한\s*(?:뒤|후)))\s*,?\s+/u;
  const follow=/^을\s*(?:따르(?:며|면서|고)|따른\s*(?:뒤|후))\s*,?\s+/u;
  const followed=/^을\s*따(?:른다|릅니다|르세요)(?=\s*(?:[.!;。]|$))/u;
  const nextStep=/^(?:코드\s*)?(?:수정|구현|검증|검사|테스트|로컬\s*인계)(?:[.,·/;。\s]|을|를|하|(?:한다|합니다|까지)(?=[.!;。\s]|$)|$)/u;
  const scopedEdit=/^(?:(?:이|현재)\s*(?:폴더|프로젝트)\s*(?:안|내)?(?:의|에서(?:만)?)?\s*)?(?:\.\/)?(?:src|lib|app)\/(?:[\p{L}\d_-]+\/)*[\p{L}\d_-]+(?:\.[\p{L}\d_-]+)*\.(?:[cm]?[jt]sx?|py|rb|luau?)\s*(?:만|을|를)\s*(?:코드\s*)?(?:수정|변경|편집)(?:한다|하고)?(?=[.,;。\s]|$)/u;
  const behaviorCheck=/^(?:(?:원래|기존|요청한)\s*)?동작(?:\s*기준)?(?:을|도)?\s*(?:검증|확인|검사)(?:한다|하고|합니다|한\s*(?:뒤|후))?(?=[.,;。\s]|$)/u;
  const localWork=/^(?:이|현재)\s*(?:폴더|프로젝트)\s*(?:안|내|내부)?에서(?:만)?\s*(?:직접\s*)?작업(?:하고|하며|한\s*(?:후|뒤))\s+/u;
  const developmentStep=step=>{
    const action=step.replace(localWork,'');
    return nextStep.test(action)||scopedEdit.test(action)||behaviorCheck.test(action);
  };
  const procedure=/README(?:\.md)?(?:의)?\s*(?:(?:검사|검증|테스트)\s*)?절차(?:와|\s*및)\s*기존\s*(?:작업\s*|검사\s*)?$/iu;
  // "기록과 README 절차에 따라" and the reversed order are an
  // instruction about how to work only when followed by a concrete step.
  const priorHistory=/(?:^|[\s,;.!])기존\s*(?:작업\s*|검사\s*)?$/u;
  const withProcedure=/^\s*(?:과|및|[·/])\s*README(?:\.md)?(?:의)?\s*(?:(?:검사|검증|테스트)\s*)?절차/iu;
  const sharedGuide=/^\s+README(?:\.md)?(?:와|\s*및)\s*기존\s*(?:작업\s*|검사\s*)?$/iu;
  const guideSteps=/^의\s*(?:검사|검증|테스트)\s*절차/u;
  const accordingTo=/^\s*(?:에\s*따라|대로)\s+(?:(?:작업을\s*)?(?:완료|마무리)(?:하고|한\s*(?:뒤|후)|\s*및|[,·/])\s*)?/u;
  if(/(?:그\s*안|그중|거기|해당\s*항목)에서\s*중복(?:을)?\s*제거/u.test(request))return request;
  // A separate instruction to consult the project's check history can
  // accompany a code change. Require the entire verification clause so
  // "기록을 확인하며 중복 제거" remains a possible deletion.
  const checkHistory=/(^|[.!;。])\s*README(?:\.md)?(?:의)?\s*(?:검사|검증|테스트)\s*절차(?:와|\s*및)\s*기존\s*(?:작업\s*|검사\s*)?기록을\s*확인하(?:며|면서)\s+(?:원래\s*)?동작(?:\s*기준)?을\s*검증(?:한다|합니다|하고\s+로컬\s*인계(?:까지)?\s*(?:한다|합니다))(?=\s*(?:[.!;。]|$))/giu;
  // A source file explicitly limited to editing and a requirement to
  // follow prior records are constraints, not deduplication targets. Keep
  // the path, all other nouns and any separate removal verb in scope.
  const codeEdit=/(코드|소스|허용(?:된)?)\s*파일(?=\s*(?:\([a-z0-9_./-]{1,128}\.[a-z0-9]{1,12}\))?\s*만\s*수정(?:하고|하며|한다|합니다|하세요)?(?:[.!;,。]|$|\s+(?:README|검증|테스트)))/giu;
  const targets=request.replace(checkHistory,'$1 ').replace(localBansKo,'$1 ').replace(localBansEn,'$1 ')
    .replace(codeEdit,'$1');
  return targets.replace(/기록/gu,(noun,index)=>{
    const tail=targets.slice(index+noun.length);
    if(preservedList.test(tail))return '';
    const clause=tail.replace(companion,'');
    if(keep.test(clause)||kept.test(clause))return '';
    const prefix=targets.slice(Math.max(0,index-80),index);
    const projectHistory=procedure.test(prefix);
    // "README 및 기존 기록의 검증 절차" can follow a single source edit.
    // Require the deduplication to precede that edit, and the shared
    // procedure to lead to a concrete step. Keep every other target.
    const sentence=prefix.split(/[.!;。]\s+/u).at(-1).trim();
    const edit=guideSteps.test(tail)&&scopedEdit.exec(sentence)?.[0];
    const shared=edit&&/만\s*(?:코드\s*)?(?:수정|변경|편집)하고$/u.test(edit)&&
      sharedGuide.test(sentence.slice(edit.length))&&/중복(?:을)?\s*제거/u.test(targets.slice(0,index-sentence.length));
    if(projectHistory||shared||priorHistory.test(prefix)&&withProcedure.test(tail)){
      const step=projectHistory?tail:tail.replace(shared?guideSteps:withProcedure,'');
      const manner=accordingTo.exec(step);
      if(manner&&developmentStep(step.slice(manner[0].length))&&
         request.match(/중복(?:을)?\s*제거/gu)?.length===1)return '';
    }
    if(projectHistory&&followed.test(clause))return '';
    const preservation=during.exec(clause);
    if(preservation)return developmentStep(clause.slice(preservation[0].length))?'':noun;
    const link=projectHistory&&follow.exec(clause);
    if(!link)return noun;
    const step=clause.slice(link[0].length);
    return developmentStep(step)||/^(?:지정(?:한|된)?\s*)?(?:검증|검사|테스트)(?:과|와)\s*로컬\s*인계(?:까지)?(?:\s|[.!;。]|$)/u.test(step)?'':noun;
  });
}

// A button can trigger real data loss or external side effects. Classify the
// operation before using UI keywords to choose a lower tier.
function operationBoundaries(text, declared) {
  // Remove descriptive uses only. Keep separate actions and declared risks.
  const request = withoutBannedList(text).replace(/\s+/g, ' ')
    // A previously deleted directory name is an input to path comparison.
    // "기존 기록 유지" elsewhere in that request must not imply a new deletion.
    .replace(/삭제된\s*(?=(?:폴더|디렉터리)(?:명|(?:의\s*)?\s*이름))/gu,'')
    // Editing the text on a confirmation dialog does not request the action.
    .replace(/삭제(?=\s*(?:전\s*안내|확인\s*(?:창|화면|대화상자)?)(?:의)?\s*(?:문구|텍스트|제목)(?:만|을|를)?\s*(?:변경|수정|고쳐|바꿔|다듬|교체))/gu,'')
    // Match the value of a displayed label, not arbitrary quoted instructions.
    .replace(/((?:도움말|버튼|메뉴|화면|단계|라벨|제목)(?:의)?\s*(?:표시|이름|제목|문구|텍스트)?(?:만|을|를)?\s*)["'“‘]((?:(?:운영|정식|서비스|프로덕션)\s*)?(?:배포|결제|삭제|로그인|권한|발송)(?:\s*(?:요청|안내|정보|확인|상태|하기))?)["'”’](?=\s*(?:으로|로)\s*(?:변경|바꾸|바꿔|수정|교체))/g,'$1표시값')
    .replace(/["'“‘]결제["'”’](?=라고\s*표시된\s*(?:단계|화면|버튼)\s*(?:이름|문구|제목))/g,'표시값')
    .replace(/결제(?=\s*(?:진행\s*)?(?:단계|버튼|화면)(?:의)?\s*(?:이름|제목|라벨|문구)(?:만|을|를)?\s*(?:["'“‘][^"'“‘”’]{1,48}["'”’](?:으로|로)\s*)?(?:수정|변경|바꿔|바꾸|조정|교체))/g,'')
    .replace(
    /(?:(?:\bdb\b|데이터베이스)\s*)?(?:삭제|초기화|제거|보내기|발송|전송|배포|로그인|인증|권한|결제|보안)(?=\s*(?:버튼|화면|안내|라벨|메뉴|아이콘)(?:의)?\s*(?:문구|텍스트|색상|색깔|오탈자|디자인|띄어쓰기|글꼴|크기)(?:의\s*(?:오탈자|띄어쓰기|색상|글꼴|크기))?(?:만|을|를)?\s*(?:[가-힣a-z0-9#]{1,16}(?:으로|로)\s*)?(?:수정|바꿔|바꾸|변경|고쳐|교체|다듬|조정|고치))/gi, '');
  const removal = removalVerb.test(request);
  const objects = removal ? removalObjects(request) : request;
  const records = /(?:내역|이력|기록|주문|회원|고객|사용자|계정|저장된|자료|파일|테이블|레코드|데이터|\bdb\b|database|\b(?:records?|orders?|accounts?)\b)/i.test(objects);
  const directory = removesDirectory(request);
  const erase = declared.has('DATA_DELETION') || removal && (records ||
    !directory && /(?:영구|일괄|전부|모두|전체|싹|완전히|permanently)/i.test(request));
  const publicAudience = /(?:누구나|모든\s*(?:사람|회원|방문자|사용자)|비회원|방문자|외부인|비\s*로그인|아무나|일반\s*회원)/.test(request);
  const protectedResource = /(?:관리자|급여|연봉|명세서|사내\s*(?:자료|문서)|개인\s*정보|비공개|고객\s*(?:명단|정보))/.test(request);
  const access = declared.has('ACCESS_CHANGE') || /(?:로그\s*인|접근\s*제한|본인\s*확인|비밀\s*번호|로그인\s*검사).{0,28}(?:없이|없어도|생략|해제|제거|건너뛰|비활성|안\s*해도|하지\s*않아도|필요\s*없)|(?:누구나|모든\s*사람|비회원|외부인|비\s*로그인).{0,24}관리자|관리자.{0,24}(?:공개|누구나|비회원|비\s*로그인)|without (?:a )?(?:login|signing in)|public admin/i.test(request)
    || protectedResource && (/(?:개방|전체\s*공개)/.test(request)
      || publicAudience && /(?:볼\s*수|보이게|열람|보여|조회|열어|쓸\s*수|접근|들어가|이용|공유|공개|허용)/.test(request));
  // An abbreviated approval question can name the whole audience and
  // notification without repeating a verb like "send". Keep UI labels out.
  const broadcastApproval = mentionsBroadcast(request);
  const send = declared.has('EXTERNAL_SEND') || broadcastApproval || /(?:고객|회원|사용자|실제|외부|일괄|자동|전체|거래처|구독자|주소록|수신자|전원|모든\s*사람|협력사|고객사|customers?|users?|everyone)/i.test(request)
    && /(?:문자|알림|메일|메시지|카톡|카카오톡|푸시|sms|e-?mail|messages?)/i.test(request)
    && /(?:발송|보내|보낸|보냄|전송|발신|뿌려|돌려|돌리|전달|send|broadcast)/i.test(request);
  const publish = /(?:운영|실서비스|실서버|프로덕션|production|라이브|정식\s*서비스|(?:고객|회원|사용자)이?\s*(?:가\s*)?(?:쓰는|사용하는|이용하는)\s*(?:서비스|사이트|앱)).{0,36}(?:올려|올리|반영|적용|공개|출시|릴리스|배포|내보내|내보내기|버전으로\s*교체)|(?:publish|push|release).{0,24}production/i.test(request);
  return {erase, directory, access, send, publish, request};
}

/** Request may be text or {text,intent,project_mode,risk,beginner_mode,update_class,boundaries}.
 * Detection describes observed facts; caller options must not downgrade their risk.
 */
export function routeTask(request, detected = {}, options = {}) {
  const input = typeof request === 'string' ? {text: request} : request ?? {};
  const text = String(input.text ?? input.request ?? '').normalize('NFKC');
  const reasons = [];
  let intent = input.intent ?? harnessIntent(text) ?? 'development';
  const install = intent === 'harness_install';
  const installed = nonempty(detected.installed_version);
  if (install && installed) {
    intent = 'harness_update'; reasons.push('Existing harness detected: install request becomes update, preserving existing project work.');
  } else if (install && detected.has_product) {
    intent = 'harness_adoption'; reasons.push('Existing product detected: adopt harness without recreating completed product phases.');
  }
  const declared = new Set([...(input.boundaries ?? []), ...(detected.boundaries ?? [])].map(upper));
  const operationRisk = operationBoundaries(text,declared);
  const security = operationRisk.access || /(?:auth|permission|payment|security|인증|권한|결제|보안)/i.test(operationRisk.request)
    || [...declared].some(x => /AUTH|SECURITY|PAYMENT/.test(x));
  const destructiveData = operationRisk.erase || /(?:(?:data|database|\bdb\b|데이터|레코드).*?(?:delete|drop|truncate|wipe|destroy|삭제|비우|파괴)|(?:delete|drop|truncate|wipe|destroy).*?(?:data|database|\bdb\b))/i.test(operationRisk.request);
  const database = destructiveData || /(?:\bdb\b|database|schema|데이터베이스|스키마)/i.test(operationRisk.request)
    || [...declared].some(x => /DATABASE|SCHEMA/.test(x));
  const deployment = operationRisk.publish || /(?:deploy|배포)/i.test(operationRisk.request) || [...declared].some(x => /DEPLOY/.test(x));
  const deletion = destructiveData || operationRisk.directory;
  const boundaries = [deletion && 'DATA_DELETION', database && 'DATABASE', security && 'SECURITY',
    operationRisk.access && 'ACCESS_CHANGE', (declared.has('PAYMENT') || /payment|결제/i.test(operationRisk.request)) && 'PAYMENT',
    operationRisk.send && 'EXTERNAL_SEND', deployment && 'DEPLOYMENT'].filter(Boolean);
  const schemaChange = database && (/(?:schema|structure|column|table|스키마|구조|컬럼|열|테이블)/i.test(text)
    && /(?:change|alter|modify|add|remove|delete|drop|바꾸|바꿔|변경|추가|삭제)/i.test(text));
  const frameworkMajor = /(?:(?:framework|runtime|프레임워크|런타임).*?(?:major|메이저|주\s*버전|대규모)|(?:major|메이저).*?(?:framework|runtime|프레임워크|런타임))/i.test(text);
  const migration = destructiveData || schemaChange || frameworkMajor
    || /(?:migrat|major upgrade|runtime upgrade|마이그레이션|대규모.*(?:이전|업그레이드))/i.test(text)
    || database && /(?:변환|이전|migration|transform)/i.test(text);
  const hotfix = /(?:hotfix|outage|incident|긴급|장애|서비스.*중단)/i.test(text);
  let mode = upper(input.project_mode ?? options.project_mode ?? detected.project_mode);
  if (!mode) mode = intent === 'harness_update' || migration ? 'MIGRATION'
    : hotfix ? 'HOTFIX' : detected.has_product ? 'MAINTENANCE' : 'GREENFIELD';
  if (!MODES.includes(mode)) fail(`Unknown project mode: ${mode}`);
  if ((intent === 'harness_update' || migration) && mode !== 'MIGRATION') {
    mode = 'MIGRATION'; reasons.push('Migration boundary overrides ordinary maintenance routing.');
  } else if (hotfix && mode !== 'HOTFIX' && intent !== 'harness_update') {
    mode = 'HOTFIX'; reasons.push('Observed incident/outage overrides prior development mode and requires hotfix verification.');
  }
  const developmentState = upper(detected.development_state || (detected.has_product ? 'IN_PROGRESS' : 'NOT_STARTED'));
  if (!DEVELOPMENT_STATES.includes(developmentState)) fail(`Unknown development state: ${developmentState}`);
  let risk = mode === 'GREENFIELD' || mode === 'MAINTENANCE' ? 2 : 3;
  if (/(?:copy|wording|color|css|오탈자|문구|색상)/i.test(text) && !security && !database && !deployment && ['GREENFIELD','MAINTENANCE'].includes(mode)) risk = 0;
  else if (/(?:\bui\b|button|버튼|화면)/i.test(text) && !security && !database && !deployment && ['GREENFIELD','MAINTENANCE'].includes(mode)) risk = 1;
  if (boundaries.length) risk = Math.max(risk, 3);
  if (deletion || /(?:data migration|destructive|irreversible|security incident|데이터.*(?:변환|이전)|비가역|파괴적|보안.*사고)/i.test(text)) risk = 4;
  if (detected.production === true && /(?:architecture|아키텍처)/i.test(text)) risk = 4;
  for (const requested of [input.risk, options.risk, detected.risk]) {
    if (requested !== undefined && !/^R[0-4]$/.test(requested)) fail(`Unknown risk: ${requested}`);
    if (requested) risk = Math.max(risk, Number(requested.slice(1)));
  }
  let updateClass = null;
  if (['harness_update', 'harness_install', 'harness_adoption'].includes(intent)) {
    const fromMajor = String(detected.installed_version ?? '').match(/\d+/)?.[0];
    const toMajor = String(detected.target_version ?? options.target_version ?? '6.0').match(/\d+/)?.[0];
    updateClass = !installed || fromMajor !== toMajor || /(?:core|phase engine|architecture|directory|코어|구조)/i.test(text) ? 'H3'
      : /(?:routing|router|gate|workflow|verification profile|컨텍스트|라우터|게이트|워크플로)/i.test(text) ? 'H2'
        : /(?:typo|wording|reference|documentation|오탈자|문구|설명|문서)/i.test(text) ? 'H1' : 'H2';
    const asked = input.update_class ?? options.update_class;
    if (asked && !['H1', 'H2', 'H3'].includes(asked)) fail(`Unknown update class: ${asked}`);
    if (asked && asked > updateClass) updateClass = asked;
  }
  let timing = 'NOW';
  const operation = Array.isArray(detected.operation_in_progress) ? detected.operation_in_progress.join(' ')
    : typeof detected.operation_in_progress === 'object'
    ? Object.entries(detected.operation_in_progress ?? {}).filter(([,v]) => v === true || ['IN_PROGRESS','RUNNING','ACTIVE'].includes(upper(v))).map(([k]) => k).join(' ')
    : String(detected.operation_in_progress ?? '');
  const unsafeOperation = detected.operation_in_progress === true
    || /(?:deploy|migration|database|\bdb\b|schema|data.?transform|hotfix|incident|merge.?conflict|배포|변환|장애)/i.test(operation)
    || upper(detected.project_mode) === 'HOTFIX' && developmentState === 'IN_PROGRESS';
  if (updateClass && unsafeOperation) {
    timing = 'DEFERRED'; reasons.push('Active deployment/database/data transformation/incident operation must finish before harness changes.');
  } else if (updateClass && developmentState === 'IN_PROGRESS') {
    timing = 'CHECKPOINT'; reasons.push('Preserve current phase rules; checkpoint active development before updating.');
  }
  if (updateClass && timing === 'NOW' && (detected.known_failures ?? []).length > 0) {
    timing = 'CHECKPOINT'; reasons.push('Known failures require an explicit baseline and safe checkpoint before changing harness rules.');
  }
  // A blocking harness defect permits only a scoped repair. It never permits a full major upgrade mid-phase.
  if (input.blocking_harness_defect === true && input.minimal_repair === true && updateClass && timing !== 'DEFERRED') {
    reasons.push('Minimal blocking-defect repair exception: keep current runtime version and phase rules; major migration remains checkpointed.');
    if (updateClass === 'H1') timing = 'NOW';
  }
  const tier = risk >= 3 || mode === 'MIGRATION' ? 'frontier'
    : risk === 0 || /(?:list files|summari[sz]e logs|format|파일.*목록|로그.*요약)/i.test(text) ? 'economy' : 'balanced';
  const profile = mode === 'GREENFIELD' ? 'PROFILE_GREENFIELD' : mode === 'HOTFIX' ? 'PROFILE_HOTFIX'
    : mode === 'MIGRATION' ? 'PROFILE_MIGRATION' : risk >= 3 ? 'PROFILE_MAINTENANCE_HIGH' : 'PROFILE_MAINTENANCE_LOW';
  const jit = [refs.P06, mode === 'GREENFIELD' ? refs.P18 : refs.P04];
  if (mode === 'MIGRATION' || database || deletion || deployment) jit.push(refs.P16, 'harness/runtime/transition-audit.md');
  if (security) jit.push(refs.P17);
  if (operationRisk.send || /(?:sdk|package|external api|dependency|의존성)/i.test(text)) jit.push(refs.P15);
  if (updateClass) jit.push(refs.P05, refs.P19, 'harness/runtime/harness-update-router.md');
  if (intent === 'harness_inspect') jit.push(refs.P19);
  if (intent === 'harness_adoption') jit.push('PROJECT_INIT.md');
  if (mode === 'MAINTENANCE') jit.push(refs.P26);
  const workflow = workflowFor(mode);
  if (/ui|화면|visual|시각/i.test(text) && mode !== 'GREENFIELD') {
    for (const id of ['05_UX_UI_DESIGN', '06_VISUAL_VERIFICATION']) if (!workflow.includes(id)) workflow.push(id);
    workflow.sort((a,b) => PHASES.indexOf(a) - PHASES.indexOf(b));
  }
  reasons.push(`Observed task boundary selects ${mode}, R${risk}, ${profile}; omitted phase ceremonies retain acceptance, verification and review obligations.`);
  return {intent, project_mode: mode, development_state: developmentState, update_class: updateClass,
    risk: `R${risk}`, beginner_mode: input.beginner_mode ?? options.beginner_mode ?? detected.beginner_mode ?? true,
    workflow, boundaries, verification_profile: profile,
    context_profile: {GREENFIELD:'GREENFIELD_CONTEXT', MAINTENANCE:'MAINTENANCE_DELTA', HOTFIX:'HOTFIX_CRITICAL', MIGRATION:'MIGRATION_COMPATIBILITY'}[mode],
    jit_files: [...new Set(jit)], tier, reasoning: {economy:'low', balanced:'medium', frontier:'high'}[tier], timing, reasons,
    next_action: timing === 'DEFERRED' ? 'Finish active operation; record deferred update and re-evaluate timing.'
      : timing === 'CHECKPOINT' ? 'Record recoverable checkpoint, preserve goal/phase/criteria/next task, then freeze for migration.'
        : developmentState === 'FROZEN_FOR_MIGRATION' && !updateClass ? 'Complete migration validation and resume audit before product changes.'
          : 'Confirm acceptance contract and execute the next required phase with evidence.'};
}

function criticalFindings(state, contract) {
  const findings = [...(state.findings ?? []), ...(contract.findings ?? [])];
  for (const gate of Object.values(state.phases ?? {})) findings.push(...(gate.findings ?? []));
  return findings.some(f => /^(?:critical|blocker)$/i.test(f.severity ?? '')
    && (!['RESOLVED', 'FIXED'].includes(upper(f.status)) || !nonempty(f.resolution_evidence ?? f.evidence)));
}

/** Validates an attempt to enter/update phase. No mutation on rejected transitions. */
export function transitionPhase(state, phaseId, contract) {
  if (!PHASES.includes(phaseId)) fail(`Unknown phase: ${phaseId}`);
  if (!state || typeof state !== 'object' || !contract || typeof contract !== 'object') fail('State and phase contract required');
  if (!PHASE_STATUSES.includes(contract.status)) fail(`Unknown phase status: ${contract.status}`);
  const phases = state.phases ?? {};
  const workflow = state.workflow ?? PHASES;
  if (!Array.isArray(workflow) || workflow.some(id => !PHASES.includes(id)) || new Set(workflow).size !== workflow.length) fail('Invalid phase workflow');
  if (!workflow.includes(phaseId)) fail('Phase is not in the selected workflow');
  const position = PHASES.indexOf(phaseId);
  if (['FROZEN_FOR_MIGRATION'].includes(state.development_state)
    && ['07_VERTICAL_SLICE', '08_FEATURE_IMPLEMENTATION'].includes(phaseId) && state.project_mode !== 'MIGRATION') fail('Feature changes prohibited while frozen for migration');
  const required = new Set(state.required_gates ?? []);
  for (const [id, gate] of Object.entries(phases)) {
    if (PHASES.indexOf(id) < position && ['FAILED', 'BLOCKED'].includes(statusOf(gate))) fail(`Previous gate ${id} blocks progress`);
  }
  for (const id of workflow.filter(id => PHASES.indexOf(id) < position)) {
    validateGate(phases[id], `Previous gate ${id}`, {required: required.has(id), phase:true,
      production: id === '13_PRODUCTION_VERIFICATION' && state.production === true});
  }
  for (const id of required) if (!PHASES.includes(id)) fail(`Unknown required gate: ${id}`);
  for (const id of required) if (PHASES.indexOf(id) < position && !workflow.includes(id)) {
    validateGate(phases[id], `Required compressed gate ${id}`, {required:true, phase:true});
  }
  // Compressed workflows still require accepted requirements before implementation.
  if (position >= 7) {
    validateGate(phases['04_ACCEPTANCE'] ?? state.acceptance, 'Acceptance before implementation', {required:true, phase:true});
  }
  if (position >= 11) {
    validateGate(phases['09_AUTOMATED_VERIFICATION'] ?? state.verification, 'Automated verification before release', {required:true, phase:true});
    const review = phases['10_INDEPENDENT_REVIEW'] ?? state.review;
    validateGate(review, 'Independent review before release', {required:true, phase:true});
    validateReview(review);
    if (criticalFindings(state, contract)) fail('Unresolved critical review finding blocks release');
  }
  if (state.production === true && position >= 12) {
    validateGate(phases['11_RELEASE_VERIFICATION'] ?? state.release, 'Release verification before production deployment', {required:true,phase:true});
  }
  if (state.production === true && position >= 13) {
    validateGate(phases['12_DEPLOY'] ?? state.deployment, 'Deployment before production verification', {required:true,phase:true,production:true});
  }
  if (SUCCESS.has(contract.status)) {
    validateGate(contract, phaseId, {required: required.has(phaseId) || ['04_ACCEPTANCE','09_AUTOMATED_VERIFICATION','10_INDEPENDENT_REVIEW'].includes(phaseId), phase:true,
      production: phaseId === '13_PRODUCTION_VERIFICATION'});
    if (phaseId === '10_INDEPENDENT_REVIEW') validateReview(contract);
    if (contract.status === 'DEPLOYED' && phaseId !== '12_DEPLOY') fail('DEPLOYED is valid only for deploy phase');
    if (contract.status === 'VERIFIED_PRODUCTION' && phaseId !== '13_PRODUCTION_VERIFICATION') fail('VERIFIED_PRODUCTION is valid only for production verification');
  } else if (contract.status === 'N/A') validNA(contract, phaseId, required.has(phaseId)
    || ['04_ACCEPTANCE','09_AUTOMATED_VERIFICATION','10_INDEPENDENT_REVIEW'].includes(phaseId)
    || state.production === true && ['12_DEPLOY','13_PRODUCTION_VERIFICATION'].includes(phaseId));
  if (state.production === true && position > 13) {
    validateGate(phases['13_PRODUCTION_VERIFICATION'], 'Production verification before completion', {required:true, phase:true, production:true});
  }
  const result = structuredClone(state);
  result.phases = {...result.phases, [phaseId]: structuredClone(contract)};
  result.current_phase = phaseId;
  for (const id of Object.keys(result.phases)) {
    if (PHASES.indexOf(id) > position) result.phases[id] = { ...result.phases[id], status: 'NOT_STARTED', invalidated_by: phaseId };
  }
  for (const [alias, id] of Object.entries({ acceptance: '04_ACCEPTANCE', verification: '09_AUTOMATED_VERIFICATION', review: '10_INDEPENDENT_REVIEW', release: '11_RELEASE_VERIFICATION', deployment: '12_DEPLOY' })) {
    if (result[alias] && PHASES.indexOf(id) > position) result[alias] = { ...result[alias], status: 'NOT_STARTED', invalidated_by: phaseId };
  }
  const next = workflow.find(id => PHASES.indexOf(id) > position);
  result.next_action = SUCCESS.has(contract.status) || contract.status === 'N/A'
    ? next ?? 'COMPLETE' : contract.status === 'FAILED' || contract.status === 'BLOCKED' ? 'RESOLVE_BLOCKER' : phaseId;
  return result;
}
function validateReview(review) {
  const builder = review.builder_role ?? review.builder;
  const reviewer = review.reviewer_role ?? review.reviewer;
  requireValue(builder, 'review builder_role'); requireValue(reviewer, 'review reviewer_role');
  if (String(typeof builder === 'object' ? builder.role ?? builder.id : builder).trim().toLowerCase()
    === String(typeof reviewer === 'object' ? reviewer.role ?? reviewer.id : reviewer).trim().toLowerCase()) fail('Builder and reviewer must have distinct logical roles');
  requireValue(review.review_evidence ?? review.evidence, 'review evidence');
}

/** Complete transition preservation and all six resume checks are mandatory. */
export function validateResume(transition, verification) {
  if (!transition || !verification) fail('Transition manifest and resume verification required');
  for (const field of ['from_version','to_version','project_mode','development_state','checkpoint','current_phase',
    'completed_phases','current_work','carry_forward','new_required_gates','deferred_rules','conflicts','resume_from']) {
    if (!Object.hasOwn(transition, field)) fail(`Transition missing ${field}`);
  }
  for (const field of ['from_version','to_version','project_mode','development_state','checkpoint','current_phase','current_work','carry_forward','resume_from']) requireValue(transition[field], `transition ${field}`);
  for (const field of ['completed_phases','new_required_gates','deferred_rules','conflicts']) if (!Array.isArray(transition[field])) fail(`Transition ${field} must be an array`);
  if (!MODES.includes(transition.project_mode) || !DEVELOPMENT_STATES.includes(transition.development_state)) fail('Invalid preserved project mode or development state');
  if (transition.conflicts.some(c => typeof c === 'string' || !['RESOLVED','PRESERVED','ACCEPTED'].includes(upper(c.status)))) fail('Unresolved transition conflicts block resume');
  const checkpoint = transition.checkpoint;
  if (typeof checkpoint !== 'object') fail('Checkpoint must contain preservation and rollback records');
  for (const field of ['goal','acceptance_criteria','phase','next_task','rollback_point']) requireValue(checkpoint[field], `checkpoint ${field}`);
  const resume = transition.resume_from;
  if (typeof resume !== 'object') fail('resume_from must contain restored goal, phase, next_task');
  for (const field of ['goal','phase','next_task']) {
    requireValue(resume[field], `resume_from ${field}`);
    if (JSON.stringify(resume[field]) !== JSON.stringify(checkpoint[field])) fail(`Resume does not preserve ${field}`);
  }
  if (transition.current_phase !== checkpoint.phase) fail('Current phase differs from checkpoint');
  if (Object.hasOwn(resume, 'acceptance_criteria') && JSON.stringify(resume.acceptance_criteria) !== JSON.stringify(checkpoint.acceptance_criteria)) fail('Resume does not preserve acceptance criteria');
  const preserved = transition.preservation ?? transition.carry_forward;
  if (!nonempty(preserved)) fail('Preservation record missing');
  const decisions = Array.isArray(preserved)
    ? preserved.some(ref => /decision|architecture|ADR/i.test(typeof ref === 'string' ? ref : ref?.ref ?? ''))
    : Object.hasOwn(preserved, 'decisions') || Object.hasOwn(checkpoint, 'decisions');
  if (!decisions) fail('Transition must preserve existing decisions or explicitly record an empty decision list');
  for (const key of ['harness_validation','transition_audit','build_baseline','test_baseline','critical_regression','benchmark']) {
    validateGate(verification[key], `Resume ${key}`, {required: !['build_baseline','test_baseline'].includes(key)});
  }
  if (!nonempty(transition.new_required_gates)) fail('New gate adoption timing must be explicit');
  return {valid:true, development_state:'RESUMING', goal:structuredClone(resume.goal),
    current_phase:resume.phase, next_task:structuredClone(resume.next_task),
    acceptance_criteria:structuredClone(checkpoint.acceptance_criteria)};
}

export function evaluateTokenBudget({used, soft_limit, hard_limit} = {}) {
  if (used === null || used === undefined) return {action:'MEASURE', usage_known:false, skip_verification:false, reason:'Actual token usage unavailable; record unknown rather than an invented count.'};
  if (![used,soft_limit,hard_limit].every(Number.isFinite) || used < 0 || soft_limit <= 0 || hard_limit <= soft_limit) fail('Budget needs finite used>=0 and 0<soft_limit<hard_limit');
  return {action:used >= hard_limit ? 'CHECKPOINT' : used >= soft_limit ? 'COMPACT' : 'CONTINUE',
    usage_known:true, remaining:Math.max(0,hard_limit-used), skip_verification:false,
    preserve:['goal','acceptance_criteria','current_phase','decisions','evidence','blockers','next_task'],
    reason:used >= hard_limit ? 'Save recoverable checkpoint and handoff; pending verification stays required.'
      : used >= soft_limit ? 'Release completed phase context and compact state; retain verification obligations.' : 'Continue with JIT context.'};
}

/** Catalog: [{id,description,capabilities?,tier?,available?}]. Resolve only current advertised capability. */
export function resolveModelTier(tier, catalog) {
  if (!['economy','balanced','frontier'].includes(tier)) fail(`Unknown model tier: ${tier}`);
  if (!Array.isArray(catalog)) fail('Current runtime model catalog required');
  const available = catalog.filter(m => m && m.available !== false && nonempty(m.id ?? m.name));
  const pattern = {economy:/fastest|fast|affordable|economy|low.cost|저렴|빠른/i,
    balanced:/balanc|workhorse|general.purpose|균형/i,
    frontier:/strongest|frontier|most capable|complex professional|most demanding|최강|최고/i}[tier];
  const matches = available.filter(m => m.tier === tier || pattern.test([m.description,
    ...(Array.isArray(m.capabilities) ? m.capabilities : [m.capabilities ?? ''])].join(' ')));
  if (!matches.length) return {tier, model:null, reasoning:{economy:'low',balanced:'medium',frontier:'high'}[tier],
    fallback:true, reason:'No advertised matching model available; retain current capable runtime model without inventing a catalog mapping.'};
  const selected = matches.find(m => m.tier === tier) ?? matches[0];
  return {tier, model:selected.id ?? selected.name, reasoning:{economy:'low',balanced:'medium',frontier:'high'}[tier], fallback:false,
    reason:'Resolved from current runtime advertised capabilities; concrete model identity is not persisted in routing policy.'};
}

export function transitionDevelopmentState(current, next, context = {}) {
  if (!DEVELOPMENT_STATES.includes(current) || !DEVELOPMENT_STATES.includes(next)) fail('Unknown development state');
  const allowed = {NOT_STARTED:['IN_PROGRESS','SAFE_CHECKPOINT'], IN_PROGRESS:['SAFE_CHECKPOINT'],
    SAFE_CHECKPOINT:['IN_PROGRESS','FROZEN_FOR_MIGRATION','STABLE'],
    FROZEN_FOR_MIGRATION:['RESUMING','SAFE_CHECKPOINT'], RESUMING:['IN_PROGRESS','SAFE_CHECKPOINT'],
    STABLE:['IN_PROGRESS','SAFE_CHECKPOINT']};
  if (current === next) return {development_state:next};
  if (!allowed[current].includes(next)) fail(`Invalid development transition: ${current} -> ${next}`);
  if (context.operation_in_progress && ['SAFE_CHECKPOINT','FROZEN_FOR_MIGRATION','RESUMING'].includes(next)) fail('Active operation must finish before development transition');
  if (next === 'SAFE_CHECKPOINT' || next === 'FROZEN_FOR_MIGRATION') {
    const checkpoint = context.checkpoint;
    if (!checkpoint || typeof checkpoint !== 'object') fail('Recoverable checkpoint required');
    for (const field of ['goal','phase','acceptance_criteria','next_task','rollback_point','changed_files','git_status','branch','commit','completed_work','unfinished_work','test_results','known_failures','migration_state','environment_changes']) {
      if (!Object.hasOwn(checkpoint,field)) fail(`Checkpoint missing ${field}`);
      if (!['changed_files','completed_work','unfinished_work','known_failures','environment_changes'].includes(field)) requireValue(checkpoint[field], `checkpoint ${field}`);
    }
  }
  if (context.update_class === 'H3' && next === 'IN_PROGRESS' && current !== 'RESUMING') fail('Major migration requires freeze, audit and resume validation');
  if (next === 'RESUMING') return validateResume(context.transition, context.verification);
  if (current === 'RESUMING' && next === 'IN_PROGRESS') validateGate(context.first_task, 'First resumed task', {required:true});
  if (next === 'STABLE') {
    validateGate(context.verification, 'Stable-state verification', {required:true});
    if (context.critical_findings?.length) fail('Critical findings block stable state');
    if (context.production) validateGate(context.production_verification, 'Production stable-state evidence', {required:true,production:true});
  }
  return {development_state:next};
}
