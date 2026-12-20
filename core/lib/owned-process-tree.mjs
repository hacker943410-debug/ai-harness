import path from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const windows=process.platform==='win32';
export const ownedProcessOptions=Object.freeze(windows?{}:{detached:true});

function signalGroup(pid,signal){
 try{process.kill(-pid,signal);return true;}
 catch(error){if(error.code==='ESRCH')return false;throw error;}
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
 if(!Number.isSafeInteger(pid)||pid<=0)return;
 if(cooperativeGrace)await delay(cooperativeGrace);
 if(windows){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const root=process.env.SystemRoot;
  const killer=root&&path.isAbsolute(root)?path.join(root,'System32','taskkill.exe'):null;
  if(killer&&await killWindowsTree(killer,pid)||child.exitCode!==null||child.signalCode!==null)return;
  child.kill('SIGKILL');
  throw Error('OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED');
 }
 if(!signalGroup(pid,'SIGTERM'))return;
 await delay(terminationGrace);
 if(!signalGroup(pid,'SIGKILL'))return;
 const deadline=Date.now()+2000;
 while(signalGroup(pid,0)){
  if(Date.now()>=deadline)throw Error('OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED');
  await delay(25);
 }
}
