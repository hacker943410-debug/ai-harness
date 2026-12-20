import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {verificationEnvironment} from './execution-boundary.mjs';
import {ownedProcessOptions,stopOwnedProcessTree} from './owned-process-tree.mjs';

const cancelGrace=150;

// The launcher is already pinned and approved. It owns OS confinement and
// provider authentication. The product passes neither the project cwd nor credentials.
export function workerProcess(config,args,{signal,onEvent,onCancel,onUnconfirmedTermination,initial,timeout=90000}={}){
 if(signal?.aborted)return Promise.reject(Error('ORCHESTRATION_CANCELLED_OR_DEADLINE'));
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'jh-worker-'));
 const module=/\.mjs$/i.test(config.launcher);
 const env={...verificationEnvironment(),HOME:scratch,USERPROFILE:scratch,APPDATA:scratch,LOCALAPPDATA:scratch,
  XDG_CONFIG_HOME:scratch,TEMP:scratch,TMP:scratch,TMPDIR:scratch};
 return new Promise((resolve,reject)=>{
  let child, failure, bytes=0, timer, termination;
  const send=value=>{
   if(!child.stdin.destroyed)child.stdin.write(JSON.stringify(value)+'\n');
  };
  const stop=code=>{
   if(failure)return;
   failure=Error(code);
   try{onCancel?.(send);}finally{
    child.stdin.end();
    termination=stopOwnedProcessTree(child,{cooperativeGrace:onCancel?cancelGrace:0}).catch(error=>{
     failure=error;
     if(!error.linuxProcessGroup||!onUnconfirmedTermination)return;
     try{
      onUnconfirmedTermination(error.linuxProcessGroup);
      if(child.exitCode!==null||child.signalCode!==null)child.stdout.destroy();
     }
     catch(reportError){failure=reportError;}
    });
   }
  };
  const cancel=()=>stop('ORCHESTRATION_CANCELLED_OR_DEADLINE');
  const cleanup=()=>{
   clearTimeout(timer);
   signal?.removeEventListener('abort',cancel);
   fs.rmSync(scratch,{recursive:true,force:true,maxRetries:2});
  };
  try{
   child=spawn(module?process.execPath:config.launcher,[...(module?[config.launcher]:[]),...args],{
    cwd:scratch,env,windowsHide:true,stdio:['pipe','pipe','ignore'],shell:false,...ownedProcessOptions,
   });
  }catch(error){cleanup();reject(Error('ORCHESTRATION_HOST_PROCESS_UNAVAILABLE',{cause:error}));return;}
  const reader=createInterface({input:child.stdout,crlfDelay:Infinity});
  const count=chunk=>{if((bytes+=chunk.length)>256*1024)stop('ORCHESTRATION_HOST_OUTPUT_LIMIT');};
  child.stdout.prependListener('data',count);
  reader.on('line',line=>{
   if(failure)return;
   try{onEvent(JSON.parse(line),send,()=>child.stdin.end(),scratch);}
   catch(error){stop(/^[A-Z_]{5,120}$/.test(error.message)?error.message:'ORCHESTRATION_HOST_PROTOCOL_INVALID');}
  });
  child.once('error',()=>{failure??=Error('ORCHESTRATION_HOST_PROCESS_UNAVAILABLE');});
  child.stdin.on('error',()=>stop('ORCHESTRATION_HOST_STDIN_CLOSED'));
  child.once('close',async status=>{
   reader.close();
   clearTimeout(timer);
   await termination;
   try{cleanup();}catch{failure??=Error('ORCHESTRATION_HOST_TEMP_CLEANUP_REQUIRED');}
   if(failure||status!==0)reject(failure??Error('ORCHESTRATION_HOST_EXIT_UNCONFIRMED',{cause:{exitCode:status}}));
   else resolve();
  });
  timer=setTimeout(()=>stop('ORCHESTRATION_HOST_TIMEOUT_AMBIGUOUS'),timeout);
  signal?.addEventListener('abort',cancel,{once:true});
  child.once('spawn',()=>{
   if(signal?.aborted){cancel();return;}
   try{initial?.(send,()=>child.stdin.end(),scratch);}
   catch{stop('ORCHESTRATION_HOST_PROTOCOL_INVALID');}
  });
 });
}
