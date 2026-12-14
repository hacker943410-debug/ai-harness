import fs from 'node:fs';
import path from 'node:path';
import {hash,noLinks,safeText,sameFileStat} from './io.mjs';
import {pathKey,validateTodoPath} from './project-fingerprint.mjs';

// This is an optional terminal view, never part of the workflow, code map
// or journal. A directory, ambiguous pin or unavailable file gives no pair.
const source=/^(?:src|lib|app)\/(?:[\p{L}\d_-]+\/)*[\p{L}\d_-]+(?:\.[\p{L}\d_-]+)*\.(?:[cm]?[jt]sx?|py|rb|luau?)$/u;
const test=/^(?:tests?|specs?|checks?|__tests__)\/(?:[\p{L}\d_-]+\/)*[\p{L}\d_-]+(?:\.[\p{L}\d_-]+)*\.(?:[cm]?[jt]sx?|py|rb|luau?)$/u;
const sensitive=/(?:secret|credential|password|passwd|token|private|api[_-]?key|(?:^|[\/._-])(?:auth|oauth|env|config|keys?|cert|backup|archive)(?:[\/._-]|$))/i;

function readSmallFile(project,name,expected){
 if(name!=='README.md'&&!expected)return;
 if(sensitive.test(name)||validateTodoPath(project,name)!==name)return;
 const file=path.join(project,name);
 noLinks(file);
 const stat=fs.lstatSync(file,{bigint:true});
 if(!stat.isFile()||stat.nlink!==1n||stat.size>2048n)return;
 const fd=fs.openSync(file,'r');
 try{
  const bytes=Buffer.alloc(Number(stat.size));
  if(!sameFileStat(stat,fs.fstatSync(fd,{bigint:true}))||
     fs.readSync(fd,bytes,0,bytes.length,0)!==bytes.length||
     !sameFileStat(stat,fs.fstatSync(fd,{bigint:true}))||
     !sameFileStat(stat,fs.lstatSync(file,{bigint:true}))||
     (expected!==undefined&&hash(bytes)!==expected))return;
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text)||
     sensitive.test(text)||/-----BEGIN |(?:bearer|basic)\s+\S+|:\/\/[^/\s]+@|[a-z0-9+/=_-]{48,}/i.test(text))return;
  return {path:name,text:safeText(text)};
 }finally{fs.closeSync(fd);}
}

// A document may be requested before a plan exists. Only the root README
// may use a stable live read. Never derive scope, argv or approval from it.
export function taskReadme(project){
 try{return readSmallFile(project,'README.md');}
 catch{return undefined;}
}

// --diagnose is a separate opt-in for an explanation after a failed
// reproduction. A ban on editing does not grant permission to read.
export function permitsDiagnosis(goal=''){
 const korean=/(?:소스|코드|파일|내용).{0,36}(?:열람|읽|보지|보여|열지|표시|출력|인쇄|노출|공개|조회|살펴|접근|확인|첨부|공유).{0,24}(?:금지|불가|제외|없이|제한|말|마|않|안\s*됨)|(?:읽|열람|조회|출력|노출|접근)(?:기|을|은|도)?\s*(?:금지|제한|불가)|(?:소스|코드|파일)(?:는|은|도)?\s*(?:비공개|접근\s*불허)/su;
 const english=/\b(?:no|never|without|not|don['’]t|can['’]t|cannot|avoid)\s+(?:(?:any|the|source|code|file|directly)\s+){0,3}(?:read|view|open|access|inspect|print|show|expos|display|disclos|reveal|preview|output|shar|look|includ|cop[yi]|quot|past)/i;
 const passive=/\b(?:source|code|file)\b.{0,36}\b(?:off[ -]limits|confidential|private|must not be|not (?:allowed|permitted)|forbidden)\b/i;
 return typeof goal==='string'&&!korean.test(goal)&&!english.test(goal)&&!passive.test(goal);
}

// Take the path from the pinned plan, never from the test's output.
// This is terminal-only and can never become a workflow or verification field.
export function diagnosticSource(project,state,result,scope){
 try{
  const item=state?.todo?.items?.[0],baseline=state?.todo?.baseline;
  const check=state?.requiredChecks?.[0],pin=check?.inputs?.[0];
  if(!item||!state.goal||!permitsDiagnosis(state.goal)||!permitsDiagnosis(item.acceptance)||
     !source.test(scope)||item.scope?.length!==1||item.scope[0]!==scope||
     state.finished||state.resumeReview||state.stage!=='verify'||state.todo.items.length!==1||
     item.status!=='IN_PROGRESS'||state.routing?.boundaries?.length!==0||
     !['R0','R1','R2'].includes(state.routing.risk)||!result?.id||!result.runId||
     state.runId!==result.runId||state.verification?.id!==result.id||item.id!==result.todoId||
     result.purpose!=='reproduce'||result.requestLimited!==true||result.purposeSource!=='EXPLICIT'||
     result.result!=='FAIL'||!Number.isInteger(result.exitCode)||result.exitCode<=0||
     result.error||result.postCheckError||result.sourceChanged!==false||result.environmentChanged||
     result.identityReview||result.todoDrift||!result.sourceAfter||result.sourceBefore!==result.sourceAfter||
     !baseline?.entries?.length||baseline.entries.length>4096||!baseline.sha256||
     baseline.sha256!==result.todoSnapshotSha256||state.requiredChecks?.length!==1||
     check?.status!=='FAIL'||check.todoId!==item.id||check.verificationId!==result.id||
     check.inputs?.length!==1||!pin?.sha256||check.expectedSha256)return;
  const files=baseline.entries.filter(([file])=>file===scope);
  if(files.length!==1||!files[0][1])return;
  const spec=baseline.entries.filter(([file,digest])=>test.test(file)&&digest===pin.sha256&&hash(pathKey(file))===pin.key);
  if(spec.length!==1)return;
  return readSmallFile(project,scope,files[0][1]);
 }catch{return undefined;}
}

