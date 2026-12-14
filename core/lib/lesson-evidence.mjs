import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomic,hash,json,noLinks,readJson} from './io.mjs';

const lessonRecord=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.json$/;
const digest=/^[0-9a-f]{64}$/;

export function verificationCommandHash({runId,project,executable,args,env,sourceScope,nodeIdentity}) {
 const searchesPath=!path.isAbsolute(executable)&&!/[\\/]/.test(executable);
 // Record the invocation and the scope definition, so changing the project's
 // implementation can fix a failure without changing the identity of the test.
 return hash(JSON.stringify({
  schema:1,runId,project:fs.realpathSync(project),executable,args,
  ...(nodeIdentity?{nodeIdentity}:searchesPath?{searchPath:env.PATH??null,extensions:env.PATHEXT??null}:{}),
  scope:sourceScope.scope??{exclusions:sourceScope.exclusions},
 }));
}

function completedVerification(record,result) {
 if(record.kind!=='verification'||record.result!==result||!digest.test(record.commandSha256??'')||
    record.error!==null||record.sourceChanged!==false||!Number.isInteger(record.exitCode))return false;
 return result==='PASS'?record.exitCode===0&&record.outputCheck?.status!=='MISMATCH':
  record.exitCode!==0||record.outputCheck?.status==='MISMATCH';
}

function matchingPair(failure,pass) {
 const failedStart=Date.parse(failure.startedUtc),failedEnd=Date.parse(failure.endedUtc);
 const passedStart=Date.parse(pass.startedUtc),passedEnd=Date.parse(pass.endedUtc);
 return completedVerification(failure,'FAIL')&&completedVerification(pass,'PASS')&&
   failure.runId===pass.runId&&failure.todoId===pass.todoId&&failure.commandSha256===pass.commandSha256&&
   failure.runtimeManifestSha256===pass.runtimeManifestSha256&&failure.contractSha256===pass.contractSha256&&
   failedStart<=failedEnd&&failedEnd<=passedStart&&passedStart<=passedEnd;
}

export function findVerifiedLessonPair(history,verification) {
 const passIndex=history.findLastIndex(row=>row.kind==='verification'&&row.id===verification.id&&row.runId===verification.runId);
 if(passIndex<0)return null;
 const pass=history[passIndex];
 if(!completedVerification(pass,'PASS')||pass.commandSha256!==verification.commandSha256||
    pass.sourceAfter!==verification.sourceAfter)return null;
 const fail=history.slice(0,passIndex).findLast(row=>matchingPair(row,pass));
 return fail?{failedVerificationId:fail.id,passedVerificationId:pass.id,commandSha256:pass.commandSha256}:null;
}

export function saveLesson(slot,fields) {
 const entry={...fields,id:randomUUID()};
 // Separate records preserve both writes if multiple callers save lessons.
 atomic(path.join(slot,'lessons',entry.id+'.json'),json(entry));
 return entry;
}

export function readProjectLessons(slot) {
 const legacy=readJson(path.join(slot,'lessons.json'),[]);
 const directory=path.join(slot,'lessons');
 noLinks(directory);
 const files=fs.existsSync(directory)?fs.readdirSync(directory).filter(file=>lessonRecord.test(file)):[];
 const current=files.map(file=>readJson(path.join(directory,file))).filter(Boolean)
  .sort((a,b)=>String(a.utc).localeCompare(String(b.utc))||String(a.id).localeCompare(String(b.id)));
 return [...legacy,...current];
}

export function withLessonEvidence(rows,getHistory) {
 let byId;
 return rows.map(row=>{
  if(!row||typeof row!=='object'||Array.isArray(row))return row;
  const link=row.evidence;
  if(link?.schema!==1)return {...row,evidenceStatus:'UNVERIFIED_LEGACY'};
  byId??=new Map(getHistory().map((event,index)=>[event.id,{event,index}]));
  const failed=byId.get(link.failedVerificationId),passed=byId.get(link.passedVerificationId);
  const valid=failed&&passed&&failed.index<passed.index&&row.runId===passed.event.runId&&
    row.verificationId===passed.event.id&&row.sourceHash===passed.event.sourceAfter&&
    link.commandSha256===passed.event.commandSha256&&matchingPair(failed.event,passed.event);
  return {...row,evidenceStatus:valid?'MATCHED_VERIFICATION':'EVIDENCE_UNAVAILABLE'};
 });
}
