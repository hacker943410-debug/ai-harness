import fs from 'node:fs';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {stripVTControlCharacters} from 'node:util';
import {fileHash,hash,noLinks} from './io.mjs';
import {ownedProcessOptions,stopOwnedProcessTree} from './owned-process-tree.mjs';

const timeout=120000;
const maxBuffer=4*1024*1024;

// Node's default test discovery may exit 0 without finding a single test.
// Match only a Node test runner's own final TAP or spec summary. A normal
// script printing "tests 0" or taking --test as data is still a script.
export function emptyNodeTestRun(executable,args,stdout){
 const index=args.indexOf('--test');
 if(!/^node(?:\.exe)?$/i.test(path.basename(executable))||index<0||
    args.slice(0,index).some(arg=>!/^--[a-z]/i.test(arg)||/^--(?:eval|print)(?:=|$)/.test(arg)))return false;
 const tail=stripVTControlCharacters(stdout.slice(-2048)).trim().replace(/\r\n/g,'\n');
 return /(?:^|\n)(#|ℹ) tests 0\n\1 suites \d+\n\1 pass 0\n\1 fail 0\n\1 cancelled 0\n\1 skipped 0\n\1 todo 0\n\1 duration_ms [\d.]+$/u.test(tail);
}

// Pin the file we actually launch. Unknown commands and ambiguous lookups
// retain the strict search-environment identity used by earlier runtimes.
export function resolveNodeCheck(project,executable,env){
 const windows=process.platform==='win32';
 if(!(windows?/^node(?:\.exe)?$/i:/^node$/).test(executable)||!env.PATH)return;
 const dirs=env.PATH.split(path.delimiter);
 if(windows)dirs.unshift(project);
 for(let dir of dirs){
  if(windows)dir=dir.replace(/^"(.*)"$/,'$1');
  if(!dir&&windows)continue;
  const base=path.resolve(project,dir);
  if(windows&&!executable.includes('.')&&fs.existsSync(path.join(base,'node.com')))return;
  const file=path.join(base,windows?'node.exe':'node');
  try{
   if(!fs.statSync(file).isFile())continue;
   fs.accessSync(file,fs.constants.X_OK);
  }catch(error){
   if(['ENOENT','ENOTDIR'].includes(error.code))continue;
   return;
  }
  const real=fs.realpathSync(file);
  const sha256=fileHash(real);
  return {file,sha256,identity:hash(JSON.stringify([file,real,sha256])),
   lookup:hash(JSON.stringify([env.PATH,env.PATHEXT]))};
 }
}

export async function runVerification(executable,args,{project,env,logs,argv0,signal,onUnconfirmedTermination}){
 const options={cwd:project,env,windowsHide:true,shell:false,...(argv0?{argv0}:{})};
 if(signal?.aborted)return {status:null,error:{code:'ABORT_ERR'},pid:0};
 const result=signal?await runWithPipes(executable,args,options,signal,onUnconfirmedTermination):spawnSync(executable,args,{...options,timeout,maxBuffer});
 // A pipe setup failure has no child PID. Never rerun a test that actually started.
 if(process.platform==='win32'&&result.pid===0&&result.error?.code==='EPERM')
  return runWithFileHandles(executable,args,options,logs,signal,onUnconfirmedTermination);
 return result;
}

function runWithPipes(executable,args,options,signal,onUnconfirmedTermination){
 const child=spawn(executable,args,{...options,...ownedProcessOptions,stdio:['ignore','pipe','pipe']});
 return waitForVerificationExit(child,signal,{onUnconfirmedTermination,closePipes(){
  child.stdout.destroy();
  child.stderr.destroy();
 },capture(stop){
  const outputs=[child.stdout,child.stderr].map(stream=>{
   const chunks=[];
   let bytes=0;
   stream.on('data',chunk=>{
    const remaining=maxBuffer-bytes;
    if(remaining>0){
     const kept=chunk.subarray(0,remaining);
     chunks.push(kept);
     bytes+=kept.length;
    }
    if(chunk.length>remaining)stop('ENOBUFS');
   });
   return ()=>Buffer.concat(chunks,bytes);
  });
  return ()=>({stdout:outputs[0](),stderr:outputs[1]()});
 }});
}

function waitForVerificationExit(child,signal,{capture,overLimit,onUnconfirmedTermination,closePipes}){
 return new Promise(resolve=>{
  let error,termination;
  const stop=code=>{
   if(error)return;
   error={code};
   termination=stopOwnedProcessTree(child).catch(failure=>{
    error={code:failure.message};
    if(!failure.linuxProcessGroup||!onUnconfirmedTermination)return;
    try{onUnconfirmedTermination(failure.linuxProcessGroup);}catch{return;}
    // The canceled leader has closed, but an unconfirmed descendant can
    // still own its output pipe. Only drop capture once the durable hold
    // has been recorded. The result still reports unconfirmed termination.
    if(child.exitCode!==null||child.signalCode!==null)closePipes?.();
   });
  };
  const read=capture?.(stop);
  const deadline=setTimeout(()=>stop('ETIMEDOUT'),timeout);
  const sizeCheck=overLimit?setInterval(()=>{if(overLimit())stop('ENOBUFS');},25):null;
  const cancel=()=>stop('ABORT_ERR');
  child.on('error',failure=>{error??=failure;});
  child.once('close',async status=>{
   clearTimeout(deadline);
   clearInterval(sizeCheck);
   signal?.removeEventListener('abort',cancel);
   await termination;
   const failure=error??(overLimit?.()?{code:'ENOBUFS'}:undefined);
   resolve({status:failure?null:status,error:failure,pid:child.pid??0,...read?.()});
  });
  if(signal?.aborted)cancel();
  else signal?.addEventListener('abort',cancel,{once:true});
 });
}

async function runWithFileHandles(executable,args,options,logs,signal,onUnconfirmedTermination){
 noLinks(logs);
 fs.mkdirSync(logs,{recursive:true});
 const folder=fs.mkdtempSync(path.join(logs,'.capture-'));
 const opened=[];
 try{
  for(const name of ['stdout','stderr']){
   const file=path.join(folder,name);
   const fd=fs.openSync(file,'wx+',0o600);
   opened.push({fd,file});
   // Keep the handle, without leaving raw output accessible by pathname.
   fs.unlinkSync(file);
  }
  const fds=opened.map(({fd})=>fd);
  const child=spawn(executable,args,{...options,...ownedProcessOptions,stdio:['ignore',...fds]});
  const overLimit=()=>fds.some(fd=>fs.fstatSync(fd).size>maxBuffer);
  const result=await waitForVerificationExit(child,signal,{overLimit,onUnconfirmedTermination});
  const [stdout,stderr]=fds.map(readBounded);
  return {...result,stdout,stderr,captureMode:'UNLINKED_FILES'};
 }catch(error){
  return {status:null,error,captureMode:'UNLINKED_FILES'};
 }finally{
  for(const {fd,file} of opened){
   fs.closeSync(fd);
   if(fs.existsSync(file))fs.unlinkSync(file);
  }
  fs.rmdirSync(folder);
 }
}

function readBounded(fd){
 const bytes=Buffer.alloc(Math.min(maxBuffer,fs.fstatSync(fd).size));
 let read=0;
 while(read<bytes.length){
  const count=fs.readSync(fd,bytes,read,bytes.length-read,read);
  if(!count)break;
  read+=count;
 }
 return bytes.subarray(0,read);
}
