import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {findExecutable} from '../runtime/core/environment/doctor.mjs';
import {atomic,hash,noLinks,readJson,safeText} from '../runtime/core/lib/io.mjs';
import {configureOrchestration,orchestrationSettings,validateOrchestrationClient} from '../runtime/core/lib/orchestration-settings.mjs';
import {createOrchestrationHost} from '../runtime/core/lib/orchestration-hosts.mjs';
import {approvedWorkerHost,hostFile} from '../runtime/core/lib/orchestration-host-config.mjs';
import {distributionInput} from '../runtime/core/lib/distribution.mjs';
import {executionBoundary,verificationEnvironment} from '../runtime/core/lib/execution-boundary.mjs';
import {chatReadOnly,develop,managedDevelopmentSettings,orchestrationHistory,orchestrationReceipt,recoverDevelopment} from '../runtime/core/lib/managed-development.mjs';
import {withManagedDevelopmentLock} from '../runtime/core/lib/workflow-lock.mjs';
import {route} from '../runtime/core/lib/workflow.mjs';

const help=`orchestration enable <codex|claude|agy|gemini|terminal|ci|chat> [--allow-codex | --allow-host <ID> <SHA-256>]
orchestration disable | status | doctor | recover [--keep-current]
orchestration host-plan
orchestration run <요청> | run --stdin | result <요청 ID> | handoff
--allow-codex는 등록된 범위의 입력을 기존 ChatGPT 구독 세션으로 전달하는 데 동의합니다.`;

function guidance(context){
 const relative=path.relative(context.project,context.root).replaceAll('\\','/');
 return `node "${relative}/portable.mjs" --project . orchestration`;
}

function handoff(context,reason){
 return {result:'HANDOFF_REQUIRED',reason,verified:false,
  instructions:['요청과 수용 기준을 확인하고 수정 범위와 등록 검사를 명시합니다.',
   '실행 도구가 있는 프로젝트에서 검사와 필수 검토를 진행합니다.',
   '아래 항목에 실제로 관측한 근거만 기록합니다.'],
  resultTemplate:{requestId:'UNKNOWN',acceptance:[],scope:[],edits:[],workers:[],checks:[],review:'NOT_RUN',usage:'UNKNOWN'},
  localEntry:context?guidance(context)+' run --stdin':null};
}

function selectedClient(project){
 const file=path.join(project,'.ai/harness-develop.json');
 noLinks(file);
 return fs.existsSync(file)?managedDevelopmentSettings(project):null;
}

async function diagnose(context){
 const {project}=context;
 const settings=orchestrationSettings(project);
 const contract=selectedClient(project);
 const boundary=executionBoundary(project);
 const rows=Object.fromEntries(['codex','claude','agy','gemini'].map(client=>{
  const executable=findExecutable(client);
  const capabilities={cli:executable?'DETECTED':'NOT_FOUND',models:'UNKNOWN',parentReplacement:'NOT_OBSERVED',
   workerModel:'NOT_OBSERVED',isolatedWorker:'NOT_OBSERVED',usage:'NOT_OBSERVED'};
  const binary=typeof executable==='string'?executable:null;
  if(binary&&!/\.(?:cmd|bat|ps1)$/i.test(binary)){
   const result=spawnSync(binary,['--version'],{cwd:project,encoding:'utf8',windowsHide:true,timeout:5000,
    maxBuffer:4096,env:verificationEnvironment()});
   const version=result.stdout?.trim();
   if(result.status===0&&/^[ a-zA-Z\d().-]{1,100}$/.test(version))capabilities.version=version;
  }
  return [client,capabilities];
 }));
 let activeHost;
 if(settings.enabled&&settings.provider&&(boundary.mode!=='SUPERVISOR_REQUIRED'||boundary.launchAuthorized)){
  let host;
  try{
   host=await createOrchestrationHost(project,settings,{signal:AbortSignal.timeout(12000)});
   const info=await host.discover();
   activeHost={id:settings.provider,catalogStatus:info.catalogStatus,capabilities:info.capabilities??null};
   if(settings.provider==='codex')Object.assign(rows.codex,{authentication:'CHATGPT_AUTH_CONFIRMED',version:info.host??'UNKNOWN',
    models:info.catalogStatus,modelCount:info.models.length,protocol:'CODEX_APP_SERVER_RPC',
    workerModel:'REQUIRES_THREAD_START',isolatedWorker:'REQUIRES_THREAD_START',usage:'REQUIRES_COMPLETED_TURN'});
  }catch(error){
   activeHost={id:settings.provider,reason:/^[A-Z_]+(?::[a-z/]+)?$/.test(error.message)?error.message:'HOST_PROBE_FAILED'};
   if(settings.provider==='codex')rows.codex.reason=activeHost.reason;
  }
  finally{host?.close();}
 }
 return {result:'DIAGNOSED',message:'확인된 연결과 실제 요청을 실행해야 확인할 수 있는 기능을 표시합니다.',
  process:{os:process.platform,arch:process.arch,node:process.version},projectBinding:context.projectBinding,
  settings,requestReception:['NATURAL_LANGUAGE_ARGV','JSON_STDIN','CHAT_HANDOFF'],contract:contract?'REGISTERED':'MISSING',
  projectFiles:contract?'REGISTERED_PATHS_VALIDATED':'NOT_CONFIGURED',check:contract?'REGISTERED_NOT_RUN':'NOT_CONFIGURED',
  clients:rows,activeHost,networkAuthorization:settings.provider??'NONE',boundary:boundary.mode,entry:guidance(context)};
}

