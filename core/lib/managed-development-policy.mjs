const koreanScope=/(?:오탈자|오타|철자|문구|표기)\s*만|(?:계산(?:식|법)?|수식|공식|동작|로직)(?:은|는|을|를)?\s*(?:그대로|유지|보존|건드리지|수정하지|바꾸지|변경하지)/u;
const englishScope=/\b(?:only\s+(?:(?:fix|correct|change)\s+)?(?:the\s+)?(?:typo|spelling|wording|label|display)|(?:typo|spelling|wording|label|display)\s+only)\b|\b(?:preserve|keep|leave|(?:do not|don['’]t) (?:change|modify|alter|touch)|without (?:changing|touching))\s+(?:the\s+)?(?:existing\s+|original\s+|price\s+)?(?:calculations?|formula(?:s|e)?|arithmetic|logic|behaviou?r)\b(?!\s+so\b)/iu;
const displayDeclaration=/^(\s*(?:export\s+)?const\s+(?:label|title|caption|heading|message|placeholder|helpText)\s*=\s*)(['"])[^'"\\\r\n]*\2(\s*;?\s*)$/;
const proseShape=text=>text.replace(/[\p{L}\p{M} \t]/gu,'');

function displayEdit({path,before,after}){
 const oldLines=before.split('\n'), newLines=after.split('\n');
 if(oldLines.length!==newLines.length)return false;
 const prose=/\.(?:txt|md)$/i.test(path);
 if(!prose&&!/\.[cm]?[jt]s$/i.test(path))return false;
 return oldLines.every((line,index)=>{
  const next=newLines[index];
  if(line===next)return true;
  if(prose)return proseShape(line)===proseShape(next);
  const a=line.match(displayDeclaration),b=next.match(displayDeclaration);
  return a&&b&&a[1]===b[1]&&a[2]===b[2]&&a[3]===b[3];
 });
}

export function observedManagedImpact(entries){
 return entries.length?(entries.every(displayEdit)?'presentation_only':'unknown'):null;
}

export function assessManagedEdit(request,proposal,entries,{projectReview,routerReview,delegated,existingReview}){
 // Only verified text substitutions can establish a presentation-only edit.
 // A model's classification cannot narrow observable source changes.
 const observedImpact=observedManagedImpact(entries);
 const impact=proposal.impact==='presentation_only'?observedImpact:proposal.impact;
 const reviewReason=[
  [delegated,'PREIMPLEMENTATION_DELEGATION'],[projectReview,'PROJECT_REQUIRED'],[routerReview,'ROUTER'],
  [entries.length>1,'MULTIPLE_EDITED_FILES'],[impact!=='presentation_only','CODEX_PRIMARY_IMPACT'],
  [proposal.decision==='review','CODEX_PRIMARY'],
 ].find(([enabled])=>enabled)?.[1]??existingReview??null;
 return {proposedImpact:proposal.impact,proposedDecision:proposal.decision,observedImpact,impact,
  reviewReason,scopeConflict:observedImpact!=='presentation_only'&&(koreanScope.test(request)||englishScope.test(request))};
}
