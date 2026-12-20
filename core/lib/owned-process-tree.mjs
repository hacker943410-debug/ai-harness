import path from 'node:path';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {linuxProcessGroupState,visibleLinuxProc} from './linux-process-group.mjs';

const windows=process.platform==='win32';
const linux=process.platform==='linux';
export const terminationUnconfirmed='OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED';
export const ownedProcessOptions=Object.freeze(windows?{}:{detached:true});

function unconfirmed(pid,cause){
 const error=Error(terminationUnconfirmed,{cause});
 if(linux)error.linuxProcessGroup=pid;
 return error;
}

function signalGroup(pid,signal){
 try{process.kill(-pid,signal);return true;}
 catch(error){if(error.code==='ESRCH')return false;throw unconfirmed(pid,error);}
}

export function linuxProcessGroupStopped(pid){
 if(!linux||!Number.isSafeInteger(pid)||pid<=1||pid>2147483647)return false;
 try{return !signalGroup(pid,0)||linuxProcessGroupState(pid)==='ZOMBIES_ONLY';}
 catch{return false;}
}

function signalOwnedGroup(child,pid,signal){
 // Once Node has reaped the leader, any process now using its PID is new.
 // A known replacement or a non-observable leader blocks signaling. There
 // is no per-member signaling based on a procfs snapshot.
 if(linux&&(child.exitCode!==null||child.signalCode!==null)){
  if(!signalGroup(pid,0))return false;
  if(!visibleLinuxProc())throw unconfirmed(pid);
  try{fs.statSync(`/proc/${pid}/stat`);}
  catch(error){
   if(error.code==='ENOENT'||error.code==='ESRCH')return signalGroup(pid,signal);
   throw unconfirmed(pid,error);
  }
  throw unconfirmed(pid);
 }
 return signalGroup(pid,signal);
}

function killWindowsTree(killer,pid){
 return new Promise(resolve=>{
  const utility=spawn(killer,['/PID',String(pid),'/T','/F'],{windowsHide:true,shell:false,stdio:'ignore'});
  const deadline=setTimeout(()=>utility.kill('SIGKILL'),5000);
  utility.on('error',()=>{});
  utility.once('close',status=>{
   clearTimeout(deadline);
   resolve(status===0);
  });
 });
}

// Callers supply a ChildProcess they spawned themselves. POSIX children are
// started in their own process group. On Windows, target that child's local
// process tree through the system utility, without an image-name match.
export async function stopOwnedProcessTree(child,{cooperativeGrace=0,terminationGrace=250}={}){
 const pid=child.pid;
 if(!Number.isSafeInteger(pid)||pid<=1||pid>2147483647)return;
 if(cooperativeGrace)await delay(cooperativeGrace);
 if(windows){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const root=process.env.SystemRoot;
  const killer=root&&path.isAbsolute(root)?path.join(root,'System32','taskkill.exe'):null;
  if(killer&&await killWindowsTree(killer,pid)||child.exitCode!==null||child.signalCode!==null)return;
  child.kill('SIGKILL');
  throw unconfirmed(pid);
 }
 if(!signalOwnedGroup(child,pid,'SIGTERM'))return;
 await delay(terminationGrace);
 if(!signalOwnedGroup(child,pid,'SIGKILL'))return;
 const deadline=Date.now()+2000;
 while(signalGroup(pid,0)){
  if(linux&&linuxProcessGroupState(pid)==='ZOMBIES_ONLY')return;
  if(Date.now()>=deadline)throw unconfirmed(pid);
  await delay(25);
 }
}
