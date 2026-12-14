import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {findExecutable} from '../environment/doctor.mjs';
import {fileHash,hash,noLinks} from './io.mjs';
import {executionBoundary} from './execution-boundary.mjs';

const windows=process.platform==='win32';
const objectId=/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
function discover(name){
 const envPath=(process.env.PATH??'').split(path.delimiter)
  .filter(dir=>path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir)).join(path.delimiter);
 return findExecutable(name,{envPath});
}
function smallText(root,name,limit=256*1024){
 const file=path.join(root,name);
 noLinks(file);
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat)return;
 if(!stat.isFile()||stat.size>limit)throw Error('UNREADABLE_INPUT');
 return fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').trim();
}

// No git subprocess, hooks, fetch or worktree traversal. An unsupported ref
// backend stays unknown. A matching commit alone says nothing about edits.
function revision(root){
 let branch,commit;
 try{
  const head=smallText(root,'.git/HEAD',4096);
  if(head===undefined)return {status:'NO_HEAD'};
  if(objectId.test(head))return {status:'DETACHED',commit:head};
  const ref=head.match(/^ref: refs\/heads\/([\p{L}\p{N}._/-]{1,200})$/u)?.[1];
  if(!ref||ref.split('/').some(p=>!p||p.startsWith('.')||p.endsWith('.')||p.includes('..')))throw Error();
  branch=ref;
  const name='refs/heads/'+branch;
  commit=smallText(root,'.git/'+name,256);
  if(commit===undefined){
   const packed=smallText(root,'.git/packed-refs',1024*1024);
   commit=packed?.split(/\r?\n/).find(line=>line.endsWith(' '+name))?.split(' ')[0];
  }
  if(!objectId.test(commit))throw Error();
  return {status:'LOCAL_HEAD',branch,commit};
 }catch{return {status:'UNCHECKED',branch};}
}

// Discovery never authorizes a PATH shim, package script, interpreter options
// from the environment or an executable chosen by a project.
function trustedTool(id,file,root){
 if(!file)return false;
 const dir=path.dirname(file);
 if(dir===root||dir.startsWith(root+path.sep))return false;
 const names=windows?{
  node:/^C:\\Program Files\\nodejs\\node\.exe$/i,
  git:/^C:\\Program Files\\Git\\(?:cmd|bin)\\git\.exe$/i,
  pandoc:/^C:\\Program Files\\Pandoc\\pandoc\.exe$/i,
  python:/^C:\\Program Files\\Python3\d{1,2}\\python\.exe$/i
 }:{node:/^\/usr\/bin\/node$/,git:/^\/usr\/bin\/git$/,pandoc:/^\/usr\/bin\/pandoc$/,python:/^\/usr\/bin\/python3(?:\.\d+)?$/};
 try{
  if(!names[id]?.test(file)||!names[id].test(fs.realpathSync.native(file)))return false;
  if(windows)noLinks(file);
  return true;
 }catch{return false;}
}

function probe(root,id,allowed){
 const name=id==='python'&&!windows?'python3':id;
 const file=discover(name);
 const result={id,discovery:file?'FOUND':'MISSING',execution:'NOT_RUN'};
 if(!file)return {...result,reason:'PATH_NOT_FOUND'};
 if(!allowed)return {...result,reason:'EXECUTION_BOUNDARY'};
 if(!trustedTool(id,file,root))return {...result,reason:'INSTALL_PATH_NOT_APPROVED_FOR_PROBE'};
 const args=id==='python'?['-I','-S','--version']:['--version'];
 const env=windows?{SystemRoot:process.env.SystemRoot,PATH:path.dirname(file)}:{PATH:'/usr/bin:/bin'};
 const run=spawnSync(file,args,{cwd:path.dirname(file),env,windowsHide:true,timeout:1200,maxBuffer:8192,encoding:'utf8'});
 const version=(run.stdout||run.stderr||'').match(/\b[vV]?(\d+\.\d+(?:\.\d+)?)/)?.[1];
 if(run.error||run.status!==0||!version)return {...result,execution:'FAILED',reason:'VERSION_PROBE_FAILED'};
 return {...result,execution:'RUNNING',version};
}

