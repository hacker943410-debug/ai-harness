import childProcess from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import workers from 'node:worker_threads';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {isBuiltin, registerHooks, syncBuiltinESMExports} from 'node:module';
import './mock-entry-guard.mjs';

const {JH_OFFLINE_SCRATCH:root,JH_OFFLINE_AUDIT:audit,JH_OFFLINE_REPOSITORY:repo,SystemRoot}=process.env;
if(process.platform!=='win32'||!root||!audit||!repo||!SystemRoot)throw Error('OFFLINE_BOUNDARY_MISSING');
Object.defineProperty(globalThis,Symbol.for('jh.offline-test-boundary'),{value:true});
const inside=(base,file)=>{const rel=path.relative(base,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
const record=(role,status)=>fs.appendFileSync(audit,`${role}:${status}\n`);
record(workers.isMainThread?'nodeGuard':'workerGuard','started');
function deny(role){
 record(role,'blocked');
 throw Error(`OFFLINE_BOUNDARY_${role}`);
}
const bare=name=>name.replace(/^node:/,'');
const privateBuiltins=new Set(['dgram','dns','dns/promises','http2','https','tls','quic','inspector','inspector/promises','wasi','cluster']);
const testDir=pathToFileURL(path.join(repo,'core','tests')+path.sep).href;
const loadedTests=new Set();
registerHooks({resolve(specifier,context,next){
 if(privateBuiltins.has(bare(specifier)))return deny('NETWORK_MODULE',bare(specifier));
 if(!isBuiltin(specifier)&&!/^(?:[./]|file:|[A-Za-z]:[\\/])/.test(specifier))return deny('OTHER_MODULE',specifier);
 const out=next(specifier,context);
 if(!/^(?:file:|node:)/.test(out.url)||/\.node(?:[?#]|$)/i.test(out.url))return deny('OTHER_MODULE',bare(specifier));
 const test=out.url.startsWith(testDir)&&out.url.slice(testDir.length);
 if(test&&/^[a-z0-9.-]+\.test\.mjs$/i.test(test)&&!loadedTests.has(test)){
  loadedTests.add(test);
  record(`testModule@${test}`,'started');
 }
 return out;
}});
const originalBuiltin=process.getBuiltinModule.bind(process);
process.getBuiltinModule=name=>privateBuiltins.has(bare(name))?deny('NETWORK_MODULE',bare(name)):originalBuiltin(name);
for(const key of ['binding','_linkedBinding','dlopen'])process[key]=()=>deny('NATIVE_ENTRY',key);
for(const key of ['fetch','WebSocket','EventSource'])Object.defineProperty(globalThis,key,{value:()=>deny('EXTERNAL_SOCKET',key)});

const local=(host)=>['127.0.0.1','::1'].includes(host);
const connect=net.Socket.prototype.connect;
const listen=net.Server.prototype.listen;
function endpoint(args){
 const first=Array.isArray(args[0])?args[0][0]:args[0];
 if(typeof first==='object'&&first)return [first.host,first.port,first.path];
 return [args[1],first];
}
net.Socket.prototype.connect=function(...args){
 const [host,port,pipe]=endpoint(args);
 if(pipe||!local(host)||!/^\d+$/.test(String(port)))return deny('EXTERNAL_SOCKET');
 record('loopbackConnect','allowed');
 this.once('connect',()=>record('loopbackConnect','started'));
 return connect.apply(this,args);
};
net.Server.prototype.listen=function(...args){
 const [host,port,pipe]=endpoint(args);
 if(pipe||!local(host)||!/^\d+$/.test(String(port)))return deny('EXTERNAL_SOCKET');
 record('loopbackListen','allowed');
 this.once('listening',()=>record('loopbackListen','started'));
 return listen.apply(this,args);
};

const preload=import.meta.url;
const node=fs.realpathSync(process.execPath);
const nodeName=/^node(?:\.exe)?$/i;
const same=(a,b)=>a.toLowerCase()===b.toLowerCase();
const canonical=(p,cwd=process.cwd())=>p?.startsWith('file:')?fileURLToPath(p):path.resolve(cwd,p??'');
const NativeWorker=workers.Worker;
workers.Worker=class extends NativeWorker{
 constructor(filename,options={}){
  const target=filename instanceof URL?fileURLToPath(filename):canonical(filename);
  if(options.eval||!inside(root,target)&&!inside(repo,target))deny('WORKER');
  record('workerThread','allowed');
  const inherited=options.execArgv??process.execArgv;
  super(filename,{...options,execArgv:inherited.includes(preload)?inherited:['--import',preload,...inherited]});
  this.once('online',()=>record('workerThread','started'));
 }
};

const system=(name)=>path.join(SystemRoot,'System32',name);
function processSpec(executable,args,options){
 const cwd=options?.cwd??process.cwd();
 if(!Array.isArray(args)||options?.shell||options?.argv0&&options.argv0!=='node')return deny('PROCESS','unsupported invocation');
 const base=path.basename(executable).toLowerCase();
 if(/^(?:codex|orca|claude|gemini|agy)(?:\..+)?$/i.test(base))return deny('PROVIDER_EXEC',base);
 if(executable==='missing-value-test-program'&&args.length===0&&inside(root,cwd)){
  const missing=path.join(root,'fixture-missing-program.exe');
  if(!fs.existsSync(missing))return {file:missing,kind:'missingExecutableProbe'};
 }
 const copiedNode=path.isAbsolute(executable)&&nodeName.test(base)&&inside(root,executable)&&fs.existsSync(executable)&&
  createHash('sha256').update(fs.readFileSync(executable)).digest('hex')===createHash('sha256').update(fs.readFileSync(node)).digest('hex');
 if(same(executable,node)||nodeName.test(executable)||copiedNode){
  const nodeFile=copiedNode?executable:node;
  if(args.length===1&&args[0]==='--test'&&inside(root,cwd))return {file:nodeFile,kind:'localTestDiscovery'};
  const fields=[...args];
  while(['--test','--check','--input-type=module','--permission','--allow-fs-read=*','--no-warnings'].includes(fields[0]))fields.shift();
  if(fields[0]==='--require'){
   const pre=canonical(fields[1],cwd);
   const stopFixture=`const fs=require('node:fs'),open=fs.openSync;
 fs.openSync=function(file,...args){
  if(String(file).includes('.stdout.txt')&&fs.existsSync(${JSON.stringify(path.join(path.dirname(pre),'armed'))}))process.exit(86);
  return open.call(this,file,...args);
 };`;
   if(!inside(root,pre)||path.basename(pre)!=='stop.cjs'||
      !path.basename(path.dirname(pre)).startsWith('jh-verify-stop-')||fs.readFileSync(pre,'utf8')!==stopFixture)
    return deny('PROCESS','unknown require fixture');
   fields.splice(0,2);
  }
  while(fields[0]==='--import'){
   const pre=canonical(fields[1],cwd);
   if(!inside(root,pre)||!pre.endsWith('.mjs'))return deny('PROCESS','unknown preload');
   fields.splice(0,2);
  }
  const probe=fields[0];
  if(probe==='--version')return {file:nodeFile,kind:'nodeVersion'};
  if(probe==='-e'||probe==='--eval'){
   if(args[0]==='--permission'&&args[1]==='--allow-fs-read=*'&&fields.length===2&&
      fields[1].includes('REREVIEW_OFFLINE_IO_BLOCKED')&&fields[1].includes("process.permission.has('ChildProcess')"))
    return {file:nodeFile,kind:'permissionProbe',selfContained:true};
   return {file:nodeFile,kind:'syntheticEval'};
  }
  const target=canonical(probe,cwd);
  if(!/\.[cm]?js$/i.test(target)||(!inside(root,target)&&!inside(repo,target)))
   return deny('PROCESS',`unexpected node entry ${path.basename(target)}`);
  if(path.basename(target)==='codex.js'){
   const bytes=fs.readFileSync(target,'utf8');
   const digest=createHash('sha256').update(bytes).digest('hex');
   if(target===path.join(root,'node_modules','@openai','codex','bin','codex.js')||
     (inside(root,target)&&digest==='111bff994c448b6f4e91917677ae5a5f41f25bd4707adaffb083ed93ade07689')){
    if(fields.length!==2||fields[1]!=='--version')return deny('PROVIDER_EXEC','synthetic version shim received unsupported arguments');
    return {file:nodeFile,kind:'syntheticVersion'};
   }
   if(inside(root,target)&&digest==='cafdcfc42367a9edcc36601d2570b49c00e1871fcfbdecfa005ff936060e76f2'&&fields[1]==='app-server')
    return {file:nodeFile,kind:'syntheticProtocol'};
   if(inside(root,target)&&target.split(path.sep).join('/').includes('/.jh-artifacts/j-harness-core/fake-cli/')&&fields[1]==='app-server'){
    let signature=bytes.replace(/^const mode="(?:disabled|empty|active|unsupported)";$/m,'const mode="<fixture>";');
    const hooks=bytes.match(/^const hooks=(\[.*\]);$/m);
    if(hooks){
     try{if(Array.isArray(JSON.parse(hooks[1])))signature=bytes.replace(hooks[0],'const hooks=[];');}
     catch{return deny('PROVIDER_EXEC','invalid synthetic hooks fixture');}
    }
    if(['853d18b8062fb1d9ac4deee94f52404e42078a0f81e04b5eaa1aeea7e98fe490',
     '16b75b5c976ed12a00ac06c652accb0fedef1db3cfd4d12d1fa8418090bb87ac'].includes(createHash('sha256').update(signature).digest('hex')))
     return {file:nodeFile,kind:'syntheticHookProtocol'};
   }
   return deny('PROVIDER_EXEC','unrecognized codex script');
  }
  if(/(?:^|[-_/\\])(?:codex(?:-connection-probe)?|orchestration-(?:compare-)?live)(?:[.-]|$)/i.test(path.basename(target))&&
   !target.endsWith('.test.mjs'))return deny('PROVIDER_EXEC',path.basename(target));
  const kind=/approved-launcher|\blaunch\.mjs$/.test(target)?'syntheticProcess':
   /[\\/]tests[\\/]/.test(target)&&inside(root,target)?'localCheck':'localNode';
  return {file:nodeFile,kind:copiedNode?'verifiedNodeCopy':kind};
 }
 if(base==='taskkill.exe'&&same(executable,system(base))&&/^\/PID \d+ \/T \/F$/.test(args.join(' ')))
  return {file:system(base),kind:'ownedWindowsTermination'};
 if(base==='powershell.exe'&&args.length===4&&args.slice(0,3).join(' ')==='-NoProfile -NonInteractive -Command'&&
   args[3]==='(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:JH_TEST_LONG_DIR).ShortName'&&
   inside(root,options.env.JH_TEST_LONG_DIR??''))
  return {file:path.join(SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),kind:'localShortPathProbe'};
 if(base==='cmd.exe'&&same(executable,system(base))&&args.length>=3&&args[0]==='/d'){
  if(args.length===3&&args[1]==='/c'&&args[2]==='codex.cmd'&&inside(root,cwd)){
   const marker=path.join(cwd,'client-was-executed');
   if(fs.readFileSync(path.join(cwd,'codex.cmd'),'utf8')===`@echo called > "${marker}"\r\n`)
    return {file:system(base),kind:'syntheticCmd'};
  }
  const cmd=args.length===4&&args[1]==='/s'&&args[2]==='/c'&&args[3].match(/^""([^"\r\n]+[\\/]jh\.cmd)" status"$/i)?.[1];
  const expected=`@echo off\r\n"${node}" "%~dp0..\\runtime\\core\\cli.mjs" --codex-home "%~dp0..\\.." %*\r\nexit /b %ERRORLEVEL%\r\n`;
  if(cmd&&inside(root,cmd)&&fs.readFileSync(cmd,'utf8')===expected)
   return {file:system(base),kind:'localCmd'};
 }
 return deny('PROCESS',base);
}

let permitNative=false;
const lowLevelSpawn=childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn=function(options){
 if(!permitNative)return deny('PROCESS','low-level spawn');
 return lowLevelSpawn.call(this,options);
};
for(const method of ['spawn','spawnSync']){
 const real=childProcess[method];
 childProcess[method]=function(executable,args,options){
  const {file,kind,selfContained}=processSpec(executable,args,options);
  const nodeChild=same(file,node)||nodeName.test(path.basename(file));
  const env={...(options?.env??process.env),JH_OFFLINE_SCRATCH:root,JH_OFFLINE_AUDIT:audit,JH_OFFLINE_REPOSITORY:repo,SystemRoot};
  delete env.NODE_PATH;
  if(kind==='localCmd')env.NODE_OPTIONS=`--import=${preload}`;
  else delete env.NODE_OPTIONS;
  record(kind,'allowed');
  permitNative=true;
  try{
   const result=real(file,nodeChild&&!selfContained?['--import',preload,...args]:args,{...options,env});
   if(method==='spawn')result.once('spawn',()=>record(kind,'started'));
   else if(result.pid)record(kind,'started');
   return result;
  }finally{permitNative=false;}
 };
}
for(const method of ['exec','execSync','execFile','execFileSync','fork'])childProcess[method]=()=>deny('PROCESS',method);
syncBuiltinESMExports();