function updateGuidance(context,client,enable){
 if(!['codex','claude','agy','gemini'].includes(client))return null;
 const name={gemini:'GEMINI.md',claude:'CLAUDE.md'}[client]??'AGENTS.md';
 const start='<!-- J-HARNESS-ORCHESTRATION:START -->';
 const end='<!-- J-HARNESS-ORCHESTRATION:END -->';
 const content=Buffer.from(['','',start,
  '# J Harness orchestration',
  'For an explicit request to modify this project, check the project setting before editing. Do not modify files for explanations or plans.',
  `Run \`${guidance(context)} status\`. If enabled and the ordinary Codex mailbox instructions are active, follow those instructions.`,
  `Otherwise send one UTF-8 JSON object with the exact current request in the request field to \`${guidance(context)} run --stdin\`. Supply it via stdin as data and preserve the user limits.`,
  'Report the returned result and request ID. If held, report the reason and completed steps. If disabled, use the existing project workflow.',
  end,'',
 ].join('\n'));
 const file=path.join(context.project,name);
 noLinks(file);
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(stat&&(!stat.isFile()||stat.nlink!==1||stat.size>1024*1024))throw Error('ORCHESTRATION_GUIDANCE_OWNERSHIP_UNCONFIRMED');
 const bytes=stat?fs.readFileSync(file):Buffer.alloc(0);
 const wholeFile=Buffer.concat([Buffer.from('<!-- J-HARNESS-ORCHESTRATION:CREATED -->'),content]);
 const created=bytes.equals(wholeFile);
 const offset=bytes.indexOf(content);
 if((bytes.includes(start)||bytes.includes(end))&&(offset<0||bytes.lastIndexOf(start)!==bytes.indexOf(start)||
    bytes.lastIndexOf(end)!==bytes.indexOf(end)))throw Error('ORCHESTRATION_GUIDANCE_OWNERSHIP_UNCONFIRMED');
 if(enable===(offset>=0))return name;
 const next=enable?Buffer.concat([bytes,content]):Buffer.concat([bytes.subarray(0,offset),bytes.subarray(offset+content.length)]);
 const unchanged=()=>{
  noLinks(file);
  if(!fs.readFileSync(file).equals(bytes))throw Error('ORCHESTRATION_GUIDANCE_CHANGED');
 };
 if(created){unchanged();fs.unlinkSync(file);}
 else if(stat)atomic(file,next,{beforeReplace:unchanged});
 else fs.writeFileSync(file,wholeFile,{flag:'wx'});
 return name;
}