// Recognize only simple stable constraints. Never guess at npm ranges.
function matchesNode(version,spec){
 if(typeof spec!=='string'||spec.length>96)return;
 const requested=spec.trim().match(/^(>=|\^|=)?\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
 if(!requested)return;
 const parts=requested.slice(2).filter(x=>x!==undefined).map(Number);
 const actual=version.split('.').map(Number);
 if(parts.some(x=>!Number.isSafeInteger(x))||actual.length!==3)return;
 const diff=parts.map((x,i)=>actual[i]-x).find(Boolean)??0;
 if(requested[1]==='>=')return diff>=0;
 if(requested[1]==='^'){
  if(!parts[0])return;
  return actual[0]===parts[0]&&diff>=0;
 }
 return diff===0;
}

export function projectReadiness(context,settings,host,selection,last,state){
 const root=context.project,issues=[];
 function issue(code,impact,evidence,decision){
  const key=hash(JSON.stringify([code,evidence])).slice(0,20);
  issues.push({code,key,impact,evidence,automatic:'읽기 전용 확인',decision});
 }
 let rules;
 try{rules=settings(root);}
 catch{
  issue('READINESS_CONFIG_INVALID','프로젝트별 검색 및 검사 기준을 적용할 수 없습니다.',
   '.ai/harness-readiness.json','허용 경로와 설정 형식을 검토하세요.');
  rules={tools:[],approvedFiles:[]};
 }
 const wanted=new Set(rules.tools);
 let engines;
 try{
  const pkg=smallText(root,'package.json');
  if(pkg!==undefined){
   engines=JSON.parse(pkg)?.engines?.node;
   if(engines!==undefined)wanted.add('node');
  }
 }catch{issue('PACKAGE_UNCHECKED','Node 요구 버전을 확인할 수 없습니다.','package.json','파일 형식과 접근 권한을 확인하세요.');}
 if(fs.existsSync(path.join(root,'pyproject.toml'))||fs.existsSync(path.join(root,'requirements.txt')))wanted.add('python');
 const tools=[];
 const allowed=wanted.size>0&&executionBoundary(root).mode==='LOCAL_COOPERATIVE';
 for(const id of wanted){
  const tool=probe(root,id,allowed);
  tools.push(tool);
  if(tool.execution!=='RUNNING'){
   const code=tool.discovery==='MISSING'?'TOOL_MISSING':tool.execution==='FAILED'?'TOOL_FAILED':'TOOL_UNVERIFIED';
   const found=tool.discovery==='FOUND'&&tool.execution==='NOT_RUN';
   issue(code,id+(found?' 도구를 찾았지만 실제 실행은 확인하지 않았습니다.':' 도구로 실행할 검증을 확인하지 못했습니다.'),tool,
    found?'사용할 실행 파일을 확인한 뒤 해당 도구의 버전 또는 검증 명령을 직접 확인하세요.' :
     '설치 경로와 실행 권한을 확인하세요. 이 도구가 필요한 검증만 보류하세요.');
  }else if(id==='node'&&engines!==undefined){
   const matches=matchesNode(tool.version,engines);
   if(matches!==true)issue(matches===false?'TOOL_VERSION_MISMATCH':'TOOL_VERSION_UNCHECKED',
    matches===false?'개발용 Node가 프로젝트 요구 버전과 다릅니다.':'Node 요구 범위를 자동 판정할 수 없습니다.',
    {id,version:tool.version,required:typeof engines==='string'&&/^[\dvV.*xX |<>=~^-]{1,96}$/.test(engines)?engines:'package.json'},
    '검증에 사용할 Node와 package.json의 engines.node를 대조하세요.');
  }
 }
 const client={id:selection.client,discovery:selection.client?(discover(selection.client)?'FOUND':'MISSING'):selection.state,execution:'NOT_RUN'};
 if(client.discovery==='MISSING')issue('CLIENT_MISSING','선택한 개발 CLI를 PATH에서 찾을 수 없습니다.',client.id,'선택한 CLI 경로를 확인하세요.');
 const git=revision(root);
 if(rules.expectedBranch&&git.branch!==rules.expectedBranch){
  issue(git.branch||git.status==='DETACHED'?'BRANCH_DIFFERENT':'BRANCH_UNCHECKED',
   '승인 브랜치와 일치하는지 확인이 필요합니다.',{expected:rules.expectedBranch,actual:git.branch??git.status},'작업 대상을 확인하세요. 자동 전환은 하지 않았습니다.');
 }
 if(rules.approvedCommit&&git.commit?.toLowerCase()!==rules.approvedCommit.toLowerCase()){
  issue(git.commit?'COMMIT_DIFFERENT':'COMMIT_UNCHECKED','승인 커밋과 현재 작업 기준이 다르거나 확인할 수 없습니다.',
   {expected:rules.approvedCommit,actual:git.commit??git.status},'승인본과 차이를 검토한 후 병합 여부를 결정하세요.');
 }
 let remaining=32*1024*1024;
 const files=[];
 for(const row of rules.approvedFiles){
  let actual;
  try{
   const file=path.join(root,row.path);
   noLinks(file);
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||stat.size>remaining)throw Error();
   remaining-=stat.size;
   actual=fileHash(file);
  }catch{/* Missing, unsupported, locked, or over budget. Never mark it unchanged. */}
  files.push({path:row.path,status:!actual?'UNCHECKED':actual===row.sha256?'MATCH':'CHANGED'});
  if(actual!==row.sha256)issue(actual?'APPROVED_FILE_CHANGED':'APPROVED_FILE_UNCHECKED',
   '작업 파일을 승인본과 동일하게 취급할 수 없습니다.',{path:row.path,expected:row.sha256,actual:actual??null},
   '해당 파일을 대조하세요. 승인 기준은 유지했습니다.');
 }
 // The short entry check never upgrades an earlier result to a fresh pass.
 const runtimeChanged=last&&last.runtimeManifestSha256!==context.manifestSha256;
 const verification=last?{lastResult:last.result,currentResult:runtimeChanged?'STALE':'NOT_RECHECKED',
  endedUtc:last.endedUtc,exitCode:last.exitCode,
  sourceChanged:last.sourceChanged,error:last.error,postCheckError:last.postCheckError,todoId:last.todoId}:null;
 if(runtimeChanged)issue('VERIFICATION_STALE','하네스가 바뀌어 지난 검증을 현재 완료 근거로 사용할 수 없습니다.',
  verification,'이전 실행 기록을 보존했습니다. 완료 전에 다시 검증하세요.');
 if(last?.result==='FAIL')issue('PROJECT_CHECK_FAILED',
  last.postCheckError?'검사 후 대상 파일을 확인할 수 없습니다.':last.error==='VERIFICATION_LOG_WRITE_FAILED'?'검사 출력 저장에 실패했습니다.':
  last.sourceChanged?'검사 중 대상이 바뀌어 결과가 무효입니다.':last.error?'검사 명령을 실행하지 못했습니다.':
  last.outputCheck?.status==='MISMATCH'?'계획한 출력값과 실제 결과가 다릅니다.':'직전 프로젝트 검사에 실패했습니다.',
  verification,'해당 작업의 검증 기록을 확인하고 해결 후 다시 검사하세요.');
 if(state?.resumeReview){
  const {previousRisk,routing,addedBoundaries,reclassified,sameGoalAdvice}=state.resumeReview;
  issue('RESUME_REVIEW_REQUIRED',sameGoalAdvice?'승인 검토만 요청한 목표입니다. 실행 승인이 없습니다.':
   reclassified?'저장된 작업의 위험이 높아져 기존 계획으로 착수할 수 없습니다.':
   '새 요청의 위험 또는 승인 범위가 달라 기존 계획으로 착수할 수 없습니다.',
   {previousRisk,requestedRisk:routing.risk,addedBoundaries,policies:routing.policyIds},
   reclassified||sameGoalAdvice?'resume으로 저장된 목표와 영향 범위를 검토하세요. 새 계획이 승인되면 plan --adopt-request에 --reason을 기록하세요. 실행 승인은 별도입니다.':
   '원래 목표를 유지하려면 resume --keep-current, 새 계획을 채택하려면 plan --adopt-request에 --reason을 기록하세요. 실행 승인은 별도입니다.');
 }
 const pending=state?.checks?.pending??[];
 if(pending.length&&last?.result!=='FAIL')issue('REQUIRED_CHECKS_PENDING',
  '완료에 필요한 검사가 남아 있습니다.',pending,'해당 항목의 필수 검사를 같은 명령과 범위로 다시 실행하세요.');
 const automation={configuration:host.configuration,trust:host.trust,execution:host.execution,
  currentRequest:host.request?.evidence??'TURN_KEY_REQUIRED',request:host.request,hostRunEvidence:'NOT_ATTESTED'};
 if(host.unbound){
  issue('WORKER_TURN_UNBOUND','저장된 위임과 이번 요청의 연결을 확인할 수 없습니다.',
   {...host.unbound,currentRequest:automation.currentRequest},
   '호스트가 이번 요청 키를 제공한 경우에만 배정과 연결하세요. 이전 요청의 실행 기록은 이력으로만 사용하세요.');
 }
 if(host.request?.issues?.length||host.request?.paired<host.request?.assigned||
    (host.request?.assigned>0&&host.request.declaration==='REVIEW_REQUIRED')){
  issue('WORKER_EVIDENCE_INCOMPLETE','이번 요청의 작업 분배를 완료로 판정할 수 없습니다.',host.request,
   'distribution status <ID> --turn <현재 요청 키>로 요청, 응답, 시작과 종료 기록 및 결과 수용 여부를 대조하세요.');
 }
 for(const notice of [host.notice,host.layerNotice]){
  if(notice)issue(notice.code,'자동 분배 점검을 신뢰할 근거가 부족합니다.',automation,notice.message);
 }
 return {runtime:context.projectBinding,environment:{harnessNode:process.versions.node,tools,client},
  automation,git,approvedFiles:files,verification,issues};
}
