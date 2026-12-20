import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {develop,orchestrationReceipt} from '../lib/managed-development.mjs';
import {chooseRoleModel,openOrchestrationRole} from '../lib/orchestration-models.mjs';
import {newTurnUsage,summarizeUsage} from '../lib/orchestration-usage.mjs';
import {runVerification} from '../lib/verification-process.mjs';
import {proposalPrompt} from '../lib/orchestration-context.mjs';
import {linuxProcessGroupState,visibleLinuxProc} from '../lib/linux-process-group.mjs';

const request='Fix the discount calculation mismatch between the cart and order quotes. Find the cause, apply the same 10 percent rate, and run the registered tests.';
const cart='export const cart = cents => Math.round(cents * 0.90);\n';
const order='export const order = cents => Math.round(cents * 0.95);\n';
const check=`import assert from 'node:assert/strict';
import {cart} from '../src/cart.mjs';
import {order} from '../src/order.mjs';
for(const [cents,expected] of [[10000,9000],[0,0],[105,95]]){
 assert.equal(cart(cents),expected);
 assert.equal(order(cents),expected);
}
`;
const id=randomUUID();

test('verification cancellation waits for a registered process to close',async t=>{
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'jh-check-cancel-'));
 const controller=new AbortController();
 const ready=path.join(project,'ready');
 const check="import fs from 'node:fs'; process.on('SIGTERM',()=>{}); "+
  "fs.writeFileSync(process.argv[1],String(process.pid)); setTimeout(()=>{},5000);";
 const running=runVerification(process.execPath,['--input-type=module','-e',check,ready],{
  project,env:process.env,logs:path.join(project,'logs'),signal:controller.signal,
 });
 t.after(async()=>{
  controller.abort();
  await running;
  fs.rmSync(project,{recursive:true,force:true});
 });
 const deadline=Date.now()+5000;
 let pid;
 while(!pid&&Date.now()<deadline){
  if(fs.existsSync(ready))pid=Number(fs.readFileSync(ready,'utf8'));
  if(!pid)await delay(20);
 }
 assert.ok(pid,'verification must start before cancellation');
 controller.abort();
 const result=await running;
 assert.equal(result.error?.code,'ABORT_ERR');
 assert.equal(result.status,null);
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
});

test('verification cancellation finishes the check and its descendant before returning',async t=>{
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'jh-check-tree-'));
 const controller=new AbortController();
 const ready=path.join(project,'ready'), activity=path.join(project,'activity');
 const descendant="import fs from 'node:fs'; const [ready,activity]=process.argv.slice(1); "+
  "fs.writeFileSync(activity,'started'); fs.writeFileSync(ready+'.tmp',String(process.pid)); fs.renameSync(ready+'.tmp',ready); "+
  "const timer=setInterval(()=>fs.appendFileSync(activity,'.'),30); setTimeout(()=>clearInterval(timer),1700);";
 const check="import {spawn} from 'node:child_process'; const [program,ready,activity]=process.argv.slice(1); "+
  "spawn(process.execPath,['--input-type=module','-e',program,ready,activity],{stdio:'ignore',windowsHide:true}); "+
  "setTimeout(()=>{},5000);";
 const running=runVerification(process.execPath,['--input-type=module','-e',check,descendant,ready,activity],{
  project,env:process.env,logs:path.join(project,'logs'),signal:controller.signal,
 });
 let clean=false;
 t.after(async()=>{
  controller.abort();
  await running;
  if(!clean)await delay(1800);
  fs.rmSync(project,{recursive:true,force:true});
 });
 const deadline=Date.now()+4000;
 while(!fs.existsSync(ready)&&Date.now()<deadline)await delay(20);
 assert.ok(fs.existsSync(ready),'the descendant must start before cancellation');
 controller.abort();
 const result=await running;
 if(process.env.JH_TEST_NON_REAPING_INIT==='1'){
  const pid=Number(fs.readFileSync(ready,'utf8'));
  const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8');
  const fields=stat.slice(stat.lastIndexOf(')')+2).split(' ');
  const [state,parent,group,session]=fields;
  assert.equal(state,'Z');
  assert.equal(parent,'1');
  assert.equal(Number(group),result.pid);
  assert.equal(Number(session),result.pid);
  assert.doesNotThrow(()=>process.kill(-result.pid,0));
  const mounts=fs.readFileSync('/proc/self/mountinfo','utf8').split('\n');
  const proc=mounts.filter(row=>row.split(' ')[4]==='/proc');
  const invalid=fs.readdirSync('/proc').filter(name=>/^\d+$/.test(name)).flatMap(name=>{
   let row;
   try{row=fs.readFileSync(`/proc/${name}/stat`,'utf8');}catch(error){return [error.code];}
   const [mark,,pgrp,sid]=row.slice(row.lastIndexOf(')')+2).split(' ');
   return !/^[A-Za-z]$/.test(mark)||!/^\d+$/.test(pgrp)||!/^\d+$/.test(sid)?[`${mark}/${pgrp}/${sid}`]:[];
  });
  t.diagnostic(`PID 1 retained a zombie in the check group; kill(group, 0) succeeded; cancellation=${result.error?.code}; `+
   `threads=${fields[17]}; scan=${linuxProcessGroupState(result.pid)}; procVisible=${Boolean(visibleLinuxProc())}; `+
   `procMounts=${proc.length}; mountRoot=${proc[0]?.split(' ')[3]}; mountOptions=${proc[0]?.split(' - ')[1]?.split(' ')[2]}; `+
   `procType=${fs.statfsSync('/proc').type}; selfOK=${fs.readlinkSync('/proc/self')===String(process.pid)}; `+
   `invalid=${invalid.join(',')}; forkCounter=${/^processes (\d+)$/m.test(fs.readFileSync('/proc/stat','utf8'))}`);
 }
 assert.equal(result.error?.code,'ABORT_ERR');
 const settled=fs.readFileSync(activity,'utf8');
 await delay(300);
 assert.equal(fs.readFileSync(activity,'utf8'),settled);
 clean=true;
});

