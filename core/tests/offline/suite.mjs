import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const {values:args}=parseArgs({options:{jobs:{type:'string',default:'6'},'todo-shards':{type:'string',default:'9'},
 'timeout-ms':{type:'string',default:'1800000'},'preflight-only':{type:'boolean'},'isolation-only':{type:'boolean'},
 'mixed-load':{type:'boolean'},'shutdown-trials':{type:'string',default:'1'}}});
const integer=(text,min,max)=>{const n=Number(text);assert.ok(Number.isInteger(n)&&n>=min&&n<=max,'OFFLINE_INTEGER_OUT_OF_RANGE');return n;};
const jobs=integer(args.jobs,1,12), shardCount=integer(args['todo-shards'],1,24);
const timeout=integer(args['timeout-ms'],1,3600000);
const shutdownTrials=integer(args['shutdown-trials'],1,5);
assert.ok([args['preflight-only'],args['isolation-only'],args['mixed-load']].filter(Boolean).length<=1,'OFFLINE_MODE_CONFLICT');
assert.equal(process.platform,'win32','Offline regression boundary is supported on Windows only');
assert.equal(process.versions.node.split('.')[0],'24','Use local Node 24 for the offline regression boundary');
assert.ok(!process.env.NODE_OPTIONS&&!process.execArgv.length,'Run the offline entry with plain Node and an empty NODE_OPTIONS');

const filesHere=path.dirname(fileURLToPath(import.meta.url));
const repo=fs.realpathSync.native(path.resolve(filesHere,'../../..'));
const node=fs.realpathSync.native(process.execPath);
const temp=fs.realpathSync.native(os.tmpdir());
const guard=new URL('./guard.mjs',import.meta.url).href;
const tests=fs.readdirSync(path.join(repo,'core','tests')).filter(name=>name.endsWith('.test.mjs')).sort();
const systemRoot=process.env.SystemRoot;
assert.ok(systemRoot&&path.isAbsolute(systemRoot),'OFFLINE_WINDOWS_SYSTEM_ROOT_REQUIRED');
const taskkill=path.join(systemRoot,'System32','taskkill.exe');
const runRoot=fs.mkdtempSync(path.join(temp,'jh-offline-test-'));
let safeToClean=true;

