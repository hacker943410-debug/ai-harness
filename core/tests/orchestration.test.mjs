import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {chooseRoleModel,openOrchestrationRole} from '../lib/orchestration-models.mjs';
import {newTurnUsage,summarizeUsage} from '../lib/orchestration-usage.mjs';
import {runVerification} from '../lib/verification-process.mjs';
import {proposalPrompt} from '../lib/orchestration-context.mjs';
import {hash} from '../lib/io.mjs';
import {linuxProcessGroupState,visibleLinuxProc} from '../lib/linux-process-group.mjs';
import {routeTask} from '../lib/harness-engine.mjs';
import {processState,shutdownTrials} from './offline/shutdown-observation.mjs';
import {orchestrationReceipt,registerOfflineMock,runOfflineDevelopment} from './offline-development.mjs';
import {requestEditAuthority} from '../lib/edit-authority.mjs';
import './offline/mock-entry-guard.mjs';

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
 const enabled=cli(['orchestration','enable','terminal']);
 assert.equal(enabled.status,0,enabled.stderr);
 const settings=JSON.parse(enabled.stdout);
 assert.equal(settings.provider,null);
 const manifest=JSON.stringify({schema:1,hosts:[]});
 const provider='rereview-mock';
 put('.ai/harness-worker-hosts.json',manifest);
 put('.ai/harness-orchestration.json',{schema:settings.schema,enabled:true,client:settings.client,
  projectSha256:settings.projectSha256,budget:settings.budget,provider,host:{id:provider,sha256:hash(manifest)}});
 return {project,cli,read,put,guidance};
}

const catalogModel=(id,tier,efforts)=>({id,tier,supportedReasoningEfforts:efforts.map(reasoningEffort=>({reasoningEffort}))});
const models=[catalogModel('main','frontier',['high']),{...catalogModel('worker','economy',['low','medium']),isDefault:true}];
const info={models,config:{model:'main',model_reasoning_effort:'high'},catalogStatus:'AVAILABLE'};
const edit=(before='0.95',after='0.90')=>({decision:'review',impact:'runtime_behavior',reason:'Correct the order rate.',
 edits:[{file:'src/order.mjs',before,after}]});
const finding={cause:'The order rate differs.',uncertainty:'none',findings:[{file:'src/order.mjs',excerpt:'0.95'}]};
const review=(verdict='accept',evidence='0.90')=>({verdict,reason:'Compare the rate to the criterion.',witnesses:[{file:'src/order.mjs',evidence}]});

test('short scoped replacement gives the Builder the registered authority, checks, and differing file states',async t=>{
 const request='영수증 포인트 계산 계수를 1.15에서 1.20으로 바꿔 주세요.';
 for(const mode of ['accepted','declined','condition','no-edit','already','timeout','unknown'])await t.test(mode,async t=>{
  const p=await fixture(t);
  const preview='src/cart.mjs',receipt='src/order.mjs',checkFile='tests/discount.mjs';
  const previewSource='export const previewPoints = value => Math.round(value * 1.20);\n';
  const receiptSource='export const receiptPoints = value => Math.round(value * '+(mode==='already'?'1.20':'1.15')+');\n';
  p.put(preview,previewSource);
  p.put(receipt,receiptSource);
  p.put(checkFile,"import assert from 'node:assert/strict'; import {receiptPoints} from '../src/order.mjs'; assert.equal(receiptPoints(100),120);");
  const hold=reason=>({decision:'stop',impact:'unknown',reason,edits:[]});
  const response=edit('1.15','1.20');
  const goal=mode==='condition'?'Change the receipt factor from 1.15 to 1.20 only if the owner approved the separate ticket.':
   mode==='no-edit'?'Explain the receipt points calculation. Do not edit the files.':request;
  const expected={declined:'DECLINED',already:'ALREADY_SATISFIED',timeout:'NO_CONFIRMED_RESPONSE',unknown:'UNCLASSIFIED_DECLINE'};
  if(mode==='condition'||mode==='no-edit'){
   const stopped=adapter([]);
   if(mode==='condition'){
    const row=await runMockDevelopment(p.project,goal,stopped);
    assert.equal(row.result,'NO_MANAGED_CHANGE');
    assert.equal(row.stop.code,'REQUEST_CONDITION_UNCONFIRMED');
   }else await assert.rejects(runMockDevelopment(p.project,goal,stopped),/ORCHESTRATION_REQUEST_REQUIRES_LOCAL_HANDOFF/);
   assert.deepEqual(stopped.calls,[]);
   assert.equal(p.read(receipt),receiptSource);
   return;
  }
  const host=adapter(mode==='already'?[hold('ALREADY_SATISFIED')]:[response,
   (_role,prompt)=>{
    const packet=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
    assert.equal(packet.request,goal);
    assert.deepEqual(packet.authority.editable,[preview,receipt]);
    assert.equal(packet.authority.check,checkFile);
    assert.equal(packet.authority.review,'required');
    assert.deepEqual(packet.editable,[receipt]);
    assert.equal(packet.files[preview],previewSource);
    assert.equal(packet.files[receipt],receiptSource);
    assert.equal(packet.files[checkFile],p.read(checkFile));
    if(mode==='accepted')return response;
    if(mode==='timeout')return new Error('CODEX_TURN_TIMEOUT');
    if(mode==='unknown')return hold('Untrusted explanation with C:\\private\\path');
    return hold(expected[mode]);
   },response,review('accept','1.20')]);
  const row=await runMockDevelopment(p.project,goal,host);
  assert.equal(p.read(preview),previewSource);
  if(mode==='accepted'){
   assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
   assert.deepEqual(host.calls,['primary','developer','primary','reviewer']);
   assert.equal(row.review,'ACCEPTED');
   return;
  }
  assert.equal(p.read(receipt),receiptSource);
  assert.equal(row.result,'INCOMPLETE');
  assert.equal(row.stop.code,expected[mode],JSON.stringify(row));
  assert.equal(row.stop.role,mode==='already'?'primary':'developer');
  assert.equal(row.workerCount,['already','timeout'].includes(mode)?0:1);
  assert.equal(row.edits.length,0);
  assert.equal(row.checks.length,0);
  assert.doesNotMatch(JSON.stringify(row),/Untrusted explanation|private/);
 });
});

test('program conditions reach verification while edit approval is held at intake',async t=>{
 const file='src/order.mjs';
 const current='Math.round(cents * 0.95)';
 const replacement='cents > 0 ? Math.round(cents * 0.95) : 0';
 const conditions=[
  ['unless','Unless the input is positive, return zero from the order function.',false],
  ['only if','Only if the input is positive, keep the calculated order value. Otherwise return zero.',false],
  ['provided that','Provided that the input is positive, use the existing result. Otherwise return zero.',false],
  ['Korean program condition','입력이 양수일 때만 기존 계산 결과를 반환하고, 아니면 0을 반환해 주세요.',false],
  ['inline program owner','Return zero from the order function only if the owner total is nonpositive.',false],
  ['approval after edit request','Change the order function only if the owner approved the separate ticket.',true],
  ['approval before edit request','Unless the proposed edit has been approved, leave the order function unchanged.',true],
  ['permission before edit request','Provided that the user grants permission to edit, update the order function.',true],
  ['caller approval','Only if I approve, change the order function.',true],
  ['Korean approval','승인을 확인한 경우에만 주문 계산식을 수정해 주세요.',true],
 ];
 for(const [label,goal,requiresApproval] of conditions)await t.test(label,async t=>{
  const p=await fixture(t);
  p.put('tests/discount.mjs',`import assert from 'node:assert/strict';
import {order} from '../src/order.mjs';
assert.equal(order(100),95);
assert.equal(order(-100),0);
`);
  const proposal=edit(current,replacement);
  const host=adapter(requiresApproval?[]:[proposal,proposal,proposal,review('accept',replacement)]);
  const result=await runMockDevelopment(p.project,goal,host);
  if(requiresApproval){
   assert.equal(result.result,'NO_MANAGED_CHANGE');
   assert.equal(result.stop.code,'REQUEST_CONDITION_UNCONFIRMED');
   assert.deepEqual(host.calls,[]);
   assert.equal(p.read(file),order);
   return;
  }
  assert.equal(result.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(result));
  assert.deepEqual(host.calls,['primary','developer','primary','reviewer']);
  assert.deepEqual(result.checks.map(check=>check.result),['FAIL','PASS']);
  assert.equal(result.review,'ACCEPTED');
  assert.equal(p.read(file),order.replace(current,replacement));
 });
});

test('request authority scopes named exclusions and separates display literals from directives',()=>{
 const a='src/order.mjs', b='src/cart.mjs', files=[a,b];
 for(const request of [
  `Update ${a}; do not edit ${b}.`,
  `${b}는 건드리지 말고, ${a}를 변경해 주세요.`,
  `Only edit ${a}.`,
 ])assert.deepEqual(requestEditAuthority(request,files),{code:null,editable:[a]});
 assert.equal(requestEditAuthority(`Update ${a}; do not edit the files.`,files).code,'EDIT_PROHIBITED');
 assert.equal(requestEditAuthority('Explain the receipt formula. No file edits.',files).code,'EDIT_PROHIBITED');
 assert.deepEqual(requestEditAuthority('Change the factor and keep all existing tests unchanged.',files),{code:null,editable:files});
 assert.deepEqual(requestEditAuthority('Fix the order calculation and keep all file names unchanged.',files),{code:null,editable:files});
 assert.equal(requestEditAuthority('Explain the formula and keep all project files unchanged.',files).code,'EDIT_PROHIBITED');
 assert.equal(requestEditAuthority('Display “Do not edit” in the error message.',files).code,null);
 assert.equal(requestEditAuthority('경고에 “파일은 수정하지 마세요”라는 문구를 표시해 주세요.',files).code,null);
 assert.equal(requestEditAuthority('Only if the owner approves the invoice, display the order summary.',files).code,null);
});

function adapter(responses,{onTurn,duplicate=false,unobservedRole,retainsTurnContext=false,providerModels=[],
 independentSessions=true,tokensPerCall=10}={}){
 const calls=[];
 let opens=0;
 return {calls,retainsTurnContext,discover:async()=>({...info,capabilities:{independentSessions}}),open:async pick=>({id:'thread-'+(++opens),acceptedModel:pick.model}),
  async turn(thread,prompt,schema,_picked,receipt){
   const index=calls.length;
   calls.push(receipt.role);
   const item=responses[index];
   const value=typeof item==='function'?item(receipt.role,prompt):item;
   onTurn?.(receipt.role,index,prompt);
   if(value instanceof Error)throw value;
   Object.assign(receipt,{started:true,completion:'completed',turnId:'turn-'+(duplicate?0:index),
    resultItemId:'item-'+(duplicate?0:index),usage:receipt.role===unobservedRole?null:{totalTokens:tokensPerCall}});
   if(providerModels[index])receipt.providerEffectiveModel=providerModels[index];
   if(schema?.properties?.proposalSha256&&value?.edits&&!value.action){
    const packet=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
    const accept=JSON.stringify(value.edits)===JSON.stringify(packet.candidate.edits);
    return {action:accept?'accept':'revise',proposalSha256:packet.proposalSha256,impact:value.impact,
     reason:value.reason,edits:accept?[]:value.edits};
   }
   return value;
  },close(){}};
}