async function fixture(t,{simple=false}={}){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'jh-orchestration-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const project=path.join(base,'공백 경로');
 fs.mkdirSync(project);
 const runtime=path.join(project,'.agents','j-harness');
 materializeRuntime(runtime);
 const spawn=(script,args,input)=>spawnSync(process.execPath,[path.join(runtime,script),'--project',project,...args],
  {encoding:'utf8',windowsHide:true,input});
 assert.equal(spawn('setup.mjs',[]).status,0);
 const api=await import(new URL('../portable/lib/portable-context.mjs?test='+encodeURIComponent(project),import.meta.url));
 api.configurePortable(runtime,project,()=>[]);
 const cli=(args,input)=>spawn('portable.mjs',args,input);
 const put=(file,value)=>{
  const full=path.join(project,file);
  fs.mkdirSync(path.dirname(full),{recursive:true});
  fs.writeFileSync(full,typeof value==='string'?value:JSON.stringify(value));
 };
 const config={client:'codex',editable:simple?['src/label.txt']:['src/cart.mjs','src/order.mjs'],check:'tests/discount.mjs',
  review:simple?'auto':'required',acceptance:simple?'The label says Discount.':'Cart and order apply the same 10 percent rate.'};
 put('.ai/harness-develop.json',config);
 put('README.md','This synthetic project checks two pricing paths and compares them against the agreed contract.\n');
 put('src/cart.mjs',cart);
 put('src/order.mjs',order);
 put('src/label.txt','Dicount\r\n');
 put('tests/discount.mjs',simple?`import assert from 'node:assert/strict'; import fs from 'node:fs'; assert.equal(fs.readFileSync('src/label.txt','utf8'),'Discount\\r\\n');`:check);
 const read=file=>fs.readFileSync(path.join(project,file),'utf8');
 const guidance=read('AGENTS.md');
 assert.equal(cli(['orchestration','enable','codex','--allow-codex']).status,0);
 return {project,cli,read,put,guidance};
}

const models=[{id:'main',supportedReasoningEfforts:[{reasoningEffort:'high'}]},
 {id:'worker',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'medium'}]}];
const info={models,config:{model:'main',model_reasoning_effort:'high'},catalogStatus:'AVAILABLE'};
const edit=(before='0.95',after='0.90')=>({decision:'review',impact:'runtime_behavior',reason:'Correct the order rate.',
 edits:[{file:'src/order.mjs',before,after}]});
const finding={cause:'The order rate differs.',uncertainty:'none',findings:[{file:'src/order.mjs',excerpt:'0.95'}]};
const review=(verdict='accept',evidence='0.90')=>({verdict,reason:'Compare the rate to the criterion.',witnesses:[{file:'src/order.mjs',evidence}]});

