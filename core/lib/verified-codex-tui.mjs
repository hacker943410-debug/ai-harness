import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {resolveCodex} from './codex.mjs';
import {requireLocalExecution} from './execution-boundary.mjs';
import {atomic, fileHash, hash, noLinks, projectSlot, safeText} from './io.mjs';
import {managedSourcePath} from './managed-edit-batch.mjs';
import {managedDevelopmentSettings} from './managed-development.mjs';
import {nativeCodexVerifiedGuidance} from './native-codex-mailbox.mjs';
import {withManagedDevelopmentLock} from './workflow-lock.mjs';
import {openLocalSessionSocket} from './local-session-websocket.mjs';
import {answerFromHost,currentReviewPacket,fixedVerifiedCommandItem,matchReviewSubmission,
 observedCommandReceipt,readNativeEvidence} from './native-review-evidence.mjs';
import {nativeReviewTool,nativeReviewToolName,runCodexReviewTurn} from './codex-review-turn.mjs';

const bearerVariable='JHARNESS_LOCAL_TUI_CAPABILITY';
const pendingProofs=new WeakMap();
const hostId=id=>typeof id==='string'&&/^[\w-]{1,128}$/.test(id);
const pendingReceipt='VERIFIED_AWAITING_HANDOFF';
const maxMessage=2*1024*1024;
const fixedStartupCalls=new Set([
 'initialize','initialized','account/read','account/rateLimits/read','model/list',
 'modelProvider/list','config/read','configRequirements/read','experimentalFeature/list',
 'skills/list','mcpServerStatus/list','plugin/list','collaborationMode/list',
 'apps/list','environment/list','hooks/list','thread/loaded/list',
]);
const scopedReadCalls=new Set([
 'thread/read','thread/turns/list','thread/items/list','thread/items/read','thread/status/read',
 'thread/unsubscribe','turn/interrupt',
]);

// Only the launcher that owns the actual App Server stdout can put a proof
// here. There is no command, project file or RPC that imports a proof.
export function takeNativeReviewProof(key) {
 const proof=pendingProofs.get(key);
 pendingProofs.delete(key);
 return proof;
}

function nativeBinary(project) {
 const cli=resolveCodex();
 if(!cli)throw Error('CODEX_UNAVAILABLE');
 let binary=cli.file;
 if(cli.prefix.length){
  const js=cli.prefix[0];
  const architecture={x64:['x64','x86_64'],arm64:['arm64','aarch64']}[process.arch];
  if(process.platform!=='win32'||!architecture)throw Error('VERIFIED_CODEX_NATIVE_BINARY_REQUIRED');
  const [arch,target]=architecture;
  let manifest;
  try{manifest=createRequire(js).resolve('@openai/codex-win32-'+arch+'/package.json');}
  catch{throw Error('VERIFIED_CODEX_NATIVE_BINARY_REQUIRED');}
  binary=path.join(path.dirname(manifest),'vendor',target+'-pc-windows-msvc','bin','codex.exe');
 }
 noLinks(binary);
 const full=fs.realpathSync.native(binary);
 const relative=path.relative(project,full);
 if(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))
  throw Error('VERIFIED_CODEX_NATIVE_BINARY_IN_PROJECT');
 if(!fs.statSync(full).isFile())throw Error('VERIFIED_CODEX_NATIVE_BINARY_REQUIRED');
 return full;
}

function reviewFilesUnchanged(project, records) {
 return records.every(row=>fileHash(managedSourcePath(project,row.file))===row.sha256);
}

