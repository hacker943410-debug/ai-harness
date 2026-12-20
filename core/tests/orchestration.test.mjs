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

function adapter(responses,{onTurn,duplicate=false}={}){
 const calls=[];
 let opens=0;
 return {calls,discover:async()=>info,open:async pick=>({id:'thread-'+(++opens),acceptedModel:pick.model}),
  async turn(thread,_prompt,_schema,_picked,receipt){
   const index=calls.length;
   calls.push(receipt.role);
   const value=responses[index];
   onTurn?.(receipt.role,index);
   if(value instanceof Error)throw value;
   Object.assign(receipt,{started:true,completion:'completed',turnId:'turn-'+(duplicate?0:index),
    resultItemId:'item-'+(duplicate?0:index),usage:{totalTokens:10}});
   return value;
  },close(){}};
}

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
 assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
 assert.equal(JSON.parse(fs.readFileSync(orchestrationReceipt(p.project,id),'utf8')).result,row.result);
 assert.equal((await run()).result,'REQUEST_ALREADY_RECORDED');
 assert.equal(host.calls.length,4);
 await assert.rejects(develop(p.project,request+' Another request.',{requestId:id}),/REQUEST_ID_CONFLICT/);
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
 await t.test('resubmit a malformed witness without changing the reviewer or the check',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit(),review('accept','not an exact excerpt'),review()]);
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
  assert.equal(row.reviewEvidenceRetries,1);
  assert.equal(row.repairs,0);
  assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
  assert.equal(row.calls.at(-1).threadId,row.calls.at(-2).threadId);
  assert.equal(row.workerCount,3);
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
  const host=adapter([finding,edit(),edit(),review()],{onTurn(role){if(role==='reviewer')p.put('src/order.mjs',order+'// user edit');}});
  const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONCURRENT_EDIT');
  assert.equal(p.read('src/order.mjs'),order+'// user edit');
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
 assert.equal(usage('new','next',total(18)).totalTokens,6);
 assert.equal(summarizeUsage([{usage:{totalTokens:140}},{usage:null}]).totalTokens,null);
 const p=await fixture(t);
 const handoff=p.cli(['orchestration','handoff']);
 assert.equal(JSON.parse(handoff.stdout).verified,false);
 let created=false;
 await assert.rejects(develop(p.project,request+' Do not use network.',{createHost:()=>{created=true;}}),/LOCAL_HANDOFF/);
 assert.equal(created,false);
 const settings=JSON.parse(p.read('.ai/harness-orchestration.json'));
 p.put('.ai/harness-orchestration.json',{...settings,budget:{calls:3}});
 const host=adapter([finding]);
 const row=await develop(p.project,request,{createHost:()=>host,checkStructure:()=>true});
 assert.equal(row.reason,'ORCHESTRATION_CALL_BUDGET_EXHAUSTED');
 assert.equal(p.read('src/order.mjs'),order);
 assert.deepEqual(host.calls,['investigator']);
});