function runMockDevelopment(project,goal,host,options={}){
 const mock=registerOfflineMock(host);
 return runOfflineDevelopment(project,goal,{...options,primary:mock,worker:mock});
}

test('registered investigation survives a narrower edit request',async t=>{
 const goal='Trace the cause of the incorrect label and update note.txt using the finding.';
 for(const scenario of ['align','conflict','outside-scope','invalid-evidence'])await t.test(scenario,async t=>{
  const p=await fixture(t);
  const file='note.txt', context='side.txt', checkFile='tests/discount.mjs';
  const note='Amber\nKeep this line.\n', source='Canonical label: Indigo.\nAmber\n';
  const check="import fs from 'node:fs'; import assert from 'node:assert/strict';\n"+
   "const read=file=>fs.readFileSync(file,'utf8');\n"+
   "assert.equal(read('note.txt').split('\\n')[0], /^Canonical label: (\\w+)\\./.exec(read('side.txt'))[1]);\n";
  p.put(file,note);
  p.put(context,source);
  p.put(checkFile,check);
  const config='.ai/harness-develop.json';
  p.put(config,{...JSON.parse(p.read(config)),editable:[file,context],investigationGroups:[[context]],
   acceptance:'The label matches the registered source of truth.'});
  const found={cause:'The note disagrees with the canonical label.',uncertainty:'',
   findings:[{file:context,excerpt:scenario==='invalid-evidence'?'Missing excerpt':'Canonical label: Indigo.'}]};
  const candidate={decision:'direct',impact:'presentation_only',reason:'Use the canonical label.',
   edits:[{file,before:'Amber',after:'Indigo'}]};
  const host=adapter([
   found,
   candidate,
   (_role,prompt)=>{
    const {proposalSha256}=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
    const edits=scenario==='conflict'?[{file,before:'Amber',after:'Gold'}]:
     scenario==='outside-scope'?[{file:context,before:'Amber',after:'Indigo'}]:[];
    return {action:edits.length?'revise':'accept',proposalSha256,impact:'presentation_only',reason:'Integrate the finding.',edits};
   },
   scenario==='conflict'?{decision:'stop',impact:'unknown',reason:'DECLINED',edits:[]}:
    {verdict:'accept',reason:'Checked the note and result.',witnesses:[{file,evidence:'Indigo'}]},
  ]);
  const packets=[];
  const turn=host.turn;
  host.turn=(thread,prompt,schema,picked,receipt)=>{
   packets.push(JSON.parse(prompt.slice(prompt.indexOf('\n{')+1)));
   return turn(thread,prompt,schema,picked,receipt);
  };
  const row=await runMockDevelopment(p.project,goal,host);
  assert.deepEqual(packets[0].files,{[context]:source});
  assert.deepEqual(packets[0].authority.editable,[file]);
  assert.deepEqual(packets[0].authority.context,[context]);
  assert.equal(p.read(context),source);
  assert.equal(p.read(checkFile),check);
  if(scenario==='invalid-evidence'){
   assert.deepEqual(host.calls,['investigator']);
   assert.equal(row.reason,'ORCHESTRATION_INVESTIGATION_EVIDENCE_INVALID');
  }else{
   assert.deepEqual(host.calls.slice(0,3),['investigator','developer','primary']);
   assert.deepEqual(packets[1].editable,[file]);
   assert.deepEqual(packets[2].editable,[file]);
   assert.deepEqual(packets[2].investigation,[found]);
  }
  if(scenario==='align'){
   assert.deepEqual(host.calls,['investigator','developer','primary','reviewer']);
   assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',row.reason);
   assert.equal(row.review,'ACCEPTED');
   assert.deepEqual(row.checks.map(x=>x.result),['FAIL','PASS']);
   assert.deepEqual(row.edits.map(x=>x.file),[file]);
   assert.equal(p.read(file),note.replace('Amber','Indigo'));
  }else{
   assert.equal(row.result,'INCOMPLETE');
   if(scenario==='conflict'){
    assert.deepEqual(host.calls,['investigator','developer','primary','primary_repair']);
    assert.deepEqual(row.checks.map(x=>x.result),['FAIL','FAIL']);
   }else{
    assert.deepEqual(row.edits,[]);
    assert.deepEqual(row.checks,[]);
    assert.equal(p.read(file),note);
   }
  }
  assert.equal(row.timeline.filter(event=>event.stage==='COMPLETED').length,scenario==='align'?1:0);
 });
});

test('P1 rework preserves the original scope and reassesses review before a second write',async t=>{
 const file='src/order.mjs';
 const start="export const label = 'Dicount';\nexport const price = amount => amount * 0.95;\n";
 const initial=edit('Dicount','Discount');
 Object.assign(initial,{impact:'presentation_only',decision:'direct'});
 const limited="Fix only the typo in the discount label. Keep the formula unchanged.";
 const allowed="Fix the typo in the label and correct the unit price calculation if verification requires it.";
 const cases=[
  {name:'english-constraint',goal:limited,reason:'MANAGED_DEVELOPMENT_REQUEST_SCOPE_CONFLICT'},
  {name:'korean-constraint',goal:'할인 표시의 오타만 수정해 줘. 계산식은 그대로 유지해 줘.',reason:'MANAGED_DEVELOPMENT_REQUEST_SCOPE_CONFLICT'},
  {name:'allowed-auto',reason:'MANAGED_DEVELOPMENT_REPAIR_REQUIRES_REVIEW_HANDOFF'},
  {name:'calls',budget:{calls:2},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'sessions',budget:{sessionStarts:1},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'tokens',budget:{tokens:80},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'single',independentSessions:false,reason:'ORCHESTRATION_HOST_INDEPENDENT_REVIEW_REQUIRED'},
  {name:'unknown',impact:'unknown',decision:'direct',word:true,reason:'MANAGED_DEVELOPMENT_REPAIR_REQUIRES_REVIEW_HANDOFF'},
  {name:'mislabelled-runtime',impact:'presentation_only',decision:'direct',reason:'MANAGED_DEVELOPMENT_REPAIR_REQUIRES_REVIEW_HANDOFF'},
  {name:'explicit-review',impact:'presentation_only',decision:'review',word:true,reason:'MANAGED_DEVELOPMENT_REPAIR_REQUIRES_REVIEW_HANDOFF'},
  {name:'ordinary-typo',impact:'presentation_only',decision:'direct',word:true},
  {name:'required',policy:'required'},
  {name:'required-low',policy:'required',budget:{calls:2},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'concurrent',concurrent:true,reason:'MANAGED_DEVELOPMENT_CONCURRENT_EDIT'},
 ];
 for(const c of cases)await t.test(c.name,async t=>{
  const p=await fixture(t);
  const config='.ai/harness-develop.json', settings='.ai/harness-orchestration.json';
  const goal=c.goal??(c.word?'Fix the typo in the discount label.':allowed);
  const sourceCheck="import assert from 'node:assert/strict'; import {label,price} from '../src/order.mjs'; "+
   (c.word?"assert.equal(label,'Order Discount'); assert.equal(price(100),95);":"assert.equal(label,'Discount'); assert.equal(price(100),90);");
  p.put(file,start);
  p.put('tests/discount.mjs',sourceCheck);
  p.put(config,{...JSON.parse(p.read(config)),editable:[file],review:c.policy??'auto',acceptance:'Use the fixed label and satisfy the registered check.'});
  const {host:mockHost,...configured}=JSON.parse(p.read(settings));
  p.put(settings,{...configured,provider:'codex',budget:c.budget??{}});
  const repair={...(c.word?edit('Discount','Order Discount'):edit()),...(c.impact?{impact:c.impact,decision:c.decision}:{})};
  const userSuffix='// concurrent user edit\n';
  const host=adapter([initial,repair,review()],{tokensPerCall:40,independentSessions:c.independentSessions,
   onTurn(role){if(c.concurrent&&role==='primary_repair')p.put(file,p.read(file)+userSuffix);}});
  const requestId=randomUUID();
  const run=()=>runMockDevelopment(p.project,goal,host,{requestId});
  const row=await run();
  const final=p.read(file);
  const archived=JSON.parse(fs.readFileSync(orchestrationReceipt(p.project,requestId),'utf8'));
  const replay=await run();
  const evidence={reworkCase:'function-'+c.name,result:row.result,reason:row.reason??null,review:row.review,
   decision:row.decision,impact:row.impact,finalObservedImpact:row.finalObservedImpact,
   roles:row.calls.map(r=>r.role),checks:row.checks.map(r=>r.result),
   before:hash(start),after:hash(final),replayVerified:replay.replayVerified,checkSha256:hash(sourceCheck),
   edits:row.edits,proposals:row.proposals,pendingChanges:row.pendingChanges,usage:row.usage};
  t.diagnostic(JSON.stringify(evidence));
  assert.equal(archived.result,row.result);
  assert.equal(archived.review,row.review);
  assert.equal(archived.impact,row.impact);
  assert.deepEqual(archived.proposals,row.proposals);
  assert.deepEqual(archived.pendingChanges,row.pendingChanges);
  assert.equal(replay.replayVerified,!c.reason);
  assert.equal(p.read('tests/discount.mjs'),sourceCheck);
  if(c.reason){
   assert.equal(row.reason,c.reason);
   assert.equal(row.result,'INCOMPLETE');
   assert.equal(final,start.replace('Dicount','Discount')+(c.concurrent?userSuffix:''));
   assert.equal(row.edits.length,1);
   assert.equal(row.checks.at(-1).result,'FAIL');
   assert.equal(row.checks.filter(r=>r.phase==='retry').length,0);
   assert.equal(row.review,'PENDING');
   assert.equal(row.impact,'presentation_only');
   assert.equal(row.finalObservedImpact,'presentation_only');
   assert.equal(row.pendingChanges.files[0].state,c.concurrent?'CHANGED':'PRESENT');
   assert.equal(row.pendingChanges.conflict,Boolean(c.concurrent));
   assert.equal(row.edits[0].sha256,hash(start.replace('Dicount','Discount')));
   if(c.name!=='required-low')assert.equal(row.proposals.repair.status,'HELD');
  }else{
   assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',row.reason);
   assert.equal(row.review,c.word?'NOT_REQUIRED':'ACCEPTED');
   assert.deepEqual(row.calls.map(r=>r.role),['primary','primary_repair',...(c.word?[]:['reviewer'])]);
   assert.equal(row.checks.at(-1).result,'PASS');
   assert.equal(final,c.word?start.replace('Dicount','Order Discount'):start.replace('Dicount','Discount').replace('0.95','0.90'));
   assert.equal(row.proposals.repair.status,'APPLIED');
   assert.equal(row.impact,c.word?'presentation_only':'runtime_behavior');
   assert.equal(row.finalObservedImpact,c.word?'presentation_only':'unknown');
  }
 });
 await t.test('a first proposal cannot change a protected formula under a presentation label',async t=>{
  const p=await fixture(t);
  const goal='Fix only the typo in the discount label. Keep the calculation unchanged.';
  p.put(file,start);
  const wrong={...edit(),decision:'direct',impact:'presentation_only'};
  const row=await runMockDevelopment(p.project,goal,adapter([wrong]));
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_REQUEST_SCOPE_CONFLICT');
  assert.equal(row.proposals.initial.status,'HELD');
  assert.equal(row.edits.length,0);
  assert.equal(row.checks.length,0);
  assert.equal(p.read(file),start);
 });
});

