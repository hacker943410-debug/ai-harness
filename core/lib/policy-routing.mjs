// Context triggers are deliberately narrower than the subjects in the original policy documents.
const triggers = {
 P01:/code[\s-]?map|symbol lookup|find (?:the )?(?:implementation|function|symbol)|코드\s*맵|심볼|(?:구현|함수|정의).{0,18}(?:찾아|위치)|(?:어디|어느 파일).{0,12}(?:구현|정의)|(?:구현|함수|정의|심볼).{0,12}(?:어디|어느\s*파일)|which (?:file|module) (?:defines|implements)|파일.{0,5}어디/i,
 P02:/sub[\s-]?agents?|delegate|multi[\s-]?agent|서브\s*에이전트|멀티\s*에이전트|위임/i,
 P03:/(?:policy|context).{0,16}(?:rout|select|budget)|(?:rout|select).{0,12}polic|정책.{0,12}(?:선택|라우팅)|컨텍스트.{0,12}(?:제한|최소|예산)/i,
 P04:/change scope|minimal (?:fix|change)|변경\s*범위|최소\s*수정/i,
 P05:/resume (?:work|a task)|checkpoint|handoff|체크포인트|작업.{0,10}이어|인수인계/i,
 P06:/regression|test evidence|verify (?:a|the) (?:fix|build)|회귀|테스트.{0,12}근거/i,
 P07:/ambigu|clarify (?:the )?goal|모호|목표.{0,8}확인/i,
 P08:/reproduc(?:e|tion)|root cause|fix (?:the )?(?:bug|failure)|재현|직접 원인|오류.{0,10}(?:원인|수정)|원인.{0,8}(?:찾|고쳐)/i,
 P09:/beginner|getting started|explain how|초보자|시작\s*안내|실행\s*방법/i,
 P10:/requirements|acceptance criteria|요구사항|수용\s*기준|명세/i,
 P11:/assumption|uncertaint|unverified|가정|불확실|미검증/i,
 P12:/visual style|look and feel|design reference|디자인\s*(?:예시|스타일|기준)|시각\s*스타일/i,
 P13:/(?:promote|reuse).{0,25}lesson|검증된.?교훈|교훈.{0,16}(?:승격|재사용)/i,
 P14:/user consent|user intent|user (?:goal|decision)|사용자.{0,8}(?:동의|의도|결정|금지사항)/i,
 P15:/dependenc|external api|외부\s*(?:계약|API)|의존성/i,
 P16:/roll[\s-]?back|복구|롤백|마이그레이션/i,
 P17:/permission|security|credential|권한|보안|자격증명/i,
 P18:/design (?:choice|decision)|architecture decision|설계\s*결정|기술\s*선택/i,
 P19:/harness (?:audit|evaluation|regression)|하네스.{0,12}(?:평가|감사|회귀|점검)/i,
 P20:/roadmap|milestone|로드맵|마일스톤/i,
 P21:/current (?:task|plan)|work breakdown|현재\s*(?:작업|계획)|작업\s*추적/i,
 P22:/prerequisit|parallel|dependency order|선행\s*조건|병렬|작업\s*순서/i,
 P23:/scope creep|side[\s-]?quest|unrelated (?:change|work)|작업\s*이탈|범위\s*확장|사이드퀘스트/i,
 P24:/status report|progress|completion evidence|진행\s*(?:상태|률)|완료\s*근거/i,
 P25:/replan|plan drift|revise (?:the )?plan|재계획|계획\s*(?:이탈|재검토)/i,
 P26:/codebase|implementation (?:and|or) tests|existing (?:code|implementation)|코드베이스|기존\s*(?:소스|코드|구현)|관련\s*(?:소스|테스트)/i,
};
const commandByPolicy = {
 P01:['map find'], P06:['verify'], P08:['learn'], P13:['learn'],
 P16:['installer -Upgrade','installer -Action Recover'], P26:['map find'],
};
export const policyCatalog = Object.keys(triggers).map(id=>({
 id,mode:commandByPolicy[id]?'GUIDANCE_WITH_OBSERVABLE_COMMAND':'GUIDANCE',
 evidenceCommands:commandByPolicy[id]??[],
}));

export function selectedPolicies(goal, jitFiles) {
 const text=goal.normalize('NFKC');
 const fromEngine=jitFiles.flatMap(file=>{
  const match=/^policies\/(\d{2})_/.exec(file);
  return match?['P'+match[1]]:[];
 });
 const fromRequest=Object.entries(triggers).filter(([,pattern])=>pattern.test(text)).map(([id])=>id);
 return [...new Set(['P07',...fromEngine,...fromRequest])];
}
