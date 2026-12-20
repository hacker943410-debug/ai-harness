import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {atomic,fileHash,hash,noLinks,safeText} from './io.mjs';
import {createCodexDevelopmentHost,openCodexReviewer} from './codex-development-host.mjs';
import {answerFromHost,nativeReviewPrompt} from './native-review-evidence.mjs';

const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const proofStore=new WeakMap();
const reviewSchema={type:'object',additionalProperties:false,required:['reviewKey','verdict','reason','witnesses'],
 properties:{reviewKey:{type:'string'},verdict:{type:'string',enum:['accept','reject']},reason:{type:'string'},
  witnesses:{type:'array',items:{type:'object',additionalProperties:false,required:['file','evidence'],
   properties:{file:{type:'string'},evidence:{type:'string'}}}}}};

export function takeOrcaReviewProof(key) {
 const proof=proofStore.get(key);
 proofStore.delete(key);
 return proof;
}

export function isOrcaStructuredChatHint(env=process.env) {
 return /^(?:1|true)$/i.test(env.ORCA_STRUCTURED_SESSION??'') && !env.ORCA_TERMINAL_HANDLE &&
  idPattern.test(String(env.ORCA_AGENT_SESSION_ID??'').replace(/^orca_session_id:/,''));
}

export function projectPathSha256(project) {
 const real=fs.realpathSync.native(project);
 return hash(process.platform==='win32'?real.toLowerCase():real);
}

function exactDirectory(project, candidate) {
 if(typeof candidate!=='string'||!path.isAbsolute(candidate))return false;
 const actual=path.resolve(candidate);
 return path.relative(project,actual)===''&&fs.realpathSync.native(actual)===fs.realpathSync.native(project);
}

export function chooseOrcaParent(project, session, view) {
 if(view?.kind!=='chat'||view.orcaSessionId!==session||!Array.isArray(view.places)||view.places.length!==1)
  throw Error('ORCA_NATIVE_CHAT_NOT_CONFIRMED');
 const place=view.places[0];
 const split=typeof place.worktreeId==='string'?place.worktreeId.indexOf('::'):-1;
 if(typeof place.paneKey!=='string'||!place.paneKey||place.kind!=='chat'||place.agent!=='codex'||place.hostId!=='local'||place.state!=='working'||
    split<1||!exactDirectory(project,place.worktreeId.slice(split+2)))
  throw Error('ORCA_NATIVE_CHAT_OUTSIDE_PROJECT');
 return place;
}