function externalEvents(){
 return process.env.JH_OFFLINE_AUDIT?
  fs.readFileSync(process.env.JH_OFFLINE_AUDIT,'utf8').split('\n').filter(line=>
   /^(?:PROVIDER_EXEC|EXTERNAL_SOCKET|NETWORK_MODULE|NETWORK|NETWORK_OR_NATIVE):/.test(line)):null;
}

test('Offline mock entry blocks bypass and missing workers with an approved provider configured',async t=>{
 const p=await fixture(t);
 const file='src/order.mjs',settingsPath='.ai/harness-orchestration.json';
 const {host:_mock,...settings}=JSON.parse(p.read(settingsPath));
 p.put(settingsPath,{...settings,provider:'codex'});
 const config='.ai/harness-develop.json';
 p.put(config,{...JSON.parse(p.read(config)),investigationGroups:[[file]]});
 const before=hash(p.read(file));
 const beforeEvents=externalEvents();
 const primary=registerOfflineMock(adapter([edit()]));
 const raw=new URL('../lib/managed-development.mjs',import.meta.url);
 let rejectedImports=0;
 await assert.rejects(import(raw),error=>{
  if(error.code==='OFFLINE_MOCK_ENTRY_REQUIRED')rejectedImports++;
  return error.code==='OFFLINE_MOCK_ENTRY_REQUIRED';
 });
 assert.throws(()=>createRequire(import.meta.url)('../lib/managed-development.mjs'),error=>{
  if(error.code==='OFFLINE_MOCK_ENTRY_REQUIRED')rejectedImports++;
  return error.code==='OFFLINE_MOCK_ENTRY_REQUIRED';
 });
 let dispatches=0;
 const absentId=randomUUID();
 const options={requestId:absentId,primary,onDispatch(){dispatches++;}};
 assert.throws(()=>runOfflineDevelopment(p.project,request,options),/REREVIEW_OFFLINE_WORKER_REQUIRED/);
 assert.equal(rejectedImports,2);
 assert.equal(dispatches,0);
 assert.equal(primary.calls.length,0);
 assert.equal(fs.existsSync(orchestrationReceipt(p.project,absentId)),false);
 const afterMissing=hash(p.read(file));
 const missingDispatched=dispatches;
 assert.equal(afterMissing,before);
 assert.deepEqual(externalEvents(),beforeEvents);
 const valid=registerOfflineMock(adapter([finding,edit(),edit(),review()]));
 const row=await runOfflineDevelopment(p.project,request,{
  primary:valid,worker:valid,requestId:randomUUID(),onDispatch(){dispatches++;},
 });
 assert.equal(dispatches,1);
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',row.reason);
 assert.deepEqual(valid.calls,['investigator','developer','primary','reviewer']);
 assert.equal(row.review,'ACCEPTED');
 assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
 const afterEvents=externalEvents();
 assert.deepEqual(afterEvents,beforeEvents);
 t.diagnostic(JSON.stringify({mockEntry:true,rejectedImports,missingDispatched,normalDispatches:dispatches,
  missingTurns:primary.calls.length,newBoundaryEvents:beforeEvents?afterEvents.length-beforeEvents.length:null,
  before,afterMissing,after:hash(p.read(file)),calls:valid.calls,review:row.review}));
});

test('Third review refuses incomplete mock pairs before dispatch for zero, one and three investigation groups',async t=>{
 for(const groups of [0,1,3])await t.test(String(groups),async t=>{
  const p=await fixture(t);
  const file='src/order.mjs', config='.ai/harness-develop.json', settings='.ai/harness-orchestration.json';
  p.put('notes/rule.txt','Both paths use the same rate.');
  p.put(config,{...JSON.parse(p.read(config)),context:['notes/rule.txt'],
   investigationGroups:[['src/order.mjs'],['src/cart.mjs'],['notes/rule.txt']].slice(0,groups)});
  const options=JSON.parse(p.read(settings));
  p.put(settings,{...options,budget:{...options.budget,concurrency:2}});
  const initial=hash(p.read(file));
  let reviewCount=0, dispatches=0;
  const answer=(role,prompt)=>{
   if(role==='investigator'){
    const files=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1)).files;
    return {...finding,findings:[{file:Object.keys(files)[0],excerpt:Object.values(files)[0].trim()}]};
   }
   if(role==='reviewer')return review(reviewCount++?'accept':'reject',reviewCount===1?'0.90':'0.9)');
   return role==='primary_repair'?edit('0.90','0.9'):edit();
  };
  const host=registerOfflineMock(adapter(Array(8).fill(answer)));
  const run=(pair,requestId=randomUUID())=>runOfflineDevelopment(p.project,request,{...pair,requestId,onDispatch(){dispatches++;}});
  const beforeEvents=externalEvents();
  for(const [pair,expected] of [[{},'PRIMARY'],[{primary:host},'WORKER'],[{worker:host},'PRIMARY'],
   [{primary:{...host},worker:host},'PRIMARY'],[{primary:host,worker:{...host}},'WORKER']]){
   const absentId=randomUUID();
   assert.throws(()=>run(pair,absentId),new RegExp(`REREVIEW_OFFLINE_${expected}_REQUIRED`));
   assert.equal(fs.existsSync(orchestrationReceipt(p.project,absentId)),false);
  }
  assert.equal(dispatches,0);
  assert.equal(host.calls.length,0);
  assert.equal(hash(p.read(file)),initial);
  const afterEvents=externalEvents();
  assert.deepEqual(afterEvents,beforeEvents);
  t.diagnostic(JSON.stringify({groups,invalidPairs:5,dispatches,mockTurns:host.calls.length,initial,afterInvalid:hash(p.read(file)),
   newBoundaryEvents:beforeEvents?afterEvents.length-beforeEvents.length:null}));
  const row=await run({primary:host,worker:host});
  const investigations=row.calls.filter(call=>call.role==='investigator');
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',row.reason);
  assert.deepEqual(host.calls,[...Array(groups||1).fill('investigator'),'developer','primary','reviewer','primary_repair','reviewer']);
  assert.equal(row.repairs,1);
  assert.equal(row.review,'ACCEPTED');
  assert.equal(new Set(investigations.map(call=>call.threadId)).size,groups||1);
  assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS','PASS']);
  assert.equal(row.orchestration.peakConcurrentWorkers,groups?Math.min(groups,2):0);
  t.diagnostic(JSON.stringify({groups,valid:true,roles:host.calls,independentInvestigations:investigations.length,
   peakConcurrentWorkers:row.orchestration.peakConcurrentWorkers,review:row.review,checks:row.checks.map(row=>row.result),
   initial,final:hash(p.read(file)),result:row.result}));
 });
});

test('ReReview A projects the UTF-8 source sets before either edit',async t=>{
 const file='src/order.mjs', other='src/cart.mjs', checkFile='tests/discount.mjs';
 const change=extra=>({decision:'review',impact:'runtime_behavior',reason:'Correct the price.',
  edits:[{file,before:'0.95',after:'0.90'+extra}]});
 for(const [name,total,allowed,hangul] of [['A',24618,false,true],['B',24648,false,true],
  ['24575',24575,true,true],['24576',24576,true,false],['24577',24577,false,false]])await t.test(name,async t=>{
  const p=await fixture(t);
  const registered=[file,other,checkFile];
  if(hangul){
   const prefix='export const order = amount => amount * 0.95;\n';
   p.put(other,'export const cart = amount => amount * 0.90;\n');
   p.put(checkFile,"import assert from 'node:assert/strict';\nimport {order} from '../src/order.mjs';\nassert.equal(order(100),90);\n".padEnd(175));
   p.put(file,prefix+'//'+ '가'.repeat(8020)+' '.repeat(24108-Buffer.byteLength(prefix)-2-24060));
  }else{
   const context='notes/size.txt';
   registered.push(context);
   p.put(other,cart.padEnd(11000));
   p.put(file,p.read(file).padEnd(7000));
   p.put(context,'x'.repeat(24570-18000-Buffer.byteLength(p.read(checkFile))));
  }
  const configured=JSON.parse(p.read('.ai/harness-develop.json'));
  p.put('.ai/harness-develop.json',{...configured,context:registered.slice(3),investigationGroups:[[file],[other]]});
  const initial=Object.fromEntries(registered.map(name=>[name,hash(p.read(name))]));
  const beforeBytes=registered.reduce((sum,name)=>sum+Buffer.byteLength(p.read(name)),0);
  const added=total-beforeBytes;
  // A and B use the report's 95 and 105 Hangul characters respectively.
  const extra=hangul?' /*'+'나'.repeat(Math.floor((added-5)/3))+'*/'+' '.repeat((added-5)%3):' '.repeat(added);
  assert.equal(beforeBytes+Buffer.byteLength(extra),total);
  const cartFinding={...finding,findings:[{file:other,excerpt:'0.90'}]};
  const first=change(name==='24576'?extra.slice(1):extra);
  const approval=review();
  if(name==='24576'){
   first.edits.push({file:other,before:'0.90',after:'0.90 '});
   approval.witnesses.push({file:other,evidence:'0.90 )'});
  }
  const host=adapter([finding,cartFinding,first,first,approval]);
  const run=host=>runMockDevelopment(p.project,request,host);
  const row=await run(host);
  t.diagnostic(JSON.stringify({calls:host.calls,checks:row.checks.map(x=>x.result),review:row.review,result:row.result,
   reason:row.reason,beforeBytes,total,initial,after:hash(p.read(file)),contextLimit:row.contextLimit}));
  if(allowed){
   assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
   const nextEdit=edit('0.90','0.9');
   const removedWitness='0.90'+(name==='24576'?extra.slice(1):extra);
   const next=adapter([{...finding,findings:[{file,excerpt:'0.90'}]},cartFinding,nextEdit,nextEdit,review('accept',removedWitness)]);
   const subsequent=await run(next);
   assert.notEqual(subsequent.requestId,row.requestId);
   assert.equal(subsequent.result,'COMPLETE_LOCAL_VERIFIED');
   assert.equal(next.calls.length,5);
   return;
  }
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONTEXT_LIMIT');
  assert.equal(hash(p.read(file)),initial[file]);
  assert.equal(row.edits.length,0);
  assert.deepEqual(row.contextLimit.originalSha256,initial);
  assert.equal(row.contextLimit.packets.registered.requiredBytes,total);
  assert.equal(row.contextLimit.packets.review.requiredBytes,total-registered.filter(name=>name!==file&&name!==checkFile).reduce((sum,name)=>sum+Buffer.byteLength(p.read(name)),0));
  assert.equal(row.contextLimit.packets.repair.requiredBytes,total);
 });
});