function adapter(responses,{onTurn,duplicate=false,unobservedRole,retainsTurnContext=false}={}){
 const calls=[];
 let opens=0;
 return {calls,retainsTurnContext,discover:async()=>info,open:async pick=>({id:'thread-'+(++opens),acceptedModel:pick.model}),
  async turn(thread,prompt,schema,_picked,receipt){
   const index=calls.length;
   calls.push(receipt.role);
   const value=responses[index];
   onTurn?.(receipt.role,index,prompt);
   if(value instanceof Error)throw value;
   Object.assign(receipt,{started:true,completion:'completed',turnId:'turn-'+(duplicate?0:index),
    resultItemId:'item-'+(duplicate?0:index),usage:receipt.role===unobservedRole?null:{totalTokens:10}});
   if(schema?.properties?.proposalSha256&&value?.edits&&!value.action){
    const packet=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
    const accept=JSON.stringify(value.edits)===JSON.stringify(packet.candidate.edits);
    return {action:accept?'accept':'revise',proposalSha256:packet.proposalSha256,impact:value.impact,
     reason:value.reason,edits:accept?[]:value.edits};
   }
   return value;
  },close(){}};
}

test('managed check cancellation and deadline hold the lock until the descendant stops',async t=>{
 const modes=['cancel','deadline'];
 if(process.env.JH_TEST_NON_REAPING_INIT==='1')modes.push('unobservable');
 for(const mode of modes)await t.test(mode,async t=>{
  const p=await fixture(t,{simple:true});
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'jh-managed-cancel-'));
  t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
  const starts=path.join(outside,'starts'),ready=path.join(outside,'ready'),activity=path.join(outside,'activity');
  const writer=`import fs from 'node:fs';
   process.on('SIGTERM',()=>{});
   fs.writeFileSync(${JSON.stringify(activity)},'');
   fs.writeFileSync(${JSON.stringify(ready)},'ready');
   const timer=setInterval(()=>fs.appendFileSync(${JSON.stringify(activity)},'.'),25);
   setTimeout(()=>clearInterval(timer),10000);`;
  p.put('tests/discount.mjs',`import fs from 'node:fs'; import {spawn} from 'node:child_process';
   fs.appendFileSync(${JSON.stringify(starts)},'start\\n');
   process.on('SIGTERM',()=>{});
   spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(writer)}],{stdio:'ignore',windowsHide:true});
   setTimeout(()=>{},11000);`);
  if(mode==='deadline'){
   const settings='.ai/harness-orchestration.json';
   p.put(settings,{...JSON.parse(p.read(settings)),budget:{timeoutSeconds:5}});
  }
  const goal='Fix the typo in the discount label.';
  const host=adapter([{decision:'direct',impact:'presentation_only',reason:'Correct the label.',
   edits:[{file:'src/label.txt',before:'Dicount',after:'Discount'}]}]);
  const controller=new AbortController();
  const run=()=>develop(p.project,goal,{requestId:id,createHost:()=>host,checkStructure:()=>true,cancelSignal:controller.signal});
  const running=run();
  t.after(async()=>{controller.abort();await running;});
  const until=Date.now()+4500;
  while(!fs.existsSync(ready)&&Date.now()<until)await delay(20);
  assert.ok(fs.existsSync(ready),'the registered check descendant must start');
  const lock=path.join(p.project,'.jh-artifacts','j-harness-core','managed-development.lock');
  assert.ok(fs.existsSync(lock));
  await assert.rejects(run(),/MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED/);
  const read=fs.readFileSync;
  if(mode==='unobservable')t.mock.method(fs,'readFileSync',function(file,...args){
   if(file==='/proc/stat')throw Object.assign(Error('restricted procfs'),{code:'EACCES'});
   return read.call(this,file,...args);
  });
  if(mode!=='deadline')controller.abort();
  const row=await running;
  t.mock.restoreAll();
  assert.equal(row.result,'INCOMPLETE');
  assert.equal(row.reason,mode==='unobservable'?'OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED':'ORCHESTRATION_CANCELLED_OR_DEADLINE');
  assert.equal(row.checks.length,1);
  assert.equal(row.checks[0].result,'FAIL');
  assert.equal(row.checks[0].exit,null);
  const last=fs.readFileSync(activity,'utf8');
  await delay(300);
  assert.equal(fs.readFileSync(activity,'utf8'),last);
  assert.equal(fs.readFileSync(starts,'utf8'),'start\n');
  if(mode==='unobservable'){
   assert.match(fs.readFileSync(lock,'utf8'),/\nlinux-process-group [1-9]\d*\n$/);
   await assert.rejects(run(),/MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED/);
  }else{
   assert.equal(fs.existsSync(lock),false);
   const replay=await run();
   assert.equal(replay.reason,'ORCHESTRATION_REPLAY_PREVIOUS_INCOMPLETE');
  }
  assert.deepEqual(host.calls,['primary']);
 });
});