export async function orchestrationEntry(context,args,{checkStructure}={}){
 const {project}=context;
 const [action,value,flag,hostId,hostDigest]=args;
 if(!action||action==='--help')return {code:0,body:{help}};
 if(action==='handoff'&&args.length===1)return {code:0,body:handoff(context,'REQUEST_EXECUTION_NOT_OBSERVED')};
 if(context.projectBinding!=='BOUND_VERIFIED')throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
 if(action==='doctor'&&args.length===1)return {code:0,body:await diagnose(context)};
 if(action==='status'&&args.length===1)return {code:0,body:configureOrchestration(project,action)};
 if(action==='host-plan'&&args.length===1){
  const file=path.join(project,hostFile);
  noLinks(file);
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.nlink!==1||stat.size>16384)throw Error('ORCHESTRATION_HOST_MANIFEST_INVALID');
  const sha256=hash(fs.readFileSync(file));
  const entries=readJson(file)?.hosts;
  if(!Array.isArray(entries)||!entries.length||entries.length>12)throw Error('ORCHESTRATION_HOST_MANIFEST_INVALID');
  const hosts=entries.map(entry=>approvedWorkerHost(project,entry?.id,sha256));
  return {code:0,body:{sha256,hosts,execution:'NOT_RUN'}};
 }
 if(action==='result'&&args.length===2){
  const row=orchestrationHistory(project,value);
  return row?{code:0,body:row}:{code:3,body:{result:'UNKNOWN_REQUEST_ID'}};
 }
 if((action==='enable'&&(args.length===2||args.length===3&&flag==='--allow-codex'||args.length===5&&flag==='--allow-host'))||
    action==='disable'&&args.length===1){
  const body=withManagedDevelopmentLock(project,()=>{
   const current=orchestrationSettings(project);
   const approval=flag==='--allow-host'?{id:hostId,sha256:hostDigest}:flag==='--allow-codex';
   if(action==='enable')validateOrchestrationClient(value,approval);
   if(action==='enable'&&current.enabled&&current.client!==value)throw Error('ORCHESTRATION_DISABLE_BEFORE_CHANGING_CLIENT');
   if(flag){
    managedDevelopmentSettings(project);
    if(approval!==true){
     const profile=approvedWorkerHost(project,approval.id,approval.sha256);
     if(profile.provider!==value&&profile.provider!=='offline'&&!['terminal','ci'].includes(value))throw Error('ORCHESTRATION_CLIENT_PROVIDER_MISMATCH');
    }
   }
   const settings=action==='disable'?configureOrchestration(project,action):null;
   const file=updateGuidance(context,value??current.client,action==='enable');
   return {...(settings??configureOrchestration(project,action,value,approval)),guidance:file};
  });
  return {code:0,body:{...body,entry:guidance(context)}};
 }
 if(action==='recover'&&(args.length===1||args.length===2&&value==='--keep-current')){
  const body=recoverDevelopment(project,{keepCurrent:value==='--keep-current'});
  return {code:body.conflicts?.length?3:0,body};
 }
 if(action==='run'&&args.length===2){
  const input=value==='--stdin'?await distributionInput(process.stdin):{request:value};
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['request','requestId'].includes(key))||
    input.requestId!==undefined&&typeof input.requestId!=='string')throw Error('ORCHESTRATION_REQUEST_INVALID');
  const request=safeText(input.request);
  const replay=input.requestId!==undefined&&fs.existsSync(orchestrationReceipt(project,input.requestId));
  const settings=replay?null:orchestrationSettings(project);
  const readOnly=chatReadOnly(request);
  if(!replay&&(readOnly||!settings.enabled||!settings.provider)){
   const reason=readOnly?'READ_ONLY_REQUEST':!settings.enabled?'PROJECT_OPT_IN_REQUIRED':'NO_APPROVED_WORKER_TRANSPORT';
   const requestId=input.requestId??randomUUID();
   orchestrationReceipt(project,requestId);
   const routing=route(project,project,request);
   return {code:3,body:{...handoff(context,reason),requestId,requestSha256:hash(request),
    ...(readOnly?{stop:{role:'intake',stage:'INTAKE',code:'EDIT_PROHIBITED',nextAction:'LEAVE_SOURCE_UNCHANGED'}}:{}),
    evaluation:{intent:routing.intent,risk:routing.risk,boundaries:routing.boundaries},
    localToolEntry:`${guidance(context).replace(/ orchestration$/,'')} progress`}};
  }
  const cancel=new AbortController();
  const stop=()=>cancel.abort();
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  try{
   const outcome=await develop(project,request,{checkStructure,requireOrchestration:true,requestId:input.requestId,cancelSignal:cancel.signal});
   const {requestId,result,previousResult,replayVerified,reason,stop,sourceDisposition,decision,decisionSource,review,impact,finalObservedImpact,proposals,pendingChanges,
    workerCount,checks,edits,usage,models,host,contextLimit}=outcome;
   return {code:result==='COMPLETE_LOCAL_VERIFIED'||replayVerified===true?0:3,
    body:{requestId,result,previousResult,replayVerified,reason,stop,sourceDisposition,environment:settings?.client??outcome.orchestration?.environment,host,primarySelection:models?.primary,
     decision,decisionSource,review,impact,finalObservedImpact,proposals,pendingChanges,workerCount,checks,files:[...new Set((edits??[]).map(row=>row.file))],
     usage,contextLimit,budgetStatus:outcome.orchestration?.budgetStatus}};
  }catch(error){
   const held=/^(?:ORCHESTRATION_REQUEST_REQUIRES_LOCAL_HANDOFF|MANAGED_DEVELOPMENT_REQUEST_REQUIRES_EXISTING_REVIEW_PATH|SUPERVISOR_REQUIRED_EXECUTION_BLOCKED|ACTIVE_WORKFLOW_EXISTS_USE_PROGRESS_OR_FINISH)(?::|$)/.exec(error.message);
   if(held)return {code:3,body:handoff(context,held[0].replace(/:$/,''))};
   throw error;
  }finally{
   process.removeListener('SIGINT',stop);
   process.removeListener('SIGTERM',stop);
  }
 }
 throw Error('ORCHESTRATION_COMMAND_INVALID');
}