test('ReReview A preserves the first rejection when projected repair exceeds a packet or file limit',async t=>{
 for(const mode of ['registered bytes','ASCII file text'])await t.test(mode,async t=>{
  const p=await fixture(t);
  const file='src/order.mjs';
  if(mode==='registered bytes'){
   const cfg='.ai/harness-develop.json';
   const notes='notes/size.txt';
   p.put(cfg,{...JSON.parse(p.read(cfg)),context:[notes]});
   p.put(file,order.padEnd(10000));
   p.put('src/cart.mjs',cart.padEnd(10000));
   p.put(notes,'x'.repeat(24570-20000-Buffer.byteLength(p.read('tests/discount.mjs'))));
  }else p.put(file,order.padEnd(12000));
  const initial=p.read(file);
  const first=edit(), second=edit('0.90','0.9'+' '.repeat(12));
  const host=adapter([finding,first,first,review('reject'),second,review('accept','0.9)')]);
  const row=await runMockDevelopment(p.project,request,host);
  const after=hash(p.read(file));
  t.diagnostic(JSON.stringify({mode,calls:host.calls,checks:row.checks.map(x=>x.result),review:row.review,result:row.result,
   reason:row.reason,initial:hash(initial),after,contextLimit:row.contextLimit}));
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONTEXT_LIMIT');
  assert.equal(row.review,'REJECTED');
  assert.equal(row.edits.length,1);
  assert.equal(row.checks.length,2);
  assert.equal(after,hash(initial.replace('0.95','0.90')));
  assert.equal(row.contextLimit.originalSha256[file],after);
  assert.equal(row.contextLimit.attempt,2);
 });
});

test('ReReview B/C rework budgets and the recorded review requirement',async t=>{
 for(const spec of [{tokens:29},{tokens:30},{tokens:50},{tokens:51},{tokens:60,sessionStarts:4},{calls:3},{calls:4},{sessionStarts:3},{tokens:60,unknown:true},{tokens:60,concurrent:true}])await t.test(JSON.stringify(spec),async t=>{
  const p=await fixture(t);
  const config='.ai/harness-orchestration.json';
  p.put(config,{...JSON.parse(p.read(config)),budget:{calls:spec.calls??12,tokens:spec.tokens??null,sessionStarts:spec.sessionStarts??10}});
  const host=adapter([finding,edit(),edit(),review(spec.calls===4?'accept':'reject'),edit('0.90','0.9'),review('accept','0.9)')],{
   unobservedRole:spec.unknown?'primary_repair':undefined,
   onTurn(role){if(spec.concurrent&&role==='primary_repair')p.put('src/order.mjs',order.replace('0.95','0.90')+'// user edit');},
  });
  const row=await runMockDevelopment(p.project,request,host);
  const disk=JSON.parse(fs.readFileSync(orchestrationReceipt(p.project,row.requestId),'utf8'));
  t.diagnostic(JSON.stringify({calls:host.calls,checks:row.checks.map(x=>x.result),review:disk.review,result:row.result,
   reason:row.reason,after:hash(p.read('src/order.mjs')),usage:row.usage,budget:row.orchestration?.budgetStatus}));
  if((spec.tokens??60)<=30||spec.calls===3||spec.sessionStarts===3){
   assert.equal(p.read('src/order.mjs'),order); assert.equal(row.checks.length,0);
   assert.equal(disk.decision,'REVIEW'); assert.ok(disk.decisionSource); assert.equal(disk.review,'PENDING');
  }else if(spec.tokens===50||spec.unknown||spec.concurrent){
   assert.equal(row.edits.length,1); assert.equal(row.checks.length,2); assert.equal(disk.review,'REJECTED');
   assert.equal(p.read('src/order.mjs'),order.replace('0.95','0.90')+(spec.concurrent?'// user edit':''));
   assert.equal(host.calls.at(-1),'primary_repair');
  }else if(spec.tokens===51){
   assert.equal(row.result,'INCOMPLETE'); assert.equal(row.usage.totalTokens,60);
   assert.equal(row.orchestration.budgetStatus.tokenExcess,9);
  }else{
   assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');assert.equal(disk.review,'ACCEPTED');
   if(spec.sessionStarts)assert.equal(row.orchestration.sessionStarts,spec.sessionStarts);
  }
 });
});

test('ReReview D measures only relevant model and effort combinations',()=>{
 const row=(id,efforts,observed)=>({id,isDefault:id==='standard',supportedReasoningEfforts:efforts.map(reasoningEffort=>({reasoningEffort})),observed});
 const standard=row('standard',['medium']);
 for(const observed of [{byRole:{primary:{}}},{roles:['developer','primary'],successRate:.99},{byRole:{primary:{successRate:NaN,cost:-10}}}]){
  const info={catalogStatus:'AVAILABLE',models:[standard,row('other',['medium'],observed)]};
  assert.equal(chooseRoleModel(info,'primary',{mode:'auto'}).model,null);
 }
 const models=[row('strong',['high','xhigh'],{byRole:{primary:{successRate:.99,byEffort:{high:{successRate:.95},xhigh:{successRate:.82}}}}}),
  row('medium',['medium'],{roles:['primary'],successRate:.71})];
 for(const list of [models,[...models].reverse()]){
  const info={catalogStatus:'AVAILABLE',models:list};
  const choice=chooseRoleModel(info,'primary',{mode:'auto'});
  assert.equal(choice.model,'strong');assert.equal(choice.effort,'high');
  assert.equal(chooseRoleModel(info,'primary',{mode:'inherit'}).model,null);
  assert.equal(chooseRoleModel({...info,config:{model:'medium',model_reasoning_effort:'medium'}},'primary',{mode:'auto'}).model,'medium');
 }
});

test('Third review distinguishes proposal and initial capacity failures from scope and unsafe text',async t=>{
 const file='src/order.mjs', marker='synthetic-proposal-marker';
 for(const [name,stage,value,reason] of [
  ['UTF-16 proposal','PROPOSAL','0.90'+marker+'a'.repeat(12001-4-marker.length),'MANAGED_DEVELOPMENT_CONTEXT_LIMIT'],
  ['UTF-8 proposal','PROPOSAL','0.90'+marker+'가'.repeat(8192),'MANAGED_DEVELOPMENT_CONTEXT_LIMIT'],
  ['UTF-16 initial input','INITIAL_SOURCE',order.padEnd(12001,'a'),'MANAGED_DEVELOPMENT_CONTEXT_LIMIT'],
  ['UTF-8 initial input','INITIAL_SOURCE',order+'🙂'.repeat(6200),'MANAGED_DEVELOPMENT_CONTEXT_LIMIT'],
  ['unregistered file',null,'0.90'+marker+'a'.repeat(26000),'MANAGED_DEVELOPMENT_EDIT_OUTSIDE_CONTRACT'],
  ['unsafe text',null,'0.90'+marker+'\0','MANAGED_DEVELOPMENT_TEXT_REQUIRED'],
 ])await t.test(name,async t=>{
  const p=await fixture(t);
  if(stage==='INITIAL_SOURCE')p.put(file,value);
  const before=hash(p.read(file)), proposal=edit('0.95',value);
  if(name==='unregistered file')proposal.edits[0].file='src/unregistered.mjs';
  const host=adapter([proposal]);
  const row=await runMockDevelopment(p.project,'Correct the order rate from 0.95 to 0.90.',host);
  const after=hash(p.read(file));
  t.diagnostic(JSON.stringify({name,before,after,calls:host.calls,checks:row.checks.length,edits:row.edits.length,reason:row.reason,limit:row.contextLimit}));
  assert.equal(row.reason,reason);
  assert.equal(after,before);
  assert.equal(row.checks.length,0);
  assert.equal(row.edits.length,0);
  assert.equal(row.contextLimit?.stage,stage??undefined);
  if(stage){
   assert.ok(row.contextLimit.exceeded.some(item=>item.required>item.limit&&['UTF8_BYTES','UTF16_CODE_UNITS'].includes(item.unit)));
   assert.ok(row.contextLimit.guidance);
   assert.equal(JSON.stringify(row.contextLimit).includes(marker),false);
   if(stage==='INITIAL_SOURCE')assert.equal(host.calls.length,0);
  }
 });
});