// A quoted no-edit constraint can survive even when the request did not
// match a particular reproduction template. Do not expose an edit pair.
export function blocksEditPreview(text='',scope){
 const english=/\b(?:no\s+(?:source\s+|code\s+|file\s+)?(?:edits?|changes?)|do\s+not\s+(?:edit|modify|change)\s+(?:the\s+)?(?:source|code|files?))\b/i;
 const korean=/(?:소스(?:\s*코드)?|코드|파일)\s*(?:수정|변경)(?:\s*(?:과|와|및|[·,])\s*(?:완료(?:\s*처리)?|인계))?(?:은|는|을|를)?\s*(?:금지|없이|하지\s*마|하지\s*않|하지\s*말)/u;
 // For diagnostic-only requests, withhold both previews even when the
 // request was paraphrased and the CLI supplied the implementation flags.
 const diagnostic=/재현.{0,100}원인만\s*(?:설명|확인)|\breproduce\b.{0,400}\bexplain\s+(?:only\s+)?(?:the\s+)?(?:root\s+)?cause\s+(?:and\s+stop|only)\b/isu;
 // A restriction on other paths is only resolved against the single
 // planned file. Preserve every independent prohibition in the request.
 const exceptPath=/(^|[\s,;])((?:src|lib|app)\/[\p{L}\d_./-]+)\s*(?:이?외(?:에는|에|엔)?)\s*(?:소스(?:\s*코드)?|코드|파일)\s*(?:수정|변경)\s*금지(?=[.,;。\s]|$)/gu;
 const remaining=source.test(scope)?String(text).replace(exceptPath,(clause,prefix,allowed)=>allowed===scope?prefix:clause):text;
 return english.test(text)||korean.test(remaining)||diagnostic.test(text);
}
export function taskFiles(project,state,outcome){
 const item=state?.todo?.items?.[0],rows=state?.todo?.baseline?.entries;
 const scope=item?.scope?.length===1?item.scope[0]:undefined;
 const requested=outcome.requestComparison?.requestedGoal;
 if(!permitsDiagnosis(state?.goal)||!permitsDiagnosis(requested)||
    blocksEditPreview(state?.goal,scope)||blocksEditPreview(requested,scope))return;
 const check=state?.requiredChecks?.[0],pin=check?.inputs?.[0];
 if(!item||state.todo.items.length!==1||item.scope?.length!==1||item.status!=='IN_PROGRESS'||
    state.runId!==outcome.runId||state.stage!==outcome.stage||item.id!==outcome.todo?.active?.id||
    state.resumeReview||state.finished||state.initialReproduction||state.routing?.boundaries?.length!==0||
    !['R0','R1','R2'].includes(state.routing.risk)||state.verification?.id!==outcome.verification?.id||
    state.requiredChecks.length!==1||check?.todoId!==item.id||check.inputs?.length!==1||
    check.expectedSha256||!pin?.sha256||!rows?.length||rows.length>4096)return;
 const pending=outcome.checks?.pending?.[0];
 if(!pending||pending.todoId!==item.id||pending.verificationId!==check.verificationId||
    pending.digest!==(check.commandSha256??check.argvSha256)?.slice(0,12))return;
 const [name]=item.scope;
 if(!source.test(name))return;
 // Use paths already present in the Todo baseline. Never reconstruct,
 // retain or run a command from a digest, README or model response.
 const targets=rows.filter(([file])=>file===name);
 const tests=rows.filter(([file,digest])=>digest===pin.sha256&&test.test(file)&&hash(pathKey(file))===pin.key);
 if(targets.length!==1||tests.length!==1)return;
 try{
  const code=readSmallFile(project,...targets[0]);
  const spec=code&&readSmallFile(project,...tests[0]);
  if(spec)return [code,spec];
 }catch{
  // Read races, invalid UTF-8 and secret-like text fall back to normal
  // guidance. No exception text or partial file may reach the response.
 }
}