function emit(value){process.stdout.write(JSON.stringify(value)+'\n');}
function events(file){
 const totals={};
 for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean))totals[line]=(totals[line]??0)+1;
 return totals;
}
function sandbox(label){
 const root=fs.mkdtempSync(path.join(runRoot,'project-'));
 const audit=path.join(runRoot,label+'.events');
 fs.writeFileSync(audit,'',{flag:'wx'});
 const fixture=path.join(root,'node_modules','@openai','codex','bin');
 fs.mkdirSync(fixture,{recursive:true});
 fs.writeFileSync(path.join(fixture,'codex.js'),"if(process.argv.length!==3||process.argv[2]!=='--version')process.exit(64);console.log('codex-cli synthetic-fixture');");
 fs.mkdirSync(path.join(root,'blocked-provider'));
 fs.writeFileSync(path.join(root,'blocked-provider','codex.exe'),'Non-executable boundary canary');
 const env=Object.fromEntries(['SystemRoot','SystemDrive','ComSpec','PATHEXT','OS','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE']
  .filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
 Object.assign(env,{PATH:[root,path.dirname(node)].join(path.delimiter),HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
  CODEX_HOME:root,XDG_CONFIG_HOME:root,TMP:root,TEMP:root,TMPDIR:root,
  JH_OFFLINE_SCRATCH:root,JH_OFFLINE_AUDIT:audit,JH_OFFLINE_REPOSITORY:repo,JH_OFFLINE_SHUTDOWN_TRIALS:String(shutdownTrials)});
 return {env,audit};
}

async function launch(parameters,env,limit){
 const child=spawn(node,['--import',guard,...parameters],{cwd:repo,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 child.stdout.setEncoding('utf8');
 let output='',timedOut=false,spawnError=false,termination;
 child.stdout.on('data',chunk=>{output+=chunk;});
 child.stderr.resume();
 child.once('error',()=>{spawnError=true;});
 const deadline=setTimeout(()=>{
  timedOut=true;
  termination=new Promise(resolve=>{
   if(!child.pid){safeToClean=false;resolve();return;}
   // Only the PID returned by this invocation is in the taskkill request.
   const killer=spawn(taskkill,['/PID',String(child.pid),'/T','/F'],{env,windowsHide:true,stdio:'ignore'});
   killer.once('error',()=>{safeToClean=false;child.kill();resolve();});
   killer.once('close',code=>{if(code!==0){safeToClean=false;child.kill();}resolve();});
  });
 },limit);
 const {code,signal}=await new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
 clearTimeout(deadline);
 await termination;
 return {code,signal,output,timedOut,spawnError};
}

async function preflight(label,box){
 const outcome=await launch([path.join(filesHere,'canary.mjs')],box.env,30000);
 const observed=events(box.audit);
 emit({kind:'preflight',label,observed,code:outcome.code,timedOut:outcome.timedOut});
 assert.equal(outcome.code,0,'OFFLINE_PREFLIGHT_EXIT');
 assert.equal(outcome.timedOut,false,'OFFLINE_PREFLIGHT_TIMEOUT');
 assert.equal(outcome.output,'PREFLIGHT_GUARDED','OFFLINE_PREFLIGHT_RECEIPT');
 assert.deepEqual(observed,{'PROVIDER_EXEC:blocked':3,'EXTERNAL_SOCKET:blocked':9,'NETWORK_MODULE:blocked':3,
  'localNode:allowed':1,'localNode:started':1,'workerThread:allowed':1,'workerThread:started':1,
  'nodeGuard:started':2,'workerGuard:started':1});
 fs.writeFileSync(box.audit,'');
}

const escapeRegex=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const requiredCases=new Map([
 ['orchestration-host.test.mjs',['request authority holds installed CLI edits before worker or write']],
 ['managed-development.test.mjs',['request authority holds the native mailbox before any edit challenge']],
 ['orchestration.test.mjs',['program conditions reach verification while edit approval is held at intake',
  'request authority scopes named exclusions and separates display literals from directives']],
]);
async function plan(){
 if(args['isolation-only'])return [{label:'isolation',files:['orchestration.test.mjs','orchestration-host.test.mjs','rereview-offline-adapters.test.mjs'],
  pattern:'Third review refuses incomplete mock pairs|ReReview refuses missing|Exact replacement|Offline mock entry|P1 rework|ReReview offline comparison',hasIsolation:true}];
 const box=sandbox('discovery');
 await preflight('discovery',box);
 const outcome=await launch([path.join(filesHere,'discover-todo.mjs')],box.env,30000);
 assert.equal(outcome.code,0,'OFFLINE_DISCOVERY_EXIT');
 assert.equal(outcome.timedOut,false,'OFFLINE_DISCOVERY_TIMEOUT');
 assert.deepEqual(events(box.audit),{'nodeGuard:started':1,'testModule@todo.test.mjs:started':1},'OFFLINE_DISCOVERY_BOUNDARY_EVENTS');
 const names=JSON.parse(outcome.output);
 assert.ok(Array.isArray(names)&&names.length&&new Set(names).size===names.length,'OFFLINE_TODO_DISCOVERY_INVALID');
 assert.ok(tests.includes('todo.test.mjs')&&tests.length>1,'OFFLINE_TEST_FILES_MISSING');
 const host='orchestration-host.test.mjs';
 // The worker cancellation contract measures a real deadline and taskkill.
 // Give that file the machine before running other process-heavy fixtures.
 const separateHost=!args['mixed-load']&&tests.includes(host);
 return [...(separateHost?[{label:'worker-host',files:[host]}]:[]),
  {label:'core',files:tests.filter(file=>file!=='todo.test.mjs'&&(!separateHost||file!==host)),hasIsolation:true},
  ...Array.from({length:Math.min(shardCount,names.length)},(_,index)=>{
   const selected=names.filter((_,i)=>i%shardCount===index);
   return {label:`todo-${index+1}`,files:['todo.test.mjs'],names:selected,
    pattern:`^(?:${selected.map(escapeRegex).join('|')})$`};
  })];
}

function isolation(rows){
 const groups=[0,1,3];
 const negative=rows.filter(row=>row.invalidPairs===5);
 const positive=rows.filter(row=>row.valid===true);
 const permission=rows.filter(row=>row.negativeCases===5);
 assert.deepEqual(negative.map(row=>row.groups).sort(),groups,'OFFLINE_NEGATIVE_GROUP_COVERAGE');
 assert.deepEqual(positive.map(row=>row.groups).sort(),groups,'OFFLINE_POSITIVE_GROUP_COVERAGE');
 for(const row of negative)assert.ok(row.dispatches===0&&row.mockTurns===0&&row.newBoundaryEvents===0&&
  row.initial===row.afterInvalid,'OFFLINE_NEGATIVE_BOUNDARY_MISMATCH');
 for(const row of positive)assert.ok(row.review==='ACCEPTED'&&row.result==='COMPLETE_LOCAL_VERIFIED'&&
  row.initial!==row.final&&JSON.stringify(row.checks)===JSON.stringify(['FAIL','PASS','PASS']),'OFFLINE_POSITIVE_REVIEW_MISMATCH');
 assert.ok(permission.length===1&&permission[0].deniedStarts===1&&permission[0].childStarts===0&&
  permission[0].deniedNetwork===permission[0].networkAttempts,'OFFLINE_PERMISSION_PROBE_MISMATCH');
 return {groups,missingOrUnregistered:15,negative,positive,permission:permission[0]};
}

async function run(batch){
 const box=sandbox(batch.label);
 await preflight(batch.label,box);
 const outcome=await launch(['--test','--test-concurrency=3',`--test-reporter=${new URL('./reporter.mjs',import.meta.url).href}`,
  ...(batch.pattern?[`--test-name-pattern=${batch.pattern}`]:[]),...batch.files.map(file=>path.join(repo,'core','tests',file))],box.env,timeout);
 const boundary=events(box.audit);
 let summary,probe,rows=[];
 try{
  rows=outcome.output.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  assert.equal(outcome.timedOut,false,'OFFLINE_SHARD_TIMEOUT');
  assert.equal(outcome.spawnError,false,'OFFLINE_SHARD_SPAWN_ERROR');
  assert.equal(outcome.code,0,'OFFLINE_SHARD_EXIT');
  assert.ok(!outcome.signal,'OFFLINE_SHARD_SIGNAL');
  assert.ok(!Object.keys(boundary).some(key=>key.endsWith(':blocked')),'OFFLINE_UNEXPECTED_DENIAL');
  for(const file of batch.files)assert.equal(boundary[`testModule@${file}:started`],1,`OFFLINE_SHARD_GUARD_COVERAGE: ${file}`);
  const summaries=rows.filter(row=>row.kind==='summary');
  assert.equal(summaries.length,1,'OFFLINE_SHARD_SUMMARY_COUNT');
  [summary]=summaries;
  assert.ok(summary.success&&summary.tests>0&&summary.failed===0&&summary.cancelled===0&&summary.todo===0&&
   summary.tests===summary.passed+summary.skipped,'OFFLINE_SHARD_COUNTS');
  const cases=rows.filter(row=>row.kind==='case');
  assert.ok(cases.every(row=>row.status==='pass'||row.status==='skip'),'OFFLINE_SHARD_CASE_STATUS');
  const exclusions=rows.filter(row=>row.kind==='excluded');
  assert.equal(exclusions.length,summary.skipped,'OFFLINE_EXCLUSION_COVERAGE');
  if(!batch.pattern)for(const [file,names] of requiredCases){
   if(!batch.files.includes(file))continue;
   for(const name of names){
    assert.equal(cases.find(row=>row.file===file&&row.name===name)?.status,'pass','OFFLINE_REQUIRED_CASE_MISSING_OR_EXCLUDED');
    assert.ok(!exclusions.some(row=>row.file===file),'OFFLINE_REQUIRED_FILE_HAS_EXCLUSIONS');
   }
  }
  assert.deepEqual([...new Set(cases.map(row=>row.file))].sort(),[...batch.files].sort(),'OFFLINE_SHARD_FILE_COVERAGE');
  if(batch.names)assert.deepEqual(cases.map(row=>row.name).sort(),[...batch.names].sort(),'OFFLINE_SHARD_TEST_COVERAGE');
  if(batch.hasIsolation){
   probe=isolation(rows.filter(row=>row.kind==='isolation'));
   const mockEntry=rows.filter(row=>row.kind==='mock-entry');
   assert.ok(mockEntry.length===1&&mockEntry[0].rejectedImports===2&&mockEntry[0].missingDispatched===0&&
    mockEntry[0].missingTurns===0&&mockEntry[0].before===mockEntry[0].afterMissing&&
    mockEntry[0].newBoundaryEvents===0&&mockEntry[0].normalDispatches===1&&
    mockEntry[0].review==='ACCEPTED','OFFLINE_MOCK_ENTRY_EVIDENCE_INCOMPLETE');
   probe.mockEntry=mockEntry[0];
  }
 }catch(error){
  emit({kind:'failure',label:batch.label,reason:error.message.split('\n')[0],code:outcome.code,timedOut:outcome.timedOut,boundary,
   failedCases:rows.filter(row=>row.kind==='case'&&row.status==='fail'||row.kind==='subtestFailure').map(({file,name,failure})=>({file,name,failure})),
   replacements:rows.filter(row=>row.kind==='replacement'),shutdown:rows.filter(row=>row.kind==='shutdown'),
   rework:rows.filter(row=>row.kind==='reworkEvidence'),comparisons:rows.filter(row=>row.kind==='inputComparison')});
  return null;
 }
 const replacements=rows.filter(row=>row.kind==='replacement');
 const shutdown=rows.filter(row=>row.kind==='shutdown');
 const rework=rows.filter(row=>row.kind==='reworkEvidence');
 const comparisons=rows.filter(row=>row.kind==='inputComparison');
 const result={kind:'shard',label:batch.label,files:batch.files.length,topLevel:batch.names?.length??null,summary,boundary,probe,
  exclusions:rows.filter(row=>row.kind==='excluded'),
  ...(replacements.length?{replacements}:{}),...(shutdown.length?{shutdown}:{}),...(rework.length?{rework}:{}),
  ...(comparisons.length?{comparisons}:{})};
 emit(result);
 return result;
}

try{
 if(args['preflight-only'])await preflight('standalone',sandbox('standalone'));
 else{
  const batches=await plan();
  const results=[];
  const waves=args['mixed-load']?[]:batches.filter(batch=>!batch.names).map(batch=>[batch]);
  const parallel=args['mixed-load']?batches:batches.filter(batch=>batch.names);
  for(let index=0;index<parallel.length;index+=jobs)waves.push(parallel.slice(index,index+jobs));
  // Complete every planned batch, even if one fails, and never aggregate partial success as a pass.
  for(const current of waves){
   const wave=await Promise.allSettled(current.map(run));
   results.push(...wave.map((item,i)=>{
    if(item.status==='fulfilled')return item.value;
    emit({kind:'failure',label:current[i].label,reason:'OFFLINE_SHARD_PREFLIGHT_OR_LAUNCH'});
    return null;
   }));
  }
  assert.ok(results.length===batches.length&&results.every(Boolean),'OFFLINE_SUITE_INCOMPLETE');
  const totals=Object.fromEntries(['tests','passed','failed','cancelled','skipped','todo']
   .map(key=>[key,results.reduce((sum,row)=>sum+row.summary[key],0)]));
  const boundary={};
  for(const row of results)for(const [event,count] of Object.entries(row.boundary))boundary[event]=(boundary[event]??0)+count;
  emit({kind:'complete',mode:args['isolation-only']?'isolation':args['mixed-load']?'mixed-load':'full',jobs,shutdownTrials,
   files:new Set(batches.flatMap(row=>row.files)).size,
   todoTopLevel:batches.reduce((sum,row)=>sum+(row.names?.length??0),0),shards:results.length,totals,boundary});
 }
}catch(error){
 emit({kind:'error',reason:error.message.split('\n')[0]});
 process.exitCode=1;
}finally{
 if(safeToClean&&path.dirname(runRoot)===temp&&/^jh-offline-test-[a-zA-Z0-9]+$/.test(path.basename(runRoot))&&
    fs.realpathSync.native(runRoot)===runRoot){
  fs.rmSync(runRoot,{recursive:true,force:true,maxRetries:3});
 }else{emit({kind:'cleanup',status:'RETAINED_UNCONFIRMED_TERMINATION'});process.exitCode=1;}
}