test('Exact replacement keeps registered checks and independent review in both languages',async t=>{
 const cases=[
  ['en','Correct the order rate from 0.95 to 0.90.',true],
  ['ko','주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',true],
  ['ko-polite','주문 할인 계수를 0.95에서 0.90으로 바꿔 주세요.',true],
  ['ko-compact-change','주문 할인 계수를 0.95에서 0.90으로 변경해줘.',true],
  ['ko-compact-replace','주문 할인 계수를 0.95에서 0.90으로 바꿔줘.',true],
  ['ko-spaced','주문   할인 계수를  0.95 에서  0.90 으로 변경해 주세요.',true],
  ['en-condition','Correct the order rate from 0.95 to 0.90 and keep the public interface.',false],
  ['ko-condition','주문 할인 계수를 0.95에서 0.90으로 변경하고 공개 인터페이스는 유지해 줘.',false],
  ['ko-conditional-prefix','가능하면 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-conditional-clause','재고가 있으면 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-eligible-only','VIP 회원에 한해 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-eligible-formal','VIP 회원에 한하여 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-members','회원일 때 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-case-only','VIP 회원인 경우에만 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-nominal-scope','VIP 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['en-nominal-scope','Correct the VIP order rate from 0.95 to 0.90.',false],
  ['ko-investigation','원인 조사 후 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['ko-ambiguous','주문 할인 계수를 0.95에서 0.90 또는 0.91로 변경해 줘.',false],
  ['mismatched-value','주문 할인 계수를 0.96에서 0.90으로 변경해 줘.',false],
  ['duplicate-anchor','주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false,order+'// 0.95\n'],
  ['partial-anchor','주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false,order.replace('0.95','10.95')],
  ['multiple-files','주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false],
  ['different-proposal','주문 할인 계수를 0.95에서 0.90으로 변경해 줘.',false,order,edit('0.95','0.9')],
 ];
 for(const [name,goal,exact,source=order,proposed=edit()] of cases)await t.test(name,async t=>{
  const p=await fixture(t);
  const file='src/order.mjs';
  p.put(file,source);
  if(name==='multiple-files')p.put('src/cart.mjs',cart+'// 0.95 was the old coefficient.\n');
  const before=hash(p.read(file));
  const anchor=source===order?'0.95':source.trim();
  const corrected=source===order?edit():edit(anchor,order.replace('0.95','0.90').trim()+(name==='duplicate-anchor'?'\n// 0.95':''));
  const host=adapter(Array.from({length:4},()=> (role,prompt)=>{
   if(role==='reviewer')return review();
   if(role==='investigator')return finding;
   if(role==='primary'&&!JSON.parse(prompt.slice(prompt.indexOf('\n{')+1)).candidate)return proposed;
   return corrected;
  }));
  const row=await runMockDevelopment(p.project,goal,host);
  const checks=row.checks.map(r=>r.result);
  const promptBytes=row.calls.map(r=>r.promptBytes);
  const final=hash(p.read(file));
  t.diagnostic(JSON.stringify({exactReplacement:name,calls:host.calls,checks,review:row.review,before,final,
   promptBytes,totalBytes:promptBytes.reduce((sum,bytes)=>sum+bytes,0),result:row.result}));
  const delegated=name==='ko-investigation'?['investigator','developer','primary','reviewer']:
   ['primary','developer','primary','reviewer'];
  assert.deepEqual(host.calls,exact?['primary','reviewer']:delegated);
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',row.reason);
  assert.deepEqual(checks,['FAIL','PASS']);
  assert.equal(row.review,'ACCEPTED');
  assert.notEqual(row.calls[0].threadId,row.calls.at(-1).threadId);
  assert.equal(p.read(file),name==='duplicate-anchor'?order.replace('0.95','0.90')+'// 0.95\n':order.replace('0.95','0.90'));
 });
 await t.test('explicit no edit is held before any call',async t=>{
  const p=await fixture(t);
  const host=adapter([]);
  await assert.rejects(runMockDevelopment(p.project,'주문 할인 계수를 0.95에서 0.90으로 바꾸지 말아 줘.',host),
   /ORCHESTRATION_REQUEST_REQUIRES_LOCAL_HANDOFF/);
  assert.deepEqual(host.calls,[]);
  assert.equal(p.read('src/order.mjs'),order);
 });
});

test('Exact replacement protects non-target rates in the registered check and independent review',async t=>{
 const goal='VIP 회원에 한하여 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.';
 const original='export const order = (cents, vip = false) => Math.round(cents * 0.95);\n';
 const target='src/order.mjs', registered='tests/discount.mjs';
 const scoped='(vip ? 0.90 : 0.95)';
 const registeredCheck=[
  "import assert from 'node:assert/strict';",
  "import {order} from '../src/order.mjs';",
  "const cases=[['VIP',true,9000],['member outside scope',false,9500],['non-member',undefined,9500]];",
  'assert.deepEqual(cases.map(([label,isVip])=>[label,order(10000,isVip)]),cases.map(([label,,expected])=>[label,expected]));',
 ].join('\n');
 for(const mode of ['scoped','repair','persistent'])await t.test(mode,async t=>{
  const p=await fixture(t);
  p.put(target,original);
  p.put(registered,registeredCheck);
  const config='.ai/harness-develop.json';
  p.put(config,{...JSON.parse(p.read(config)),acceptance:'VIP pays 9000; members outside scope and non-members still pay 9500.'});
  const samples=[];
  const checks=()=>JSON.parse(p.read('.jh-artifacts/j-harness-core/managed-development.json')).checks.map(row=>row.result);
  const host=adapter(Array.from({length:5},()=> (role,prompt)=>{
   if(role==='primary_repair'||role==='reviewer')samples.push({role,sourceSha256:hash(p.read(target)),checks:checks()});
   const packet=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
   assert.equal(packet.request,goal);
   if(role==='reviewer'){
    assert.ok(packet.files[target].includes(scoped));
    return review('accept',scoped);
   }
   if(role==='primary_repair')return edit('0.90',mode==='repair'?scoped:'0.89');
   return edit('0.95',mode==='scoped'?scoped:'0.90');
  }));
  const result=await runMockDevelopment(p.project,goal,host);
  const paths=host.calls;
  const verification=result.checks.map(row=>row.result);
  const finished=JSON.parse(p.read('.jh-artifacts/j-harness-core/workflow.json')).finished;
  const promptBytes=result.calls.map(row=>row.promptBytes);
  const actual=mode==='persistent'?'0.89':scoped;
  t.diagnostic(JSON.stringify({exactReplacement:'member-rates-'+mode,calls:paths,checks:verification,review:result.review,
   before:hash(original),final:hash(p.read(target)),checkSha256:hash(registeredCheck),samples,
   promptBytes,totalBytes:promptBytes.reduce((sum,bytes)=>sum+bytes,0),result:result.result,finished}));
  assert.deepEqual(paths,['primary','developer','primary',...(mode==='scoped'?[]:['primary_repair']),...(mode==='persistent'?[]:['reviewer'])]);
  assert.deepEqual(verification,mode==='scoped'?['FAIL','PASS']:['FAIL','FAIL',mode==='repair'?'PASS':'FAIL']);
  assert.equal(result.review,mode==='persistent'?'PENDING':'ACCEPTED');
  assert.equal(result.result,mode==='persistent'?'INCOMPLETE':'COMPLETE_LOCAL_VERIFIED');
  assert.equal(finished,mode!=='persistent');
  assert.equal(p.read(target),original.replace('0.95',actual));
  assert.equal(p.read(registered),registeredCheck);
  assert.equal(new Set(result.checks.map(check=>check.commandSha256)).size,1);
  if(mode!=='scoped')assert.equal(samples[0].sourceSha256,hash(original.replace('0.95','0.90')));
 });
});

test('Exact replacement keeps prepayment on the existing protected review path',async t=>{
 const p=await fixture(t);
 const goal='선결제할 때 주문 할인 계수를 0.95에서 0.90으로 변경해 줘.';
 const routing=routeTask(goal,{has_product:true});
 assert.equal(routing.risk,'R3');
 assert.ok(routing.boundaries.includes('PAYMENT')&&routing.boundaries.includes('SECURITY'));
 const host=adapter([]);
 const initial=hash(p.read('src/order.mjs'));
 await assert.rejects(runMockDevelopment(p.project,goal,host),/MANAGED_DEVELOPMENT_REQUEST_REQUIRES_EXISTING_REVIEW_PATH/);
 assert.deepEqual(host.calls,[]);
 assert.equal(hash(p.read('src/order.mjs')),initial);
 assert.equal(fs.existsSync(path.join(p.project,'.jh-artifacts/j-harness-core/workflow.json')),false);
 t.diagnostic(JSON.stringify({exactReplacement:'prepayment',risk:routing.risk,boundaries:routing.boundaries,
  calls:host.calls,totalBytes:0,before:initial,final:hash(p.read('src/order.mjs')),
  result:'MANAGED_DEVELOPMENT_REQUEST_REQUIRES_EXISTING_REVIEW_PATH'}));
});

test('Third review identifies role quality, operating metrics and post-refusal catalog evidence',()=>{
 const row=(id,values)=>({...catalogModel(id,'balanced',['medium']),observed:values&&{byRole:{reviewer:values}}});
 const models=[row('quality',{successRate:.9}),row('cost',{cost:0,latencyMs:25}),row('catalog')];
 const pick=(choices,rejected)=>chooseRoleModel({catalogStatus:'AVAILABLE',models:choices},'reviewer',{mode:'auto'},{rejected});
 const values=[pick(models),pick(models,'quality'),pick([models[0],models[2]],'quality')];
 assert.deepEqual(values.map(model=>model.evidence?.kind),['ROLE_SUCCESS','ROLE_OPERATING_METRICS','CATALOG_AVAILABILITY']);
 assert.deepEqual(values.map(model=>model.evidence?.metrics),[['successRate'],['cost','latencyMs'],[]]);
});

test('ReReview E separates the primary role from confirmed effective-model usage',async t=>{
 for(const [name,providerModels,extra,primary,model,total] of [
  ['known',['worker','worker','main','worker'],[],10,10,40],
  ['shared',['main','worker','main','worker'],[],10,20,40],
  ['unknown',['worker','worker',null,'worker'],[],10,null,40],
  ['repair',['worker','worker','main','worker','main','worker'],[edit('0.90','0.9'),review('accept','0.9)')],20,20,60],
 ])await t.test(name,async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit(),review(extra.length?'reject':'accept'),...extra],{providerModels});
  const row=await runMockDevelopment(p.project,request,host);
  t.diagnostic(JSON.stringify({calls:host.calls,review:row.review,usage:row.usage}));
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.usage.totalTokens,total);
  assert.equal(row.usage.primaryModelTokens,model);
  assert.equal(row.usage.primaryRoleTokens,primary);
  assert.equal(row.usage.effectiveModelTokens?.main??null,model);
 });
});

test('ReReview offline comparison keeps the registered check and independent review in both strategies',async t=>{
 for(const size of ['simple','standard','large'])await t.test(size,async t=>{
  const simple=size==='simple',large=size==='large';
  for(let repeat=1;repeat<=2;repeat++){
   const pair=[];
   for(const strategy of ['direct','adaptive']){
    const p=await fixture(t,{simple});
    const cfg='.ai/harness-develop.json', contract=JSON.parse(p.read(cfg));
    const groups=[['src/order.mjs'],['src/cart.mjs'],['notes/discount.txt']];
    if(large){
     const common='// The published calculation receives cents and returns cents.\n'.repeat(120);
     p.put('src/cart.mjs',cart+common);
     p.put('src/order.mjs',order+common);
     p.put('notes/discount.txt','Discount rules preserve both local interfaces.');
    }
    p.put(cfg,{...contract,review:'required',reviewerModel:{mode:'explicit',model:'worker',effort:'medium'},
     ...(large?{context:groups[2],investigationGroups:groups}:{})});
    if(strategy==='direct')assert.equal(p.cli(['orchestration','disable']).status,0);
    const goal=simple?'Fix the typo in the discount label.':request;
    const first=simple?{decision:'direct',impact:'presentation_only',reason:'Correct the label.',
     edits:[{file:'src/label.txt',before:'Dicount',after:'Discount'}]}:edit();
    const verdict=simple?{verdict:'accept',reason:'Match the local acceptance.',witnesses:[{file:'src/label.txt',evidence:'Discount'}]}:
     review(large?'reject':'accept');
    const exploration=large?[finding,{...finding,findings:[{file:'src/cart.mjs',excerpt:'0.90'}]},
     {...finding,findings:[{file:'notes/discount.txt',excerpt:'Discount rules'}]}]:[finding];
    const answers=[...(strategy==='adaptive'&&!simple?[...exploration,first]:[]),first,verdict,
     ...(large?[edit('0.90','0.9'),review('accept','0.9)')]:[])];
    const providerModels=[...(strategy==='adaptive'&&!simple?Array(exploration.length+1).fill('worker'):[]),
     'main','worker',...(large?['main','worker']:[])];
    const host=adapter(answers,{providerModels});
    const files=[...contract.editable,contract.check,...(large?groups[2]:[])];
    const digests=()=>Object.fromEntries(files.map(file=>[file,hash(p.read(file))]));
    const initial=digests();
    const row=await runMockDevelopment(p.project,goal,host);
    assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',row.reason);
    assert.equal(row.review,'ACCEPTED');
    const reviewer=row.calls.find(call=>call.role==='reviewer');
    assert.notEqual(reviewer.threadId,row.calls.find(call=>call.role==='primary').threadId);
    const checks=row.checks.map(call=>call.result);
    assert.deepEqual(checks,large?['FAIL','PASS','PASS']:['FAIL','PASS']);
    assert.equal(row.repairs,large?1:0);
    const datum={kind:'OFFLINE_MOCK_RESPONSES',size,repeat,strategy,requestSha256:hash(goal),
     acceptanceSha256:hash(contract.acceptance),initial,final:digests(),checks,review:row.review,result:row.result,
     foundRegisteredError:checks[0]==='FAIL',repairs:row.repairs,elapsedMs:Math.round(row.elapsedMs),usage:summarizeUsage(row.calls),
     calls:row.calls.map(call=>({role:call.role,promptBytes:call.promptBytes,tokens:call.usage?.totalTokens??null}))};
    t.diagnostic(JSON.stringify(datum));
    pair.push(datum);
   }
   assert.deepEqual(pair[0].initial,pair[1].initial);
   assert.deepEqual(pair[0].final,pair[1].final);
   assert.deepEqual(pair[0].checks,pair[1].checks);
  }
 });
});

test('managed check cancellation and deadline hold the lock until the descendant stops',async t=>{
 const modes=['cancel','deadline'];
 if(process.env.JH_TEST_NON_REAPING_INIT==='1')modes.push('unobservable');
 for(let trial=1;trial<=shutdownTrials;trial++)for(const mode of modes)await t.test(trial===1?mode:mode+' '+trial,async t=>{
  const p=await fixture(t,{simple:true});
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'jh-managed-cancel-'));
  t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
  const starts=path.join(outside,'starts'),ready=path.join(outside,'ready'),activity=path.join(outside,'activity');
  const writer=`import fs from 'node:fs';
   process.on('SIGTERM',()=>{});
   fs.writeFileSync(${JSON.stringify(activity)},'');
   fs.writeFileSync(${JSON.stringify(ready)}+'.tmp',String(process.pid));
   fs.renameSync(${JSON.stringify(ready)}+'.tmp',${JSON.stringify(ready)});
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
  const run=()=>runMockDevelopment(p.project,goal,host,{requestId:id,cancelSignal:controller.signal});
  const startedAt=performance.now(),running=run();
  t.after(async()=>{controller.abort();await running;});
  const until=Date.now()+4500;
  while(!fs.existsSync(ready)&&Date.now()<until)await delay(20);
  if(!fs.existsSync(ready))t.diagnostic(JSON.stringify({shutdown:'managed-check',trial,mode,
   reason:'STARTUP_NOT_OBSERVED_BEFORE_ASSERTION',sinceLaunchMs:Math.round(performance.now()-startedAt),descendant:'UNOBSERVED'}));
  assert.ok(fs.existsSync(ready),'the registered check descendant must start');
  const lock=path.join(p.project,'.jh-artifacts','j-harness-core','managed-development.lock');
  assert.ok(fs.existsSync(lock));
  await assert.rejects(run(),/MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED/);
  const read=fs.readFileSync;
  if(mode==='unobservable')t.mock.method(fs,'readFileSync',function(file,...args){
   if(file==='/proc/stat')throw Object.assign(Error('restricted procfs'),{code:'EACCES'});
   return read.call(this,file,...args);
  });
  const signalledAt=mode!=='deadline'?performance.now():null;
  if(signalledAt!==null)controller.abort();
  const row=await running;
  const settledAt=performance.now();
  t.mock.restoreAll();
  assert.equal(row.result,'INCOMPLETE');
  assert.equal(row.reason,mode==='unobservable'?'OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED':'ORCHESTRATION_CANCELLED_OR_DEADLINE');
  assert.equal(row.checks.length,1);
  assert.equal(row.checks[0].result,'FAIL');
  assert.equal(row.checks[0].exit,null);
  const child=processState(Number(fs.readFileSync(ready,'utf8')));
  const last=fs.readFileSync(activity,'utf8');
  await delay(300);
  const changed=fs.readFileSync(activity,'utf8')!==last;
  assert.equal(fs.readFileSync(starts,'utf8'),'start\n');
  const released=!fs.existsSync(lock);
  let reacquired=false;
  if(mode==='unobservable'){
   assert.match(fs.readFileSync(lock,'utf8'),/\nlinux-process-group [1-9]\d*\n$/);
   await assert.rejects(run(),/MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED/);
  }else{
   assert.equal(released,true);
   const replay=await run();
   assert.equal(replay.reason,'ORCHESTRATION_REPLAY_PREVIOUS_INCOMPLETE');
   reacquired=true;
  }
  t.diagnostic(JSON.stringify({shutdown:'managed-check',trial,mode,reason:row.reason,
   sinceLaunchMs:Math.round(settledAt-startedAt),sinceSignalMs:signalledAt===null?null:Math.round(settledAt-signalledAt),
   descendant:child,changedAfterReturn:changed,lockReleased:released,lockReacquired:reacquired,lockResidual:fs.existsSync(lock)}));
  assert.equal(changed,false);
  if(process.platform==='win32'){
   assert.equal(child,'GONE');
   assert.equal(fs.existsSync(lock),false);
  }
  assert.deepEqual(host.calls,['primary']);
 });
});

test('T02/T06 active product starts two independent roles before mutation, checks and commits once',async t=>{
 const p=await fixture(t);
 const host=adapter([finding,edit(),edit(),review()],{onTurn(role){
  assert.equal(p.read('src/order.mjs').includes('0.95'),role!=='reviewer');
 }});
 const run=()=>runMockDevelopment(p.project,request,host,{requestId:id});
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
 const conflict=await runMockDevelopment(p.project,request+' Another request.',host,{requestId:id});
 assert.equal(conflict.reason,'ORCHESTRATION_REQUEST_ID_CONFLICT');
 assert.equal(host.calls.length,4);
});

test('native integration skips only matching proposals without additional investigation',async t=>{
 for(const mode of ['same','different-impact','reversed-with-warning','reversed-with-counterevidence'])await t.test(mode,async t=>{
  const p=await fixture(t);
  const settingsFile='.ai/harness-orchestration.json';
  const settings=JSON.parse(p.read(settingsFile));
  delete settings.host;
  p.put(settingsFile,{...settings,provider:'codex'});
  const multi=mode.startsWith('reversed');
  const primary=edit();
  if(multi){
   p.put('src/cart.mjs',cart.replace('0.90','0.95'));
   primary.edits.push({file:'src/cart.mjs',before:'0.95',after:'0.90'});
  }
  const worker={...primary,impact:mode==='different-impact'?'unknown':primary.impact,edits:[...primary.edits].reverse()};
  const evidence={...finding,uncertainty:mode.endsWith('warning')?'Check whether an additional file is required.':'Cart and order both differ from the registered rate.'};
  const approval={verdict:'accept',reason:'Verified the new rate in each edited path.',
   witnesses:primary.edits.map(({file})=>({file,evidence:'0.90'}))};
  let integration;
  const host=adapter([primary,...(multi?[evidence]:[]),worker,...(mode==='same'?[]:[(_role,prompt)=>{
   integration=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
   return primary;
  }]),approval]);
  const row=await runMockDevelopment(p.project,'Correct the local order calculation.',host,
   {nativeChat:{threadSha256:hash('synthetic-native'),reviewTransport:'SAME_APP_SERVER_TOOL'}});
  assert.equal(row.result,'VERIFIED_AWAITING_HANDOFF',JSON.stringify(row));
  assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
  assert.equal(row.reviewSubmission.verdict,'accept');
  assert.deepEqual(host.calls,['primary',...(multi?['investigator']:[]),'developer',...(mode==='same'?[]:['primary']),'reviewer']);
  if(mode==='same')assert.equal(row.orchestration.integration.action,'MATCHED_PRIMARY_AND_BUILDER');
  else assert.deepEqual(integration.investigation,multi?evidence:undefined);
 });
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
  const row=await runMockDevelopment(p.project,request,host);
  assert.equal(row.reason,'ORCHESTRATION_PROPOSAL_REFERENCE_INVALID');
  assert.equal(p.read('src/order.mjs'),order);
 });
 await t.test('changing the snapshot during approval invalidates the reference before the write',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit()],{onTurn(role){if(role==='primary')p.put('src/order.mjs',order+'// concurrent');}});
  const row=await runMockDevelopment(p.project,request,host);
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONCURRENT_EDIT');
  assert.equal(p.read('src/order.mjs'),order+'// concurrent');
 });
 await t.test('a revision uses the same scope and mandatory review',async t=>{
  const p=await fixture(t);
  const host=adapter([finding,edit(),edit('0.95','0.9'),review('accept','0.9)')]);
  const row=await runMockDevelopment(p.project,request,host);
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
 const row=await runMockDevelopment(p.project,'Correct the label in src/label.txt.',host);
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
 const row=await runMockDevelopment(p.project,goal,host);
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

test('unmeasured catalog routing records independent auto and explicit role selections',async t=>{
 const expensive={...catalogModel('main','frontier',['low','medium','high']),isDefault:true};
 const light=catalogModel('light','economy',['low']);
 const build=catalogModel('build','balanced',['medium','high']);
 const economyReview=catalogModel('review-light','economy',['medium']);
 const catalog=[expensive,build,light,economyReview];
 for(const name of ['auto','unrated host catalog','explicit'])await t.test(name,async t=>{
  const p=await fixture(t);
  const unrated=name==='unrated host catalog';
  const mode=name==='explicit'?'explicit':'auto';
  const policyFile='.ai/harness-develop.json';
  const explicit=(model,effort)=>({mode:'explicit',model,effort});
  p.put(policyFile,{...JSON.parse(p.read(policyFile)),modelPolicy:'auto',...(mode==='explicit'?{
   roleModels:{investigator:explicit('main','medium'),developer:explicit('build','high')},
   reviewerModel:explicit('light','low'),
  }:{})});
  const host=adapter([finding,edit(),edit(),review()]);
  const sent=[];
  const turn=host.turn;
  host.turn=async(thread,prompt,schema,pick,receipt)=>{
   sent.push([receipt.role,pick.model,pick.effort,thread.acceptedModel]);
   return turn(thread,prompt,schema,pick,receipt);
  };
  const advertised=unrated?catalog.map(({id:model,isDefault,supportedReasoningEfforts})=>({model,isDefault,supportedReasoningEfforts})):catalog;
  host.discover=async()=>({...info,catalogSource:'CODEX_MODEL_LIST',models:advertised});
  const row=await runMockDevelopment(p.project,request,host);
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify({reason:row.reason,calls:host.calls}));
  assert.deepEqual(host.calls,['investigator','developer','primary','reviewer']);
  const saved=JSON.parse(p.cli(['orchestration','result',row.requestId]).stdout);
  const trace=[...saved.models.primaryAttempts,...saved.models.workerSelections,...saved.models.reviewerAttempts];
  const selections=trace.map(({role,selection,hostAcceptedModel,start})=>{
   assert.equal(start,'HOST_ACCEPTED');
   assert.equal(hostAcceptedModel,selection.model);
   if(unrated&&role!=='primary')assert.equal(selection.evidence.tier,null);
   return [role,selection.model,selection.effort,selection.reason];
  });
  const reason=unrated?'CATALOG_ROLE_EFFORT_WITHOUT_TIER':'LOWEST_CAPABLE_CATALOG_TIER';
  const medium=unrated?'build':'review-light';
  assert.deepEqual(selections,[['primary','main','high','USER_CONFIGURATION'],...(mode==='auto'?[
   ['investigator','light','low',reason],['developer',medium,'medium',reason],['reviewer',medium,'medium',reason],
  ]:[['investigator','main','medium','USER_ROLE_CONFIGURATION'],['developer','build','high','USER_ROLE_CONFIGURATION'],
   ['reviewer','light','low','USER_ROLE_CONFIGURATION']])]);
  const actual=role=>{
   const [,model,effort]=selections.find(selection=>selection[0]===role);
   return [role,model,effort,model];
  };
  assert.deepEqual(sent,host.calls.map(actual));
  assert.deepEqual(saved.calls.map(call=>[call.role,call.configuredModel,call.requestedEffort,call.hostAcceptedModel]),sent);
  if(mode==='auto'){
   for(const role of ['investigator','developer','reviewer']){
    const pick=entries=>chooseRoleModel({...info,models:entries},role,{mode});
    assert.deepEqual(pick(advertised),pick([...advertised].reverse()));
    if(unrated){
     assert.equal(pick(advertised).evidence.tier,null);
     const recommended=advertised.map(row=>({...row,isDefault:row.model===economyReview.id}));
     assert.equal(pick(recommended).model,role==='investigator'?'light':economyReview.id);
     assert.equal(pick([advertised[0]]).model,'main');
     assert.equal(pick([advertised[0]]).reason,'CATALOG_ROLE_EFFORT_WITHOUT_TIER');
     continue;
    }
    assert.equal(pick(catalog).evidence.tier,'economy');
    assert.equal(pick(catalog.filter(entry=>entry!==economyReview)).model,role==='investigator'?'light':'build');
    assert.equal(pick([expensive]).evidence.tier,'frontier');
   }
  }
 });
});

test('unmeasured catalog routing holds before opening without sufficient catalog evidence',async t=>{
 const policy={mode:'auto'};
 const cases=[
  [{...info,catalogStatus:'UNAVAILABLE'},'ORCHESTRATION_AUTO_ROLE_CATALOG_UNAVAILABLE'],
  [{...info,models:[{...catalogModel('hidden','economy',['medium']),hidden:true},models[0]]},'ORCHESTRATION_AUTO_ROLE_EFFORT_UNSUPPORTED'],
  [{...info,models:[catalogModel('ambiguous','economy',['medium']),catalogModel('ambiguous','frontier',['medium'])]},'ORCHESTRATION_AUTO_ROLE_NO_AVAILABLE_MODELS'],
 ];
 for(const [discovered,reason] of cases){
  const catalog=chooseRoleModel(discovered,'reviewer',policy);
  assert.deepEqual([catalog.model,catalog.effort,catalog.reason],[null,null,reason]);
  const rows=[];
  const host={discover:async()=>discovered,open(){assert.fail('unsafe selection reached host.open');}};
  await assert.rejects(openOrchestrationRole(host,'reviewer',policy,{main:{model:'main',effort:'high'},onSelection:row=>rows.push(structuredClone(row))}),
   {message:reason});
  assert.equal(rows.length,1);
  assert.equal(rows[0].start,'NOT_STARTED');
  assert.deepEqual(rows[0].selection,catalog);
 }
 const host={discover:async()=>({catalogStatus:'UNAVAILABLE',capabilities:{modelSelection:false}}),
  async open({model,effort}){assert.deepEqual([model,effort],[null,null]);return {id:'host-assigned'};}};
 const opened=await openOrchestrationRole(host,'reviewer',policy,{main:{model:'main',effort:'high'}});
 assert.equal(opened.picked.reason,'HOST_MANAGED_MODEL_SELECTION_UNSUPPORTED');

 const p=await fixture(t);
 const mock=adapter([]);
 mock.discover=async()=>({...info,models:[models[0],catalogModel('unclassified',null,['medium'])]});
 const row=await runMockDevelopment(p.project,request,mock);
 assert.equal(row.reason,'ORCHESTRATION_AUTO_ROLE_EFFORT_UNSUPPORTED');
 assert.deepEqual(mock.calls,[]);
 assert.equal(row.orchestration.sessionStarts,1);
 assert.equal(row.orchestration.dispatches,0);
 assert.equal(p.read('src/order.mjs'),order);
 const saved=JSON.parse(p.cli(['orchestration','result',row.requestId]).stdout);
 const [selection]=saved.models.workerSelections;
 assert.equal(selection.role,'investigator');
 assert.equal(selection.start,'NOT_STARTED');
 assert.equal(selection.selection.reason,row.reason);
});

test('auto roles prefer an alternative at the lowest capable tier without escalating cost',()=>{
 const primary={...catalogModel('a-primary','economy',['low','medium','high']),isDefault:true};
 const peer=catalogModel('b-peer','economy',['low','medium']);
 const upgraded=catalogModel('c-upgraded','balanced',['low','medium']);
 const config={model:primary.id,model_reasoning_effort:'high'};
 for(const [role,effort] of [['investigator','low'],['developer','medium'],['reviewer','medium']]){
  const select=available=>chooseRoleModel({...info,config,models:available},role,{mode:'auto'});
  for(const [available,model] of [[[primary,upgraded,peer],peer.id],[[upgraded,primary],primary.id]]){
   const picked=select(available);
   assert.deepEqual([picked.model,picked.effort,picked.reason,picked.evidence.tier],
    [model,effort,'LOWEST_CAPABLE_CATALOG_TIER','economy']);
   assert.deepEqual(select([...available].reverse()),picked);
  }
 }
});

test('model selection callback receives the selected policy before opening a session',async()=>{
 const rows=[];
 const host={discover:async()=>info,async open(picked){
  assert.deepEqual(rows.at(-1)?.selection,picked);
  return {id:'test-thread',acceptedModel:picked.model};
 }};
 await openOrchestrationRole(host,'primary',{mode:'auto'},{onSelection:row=>rows.push(structuredClone(row))});
 await openOrchestrationRole(host,'developer',{mode:'inherit'},
  {main:{model:'main',effort:'high'},onSelection:row=>rows.push(structuredClone(row))});
 assert.deepEqual(rows.map(({role,selection})=>[role,selection.model,selection.effort,selection.reason]),[
  ['primary','main','high','USER_CONFIGURATION'],['developer','main','high','INHERIT_MAIN_OR_HOST_DEFAULT'],
 ]);
});

test('temporary catalog loss delegates auto roles without inventing model or effort evidence',async t=>{
 for(const temporary of [true,false])await t.test(temporary?'approved default':'catalog denied',async t=>{
  const p=await fixture(t);
  const settings='.ai/harness-orchestration.json';
  p.put(settings,{...JSON.parse(p.read(settings)),budget:{calls:4,sessionStarts:4,tokens:40}});
  const host=adapter([finding,edit(),edit(),review()]);
  host.discover=async()=>({...info,models:[],catalogStatus:'UNAVAILABLE',catalogIssue:temporary?'TEMPORARILY_UNAVAILABLE':'REQUEST_REJECTED'});
  const open=host.open;
  host.open=async pick=>open({...pick,model:pick.model??'main'});
  const row=await runMockDevelopment(p.project,request,host);
  assert.equal(row.orchestration.sessionStarts,temporary?4:1);
  assert.equal(row.orchestration.dispatches,temporary?4:0);
  if(!temporary){
   assert.equal(row.reason,'ORCHESTRATION_AUTO_ROLE_CATALOG_REQUEST_REJECTED');
   assert.equal(row.models.workerSelections[0].start,'NOT_STARTED');
   assert.equal(row.orchestration.budgetStatus.remainingSessionStarts,3);
   assert.equal(row.orchestration.budgetStatus.remainingTokens,40);
   assert.deepEqual(host.calls,[]);
   assert.equal(p.read('src/order.mjs'),order);
   return;
  }
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.review,'ACCEPTED');
  assert.equal(row.usage.totalTokens,40);
  assert.equal(row.orchestration.budgetStatus.remainingTokens,0);
  assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);
  assert.deepEqual(row.calls.map(({role,configuredModel,requestedEffort,hostAcceptedModel})=>[role,configuredModel,requestedEffort,hostAcceptedModel]),[
   ['investigator',null,null,'main'],['developer',null,null,'main'],['primary','main','high','main'],['reviewer',null,null,'main'],
  ]);
  for(const attempt of [...row.models.workerSelections,...row.models.reviewerAttempts]){
   assert.equal(attempt.status,'UNAVAILABLE');
   assert.equal(attempt.selection.reason,'CATALOG_TEMPORARILY_UNAVAILABLE_USE_HOST_DEFAULT');
   assert.equal(attempt.hostAcceptedModel,'main');
  }
 });
});

test('T05/T16 a typo stays direct, and disconnect restores prior instruction bytes',async t=>{
 const p=await fixture(t,{simple:true});
 const host=adapter([{decision:'direct',impact:'presentation_only',reason:'Fix the label typo.',
  edits:[{file:'src/label.txt',before:'Dicount',after:'Discount'}]}]);
 const row=await runMockDevelopment(p.project,'Fix the typo in the discount label.',host);
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
 assert.deepEqual(host.calls,['primary']);
 assert.equal(row.workerCount,0);
 assert.equal(p.read('src/label.txt'),'Discount\r\n');
 assert.equal(p.cli(['orchestration','disable']).status,0);
 const enabled=p.cli(['orchestration','enable','codex']);
 assert.equal(enabled.status,0,enabled.stderr);
 assert.equal(JSON.parse(enabled.stdout).provider,null);
 assert.notEqual(p.read('AGENTS.md'),p.guidance);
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
  const fresh=catalogModel('replacement','economy',['medium']);
  const host={discover:async()=> discoveries++?{...info,models:[fresh]}:info,
   async open(pick){if(!count++)throw Error(rejection);return {id:'new-thread',acceptedModel:pick.model};}};
  if(rejection.includes('REJECTED'))assert.equal((await openOrchestrationRole(host,'reviewer',{mode:'auto'})).thread.acceptedModel,'replacement');
  else await assert.rejects(openOrchestrationRole(host,'reviewer',{mode:'auto'}),/TIMEOUT/);
  assert.equal(count,rejection.includes('REJECTED')?2:1);
 }
 const attempts=[];
 const host={discover:async()=>({...info,models:[models[1],catalogModel('unclassified',null,['xhigh','max'])]}),
  async open(pick){assert.equal(pick.model,'worker');throw Error('CODEX_REQUEST_REJECTED:thread/start');}};
 await assert.rejects(openOrchestrationRole(host,'reviewer',{mode:'auto'},{onSelection:row=>attempts.push(row)}),
  {message:'ORCHESTRATION_NO_SAFE_MODEL_AFTER_REJECTION'});
 assert.deepEqual(attempts.map(row=>row.start),['HOST_REJECTED','NOT_STARTED']);
});

test('a rejected reviewer refreshes once, preserving supported effort and actual budget charges',async t=>{
 const measured={...catalogModel('review-first','economy',['medium']),observed:{byRole:{reviewer:{successRate:0.9}}}};
 const backup=catalogModel('review-backup','balanced',['high']);
 const preferred=catalogModel('review-exact','economy',['medium']);
 const rejected=Error('CODEX_REQUEST_REJECTED:thread/start');
 const cases=[
  {name:'nearest supported effort',alternates:[backup],pick:backup.id,effort:'high'},
  {name:'same effort and lowest tier',alternates:[backup,catalogModel('review-standard','frontier',['medium']),preferred],pick:preferred.id,effort:'medium'},
  {name:'no permitted alternate',alternates:[{...backup,hidden:true},catalogModel('review-ambiguous','balanced',['high']),
   catalogModel('review-ambiguous','frontier',['high']),catalogModel('review-exceptional','economy',['max','xhigh'])]},
  {name:'second refusal stops',alternates:[backup],pick:backup.id,effort:'high',refuse:true},
 ];
 for(const c of cases)await t.test(c.name,async t=>{
  const p=await fixture(t);
  const file='.ai/harness-orchestration.json';
  p.put(file,{...JSON.parse(p.read(file)),budget:{calls:4,sessionStarts:5,tokens:40}});
  const host=adapter([finding,edit(),edit(),review()]);
  const open=host.open;
  const turns=host.turn;
  const sent=[];
  const reviewStarts=[];
  let discoveries=0;
  host.discover=async()=>{
   discoveries++;
   return {...info,models:reviewStarts.length?[measured,...c.alternates]:host.calls.length===3?[measured]:models};
  };
  host.open=async pick=>{
   if(pick.model===measured.id||reviewStarts.length){
    reviewStarts.push([pick.model,pick.effort,pick.reason]);
    if(pick.model===measured.id||c.refuse)throw rejected;
   }
   return open(pick);
  };
  host.turn=async(thread,prompt,schema,pick,receipt)=>{
   if(receipt.role==='reviewer')sent.push([pick.model,pick.effort]);
   return turns(thread,prompt,schema,pick,receipt);
  };
  const completed=Boolean(c.pick&&!c.refuse);
  const row=await runMockDevelopment(p.project,request,host);
  assert.equal(discoveries,5);
  assert.deepEqual(reviewStarts,[[measured.id,'medium','ROLE_SUCCESS_MEASUREMENTS'],
   ...(c.pick?[[c.pick,c.effort,'HOST_CATALOG_AFTER_REJECTION']]:[])]);
  assert.deepEqual(sent,completed?[[c.pick,c.effort]]:[]);
  assert.deepEqual(row.models.reviewerAttempts.map(attempt=>attempt.start),['HOST_REJECTED',
   c.refuse?'HOST_REJECTED':completed?'HOST_ACCEPTED':'NOT_STARTED']);
  const retry=row.models.reviewerAttempts[1].selection;
  assert.deepEqual([retry.model,retry.effort],[c.pick??null,c.effort??null]);
  assert.equal(retry.reason,c.pick?'HOST_CATALOG_AFTER_REJECTION':'ORCHESTRATION_NO_SAFE_MODEL_AFTER_REJECTION');
  assert.equal(row.orchestration.sessionStarts,c.pick?5:4);
  assert.equal(row.orchestration.dispatches,completed?4:3);
  assert.equal(row.orchestration.budgetStatus.remainingTokens,completed?0:10);
  assert.equal(row.usage.totalTokens,completed?40:30);
  assert.equal(row.review,completed?'ACCEPTED':'PENDING');
  if(completed)assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  else assert.equal(row.reason,c.refuse?rejected.message:'ORCHESTRATION_NO_SAFE_MODEL_AFTER_REJECTION');
 });
});

test('T10, T11: rejection reruns checks, concurrent edits survive and no stale proof can finish',async t=>{
 for(const retainsTurnContext of [false,true])await t.test(`resubmit a malformed witness with context retention ${retainsTurnContext}`,async t=>{
  const p=await fixture(t);
  const prompts=[];
  const host=adapter([finding,edit(),edit(),review('accept','not an exact excerpt'),review()],{
   retainsTurnContext,onTurn(role,_index,prompt){if(role==='reviewer')prompts.push(prompt);},
  });
  const row=await runMockDevelopment(p.project,request,host);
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
  const host=adapter([finding,edit(),edit(),review('reject'),edit('0.90','0.9'),review('accept','0.9)')]);
  const row=await runMockDevelopment(p.project,request,host);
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
  const row=await runMockDevelopment(p.project,request,host);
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
 let discovered=false;
 const denied=adapter([]);
 denied.discover=()=>{discovered=true;assert.fail('policy denial reached adapter discovery');};
 await assert.rejects(runMockDevelopment(p.project,request+' Do not use network.',denied),/LOCAL_HANDOFF/);
 assert.equal(discovered,false);
 const settings=JSON.parse(p.read('.ai/harness-orchestration.json'));
 p.put('.ai/harness-orchestration.json',{...settings,budget:{calls:3}});
 const host=adapter([finding,edit(),edit()]);
 const row=await runMockDevelopment(p.project,request,host);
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
 host.discover=async()=>({...info,models:[models[0],{...models[1],observed:{byRole:{investigator:{successRate:0.9}}}},
  catalogModel('worker-alternate','economy',['low'])]});
 host.open=async pick=>{
  if(pick.model==='worker'&&!rejected){rejected=true;throw Error('CODEX_REQUEST_REJECTED:thread/start');}
  return open(pick);
 };
 const row=await runMockDevelopment(p.project,request,host);
 assert.equal(rejected,true);
 assert.equal(row.reason,'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE');
 assert.equal(row.review,'PENDING');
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
 await t.test('status explains an unset limit while calls can complete without usage',async t=>{
  const p=await fixture(t,{simple:true});
  const file='.ai/harness-orchestration.json';
  const status=()=>{
   const result=p.cli(['orchestration','status']);
   assert.equal(result.status,0,result.stderr);
   return JSON.parse(result.stdout);
  };
  const before=p.read(file);
  const unset=status();
  assert.equal(unset.budget.tokens,null);
  assert.match(unset.tokenBudgetNotice,/\.ai\/harness-orchestration\.json.*budget\.tokens/);
  assert.equal(p.read(file),before);
  const host=adapter([typo],{unobservedRole:'primary'});
  const row=await runMockDevelopment(p.project,'Fix the typo in the discount label.',host);
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.usage.totalTokens,null);
  assert.equal(row.orchestration.budget.tokens,null);
  assert.equal(row.orchestration.budgetStatus.remainingTokens,null);
  assert.equal(Object.hasOwn(row.orchestration.budget,'tokenBudgetNotice'),false);
  budget(p,100);
  const limited=status();
  assert.equal(limited.budget.tokens,100);
  assert.equal(Object.hasOwn(limited,'tokenBudgetNotice'),false);
 });
 await t.test('a direct edit with unobserved usage stays unapplied',async t=>{
  const p=await fixture(t,{simple:true});
  budget(p,100);
  const host=adapter([typo],{unobservedRole:'primary'});
  const row=await runMockDevelopment(p.project,'Fix the typo in the discount label.',host);
  assert.equal(row.reason,'ORCHESTRATION_TOKEN_BUDGET_EXHAUSTED_OR_UNOBSERVED');
  assert.equal(row.usage.totalTokens,null);
  assert.equal(p.read('src/label.txt'),'Dicount\r\n');
 });
 await t.test('a verified edit remains incomplete if reviewer usage is missing',async t=>{
  const p=await fixture(t);
  budget(p,100);
  const host=adapter([finding,edit(),edit(),review()],{unobservedRole:'reviewer'});
  const row=await runMockDevelopment(p.project,request,host);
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
  const row=await runMockDevelopment(p.project,'Fix the typo in the discount label.',host);
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.usage.totalTokens,10);
 });
 await t.test('observed usage above the configured limit blocks the edit',async t=>{
  const p=await fixture(t,{simple:true});
  budget(p,9);
  const row=await runMockDevelopment(p.project,'Fix the typo in the discount label.',adapter([typo]));
  assert.equal(row.reason,'ORCHESTRATION_TOKEN_BUDGET_EXHAUSTED_OR_UNOBSERVED');
  assert.equal(row.orchestration.budgetStatus.tokenExcess,1);
  assert.equal(p.read('src/label.txt'),'Dicount\r\n');
 });
});
