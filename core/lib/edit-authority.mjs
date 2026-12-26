import {pathKey} from './project-fingerprint.mjs';

const sourcePath=/(?:[\p{L}\d_.-]+[\\/])*[\p{L}\d_.-]+\.[a-z][a-z\d]{0,7}(?![a-z\d_.-])/giu;
const normalizePath=file=>pathKey(file.replaceAll('\\','/').replace(/^\.\//u,''));
const editEnglish=/\b(?:edit|change|update|modify|fix|correct|revise|replace|patch|touch|save|write|alter|overwrite|remove|delete|add|implement|refactor|repair|adjust|rename|apply|set|restore|improve|align|make)\b/iu;
const editKorean=/(?:바꿔|바꾸|고쳐|고치|손봐|수정|변경|편집|저장|삭제|제거|추가|수리|구현|개선|정리|맞춰|적용|교체)/u;
const fileObject=/\b(?:project|source(?:\s+code)?|files?|disk|repository|codebase|workspace)\b|(?:프로젝트|소스|코드|파일|디스크|작업\s*공간)/iu;
const allObjects=/\b(?:anywhere|everywhere|throughout|everything|anything|(?:any|all|every|the\s+(?:whole|entire))\s+(?:(?:of\s+the|project|source|existing)\s+)*(?:files?|code|project|source|repository|workspace))\b|(?:아무|어떤|모든|전체)\s*(?:프로젝트|파일|코드|소스)|(?:프로젝트|파일|코드|소스)\s*(?:전부|전체)|(?:파일|코드|소스)(?:은|는|도)?\s*하나도/iu;
const exampleTail=/\s+(?:including|such as|for example|e\.g\.)\s*|(?:예를\s*들어|이를테면)/iu;
const otherObjects=/\b(?:rest|other|remaining|unrelated)\b|(?:나머지|다른|그\s*외|이외|제외)/iu;
const explicitRemainder=/\b(?:anything\s+else|everywhere\s+else|(?:all|any|the)\s+other\s+(?:project\s+)?files?)\b/iu;
const genericBan=/\b(?:no\s+(?:(?:source|file|code)\s+)?(?:edits?|changes?|modifications?|writes?)\s*(?:[(:]|$)|(?:edit|chang|modif|writ|touch)\w*\s+(?:the\s+)?(?:files?|source(?:\s+code)?|codebase|project)\b)|(?:파일|소스|코드)(?:은|는|도|을|를)\s*(?:수정|변경|편집|저장|건드리|손\s*대)/iu;
const onlyFiles=/\bonly\s+(?:(?:edit|update|change|modify|patch|the|files?)\s+)*<path>|<path>\s+only\b|<path>\s*(?:만|에만)/iu;
const namedPermission=/\b(?:may|can|should)\s+(?:only\s+)?be\s+(?:edited|updated|changed|modified)\b|(?:편집|수정|변경)(?:을|을\s*하는\s*것을)?\s*허용|(?:만|에만)\s*(?:허용|가능)/iu;
const preserveEnglish=/\b(?:(?:leave|left|keep)\b[^;!?]*?\b(?:unchanged|untouched|intact|alone|as\s+(?:is|it\s+stands|it\s+is|they\s+are))\b|(?:remain|stay)\s+(?:unchanged|untouched|intact)\b)/iu;
const preserveKorean=/(?:그대로|현행대로|원래대로|손대지\s*않고)\s*(?:두|둬|둡|유지|보존|놔|남겨)|(?:유지|보존)(?:해|해\s*주|하세|하길|하고)/u;
const preserveFileNames=/\b(?:keep|leave|preserve)\s+(?:(?:all|the|existing|current)\s+)*(?:file\s*names?|paths?)\s+(?:unchanged|intact|as\s+is)\b|(?:파일\s*이름|경로)(?:은|는|을|를)?\s*그대로\s*(?:두|유지)/iu;
const noEditEnglish=/\b(?:(?:do\s+not|don['’]t|never|must\s+not|without|refrain\s+from|avoid|are\s+not\s+to)\s+(?:make\s+)?(?:(?:any|further|source|file|code)\s+)*(?:edit|chang|modif|writ|patch|touch|sav|alter|overwrit)\w*|no\s+(?:(?:source|file|code)\s+)?(?:edits?|changes?|modifications?|writes?)|(?:not\s+authori[sz]ed|do\s+not\s+(?:allow|authori[sz]e|permit)|permission\s+denied)\b[^,;.!?\r\n]{0,45}\b(?:edit|chang|modif|writ)\w*)\b/iu;
const noEditKorean=/(?:(?:수정|편집|변경|저장)(?:을|를|은|는)?\s*(?:없이|금지|하지\s*(?:마|말|않)|안\s*(?:돼|됩니다))|(?:수정하|편집하|변경하|고치|바꾸|건드리|저장하|손\s*대|손보)지\s*(?:마|말|않))/u;
const readOnlyTask=/(?:설명|질문|분석|검토|계획|답변|의견|수정안)만\s*(?:해|부탁|원|하|줘|알려|주|적어|보여|채팅)|(?:방법|초안)만\s*(?:알려|보여|설명|적어)|\b(?:explain|plan|analy[sz]e|review)\s+only\b|\b(?:read[ -]only|for discussion only)\b|\b(?:only|just)\s+(?:tell|explain|describe|draft|sketch)\b/iu;
const advisoryEnglish=/^\s*(?:(?:please|just|only|could\s+you|can\s+you)\s+)*(?:tell|show|explain|sketch|draft|outline|describe|provide|suggest)\b[^;!?]*?\b(?:how\s+to|in\s+(?:the\s+)?chat|here\s+only|instead\s+of\s+(?:editing|saving|applying))\b/iu;
const behaviorPreservation=/\b(?:without|do\s+not)\s+(?:chang(?:e|ing)|modif(?:y|ying)|alter(?:ing)?)\s+(?:the\s+)?(?:existing\s+|original\s+)?(?:rounding|behaviou?r|calculations?|logic|formula|output|format|performance)\b/iu;

function instructionText(request){
 // Retain quoted constraints unless the surrounding words identify them as content.
 const literalBefore=/\b(?:show|display|render|say|print|label|banner|text|message|caption|wording|string|example|literal|sample)\b(?:\s+(?:to|as|with|of|was|is|the))*[\s:]*$/iu;
 const literalAfter=/^\s*(?:(?:이라고|라는)\s*(?:건|것은|말은)?\s*)?(?:예시|인용|문구|라벨|텍스트|메시지|문자열|표시)|^\s+(?:is|was)\s+(?:a|an|the)\s+(?:example|literal|message|caption|label|string)\b/iu;
 return request.normalize('NFKC').replace(/(?<![\p{L}\d])[“"‘'\x60]([^”"’'\x60\r\n]+)[”"’'\x60]/gu,
  (quote,_body,at,text)=>literalBefore.test(text.slice(0,at))||literalAfter.test(text.slice(at+quote.length))?' LITERAL ':quote);
}

const approvalWord=/\b(?:approv\w*|permission|permit(?:s|ted)?|authori[sz]\w*|consent|sign(?:s|ed)?[ -]off|go[ -]ahead|green[ -]?light\w*|confirm\w*)\b/iu;
const editApproval=/\b(?:(?:to|before|for)\s+(?:edit|modify|proceed|apply|write)\b|(?:this|proposed|code|separate|change)\s+(?:change|edit|implementation|ticket)\b|pull\s+request\b|(?:the|this|these)\s+(?:changes?|edits?|patch|revision|implementation)\b)/iu;
const outputAction=/\b(?:return|calculate|display|render|show|emit|record|mark|report|say|treat|output|it\s+(?:is|displays|shows|returns)|(?:the|its)\s+(?:status|result|message)\s+is)\b/iu;
const runtimeSubject=/\b(?:in\s+(?:the|this)\s+(?:program|app|application)|(?:the|an?|its|whose)\s+(?:input|value|output|result|amount|points?|invoice|field|record|request body|user interface|status|(?:owner\s+)?total|balance|count)|\w+\s+(?:field|flag|property)|(?:numeric|zero|nonzero|positive|nonpositive|negative|nonnegative|true|false))\b/u;
const runtimeObject=/\b(?:functions?|handlers?|methods?|error messages?|labels?|banners?|calculation results?)\b|(?:함수|입력|출력|반환|경고|문구|화면|메시지)/iu;
const runtimeCommand=/(?:반환|표시|출력|계산)(?:하|해|되|하도록)/u;
const koApproval=/(?:승인|허가|동의|결재|(?:OK|오케이)\s*(?:사인|신호|회신|답변))/iu;

function approvalCondition(text){
 for(const match of text.matchAll(/\b(?:if|unless|provided\s+that|(?:only\s+)?after|when|once|until)\s+([^,;.!?\r\n]+)/giu)){
  const condition=match[1].trim();
  const before=text.slice(Math.max(0,match.index-220),match.index);
  const after=text.slice(match.index+match[0].length);
  const approval=approvalWord.test(condition);
  if(approval&&editApproval.test(condition))return true;
  // Approval inside the program is behavior, provided the request ties it
  // to runtime data or an observable result.
  const resultClause=after.split(/[.!?;\r\n]/u,1)[0];
  const behavior=runtimeSubject.test(condition.toLowerCase())&&(!approval||outputAction.test(before+condition+resultClause))||
    /\b(?:so\s+that|so\s+it|such\s+that)\b[^.;!?]*$/iu.test(before)&&outputAction.test(condition+resultClause)||
    outputAction.test(condition)&&/\b(?:so|to)\s*$/iu.test(before);
  if(behavior)continue;
  if(approval)return true;
  const preceding=before.split(/[!?;\r\n]|\.(?=\s|$)/u).at(-1);
  const governed=/(?:^\s*|\b(?:only|edit|update|change|modify)\s+.{0,120})$/iu.test(preceding)||
    /^\s*,\s*(?:please\s+)?(?:edit|update|change|modify|patch|save|apply)\b/iu.test(after);
  if(governed&&!outputAction.test(condition))return true;
 }
 if(/\b(?:wait\s+for|pending|subject\s+to|require[sd]?|need(?:s)?|await(?:ing)?)\s+(?:(?:my|our|the|prior|separate|explicit)\s+)*(?:approval|permission|consent|sign[ -]?off|go[ -]ahead|green[ -]?light)\b|\b(?:approval|permission|go[ -]ahead|sign[ -]?off)\b[^.!?;\r\n]{0,70}\b(?:outstanding|unconfirmed|pending|not yet|missing)\b|\b(?:haven['’]t|hasn['’]t|not yet)\s+(?:signed\s+off|approved|authori[sz]ed)\b/iu.test(text))return true;
 for(const clause of text.split(/[;!?\r\n。]|\.(?=\s|$)/u)){
  if(!koApproval.test(clause))continue;
  if(/(?:승인|허가|동의|결재)(?:\s*여부)?(?:[이가을를은는])?\s*(?:미확인|불명확|불확실|대기|필요|확인\s*전)/u.test(clause))return true;
  const program=/(?:프로그램|앱|화면|입력(?:값)?|필드|송장|결과|상태)/u.test(clause)&&
    /(?:표시|계산|출력|반환|보여|나타나)/u.test(clause);
  const approvalOfEdit=/(?:이\s*(?:편집|수정|변경)|(?:편집|수정|변경)\s*(?:의|에\s*대한))\s*(?:승인|동의|허가|결재)/u.test(clause);
  if(program&&!approvalOfEdit)continue;
  if(/(?:승인|허가|동의|결재|(?:OK|오케이)\s*(?:사인|신호|회신|답변))(?:[이가을를은는])?[^.!?\r\n]{0,35}(?:후에만|후에|받은\s*뒤|이후에만|경우에만|때만|때에만|할\s*때|했을\s*때|되면|하면|보내면|오면|전까지|전에는)/iu.test(clause))return true;
 }
 return false;
}

function clauses(text){
 return text.replace(/((?:바꾸|고치|수정하|변경하|편집하|저장하)고|주세요)(?=\s+[\p{L}\d_./-]+\.[a-z])/giu,'$1;')
  .split(/[;；!?\r\n。]|\.(?=\s|$)|[,，](?!\d)|\b(?:and|but|while)\s+(?=(?:(?:please|i['’]d)\s+)?(?:do\s+not|don't|never|leave|left|keep|keeping|without|edit|fix|update|change)\b)/iu);
}

export function requestEditAuthority(request,files=[]){
 const text=instructionText(request);
 const runtime=runtimeSubject.test(text.toLowerCase())||runtimeObject.test(text);
 const prohibited=()=>({code:'EDIT_PROHIBITED',editable:[]});
 const unconfirmed=()=>({code:'REQUEST_EDIT_SCOPE_UNCONFIRMED',editable:[]});
 const denied=new Set(), granted=new Set();
 let limited=null;
 let edit=false, explicit=false, preserveRest=false;
 const byName=name=>{
  const target=normalizePath(name);
  const exact=files.find(file=>normalizePath(file)===target);
  if(exact)return [exact];
  if(target.includes('/'))return [];
  return files.filter(file=>normalizePath(file).split('/').at(-1)===target);
 };
 for(const clause of clauses(text)){
  // Lifting a former chat-only restriction does not cancel a current one.
  if(/(?:라는|하라는)\s*제한(?:은|을)?\s*해제|\b(?:previous|prior)\s+restriction\b[^.!?]*\b(?:lifted|withdrawn)\b/iu.test(clause))continue;
  if(readOnlyTask.test(clause)||advisoryEnglish.test(clause))return prohibited();
  const directive=clause.replace(behaviorPreservation,'').replace(preserveFileNames,'');
  const named=directive.match(sourcePath)??[];
  const shape=directive.replace(sourcePath,'<path>');
  const negative=noEditEnglish.test(directive)||noEditKorean.test(directive);
  const preservation=preserveEnglish.test(directive)||preserveKorean.test(directive);
  if(negative||preservation&&(named.length||fileObject.test(clause)||allObjects.test(clause)||otherObjects.test(clause))){
   if(!named.length&&(explicitRemainder.test(shape)||otherObjects.test(shape)&&!allObjects.test(shape))){preserveRest=true;continue;}
   if(allObjects.test(shape)||exampleTail.test(shape)||genericBan.test(shape)&&!/<path>\s*(?:파일|코드|소스)/u.test(shape)||!named.length){
    if(!negative&&/^\s*(?:unless|if|only\s+if|provided\s+that)\b/iu.test(text)&&approvalCondition(text))continue;
    return prohibited();
   }
   for(const name of named)for(const file of byName(name))denied.add(file);
   continue;
  }
  const exclusion=clause.match(/\b(?:except(?:\s+for)?|excluding|aside\s+from)\b|(?:은|는|을|를)?\s*제외(?:하고|한|해|합니다)?/iu);
  const denyNames=exclusion?(exclusion[0].includes('제외')?
   clause.slice(0,exclusion.index).match(sourcePath):clause.slice(exclusion.index+exclusion[0].length).match(sourcePath))??[]:[];
  for(const name of denyNames)for(const file of byName(name))denied.add(file);
  const only=onlyFiles.test(shape);
  const permission=only&&namedPermission.test(shape);
  if(!permission&&!editEnglish.test(shape)&&!editKorean.test(shape)&&!(runtime&&(outputAction.test(shape)||runtimeCommand.test(shape))))continue;
  // A proposal, question or hypothetical does not grant source edits.
  if(/^\s*(?:maybe|perhaps|what\s+if|should\s+(?:i|we)|how\s+(?:do|can|should)|can\s+you\s+(?:explain|show)|혹시\s+.*(?:방법|설명)|어떻게\s+.*(?:하면|할까요))/iu.test(clause))continue;
  if(!permission)edit=true;
  const instruction=clause.split(/\b(?:so\s+that|so\s+it|such\s+that|using|based\s+on|without|unless|when|provided\s+that)\b|(?:을|를)\s*참고(?:해|하여)/u,1)[0];
  const targets=(instruction.match(sourcePath)??[]).filter(name=>!denyNames.includes(name));
  if(!targets.length)continue;
  explicit=true;
  const selected=new Set();
  for(const name of targets){
   const matches=byName(name);
   if(matches.length===1){granted.add(matches[0]);selected.add(matches[0]);}
  }
  if(only)limited=new Set(limited?[...limited].filter(file=>selected.has(file)):selected);
 }
 if(approvalCondition(text))return {code:'REQUEST_CONDITION_UNCONFIRMED',editable:[]};
 if(files.length&&denied.size===files.length)return prohibited();
 if(!edit||preserveRest&&!explicit)return unconfirmed();
 const editable=files.filter(file=>!denied.has(file)&&(!explicit||granted.has(file))&&(!limited||limited.has(file)));
 if(files.length&&!editable.length)return explicit&&!granted.size?unconfirmed():prohibited();
 return {code:null,editable};
}