test('T02/T06 active product starts two independent roles before mutation, checks and commits once',async t=>{
 const p=await fixture(t);
 const host=adapter([finding,edit(),edit(),review()],{onTurn(role){
  assert.equal(p.read('src/order.mjs').includes('0.95'),role!=='reviewer');
 }});
 const run=()=>develop(p.project,request,{requestId:id,createHost:()=>host,checkStructure:()=>true});
 const row=await run();
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
 assert.deepEqual(host.calls,['investigator','developer','primary','reviewer']);
 assert.equal(row.workerCount,3);
 assert.equal(new Set(row.calls.map(call=>call.threadId)).size,4);
 assert.equal(row.usage.totalTokens,40);
 assert.equal(row.orchestration.integration.action,'accept');
 assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
 assert.equal(JSON.parse(fs.readFileSync(orchestrationReceipt(p.project,id),'utf8')).result,row.result);
 assert.equal((await run()).result,'REQUEST_ALREADY_RECORDED');
 assert.equal(host.calls.length,4);
 const conflict=await develop(p.project,request+' Another request.',{requestId:id});
 assert.equal(conflict.reason,'ORCHESTRATION_REQUEST_ID_CONFLICT');
 assert.equal(host.calls.length,4);
});

test('shared source endings are reconstructed exactly and only used when the packet shrinks',()=>{
 const ending=Array.from({length:90},(_,i)=>`// Identical catalog ${i}\r\n`).join('');
 const files={'src/one.mjs':'const one = 1;\r\n'+ending,'src/two.mjs':'const two = 2;\n'+ending,
  'src/note.mjs':'const note = "different";\n'};
 const packet={request:'Preserve the original catalog.',files};
 const instruction='Send the exact files.';
 const packed=proposalPrompt(instruction,packet);
 assert.ok(Buffer.byteLength(packed)<Buffer.byteLength(instruction+'\n'+JSON.stringify(packet)));
 const wire=JSON.parse(packed.slice(packed.indexOf('\n{')+1));
 for(const shared of wire.sharedEndings)for(const file of shared.paths)wire.files[file]+=shared.text;
 assert.deepEqual(wire.files,files);
 assert.equal(wire.request,packet.request);
 const small={files:{a:'one\n',b:'two\n'}};
 assert.equal(proposalPrompt(instruction,small),instruction+'\n'+JSON.stringify(small));
});

test('the primary must accept the current attested proposal or submit a bounded revision',async t=>{
 await t.test('a stale reference cannot apply the proposal',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),{action:'accept',proposalSha256:'old',edits:[],reason:'Accept'}]);
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.reason,'ORCHESTRATION_PROPOSAL_REFERENCE_INVALID');
  assert.equal(p.read('src/order.mjs'),order);
 });
 await t.test('changing the snapshot during approval invalidates the reference before the write',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit()],{onTurn(role){if(role==='primary')p.put('src/order.mjs',order+'// concurrent');}});
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONCURRENT_EDIT');
  assert.equal(p.read('src/order.mjs'),order+'// concurrent');
 });
 await t.test('a revision uses the same scope and mandatory review',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit('0.95','0.9'),review('accept','0.9')]);
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.orchestration.integration.action,'revise');
  assert.equal(row.review,'ACCEPTED');
  assert.match(p.read('src/order.mjs'),/\* 0\.9\)/);
 });
});

