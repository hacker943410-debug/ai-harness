const sourcePath=/(?:[\p{L}\d_.-]+[\\/])*[\p{L}\d_.-]+\.[a-z][a-z\d]{0,7}(?![a-z\d_.-])/giu;
const pathKey=file=>file.replaceAll('\\','/').replace(/^\.\//u,'').toLowerCase();

function instructionText(request){
 // Remove a display literal only when the surrounding text identifies it as
 // content. Quoted instructions still apply when quoted as instructions.
 return request.normalize('NFKC').replace(
  /((?:\b(?:show|display|render|label|text|message|caption|wording)\s*(?:to|as|with|of|:)?)\s*)[“"‘'`]([^”"’'`\r\n]+)[”"’'`]/giu,'$1 LITERAL')
  .replace(/[“"‘`][^”"’`\r\n]+[”"’`](?=\s*(?:라는|이라고|이라는)?\s*(?:문구|라벨|텍스트|메시지|문자열|표시))/gu,' LITERAL ');
}

const preserveEnglish=/\b(?:leave|keep)\s+(?:the\s+)?[^,;\r\n]{1,100}\s+(?:unchanged|untouched|as\s+(?:is|they\s+are))\b/iu;
const preserveProject=/\b(?:leave|keep)\s+(?:(?:all|the|existing|project)\s+)*(?:files?|source(?:\s+code)?|code|project|everything|all)\s+(?:unchanged|untouched|as\s+(?:is|they\s+are))\b/iu;
const noEditEnglish=/\b(?:(?:do\s+not|don['’]t|never|must\s+not|without)\s+(?:make\s+)?(?:(?:any|further)\s+)*(?:edit|chang|modif|writ|patch|touch|sav|alter|overwrit)\w*|no\s+(?:source\s+|file\s+|code\s+)?(?:edits?|changes?|modifications?|writes?)|(?:not\s+authori[sz]ed|do\s+not\s+(?:allow|authori[sz]e|permit)|permission\s+denied)\b[^,;.!?\r\n]{0,45}\b(?:edit|chang|modif|writ)\w*)\b/iu;
const noEditKorean=/(?:(?:수정|편집|변경|저장)(?:을|를|은|는)?\s*(?:없이|금지|하지\s*(?:마[세요십시오라요]*|말)|안\s*(?:돼|됩니다))|(?:수정하|편집하|변경하|고치|바꾸|건드리|저장하)지\s*(?:마[세요십시오라요]*|말)|(?:수정|편집|변경)(?:을|를)?\s*하지\s*않(?:고|으며))/u;
const readOnlyTask=/(?:설명|질문|분석|검토|계획|답변)만\s*(?:해|부탁|원|하|줘|알려)|\b(?:explain|plan|analy[sz]e|review)\s+only\b|\b(?:read[ -]only|for discussion only)\b/iu;

function approvalCondition(text){
 const approval=/\b(?:approv\w*|permission|permit(?:s|ted)?|authori[sz]\w*|consent|sign(?:s|ed)?[ -]off|go[ -]ahead|confirm\w*|allow(?:s|ed)?)\b/iu;
 const explicitTarget=/\b(?:to\s+(?:edit|modify|proceed|apply)\b|(?:this|proposed|code|separate|change)\s+(?:change|edit|implementation|ticket)\b|pull\s+request\b|(?:changes?|edits?)\s+(?:has\s+been|have\s+been|is|are|was|were)\s+approved\b)/iu;
 const actor=/^(?:(?:i|we)\b|(?:the\s+)?(?:owner|maintainer|reviewer|manager|team\s+lead|customer|user|team)\b)/iu;
 const bareConsent=/\b(?:approv(?:e[sd]?|al)|authori[sz](?:e[sd]?|ation)|confirm(?:s|ed|ation)?|consent|sign(?:s|ed)?\s+off|permission|permit(?:s|ted)?|go[ -]ahead)(?:\s+(?:first|it))?\s*$/iu;
 const logicAction=/^\s*,?\s*(?:return|calculate|display|render|show|emit|record|mark)\b/iu;
 for(const match of text.matchAll(/\b(?:if|unless|provided\s+that|(?:only\s+)?after|when|once|until)\s+([^,;.!?\r\n]+)/giu)){
  const condition=match[1].trim();
  if(!approval.test(condition))continue;
  if(explicitTarget.test(condition)||/^(?:i|we)\b/iu.test(condition))return true;
  if(/^(?:approved|permitted|authorized|allowed)$/iu.test(condition)&&!logicAction.test(text.slice(match.index+match[0].length)))return true;
  if((bareConsent.test(condition)||/\b(?:approval|permission|consent)\s+(?:is\s+)?(?:granted|received|confirmed)\b/iu.test(condition))&&
     !logicAction.test(text.slice(match.index+match[0].length))&&(actor.test(condition)||/^(?:(?:prior|explicit|separate|my|our|the)\s+)*(?:approval|permission|sign[ -]?off|go[ -]ahead|consent)\b/iu.test(condition)))return true;
 }
 if(/\b(?:wait\s+for|pending|subject\s+to|require[sd]?)\s+(?:(?:my|our|the|prior|separate)\s+)*(?:approval|permission|consent|sign[ -]?off|go[ -]ahead)\b/iu.test(text))return true;
 return /(?:승인|허가|동의|결재)(?:[이가을를은는])?\s*(?:(?:받|얻|확인|해\s*주|했|하|났|나|되|된|있|확정)[^.!?\n]{0,32})?\s*(?:후에만|후에|이후에만|경우에만|때만|때에만|할\s*때|했을\s*때|되면|하면|전까지|전에는)/u.test(text)||
  /(?:승인|허가|동의|결재)(?:\s*여부)?(?:[이가을를은는])?\s*(?:미확인|불명확|불확실|대기|필요|확인\s*전)/u.test(text);
}

export function requestEditAuthority(request,files=[]){
 const text=instructionText(request);
 const protectedPaths=new Set();
 const approvedPaths=new Set();
 for(const sentence of text.split(/[;!?\r\n]|\.(?=\s|$)/u)){
  const governedPreservation=/^\s*(?:unless|if|only\s+if|provided\s+that)\b/iu.test(sentence)&&approvalCondition(sentence);
  for(const clause of sentence.split(/,|\s+(?:and|but)\s+(?=(?:do\s+not|don't|never|leave|keep|without|edit|fix|update|change)\b)/iu)){
   if(readOnlyTask.test(clause))return {code:'EDIT_PROHIBITED',editable:[]};
   const named=clause.match(sourcePath)??[];
   const preserveFiles=preserveProject.test(clause)||named.length&&preserveEnglish.test(clause);
   if(noEditEnglish.test(clause)||noEditKorean.test(clause)||!governedPreservation&&preserveFiles){
    // Named exclusions narrow the original registered file scope.
    if(!named.length)return {code:'EDIT_PROHIBITED',editable:[]};
    for(const file of named)protectedPaths.add(pathKey(file));
   }else if(named.length&&/\b(?:only\s+(?:edit|modify|change|patch)|(?:edit|modify|change|patch)\s+only)\b|만\s*(?:수정|편집|변경)/iu.test(clause)){
    for(const file of named)approvedPaths.add(pathKey(file));
   }
  }
 }
 if(approvalCondition(text))return {code:'REQUEST_CONDITION_UNCONFIRMED',editable:[]};
 const includes=(set,file)=>set.has(pathKey(file))||set.has(pathKey(file).split('/').at(-1));
 const editable=files.filter(file=>!includes(protectedPaths,file)&&(!approvedPaths.size||includes(approvedPaths,file)));
 if(files.length&&!editable.length)return {code:'EDIT_PROHIBITED',editable:[]};
 return {code:null,editable};
}
