import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {atomic,hash,noLinks,projectSlot} from './io.mjs';
import {nativeReviewPrompt} from './native-review-evidence.mjs';

const responseLimit=64*1024;
const timeoutMs=120000;
const idPattern=/^(?:[a-zA-Z0-9_-]{8,128}|\/root\/[a-zA-Z0-9_-]{1,64})$/;

function inputFile(file) {
 const state=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!state)return undefined;
 noLinks(file);
 if(!state.isFile()||state.nlink!==1||state.size>responseLimit)throw Error('NATIVE_CODEX_RESPONSE_INVALID');
 const bytes=fs.readFileSync(file);
 if(bytes.length>responseLimit)throw Error('NATIVE_CODEX_RESPONSE_INVALID');
 const current=fs.lstatSync(file);
 if(current.ino!==state.ino||current.dev!==state.dev||current.size!==state.size||current.mtimeMs!==state.mtimeMs)
  throw Error('NATIVE_CODEX_RESPONSE_CHANGED');
 try{return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));}
 catch{throw Error('NATIVE_CODEX_RESPONSE_INVALID');}
}

function remove(file) {
 noLinks(file);
 try{fs.unlinkSync(file);return true;}
 catch(error){if(error.code!=='ENOENT')throw error;return false;}
}

// Caller holds the managed-development lock and has recovered any dead owner.
export function recoverNativeExchange(project) {
 const folder=path.join(projectSlot(project,project),'native-codex');
 noLinks(folder);
 const removed=[];
 for(const name of ['response.json','exchange.json']){
  const file=path.join(folder,name);
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)continue;
  if(!stat.isFile()||stat.nlink!==1)throw Error('NATIVE_CODEX_EXCHANGE_REQUIRES_REVIEW');
  if(remove(file))removed.push(name);
 }
 return removed;
}

export function createNativeCodexExchange(project,nativeChat,{waitMs=timeoutMs,signal}={}) {
 const folder=path.join(projectSlot(project,project),'native-codex');
 const packetFile=path.join(folder,'exchange.json');
 const replyFile=path.join(folder,'response.json');
 noLinks(folder);
 fs.mkdirSync(folder,{recursive:true});
 for(const file of [packetFile,replyFile]){
  noLinks(file);
  if(fs.existsSync(file))throw Error('NATIVE_CODEX_EXCHANGE_ALREADY_PRESENT');
 }
 let index=0, owner=null;
 return {
  async discover(){return {models:[],config:null,catalogStatus:'STOCK_SESSION_MODEL_NOT_OBSERVED',host:'STOCK_CODEX_SESSION_EXCHANGE'};},
  async open(){
   const id=index++?'native-review-pending':nativeChat.threadSha256;
   return {id,acceptedModel:null};
  },
  async turn(thread,contents,_schema,_selection,call){
   const boundary=contents.indexOf('\n{');
   if(boundary<0)throw Error('NATIVE_CODEX_EXCHANGE_PACKET_INVALID');
   // Only the already validated source/check packet from the workflow is published.
   const payload=JSON.parse(contents.slice(boundary+1));
   const role=call.role;
   const exchangeId=randomUUID();
   const packetHash=hash(JSON.stringify([nativeChat.requestSha256,exchangeId,role,payload]));
   const packet={schema:1,exchangeId,packetHash,role,requestSha256:nativeChat.requestSha256,
    instruction:contents.slice(0,boundary),payload};
   if(role==='reviewer')packet.reviewPrompt=nativeReviewPrompt(packet);
   if(fs.existsSync(replyFile)||fs.existsSync(packetFile))throw Error('NATIVE_CODEX_EXCHANGE_ALREADY_PRESENT');
   atomic(packetFile,'\uFEFF'+JSON.stringify(packet,null,2)+'\n',{retrySharing:true});
   owner=exchangeId;
   call.requested=true;
   call.exchangeId=exchangeId;
   call.packetHash=packetHash;
   const until=performance.now()+waitMs;
   try{
    while(performance.now()<until){
     const value=inputFile(replyFile);
     if(value===undefined){await wait(150,undefined,{signal});continue;}
     if(!value||value.exchangeId!==exchangeId||value.packetHash!==packetHash||
        !value.answer||Object.keys(value).some(key=>!['exchangeId','packetHash','answer','reviewerId'].includes(key)))
      throw Error('NATIVE_CODEX_RESPONSE_STALE_OR_INVALID');
     if(role==='reviewer'){
      if(!idPattern.test(value.reviewerId??'')||hash(value.reviewerId)===nativeChat.threadSha256)
       throw Error('NATIVE_CODEX_REVIEWER_ID_INVALID');
      call.claimedReviewerSha256=hash(value.reviewerId);
      call.reviewerIdentifierKind=value.reviewerId.startsWith('/root/')?'TASK_PATH_CLAIM':'ID_CLAIM';
      call.attestation='UNVERIFIED_CLIENT_STATEMENT';
     }else if(value.reviewerId!==undefined)throw Error('NATIVE_CODEX_RESPONSE_STALE_OR_INVALID');
     call.responseReceived=true;
     return value.answer;
    }
    throw Error('NATIVE_CODEX_EXCHANGE_TIMEOUT');
   }finally{
    if(owner===exchangeId){
     remove(replyFile);
     remove(packetFile);
     owner=null;
    }
   }
  },
  close(){},
 };
}