export async function openVerifiedCodexTui(context, {checkStructure,firstRequest}={}) {
 const {project}=context;
 if(process.platform!=='win32'||!process.stdin.isTTY||!process.stdout.isTTY)
  throw Error('VERIFIED_CODEX_REQUIRES_WINDOWS_TERMINAL');
 if(!nativeCodexVerifiedGuidance(project))throw Error('VERIFIED_CODEX_RUN_CODEX_CHAT_ENABLE');
 requireLocalExecution(project);
 const {check,acceptance}=managedDevelopmentSettings(project);
 const configFile=path.join(project,'.ai','harness-develop.json');
 const configHash=fileHash(configFile), checkHash=fileHash(managedSourcePath(project,check));
 const {finish,inspectWorkflow}=await import('./workflow.mjs');
 const binary=nativeBinary(project);
 const receiptFile=path.join(projectSlot(project,project),'managed-development.json');
 const previous=readNativeEvidence(receiptFile)?.requestId;
 const token=randomBytes(32).toString('base64url');

 // The TUI alone gets the transport capability. The separate app-server
 // environment does not contain it, so neither do the shell tools it starts.
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toUpperCase()!==bearerVariable));
 const host=spawn(binary,['app-server','--stdio','-c','windows.sandbox="mxc"',
  '-c','sandbox_workspace_write.network_access=false'],
 {cwd:project,env,stdio:['pipe','pipe','ignore'],windowsHide:true});
 let ui, socket, parent, turn, requestSha256, review, startId, turnSent=false, eof=false;
 let model, effort, reviewRequested=false, commandId, commandReceipt, parentFinished=false, shellOutput='';
 const sessionAudit=path.join(projectSlot(project,project),'verified-codex-session.json');
 function publishAudit(){
  try{
   noLinks(sessionAudit);
   atomic(sessionAudit,JSON.stringify({parentEstablished:stats.parentEstablished,turnEstablished:stats.turnEstablished,
    command:stats.verifiedCommandShape??null,commandCompletion:stats.commandCompletion??null,
    review:reviewStatus,result:outcome??null,failure:failure??null},null,2)+'\n',{retrySharing:true});
  }catch{}
 }
 const rpcPending=new Map(), listeners=new Set();
 const reviewStatus={requested:false,distinctWorkerCompleted:false,resultValidated:false};
 let inactive=false, outcome, failure, partial='', createdThread=false;
 const approvals=new Set();
 const startupResponses=new Map();
 const stats={parentEstablished:false,turnRequested:false,turnEstablished:false,source:'OFFICIAL_CODEX_APP_SERVER_STDIO',protocol:{}};
 function seen(method) {
  if(typeof method==='string'&&/^[a-zA-Z/]{2,50}$/.test(method)&&Object.keys(stats.protocol).length<30)
   stats.protocol[method]=(stats.protocol[method]??0)+1;
 }
 function stop(reason) {
  if(inactive)return;
  inactive=true;
  failure??=reason;
  socket?.close();
  for(const row of rpcPending.values())row.reject(Error('VERIFIED_CODEX_SESSION_ENDED'));
  rpcPending.clear();
  host.stdin.destroy();
  host.kill();
  ui?.kill();
 }
 function send(message) {
  if(inactive||!host.stdin.writable||host.stdin.writableLength>maxMessage)
   return stop('VERIFIED_CODEX_SESSION_TRANSPORT_CLOSED');
  host.stdin.write(JSON.stringify(message)+'\n');
 }
 function rpc(method,params,onRequest) {
  return new Promise((resolve,reject)=>{
   const id='jh-review-'+randomUUID();
   const deadline=setTimeout(()=>{
    rpcPending.delete(id);
    reject(Error('VERIFIED_CODEX_REVIEW_RPC_TIMEOUT'));
   },15000);
   rpcPending.set(id,{
    resolve(value){clearTimeout(deadline);resolve(value);},
    reject(error){clearTimeout(deadline);reject(error);},
   });
   onRequest?.(id);
   send({id,method,params});
  });
 }
 function subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
 const deny=(id)=>socket.send({id,error:{code:-32601,message:'Unavailable in this one-request project session'}});
 function sameProject(cwd) {
  try{noLinks(cwd);return fs.realpathSync.native(cwd)===fs.realpathSync.native(project);}
  catch{return false;}
 }
 function clientMessage(message) {
  if(!message||Array.isArray(message)||typeof message!=='object')return stop('VERIFIED_CODEX_PROTOCOL_INVALID');
  const {method,id,params}=message;
  seen(method);
  if(!method){
   if(approvals.delete(id))send(message);
   return;
  }
  if(method==='thread/start'){
   if(createdThread||!sameProject(params?.cwd??project)||['danger-full-access','external-sandbox'].includes(params?.sandbox)){
    seen('refused/thread/start');return deny(id);
   }
   createdThread=true;
   startId=id;
   const selection=Object.fromEntries(['model','modelProvider','serviceTier','personality']
    .filter(key=>params?.[key]!==undefined).map(key=>[key,params[key]]));
   send({id,method,params:{...selection,cwd:project,sandbox:'workspace-write',approvalPolicy:'on-request',
    approvalsReviewer:'user',ephemeral:true,runtimeWorkspaceRoots:[project],dynamicTools:[nativeReviewTool]}});
   return;
  }
  if(method==='turn/start'){
   const input=params?.input;
   if(!parent||turnSent||params?.threadId!==parent||!Array.isArray(input)||input.length!==1||input[0]?.type!=='text')
    return deny(id);
   const request=safeText(input[0].text);
   requestSha256=hash(request);
   turnSent=true;
   stats.turnRequested=true;
   if(typeof params.effort==='string'&&/^[a-z]{2,8}$/.test(params.effort))effort=params.effort;
   send({id,method,params:{threadId:parent,input,...(effort?{effort}:{})}});
   return;
  }
  if(['thread/list','thread/loaded/list','thread/search'].includes(method)){
   if(id!==undefined)socket.send({id,result:{data:[],nextCursor:null}});
   return;
  }
  if(fixedStartupCalls.has(method)||scopedReadCalls.has(method)&&params?.threadId===parent&&parent){
   if(['initialize','account/read','config/read'].includes(method))startupResponses.set(id,method);
   send(message);
   return;
  }
  if(id!==undefined){
   if(method==='config/batchWrite'&&!parent)failure='VERIFIED_CODEX_EXISTING_PROJECT_TRUST_REQUIRED';
   seen('refused/'+method);
   deny(id);
  }
 }
 function completeReview() {
  if(!review||!commandReceipt||outcome||parentFinished||inactive)return;
  try {
   withManagedDevelopmentLock(project,()=>{
    const receipt=readNativeEvidence(receiptFile);
    if(!receipt||receipt.requestId===previous||receipt.result!==pendingReceipt)return;
    const proof=matchReviewSubmission(receipt,{...review,parent,turn,requestSha256,commandId,commandReceipt});
    if(!proof)return;
    if(configHash!==fileHash(configFile)||checkHash!==fileHash(managedSourcePath(project,check))||
       !reviewFilesUnchanged(project,proof.files)||!checkStructure()){
     outcome='NATIVE_REVIEW_COMPLETION_BYTES_CHANGED';
     return;
    }
    const state=inspectWorkflow(project,project);
    if(state?.runId!==proof.runId||state.finished||state.stage!=='verify'||
       state.verification?.id!==proof.checkId||state.verification?.commandSha256!==proof.commandSha256||
       state.verification?.result!=='PASS'||state.verification.exitCode!==0)return;
    const display={...proof,source:stats.source};
    if(proof.verdict==='reject'){
     atomic(receiptFile,JSON.stringify({...receipt,result:'INCOMPLETE',review:'REJECTED',
      reason:'INDEPENDENT_REVIEW_REJECTED',reviewAttestation:display},null,2)+'\n',{retrySharing:true});
     outcome='INDEPENDENT_REVIEW_REJECTED';
     return;
    }
    context.revalidate();
    const key={};
    pendingProofs.set(key, {...display,validateBytes:()=>
     configHash===fileHash(configFile)&&checkHash===fileHash(managedSourcePath(project,check))&&reviewFilesUnchanged(project,proof.files)});
    finish(project,project,'README.md',{todoId:proof.todoId,evidenceId:proof.checkId,nativeProof:key});
    outcome='COMPLETE_LOCAL_VERIFIED';
    publishAudit();
    // Workflow storage is authoritative if receipt writing is interrupted.
    const committed=JSON.stringify({...receipt,result:outcome,review:'ACCEPTED',reason:null,workerCount:proof.workerCount??1,
     reviewAttestation:display},null,2)+'\n';
    atomic(receiptFile,committed,{retrySharing:true});
    if(receipt.orchestration){
     const archive=path.join(projectSlot(project,project),'orchestration',receipt.requestId.toLowerCase()+'.json');
     atomic(archive,committed,{retrySharing:true,durable:true});
    }
   });
  } catch(error) {
   if(error.message==='MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED')return;
   if(!outcome){
    outcome='NATIVE_REVIEW_COMPLETION_REVALIDATION_FAILED';
    reviewStatus.reason=/^[A-Z_]{3,100}$/.test(error.message)?error.message:outcome;
    publishAudit();
   }
  }
 }
 function startReview() {
  if(parentFinished||reviewRequested||!commandId||!turn||inactive||
     !(typeof model==='string'&&/^[a-zA-Z0-9._:/-]{1,128}$/.test(model)))return;
  let packet;
  try{packet=currentReviewPacket(project,requestSha256);}
  catch{return;}
  if(packet?.payload.acceptance!==acceptance)return;
  reviewRequested=true;
  reviewStatus.requested=true;
  publishAudit();
  void runCodexReviewTurn({project,parent,model,effort,packet,rpc,subscribe}).then(worker=>{
   reviewStatus.distinctWorkerCompleted=true;
   if(inactive||parentFinished)return;
   const answer=answerFromHost(worker.text,packet);
   const fresh=currentReviewPacket(project,requestSha256);
   if(!answer||fresh?.exchangeId!==packet.exchangeId||fresh.packetHash!==packet.packetHash){
    reviewStatus.reason='VERIFIED_CODEX_REVIEW_RESULT_INVALID_OR_LATE';
    return;
   }
   const target=path.join(projectSlot(project,project),'native-codex','response.json');
   noLinks(target);
   atomic(target,JSON.stringify({exchangeId:packet.exchangeId,packetHash:packet.packetHash,reviewerId:worker.worker,
    answer:JSON.parse(worker.text.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i,'$1'))})+'\n',{
    retrySharing:true,beforeReplace:()=>{if(fs.existsSync(target))throw Error('VERIFIED_CODEX_REVIEW_RESPONSE_ALREADY_PRESENT');},
   });
   review={packet,answer,workerId:worker.worker,workerTurn:worker.turn,resultId:worker.id,callId:worker.callId};
   reviewStatus.resultValidated=true;
   publishAudit();
  }).catch(error=>{
   if(inactive)return;
   reviewStatus.reason=/^VERIFIED_CODEX_[A-Z_]+$/.test(error.message)?error.message:'VERIFIED_CODEX_REVIEW_HOST_REFUSED';
   publishAudit();
  });
 }
 function reviewTool(message) {
  const {id,params}=message;
  const current=!parentFinished&&params?.threadId===parent&&params.turnId===turn&&params.tool===nativeReviewToolName;
  if(current)startReview();
  send({id,result:{success:current,contentItems:[{type:'inputText',text:current
   ?'The verified host owns this reviewer exchange. Wait for the existing J Harness command and read its result. Do not submit a review file.'
   :'Only the current project turn can check this exchange.'}]}});
 }
 function fromHost(message) {
  const {method,id,params,result}=message;
  if(!method&&rpcPending.has(id)){
   const row=rpcPending.get(id);
   rpcPending.delete(id);
   if(result)row.resolve(result);
   else row.reject(Error('VERIFIED_CODEX_REVIEW_HOST_REFUSED'));
   return;
  }
  if(!method&&startupResponses.has(id)){
   const request=startupResponses.get(id);
   startupResponses.delete(id);
   seen((result?'ok/':'error/')+request);
   if(request==='account/read'&&result)stats.accountReady=Boolean(result.account);
  }
  if(startId!==undefined&&id===startId&&!method){
   startId=undefined;
   if(!result)stats.threadStartRefusedByHost=true;
   if(result){
    const thread=result.thread;
    if(!hostId(thread?.id)||thread.ephemeral!==true||!sameProject(thread.cwd??result.cwd)||
       result.modelProvider!=='openai'||result.approvalPolicy!=='on-request'||result.approvalsReviewer!=='user'||
       result.sandbox?.type!=='workspaceWrite'||result.sandbox.networkAccess!==false||
       result.sandbox.writableRoots?.some(root=>!sameProject(root)))
      return stop('VERIFIED_CODEX_SESSION_BOUNDARY_UNCONFIRMED');
    parent=thread.id;
    model=result.model;
    effort=result.reasoningEffort??null;
    stats.parentEstablished=true;
   }
  }
  if(method==='turn/started'&&turnSent&&params?.threadId===parent&&hostId(params.turn?.id)&&!turn){
   turn=params.turn.id;
   stats.turnEstablished=true;
  }
  for(const listener of listeners)listener(message);
  if(method==='item/tool/call'&&id!==undefined){
   reviewTool(message);
   return;
  }
  if(method==='item/commandExecution/outputDelta'&&params?.threadId===parent&&params.turnId===turn&&
     params.itemId===commandId&&typeof params.delta==='string'&&shellOutput.length+params.delta.length<=65536)
   shellOutput+=params.delta;
  if(params?.threadId===parent&&params?.turnId===turn&&params?.item?.type==='commandExecution'){
   const item=params.item;
   if(method==='item/started'){
    stats.parentCommandStarts=(stats.parentCommandStarts??0)+1;
    if(typeof item.command==='string'&&item.command.includes('codex-chat run-verified'))
     stats.verifiedCommandShape={multiline:/[\r\n]/.test(item.command),actions:item.commandActions?.length??0,
      matched:fixedVerifiedCommandItem(item),cwdMatches:sameProject(item.cwd)};
   }
   if(method==='item/started'&&fixedVerifiedCommandItem(item)&&sameProject(item.cwd)){
    if(commandId||!hostId(item.id))parentFinished=true;
    else{commandId=item.id;stats.fixedCommandStarted=true;}
   }
   if(method==='item/completed'&&item.id===commandId){
    commandReceipt=observedCommandReceipt({...item,aggregatedOutput:item.aggregatedOutput||shellOutput});
    stats.commandCompletion={exit:item.exitCode??null,hasOutput:Boolean(item.aggregatedOutput||shellOutput),
     parsed:Boolean(commandReceipt),commandMatches:fixedVerifiedCommandItem(item)};
    publishAudit();
   }
  }
  if(method==='turn/completed'&&params?.threadId===parent&&params.turn?.id===turn){
   completeReview();
   parentFinished=true;
   publishAudit();
  }
  completeReview();
  if(method==='item/permissions/requestApproval'&&id!==undefined){
   send({id,result:{permissions:{},scope:'turn'}});
   return;
  }
  if(method==='item/commandExecution/requestApproval'&&id!==undefined&&
     (params?.additionalPermissions||params?.networkApprovalContext)){
   send({id,result:{decision:'decline'}});
   return;
  }
  if(method?.startsWith('item/')&&id!==undefined&&method.endsWith('/requestApproval')&&params?.threadId===parent)
   approvals.add(id);
  // No notifications from unrelated threads reach the TUI or the proof code.
  if(params?.threadId&&params.threadId!==parent)return;
  socket.send(message);
 }
 host.once('error',()=>stop('VERIFIED_CODEX_HOST_UNAVAILABLE'));
 host.stdin.on('error',()=>stop('VERIFIED_CODEX_HOST_WRITE_FAILED'));
 host.stdout.setEncoding('utf8');
 host.stdout.on('data',chunk=>{
  partial+=chunk;
  if(partial.length>maxMessage)return stop('VERIFIED_CODEX_HOST_MESSAGE_TOO_LARGE');
  let newline;
  try {
   while((newline=partial.indexOf('\n'))>=0){
    const line=partial.slice(0,newline);
    partial=partial.slice(newline+1);
    if(!inactive&&line.trim())fromHost(JSON.parse(line));
   }
  } catch { stop('VERIFIED_CODEX_HOST_PROTOCOL_ERROR'); }
 });
 const closed=new Promise(resolve=>host.once('close',resolve));
 host.once('close',()=>{eof=true;stop('VERIFIED_CODEX_HOST_EXITED');});
 const watch=setInterval(()=>{startReview();completeReview();},125);
 const shutdown=()=>stop('VERIFIED_CODEX_SESSION_INTERRUPTED');
 process.once('SIGINT',shutdown);
 process.once('SIGTERM',shutdown);
 try{
  socket=await openLocalSessionSocket(token,{onMessage:clientMessage,onClose:()=>{}});
  if(inactive)throw Error(failure);
  ui=spawn(binary,['--remote',socket.url,'--remote-auth-token-env',bearerVariable,
   '--cd',project,...(firstRequest?['--',safeText(firstRequest)]:[])],
   {cwd:project,env:{...env,[bearerVariable]:token},stdio:'inherit'});
  const exit=await new Promise((resolve,reject)=>{
   ui.once('error',reject);
   ui.once('exit',(code)=>resolve(code));
  });
  completeReview();
  return {...stats,result:outcome??(failure??'NO_AUTHENTICATED_REVIEW_COMPLETION'),
   review:reviewStatus,clientExit:exit};
 } finally {
  clearInterval(watch);
  process.removeListener('SIGINT',shutdown);
  process.removeListener('SIGTERM',shutdown);
  stop();
  socket?.close();
  if(!eof)await closed;
 }
}