test('a small change in a broad contract uses only the primary and required reviewer',async t=>{
 const p=await fixture(t,{simple:true});
 const file='.ai/harness-develop.json';
 p.put('src/untouched.txt','Other content');
 const contract=JSON.parse(p.read(file));
 p.put(file,{...contract,editable:[...contract.editable,'src/untouched.txt'],review:'required'});
 const answer={decision:'direct',impact:'presentation_only',reason:'Correct the label casing.',
  edits:[{file:'src/label.txt',before:'Dicount',after:'Discount'}]};
 const verdict={verdict:'accept',reason:'Only the registered label was updated.',witnesses:[{file:'src/label.txt',evidence:'Discount'}]};
 const host=adapter([answer,verdict]);
 const row=await develop(p.project,'Correct the label in src/label.txt.',{createHost:()=>host,checkStructure:()=>true});
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
 assert.deepEqual(host.calls,['primary','reviewer']);
 assert.equal(p.read('src/untouched.txt'),'Other content');
});

test('independent review receives the user constraint and actual change when the registered check passes',async t=>{
 const p=await fixture(t);
 p.put('src/order.mjs',order+'export const legacyQuote = order;\n');
 const violating=edit('0.95);\nexport const legacyQuote = order;', '0.90);');
 const stillViolating=edit('0.90);','0.90); // current rate');
 const reject=review('reject');
 const goal=request+' Retain the public interfaces.';
 const host=adapter([finding,violating,violating,reject,stillViolating,reject],{
  onTurn(role,_index,prompt){
   if(role!=='reviewer')return;
   const packet=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
   assert.equal(packet.request,goal);
   assert.ok(packet.changes.some(row=>row.file==='src/order.mjs'&&row.before.includes('legacyQuote')&&!row.after.includes('legacyQuote')));
  },
 });
 const row=await develop(p.project,goal,{createHost:()=>host,checkStructure:()=>true});
 assert.equal(row.reason,'INDEPENDENT_REVIEW_REJECTED');
 assert.equal(row.review,'REJECTED');
 assert.deepEqual(row.checks.map(entry=>entry.result),['FAIL','PASS','PASS']);
});

test('model measurements only rank candidates for the measured role',()=>{
 const candidates={catalogStatus:'AVAILABLE',models:[
  {id:'developer-only',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'medium'}],observed:{roles:['developer'],successRate:0.99}},
  {id:'review-specialist',supportedReasoningEfforts:[{reasoningEffort:'medium'}],observed:{roles:['reviewer'],successRate:0.91}},
 ]};
 assert.equal(chooseRoleModel(candidates,'reviewer',{mode:'auto'}).model,'review-specialist');
 assert.equal(chooseRoleModel(candidates,'developer',{mode:'auto'}).model,'developer-only');
 assert.equal(chooseRoleModel(candidates,'reviewer',{mode:'explicit',model:'developer-only',effort:'medium'}).model,'developer-only');
});

test('T05/T16 a typo stays direct, and disconnect restores prior instruction bytes',async t=>{
 const p=await fixture(t,{simple:true});
 const host=adapter([{decision:'direct',impact:'presentation_only',reason:'Fix the label typo.',
  edits:[{file:'src/label.txt',before:'Dicount',after:'Discount'}]}]);
 const row=await develop(p.project,'Fix the typo in the discount label.',{createHost:()=>host,checkStructure:()=>true});
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
 assert.deepEqual(host.calls,['primary']);
 assert.equal(row.workerCount,0);
 assert.equal(p.read('src/label.txt'),'Discount\r\n');
 assert.equal(p.cli(['orchestration','disable']).status,0);
 assert.equal(p.read('AGENTS.md'),p.guidance);
 const held=p.cli(['orchestration','run','--stdin'],JSON.stringify({request}));
 assert.equal(held.status,3);
 assert.equal(JSON.parse(held.stdout).reason,'PROJECT_OPT_IN_REQUIRED');
});