function openOrcaParent(project, request) {
 if(!isOrcaStructuredChatHint())throw Error('ORCA_NATIVE_CHAT_NOT_CONFIRMED');
 const session=process.env.ORCA_AGENT_SESSION_ID.replace(/^orca_session_id:/,'');
 const executable=process.env.ORCA_CLI_COMMAND;
 const localRoots=[process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs'),process.env.ProgramFiles]
  .filter(root=>root&&path.isAbsolute(root));
 if(process.platform!=='win32'||typeof executable!=='string'||!path.isAbsolute(executable)||
    !localRoots.some(root=>path.relative(path.join(root,'orca','resources','bin','orca.exe'),executable)===''))
  throw Error('ORCA_NATIVE_LOCAL_CLI_UNAVAILABLE');
 noLinks(executable);
 if(!fs.statSync(executable).isFile()||fs.statSync(executable).nlink!==1)
  throw Error('ORCA_NATIVE_LOCAL_CLI_UNAVAILABLE');
 // The CLI is supplied by the installed Orca session. Keep transport local
 // and never read or search a chat whose workspace has not been confirmed.
 function read(subcommand, extra=[]) {
  let data;
  try{
   data=JSON.parse(execFileSync(executable,['agent',subcommand,'orca_session_id:'+session,
    ...extra,'--environment','local','--json'],{cwd:project,windowsHide:true,encoding:'utf8',
    timeout:8000,maxBuffer:256*1024,stdio:['ignore','pipe','pipe']}));
  }catch{throw Error('ORCA_NATIVE_HOST_QUERY_UNAVAILABLE');}
  if(data?.ok!==true||typeof data._meta?.runtimeId!=='string')throw Error('ORCA_NATIVE_HOST_QUERY_UNAVAILABLE');
  return {runtime:data._meta.runtimeId,result:data.result};
 }
 function check() {
  const view=read('show');
  const place=chooseOrcaParent(project,session,view.result);
  const history=read('read',['--limit','40']);
  const {result}=history;
  const user=Array.isArray(result?.entries)?result.entries.findLast(entry=>entry.kind==='message'&&entry.role==='user'):null;
  if(view.runtime!==history.runtime||result?.kind!=='chat'||result.agent!=='codex'||result.source!=='chat'||
     result.orcaSessionId!==session||result.state!=='working'||typeof user?.text!=='string'||safeText(user.text)!==request)
   throw Error('ORCA_NATIVE_CURRENT_REQUEST_UNCONFIRMED');
  return {runtimeSha256:hash(view.runtime),projectSha256:projectPathSha256(project),chatSha256:hash(session),
   placeSha256:hash(place.paneKey),requestSha256:hash(request)};
 }
 const observed=check();
 return {observed,validate(){
  const current=check();
  if(JSON.stringify(current)!==JSON.stringify(observed))throw Error('ORCA_NATIVE_REQUEST_CHANGED');
 }};
}

export function createOrcaChatReview(project,request,byFile,{modelPolicy,signal,reserveSession}={}) {
 const parent=openOrcaParent(project,request);
 let host, selection, worker, reviewPacket, submitted, attempts;
 return {
  origin:parent.observed,
  hasSession:()=>Boolean(worker),
  async review(payload,call,onRequest=()=>{}){
   parent.validate();
   host??=createCodexDevelopmentHost(project,{windowsSandbox:'mxc',requireEphemeral:true,signal});
   if(!worker){
    attempts=[];
    call.selectionAttempts=attempts;
    const result=await openCodexReviewer(host,modelPolicy,{onSelection:row=>{reserveSession?.();attempts.push(row);}});
    selection=result.picked;
    worker=result.thread;
    call.boundary=worker.boundary;
    call.hostAcceptedModel=worker.acceptedModel;
    call.configuredModel=selection.model;
    call.requestedEffort=selection.effort;
   }
   call.selectionAttempts=attempts;
   call.selectionReason=selection.reason;
   call.boundary=worker.boundary;
   const exchangeId=randomUUID();
   const packetHash=hash(JSON.stringify([parent.observed,exchangeId,payload]));
   const packet={exchangeId,packetHash,payload};
   const observed={role:'reviewer'};
   const prompt=nativeReviewPrompt(packet);
   Object.assign(call,{promptBytes:Buffer.byteLength(prompt),packetSha256:packetHash,checkId:payload.check.id,
    packetFiles:payload.editedFiles,threadId:hash(worker.id)});
   let reply;
   onRequest();
   try{reply=await host.turn(worker,prompt,reviewSchema,selection,observed);}
   finally{
    Object.assign(call,{started:observed.started??false,completion:observed.completion??null,
     turnId:observed.turnId?hash(observed.turnId):null,resultItemId:observed.resultItemId?hash(observed.resultItemId):null,
     usage:observed.usage??null,providerEffectiveModel:null,rerouted:observed.rerouted??false});
   }
   const answer=answerFromHost(JSON.stringify(reply),packet);
   if(!answer||!observed.started||observed.completion!=='completed'||!observed.turnId||!observed.resultItemId)
    throw Error('ORCA_NATIVE_REVIEW_EVIDENCE_UNVERIFIED');
   if(worker.id===process.env.CODEX_THREAD_ID)throw Error('ORCA_NATIVE_REVIEW_IS_NOT_DISTINCT');
   reviewPacket={packet,answer,observed};
   submitted=reply;
   Object.assign(call,{threadId:hash(worker.id),turnId:hash(observed.turnId),
    resultItemId:hash(observed.resultItemId),started:true,completion:observed.completion,
    configuredModel:selection.model,hostAcceptedModel:worker.acceptedModel,requestedEffort:selection.effort,
    resultVerified:true,attestation:'ORCA_NATIVE_SCOPED_CODEX_APP_SERVER_RPC'});
   return reply;
  },
  seal(receipt,scope,checkPath,checkHash,contractFile,contractHash){
   if(!reviewPacket||submitted?.verdict!=='accept')throw Error('ORCA_NATIVE_REVIEW_EVIDENCE_UNVERIFIED');
   parent.validate();
   const {packet,answer,observed}=reviewPacket;
   const latest=receipt.checks.at(-1);
   const files=scope.map(file=>({file,sha256:packet.payload.fileSha256[file]}));
   if(latest?.id!==packet.payload.check.id||latest.commandSha256!==packet.payload.check.commandSha256||
      latest.result!=='PASS'||latest.exit!==0||files.length!==new Set(files.map(row=>row.file)).size||
      !files.every(row=>typeof row.sha256==='string'))throw Error('ORCA_NATIVE_REVIEW_EVIDENCE_UNVERIFIED');
   const validateBytes=()=>fileHash(checkPath)===checkHash&&fileHash(contractFile)===contractHash&&
    files.every(row=>fileHash(byFile(row.file))===row.sha256);
   if(!validateBytes())throw Error('ORCA_NATIVE_REVIEW_COMPLETION_BYTES_CHANGED');
   const key={};
   const assignments=receipt.orchestration?[...new Set(receipt.orchestration.roles.map(row=>row.role))]:['reviewer'];
   const display={source:'ORCA_NATIVE_SCOPED_CODEX_APP_SERVER_RPC',...parent.observed,requestId:receipt.requestId,assignments,
    runId:receipt.runId,todoId:receipt.todoId,checkId:latest.id,commandSha256:latest.commandSha256,
    verdict:'accept',workerSha256:hash(worker.id),workerTurnSha256:hash(observed.turnId),
    resultSha256:hash(observed.resultItemId),exchangeSha256:hash(packet.exchangeId),files,witnesses:answer.witnesses};
   proofStore.set(key,{...display,validateBytes});
   reviewPacket=null;
   return {key,display};
  },
  close(){host?.close();},
 };
}