test('T07/T08/T09 roles preserve the pin; refresh only an explicit rejection',async()=>{
 const shuffled={...info,models:[...models].reverse()};
 assert.deepEqual(chooseRoleModel(info,'reviewer',{mode:'auto'}),chooseRoleModel(shuffled,'reviewer',{mode:'auto'}));
 assert.equal(chooseRoleModel(info,'primary',{mode:'auto'}).model,'main');
 assert.equal(chooseRoleModel(info,'reviewer',{mode:'inherit'},{main:{model:'main',effort:'high'}}).model,'main');
 assert.throws(()=>chooseRoleModel(info,'reviewer',{mode:'explicit',model:'deleted',effort:'high'}),/UNAVAILABLE/);
 assert.equal(chooseRoleModel({...info,catalogStatus:'UNAVAILABLE'},'reviewer',{mode:'auto'}).model,null);
 for(const rejection of ['CODEX_REQUEST_REJECTED:thread/start','CODEX_HOST_TIMEOUT:thread/start']){
  let count=0,discoveries=0;
  const fresh={id:'replacement',supportedReasoningEfforts:[{reasoningEffort:'medium'}]};
  const host={discover:async()=> discoveries++?{...info,models:[fresh]}:info,
   async open(pick){if(!count++)throw Error(rejection);return {id:'new-thread',acceptedModel:pick.model};}};
  if(rejection.includes('REJECTED'))assert.equal((await openOrchestrationRole(host,'reviewer',{mode:'auto'})).thread.acceptedModel,'replacement');
  else await assert.rejects(openOrchestrationRole(host,'reviewer',{mode:'auto'}),/TIMEOUT/);
  assert.equal(count,rejection.includes('REJECTED')?2:1);
 }
});

test('T10, T11: rejection reruns checks, concurrent edits survive and no stale proof can finish',async t=>{
 for(const retainsTurnContext of [false,true])await t.test(`resubmit a malformed witness with context retention ${retainsTurnContext}`,async t=>{
  const p=await fixture(t);
  const prompts=[];
  const host=adapter([finding,edit(),edit(),review('accept','not an exact excerpt'),review()],{
   retainsTurnContext,onTurn(role,_index,prompt){if(role==='reviewer')prompts.push(prompt);},
  });
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
  assert.equal(row.reviewEvidenceRetries,1);
  assert.equal(row.repairs,0);
  assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
  assert.equal(row.calls.at(-1).threadId,row.calls.at(-2).threadId);
  assert.equal(row.workerCount,3);
  assert.equal(row.orchestration.reusedReviewContext,retainsTurnContext);
  assert.match(prompts[0],/"request":/);
  assert.match(prompts[0],/"changes":/);
  if(retainsTurnContext){
   const first=JSON.parse(prompts[0].slice(prompts[0].indexOf('\n{')+1));
   const retry=JSON.parse(prompts[1].slice(prompts[1].indexOf('\n{')+1));
   assert.match(retry.reviewContextSha256,/^[a-f0-9]{64}$/);
   assert.equal(retry.request,first.request);
   assert.deepEqual(retry.changes,first.changes);
   assert.deepEqual(retry.check,first.check);
   assert.ok(row.calls.at(-1).promptBytes<row.calls.at(-2).promptBytes);
   assert.doesNotMatch(prompts[1],/"files":/);
  }else assert.match(prompts[1],/"files":/);
 });
 await t.test('bounded rework',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit(),review('reject'),edit('0.90','0.9'),review('accept','0.9')]);
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
  assert.equal(row.repairs,1);
  assert.equal(new Set(row.checks.map(check=>check.commandSha256)).size,1);
  assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS','PASS']);
  assert.equal(p.read('tests/discount.mjs'),check);
 });
 await t.test('modified task after isolated result',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit(),review('accept','not an exact excerpt')],{
   retainsTurnContext:true,onTurn(role){if(role==='reviewer')p.put('src/order.mjs',order+'// user edit');},
  });
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONCURRENT_EDIT');
  assert.equal(p.read('src/order.mjs'),order+'// user edit');
  assert.equal(row.calls.filter(call=>call.role==='reviewer').length,1);
  assert.equal(row.orchestration.reusedReviewContext,undefined);
  const blocked=p.cli(['finish','T1']);
  assert.notEqual(blocked.status,0);
 });
});

test('T12/T13/T17 handoff and accounting cover unknown, duplicates, reset and exhausted budgets',async t=>{
 const usage=newTurnUsage(), total=(value)=>({totalTokens:value,cachedInputTokens:50});
 assert.equal(usage('new','one',total(100),{fresh:true}).totalTokens,100);
 assert.equal(usage('new','two',total(140),{fresh:true}).totalTokens,40);
 assert.equal(usage('old','one',total(900)),null);
 assert.equal(usage('new','one',total(100),{fresh:true}),null);
 assert.equal(usage('new','reset',total(12)),null);
 assert.equal(usage('new','next',total(18)),null);
 assert.equal(usage('new','explicit-reset',total(12),{reset:true}).totalTokens,12);
 assert.equal(usage('new','after-reset',total(18)).totalTokens,6);
 const delayed=newTurnUsage();
 assert.equal(delayed('late','first',total(100),{fresh:true}).totalTokens,100);
 assert.equal(delayed('late','second',total(180)).totalTokens,80);
 assert.equal(delayed('late','third',total(140)),null);
 assert.equal(delayed('late','fourth',total(210)),null);
 assert.equal(delayed('late','fifth',total(225)).totalTokens,15);
 assert.equal(summarizeUsage([{usage:{totalTokens:140}},{usage:null}]).totalTokens,null);
 const p=await fixture(t);
 const handoff=p.cli(['orchestration','handoff']);
 assert.equal(JSON.parse(handoff.stdout).verified,false);
 let created=false;
 await assert.rejects(develop(p.project,request+' Do not use network.',{createHost:()=>{created=true;}}),/LOCAL_HANDOFF/);
 assert.equal(created,false);
 const settings=JSON.parse(p.read('.ai/harness-orchestration.json'));
 p.put('.ai/harness-orchestration.json',{...settings,budget:{calls:3}});
 const host=adapter([finding,edit(),edit()]);
 const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
 assert.equal(row.reason,'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE');
 assert.equal(p.read('src/order.mjs'),order);
 assert.deepEqual(host.calls,['investigator','developer','primary']);
 assert.equal(row.orchestration.dispatches,3);
 assert.equal(row.orchestration.sessionStarts,3);
});

test('definite session rejection consumes the start allowance without charging a model call',async t=>{
 const p=await fixture(t);
 const file='.ai/harness-orchestration.json';
 p.put(file,{...JSON.parse(p.read(file)),budget:{sessionStarts:4}});
 const host=adapter([finding,edit(),edit()]);
 const open=host.open;
 let rejected=false;
 host.discover=async()=>({...info,models:[...models,{id:'worker-alternate',supportedReasoningEfforts:[{reasoningEffort:'low'}]}]});
 host.open=async pick=>{
  if(pick.model==='worker'&&!rejected){rejected=true;throw Error('CODEX_REQUEST_REJECTED:thread/start');}
  return open(pick);
 };
 const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
 assert.equal(row.reason,'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE');
 assert.equal(row.orchestration.sessionStarts,4);
 assert.equal(row.orchestration.dispatches,3);
 assert.deepEqual(host.calls,['investigator','developer','primary']);
 assert.equal(p.read('src/order.mjs'),order);
});

test('finite token budgets require usage for the final model call',async t=>{
 function budget(project,tokens){
  const settings=JSON.parse(project.read('.ai/harness-orchestration.json'));
  project.put('.ai/harness-orchestration.json',{...settings,budget:{tokens}});
 }
 const typo={decision:'direct',impact:'presentation_only',reason:'Fix the label typo.',
  edits:[{file:'src/label.txt',before:'Dicount',after:'Discount'}]};
 await t.test('a direct edit with unobserved usage stays unapplied',async t=>{
  const p=await fixture(t,{simple:true});
  budget(p,100);
  const host=adapter([typo],{unobservedRole:'primary'});
  const row=await develop(p.project,'Fix the typo in the discount label.',{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.reason,'ORCHESTRATION_TOKEN_BUDGET_EXHAUSTED_OR_UNOBSERVED');
  assert.equal(row.usage.totalTokens,null);
  assert.equal(p.read('src/label.txt'),'Dicount\r\n');
 });
 await t.test('a verified edit remains incomplete if reviewer usage is missing',async t=>{
  const p=await fixture(t);
  budget(p,100);
  const host=adapter([finding,edit(),edit(),review()],{unobservedRole:'reviewer'});
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.checks.at(-1).result,'PASS');
  assert.equal(row.reason,'ORCHESTRATION_TOKEN_BUDGET_EXHAUSTED_OR_UNOBSERVED');
  assert.equal(row.usage.observedTokens,30);
  assert.equal(row.usage.totalTokens,null);
  assert.notEqual(row.review,'ACCEPTED');
 });
 await t.test('observed final usage may equal the configured limit',async t=>{
  const p=await fixture(t,{simple:true});
  budget(p,10);
  const host=adapter([typo]);
  const row=await develop(p.project,'Fix the typo in the discount label.',{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.usage.totalTokens,10);
 });
});
