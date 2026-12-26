import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {processState,shutdownTrials} from './offline/shutdown-observation.mjs';
import {fileHash,hash as hashText} from '../lib/io.mjs';
import {createOrchestrationHost} from '../lib/orchestration-hosts.mjs';
import {workerProcess} from '../lib/orchestration-host-process.mjs';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {heldRequests,additionalHeldRequests,limitedRequest,universalBan,programApproval,programField} from './edit-authority-cases.mjs';

const program=String.raw`
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
const [flag,wire]=process.argv.slice(2);
const line=value=>console.log(JSON.stringify(value));
if(process.env.TEST_PROVIDER_SECRET||process.env.ORCA_TEST_TOKEN||process.env.HOME!==process.cwd()||fs.readdirSync('.').length)process.exit(40);
if(flag==='--jh-probe'){
 line({schema:1,protocol:wire,provider:'offline',account:'offline',fileAccess:'PACKET_ONLY',
  tools:mode==='weak'?'UNKNOWN':'DISABLED',network:'DENIED',independentSessions:!['single','p1-single'].includes(mode),modelSelection:false,models:[],version:'fixture-1'});
 process.exit(0);
}
function answer(text){
 const boundary=text.indexOf('\n{');
 const p=boundary<0?{}:JSON.parse(text.slice(boundary+1));
 if(p.proposalSha256)return {action:'accept',proposalSha256:p.proposalSha256,impact:p.candidate.impact,
  reason:'Accept the exact scoped proposal after checking its evidence.',edits:[]};
 if(text.startsWith('Act as the independent Explorer')){
  return {cause:'Recorded pricing calculation',uncertainty:'Project scope',
   findings:Object.entries(p.files).map(([file,source])=>({file,excerpt:source.trim()}))};
 }
 if(text.startsWith('Independently review')){
  return {verdict:'accept',reason:'Verified supplied code and acceptance',witnesses:p.editedFiles.map(file=>({file,evidence:p.files[file].trim()}))};
 }
 if(mode.startsWith('authority-')){
  const file=mode==='authority-program'?'calc.cjs':mode==='authority-note'?'note.txt':'side.txt';
  const program=file==='calc.cjs';
  const edit={file,before:program?'Pending review':'Draft caption',after:program?'Ready':'Ready caption'};
  return {decision:program?'review':'direct',impact:program?'runtime_behavior':'presentation_only',reason:'Controlled scope proposal.',
   edits:mode==='authority-mixed'?[{...edit,file:'note.txt'},edit]:[edit]};
 }
 if(mode.startsWith('p1-')){
  const runtime=!!p.previousCheck&&mode!=='p1-display';
  const before=runtime?'0.95':p.previousCheck?'Discount':'Dicount';
  const after=runtime?'0.90':p.previousCheck?'Order Discount':'Discount';
  return {decision:runtime?'review':'direct',impact:runtime?'runtime_behavior':'presentation_only',
   reason:'Synthetic label and calculation check.',edits:[{file:'src/order.mjs',before,after}]};
 }
 const file=text.includes('label.txt')?'src/label.txt':'src/order.mjs';
 return {decision:mode==='ok'?'direct':'review',impact:mode==='ok'?'presentation_only':'runtime_behavior',
  reason:'Scoped synthetic edit',edits:[{file,before:file.endsWith('.txt')?'Dicount':'0.95',after:file.endsWith('.txt')?'Discount':'0.90'}]};
}
const rl=createInterface({input:process.stdin});
let session;
rl.on('line',str=>{
 const e=JSON.parse(str);
 if(flag==='--jh-worker'){
  const scope={sessionId:e.sessionId,turnId:e.turnId};
  if(e.type==='cancel')return process.exit(0);
  if(mode==='tool'){line({type:'tool_call',...scope});return;}
  line({type:'started',...scope,model:'fixture-default'});
  if(mode==='hang')return;
  line({type:'result',...scope,id:'result-'+randomUUID(),output:answer(e.prompt),tokens:mode==='budget'?10:40});
  return;
 }
 if(flag==='--jh-claude'){
  session=process.argv[process.argv.indexOf('--session-id')+1];
  if(process.argv[process.argv.indexOf('--tools')+1]!==''||!process.argv.includes('--restricted')||!process.argv.includes('--no-session-persistence'))process.exit(41);
  line({type:'system',subtype:'init',session_id:session,model:'fixture-default',tools:['StructuredOutput'],plugins:[],mcp_servers:[]});
  line({type:'assistant',session_id:session,message:{content:[{type:'tool_use',name:'StructuredOutput',id:'response-schema'}]}});
  line({type:'user',session_id:session,message:{content:[{type:'tool_result',tool_use_id:'response-schema',content:'not provider tokens'}]}});
  line({type:'result',subtype:'success',is_error:false,session_id:session,uuid:session,structured_output:answer(e.message.content[0].text),
   modelUsage:{'fixture-default':mode==='attested-usage'?{inputTokens:21,outputTokens:2,cacheCreationInputTokens:4,cacheReadInputTokens:5}:{}},
   usage:{input_tokens:21,output_tokens:2,cache_creation_input_tokens:4,cache_read_input_tokens:5}});
  return;
 }
 if(flag!=='--jh-acp'||!['acp','--acp'].includes(wire)||e.jsonrpc!=='2.0')process.exit(42);
 if(wire==='acp'&&(!process.argv.includes('--process-per-session')||!process.argv.includes('--sandbox')))process.exit(45);
 if(wire==='--acp'&&process.argv[process.argv.indexOf('--approval-mode')+1]!=='default')process.exit(46);
 const reply=result=>line({jsonrpc:'2.0',id:e.id,result});
 if(e.method==='initialize'){
  if(Object.keys(e.params.clientCapabilities).length)process.exit(43);
  return reply({protocolVersion:1});
 }
 if(e.method==='session/new'){
  if(e.params.cwd!==process.cwd()||e.params.mcpServers.length)process.exit(44);
  session=randomUUID();
  line({jsonrpc:'2.0',method:'session/update',params:{sessionId:session,update:{sessionUpdate:'available_commands_update',availableCommands:[]}}});
  return reply({sessionId:session});
 }
 if(e.method==='session/prompt'){
  if(mode==='permission')return line({jsonrpc:'2.0',id:199,method:'session/request_permission',params:{sessionId:session}});
  line({jsonrpc:'2.0',method:'session/update',params:{sessionId:session,update:{sessionUpdate:'agent_message_chunk',
   content:{type:'text',text:JSON.stringify(answer(e.params.prompt[0].text))}}}});
  return reply({stopReason:'end_turn'});
 }
 if(e.method==='session/cancel')return process.exit(0);
});
`;

test('T06 default budget completes independent investigation groups and a mandatory review',async t=>{
 for(const count of [1,2,3])await t.test(`${count} investigation groups`,t=>{
 const f=fixture(t,'worker-rpc','complex');
 const runtime=path.dirname(f.entry);
 materializeRuntime(runtime);
 const exec=(entry,args)=>spawnSync(process.execPath,[entry,'--project',f.project,...args],{
  cwd:f.project,encoding:'utf8',windowsHide:true,
 });
 function put(file,value){const target=path.join(f.project,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,value);}
 assert.equal(exec(path.join(runtime,'setup.mjs'),[]).status,0);
 put('README.md','Synthetic order and cart pricing checks for delegated role isolation and guarded completion.');
 put('src/cart.mjs','export const cart = amount => amount * 0.90;\n');
 put('src/order.mjs','export const order = amount => amount * 0.95;\n');
 put('notes/rules.txt','Both paths apply the same discount.');
 put('tests/discount.mjs',"import assert from 'node:assert/strict'; import {cart} from '../src/cart.mjs'; import {order} from '../src/order.mjs'; assert.equal(cart(100),90); assert.equal(order(100),90);");
 const groups=[['src/cart.mjs'],['src/order.mjs'],['notes/rules.txt']];
 put('.ai/harness-develop.json',JSON.stringify({client:'claude',editable:['src/cart.mjs','src/order.mjs'],context:['notes/rules.txt'],
  investigationGroups:groups.slice(0,count),check:'tests/discount.mjs',acceptance:'Both pricing paths apply 10 percent discount.',review:'required'}));
 const enabled=exec(f.entry,['orchestration','enable','claude','--allow-host','local-worker',f.settings.host.sha256]);
 assert.equal(enabled.status,0,enabled.stderr);
 put('.ai/harness-orchestration.json',JSON.stringify({...JSON.parse(enabled.stdout),entry:undefined,guidance:undefined,budget:{concurrency:2}}));
 const result=exec(f.entry,['orchestration','run','Fix the discount calculation mismatch between the cart and order quotes.']);
 assert.equal(result.status,0,result.stdout+result.stderr);
 const summary=JSON.parse(result.stdout);
 const record=JSON.parse(exec(f.entry,['orchestration','result',summary.requestId]).stdout);
 assert.equal(record.orchestration.peakConcurrentWorkers,Math.min(2,count));
 assert.deepEqual(record.orchestration.roles.map(row=>row.role),[...groups.slice(0,count).map(()=> 'investigator'),'developer','reviewer']);
 assert.equal(new Set(record.orchestration.roles.map(row=>row.executionSessionSha256)).size,count+2);
 assert.deepEqual(summary.files,['src/order.mjs']);
 assert.deepEqual(summary.checks.map(row=>row.result),['FAIL','PASS']);
 assert.equal(summary.workerCount,count+2);
 assert.equal(summary.usage.observedTokens,(count+3)*40);
 assert.equal(record.result,'COMPLETE_LOCAL_VERIFIED');
 assert.equal(record.orchestration.dispatches,count+3);
 assert.equal(record.orchestration.sessionStarts,count+3);
 });
});

function fixture(t,protocol,mode='ok',dialect){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-host-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const project=path.join(root,'합성 경로');
 const entry=path.join(project,'.agents/j-harness/portable.mjs');
 const launcher=path.join(root,'approved-launcher.mjs');
 fs.writeFileSync(launcher,'const mode='+JSON.stringify(mode)+';\n'+program);
 fs.mkdirSync(path.join(project,'.ai'),{recursive:true});
 const config=path.join(project,'.ai/harness-worker-hosts.json');
 fs.writeFileSync(config,JSON.stringify({schema:1,hosts:[{id:'local-worker',protocol,launcher,sha256:fileHash(launcher),provider:'offline',account:'offline',dialect}]}));
 const sha256=fileHash(config);
 return {root,project,entry,launcher,config,settings:{provider:'local-worker',host:{id:'local-worker',sha256}}};
}

function observedExecutor(f,files){
 const preload=path.join(f.root,'observe.mjs'), log=path.join(f.root,'source-writes.jsonl');
 fs.copyFileSync(new URL('./edit-authority-observer.mjs',import.meta.url),preload);
 const exec=(entry,args,input)=>spawnSync(process.execPath,[...(input?['--import',pathToFileURL(preload).href]:[]),entry,'--project',f.project,...args],{
  cwd:f.project,encoding:'utf8',windowsHide:true,input,
  ...(input?{env:{...process.env,JH_TEST_AUTHORITY_OBSERVER:JSON.stringify({project:f.project,files,log})}}:{}),
 });
 return {exec,writes:()=>fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)):[]};
}

test('request authority holds installed CLI edits before worker or write',async t=>{
 for(const [name,request] of [...heldRequests,...additionalHeldRequests])await t.test(name,t=>{
  const f=fixture(t,'worker-rpc','complex');
  const runtime=path.dirname(f.entry);
  materializeRuntime(runtime);
  const {exec,writes}=observedExecutor(f,['src/order.mjs','tests/check.mjs']);
  const put=(file,value)=>{
   const target=path.join(f.project,file);
   fs.mkdirSync(path.dirname(target),{recursive:true});
   fs.writeFileSync(target,value);
   return target;
  };
  assert.equal(exec(path.join(runtime,'setup.mjs'),[]).status,0);
  put('README.md','Synthetic pricing project with a registered acceptance check. Run node tests/check.mjs from the project directory to verify the local pricing calculation and inspect the result.\n');
  const source=put('src/order.mjs','export const order = amount => amount * 0.95;\n');
  const check=put('tests/check.mjs',"import assert from 'node:assert/strict'; import {order} from '../src/order.mjs'; assert.equal(order(100),90);");
  put('.ai/harness-develop.json',JSON.stringify({client:'terminal',editable:['src/order.mjs'],check:'tests/check.mjs',
   acceptance:'The order factor is 0.90.',review:'required'}));
  const enabled=exec(f.entry,['orchestration','enable','terminal','--allow-host','local-worker',f.settings.host.sha256]);
  assert.equal(enabled.status,0,enabled.stdout+enabled.stderr);
  const before=[fileHash(source),fileHash(check)];
  const result=exec(f.entry,['orchestration','run','--stdin'],JSON.stringify({request}));
  const row=JSON.parse(result.stdout);
  const stored=JSON.parse(exec(f.entry,['orchestration','result',row.requestId]).stdout);
  const observed={result:row.result,reason:row.reason,stop:row.stop?.code,calls:stored.calls?.length??0,writes:stored.edits?.length??0,
   writePreflights:stored.timeline?.filter(event=>event.stage==='EDIT_PREFLIGHT').length??0,
   sourceIntact:fileHash(source)===before[0],checkIntact:fileHash(check)===before[1],exit:result.status};
  t.diagnostic(JSON.stringify(observed));
  assert.equal(observed.exit,3);
  assert.ok(['EDIT_PROHIBITED','REQUEST_CONDITION_UNCONFIRMED'].includes(observed.stop));
  assert.equal(observed.calls,0);
  assert.equal(observed.writes,0);
  assert.equal(observed.writePreflights,0);
  assert.deepEqual(writes(),[]);
  assert.ok(observed.sourceIntact&&observed.checkIntact);
  assert.equal(stored.result,'UNKNOWN_REQUEST_ID');
 });
});

test('installed CLI protects the entire submitted batch and accepts program conditions',async t=>{
 const cases=[['universal-example',universalBan,'side',false,0],['scope-wrong',limitedRequest,'side',false,1],
  ['scope-mixed',limitedRequest,'mixed',false,1],['scope-grant',limitedRequest,'note',true],
  ['only-after-file','Update note.txt only. Please leave the rest of the project intact.','side',false,1],
  ['program-approval',programApproval,'program',true],['program-field',programField,'program',true],
  ['program-only-if','Update calc.cjs. Preserve behavior so it displays Ready only if the approved field is true.','program',true],
  ['quoted-content','Update note.txt now. An illustrative example was “Do not edit any files”.','note',true]];
 for(const [name,request,mode,passes,calls] of cases)await t.test(name,t=>{
  const f=fixture(t,'worker-rpc','authority-'+mode), program=mode==='program';
  const runtime=path.dirname(f.entry), files=program?['calc.cjs']:['note.txt','side.txt'];
  const check='tests/check.mjs', file=program?'calc.cjs':mode==='note'?'note.txt':'side.txt';
  materializeRuntime(runtime);
  const {exec,writes}=observedExecutor(f,[...files,check]);
  assert.equal(exec(path.join(runtime,'setup.mjs'),[]).status,0);
  const put=(file,text)=>{const target=path.join(f.project,file); fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,text);};
  put('README.md','Run node tests/check.mjs to verify the authorized synthetic edit and inspect the result.');
  for(const name of files)put(name,program?"module.exports=invoice=>invoice.approved?'Pending review':'Pending';\n":'Draft caption\n');
  put(check,program?"import assert from 'node:assert/strict';import calc from '../calc.cjs';assert.equal(calc({approved:true}),'Ready');assert.equal(calc({approved:false}),'Pending');":
   "import assert from 'node:assert/strict';import fs from 'node:fs';assert.equal(fs.readFileSync("+JSON.stringify(file)+",'utf8'),'Ready caption\\n');");
  put('.ai/harness-develop.json',JSON.stringify({client:'terminal',editable:files,check,acceptance:'Verify the registered expected result.',review:program?'required':'auto'}));
  assert.equal(exec(f.entry,['orchestration','enable','terminal','--allow-host','local-worker',f.settings.host.sha256]).status,0);
  const hash=name=>fileHash(path.join(f.project,name)), before=Object.fromEntries([...files,check].map(name=>[name,hash(name)]));
  const raw=exec(f.entry,['orchestration','run','--stdin'],JSON.stringify({request}));
  const row=JSON.parse(raw.stdout);
  const stored=JSON.parse(exec(f.entry,['orchestration','result',row.requestId]).stdout);
  const distinct=writes();
  const ledger=path.join(f.project,'.jh-artifacts/j-harness-core/events.jsonl');
  const handoffs=fs.existsSync(ledger)?fs.readFileSync(ledger,'utf8').trim().split('\n').filter(line=>JSON.parse(line).kind==='handoff').length:0;
  t.diagnostic(JSON.stringify({name,result:row.result,reason:row.reason,calls:stored.calls?.length??0,writes:distinct,handoffs}));
  assert.equal(raw.status,passes?0:3,raw.stdout+raw.stderr);
  assert.equal(handoffs,passes?1:0);
  assert.deepEqual(distinct,passes?[{kind:'temporary',file},{kind:'replacement',file}]:[]);
  assert.deepEqual([...files,check].filter(name=>hash(name)!==before[name]),passes?[file]:[]);
  if(!passes)assert.equal(stored.calls?.length??0,calls);
  if(program){assert.equal(row.review,'ACCEPTED');assert.deepEqual(row.checks.map(check=>check.result),['FAIL','PASS']);}
 });
});

test('P1 rework installed CLI records a hold and cannot reuse an unproven direct repair',async t=>{
 const cases=[
  {name:'constraint',goal:'할인 표시의 오타만 수정해 줘. 계산식은 그대로 유지해 줘.',reason:'MANAGED_DEVELOPMENT_REQUEST_SCOPE_CONFLICT'},
  {name:'allowed',reason:'MANAGED_DEVELOPMENT_REPAIR_REQUIRES_REVIEW_HANDOFF'},
  {name:'calls',budget:{calls:2},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'sessions',budget:{sessionStarts:1},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'tokens',budget:{tokens:80},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'single',host:'p1-single',reason:'ORCHESTRATION_HOST_INDEPENDENT_REVIEW_REQUIRED'},
  {name:'required',policy:'required'},
  {name:'required-low',policy:'required',budget:{calls:2},reason:'ORCHESTRATION_REQUIRED_REVIEW_BUDGET_UNAVAILABLE'},
  {name:'legacy-repair',host:'p1-display',word:true},
  {name:'legacy-normal',host:'p1-display',word:true,firstPass:true},
 ];
 for(const c of cases)await t.test(c.name,t=>{
  const f=fixture(t,'worker-rpc',c.host??'p1-runtime');
  const runtime=path.dirname(f.entry);
  materializeRuntime(runtime);
  const exec=(entry,args,input)=>spawnSync(process.execPath,[entry,'--project',f.project,...args],{
   cwd:f.project,encoding:'utf8',windowsHide:true,input,
  });
  const cli=(args,input)=>exec(f.entry,args,input);
  const put=(name,bytes)=>{const file=path.join(f.project,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);};
  assert.equal(exec(path.join(runtime,'setup.mjs'),[]).status,0);
  const initial="export const label = 'Dicount';\nexport const price = amount => amount * 0.95;\n";
  put('README.md','Synthetic order label and numeric check for registered review before editing. Run the existing order check to confirm the requested project behavior.');
  put('src/order.mjs',initial);
  const check="import assert from 'node:assert/strict'; import {label,price} from '../src/order.mjs';"+
   " assert.equal(label,"+JSON.stringify(c.word&&!c.firstPass?'Order Discount':'Discount')+"); assert.equal(price(100),"+(c.word?'95':'90')+");";
  put('tests/order.mjs',check);
  put('.ai/harness-develop.json',JSON.stringify({client:'codex',editable:['src/order.mjs'],check:'tests/order.mjs',
   review:c.policy??'auto',acceptance:'Correct the label and respect the authorized scope.'}));
  const enable=cli(['orchestration','enable','terminal','--allow-host','local-worker',f.settings.host.sha256]);
  assert.equal(enable.status,0,enable.stdout+enable.stderr);
  const settings='.ai/harness-orchestration.json';
  put(settings,JSON.stringify({...JSON.parse(fs.readFileSync(path.join(f.project,settings),'utf8')),budget:c.budget??{}}));
  const request=c.goal??(c.word?'Fix the typo in the discount label.':
   'Fix the typo in the label and correct the unit price calculation if verification requires it.');
  const submit=requestId=>cli(['orchestration','run','--stdin'],JSON.stringify({request,...(requestId?{requestId}:{})}));
  const first=submit();
  const row=JSON.parse(first.stdout);
  const readback=cli(['orchestration','result',row.requestId]);
  const archive=JSON.parse(readback.stdout);
  const replay=submit(row.requestId);
  const replayed=JSON.parse(replay.stdout);
  const actual=fs.readFileSync(path.join(f.project,'src/order.mjs'),'utf8');
  t.diagnostic(JSON.stringify({reworkCase:'cli-'+c.name,result:row.result,reason:row.reason??null,review:row.review,decision:row.decision,
   impact:archive.impact,finalObservedImpact:archive.finalObservedImpact,roles:archive.calls.map(r=>r.role),checks:row.checks.map(r=>r.result),before:hashText(initial),after:hashText(actual),
   code:first.status,resultCode:readback.status,replayCode:replay.status,replayVerified:replayed.replayVerified,proposals:archive.proposals,pendingChanges:archive.pendingChanges,
   usage:archive.usage,promptBytes:archive.calls.map(r=>r.promptBytes)}));
  assert.equal(readback.status,0);
  assert.equal(archive.recordKind,'HISTORICAL');
  assert.equal(archive.currentValidity.verified,!c.reason);
  assert.equal(archive.result,row.result);
  assert.equal(archive.review,row.review);
  assert.equal(archive.impact,row.impact);
  assert.equal(archive.finalObservedImpact,row.finalObservedImpact);
  assert.deepEqual(archive.proposals,row.proposals);
  assert.deepEqual(archive.pendingChanges,row.pendingChanges);
  assert.equal(first.status,c.reason?3:0);
  assert.equal(replay.status,c.reason?3:0);
  if(c.reason){
   assert.equal(row.reason,c.reason);
   assert.equal(actual,initial.replace('Dicount','Discount'));
   assert.equal(archive.edits.length,1);
   assert.equal(archive.checks.some(r=>r.phase==='retry'),false);
   assert.equal(archive.calls.some(r=>r.role==='reviewer'),false);
  }else{
   assert.equal(archive.review,c.word?'NOT_REQUIRED':'ACCEPTED');
   assert.equal(actual,c.word?initial.replace('Dicount',c.firstPass?'Discount':'Order Discount'):
    initial.replace('Dicount','Discount').replace('0.95','0.90'));
   assert.equal(replayed.replayVerified,true);
   if(c.word){
    delete archive.proposals;
    const file=path.join(f.project,'.jh-artifacts','j-harness-core','orchestration',row.requestId+'.json');
    fs.writeFileSync(file,JSON.stringify(archive));
    const legacy=submit(row.requestId), prior=JSON.parse(legacy.stdout);
    t.diagnostic(JSON.stringify({reworkCase:'cli-'+c.name+'-without-proposal-proof',code:legacy.status,
     replayVerified:prior.replayVerified,reason:prior.reason,after:hashText(actual),repairs:archive.repairs}));
    assert.equal(legacy.status,c.firstPass?0:3);
    assert.equal(prior.replayVerified,Boolean(c.firstPass));
   }
  }
 });
});

test('ReReview C CLI and archived review decisions agree when a budget blocks review',async t=>{
 const budgets=Object.fromEntries(['auto','required'].map(policy=>[policy,[{calls:2},{calls:3},{calls:4}]]));
 budgets.required.push({tokens:30});
 for(const [policy,list] of Object.entries(budgets))for(const budget of list)await t.test(JSON.stringify({policy,budget}),t=>{
  const f=fixture(t,'worker-rpc','budget');
  const runtime=path.dirname(f.entry);
  materializeRuntime(runtime);
  const exec=(entry,args)=>spawnSync(process.execPath,[entry,'--project',f.project,...args],{
   cwd:f.project,encoding:'utf8',windowsHide:true,
  });
  const put=(name,bytes)=>{
   const file=path.join(f.project,name);
   fs.mkdirSync(path.dirname(file),{recursive:true});
   fs.writeFileSync(file,bytes);
  };
  assert.equal(exec(path.join(runtime,'setup.mjs'),[]).status,0);
  put('README.md','Synthetic project that compares CLI and durable review states with a limited budget.');
  put('src/cart.mjs','export const cart = amount => amount * 0.90;\n');
  const original='export const order = amount => amount * 0.95;\n';
  put('src/order.mjs',original);
  put('tests/discount.mjs',"import assert from 'node:assert/strict'; import {order} from '../src/order.mjs'; assert.equal(order(100),90);");
  put('.ai/harness-develop.json',JSON.stringify({client:'claude',editable:['src/cart.mjs','src/order.mjs'],
   check:'tests/discount.mjs',acceptance:'Apply a ten percent discount.',review:policy}));
  const cli=(...args)=>exec(f.entry,['orchestration',...args]);
  const enabled=cli('enable','claude','--allow-host','local-worker',f.settings.host.sha256);
  assert.equal(enabled.status,0,enabled.stderr);
  put('.ai/harness-orchestration.json',JSON.stringify({...JSON.parse(enabled.stdout),entry:undefined,guidance:undefined,budget}));
  const run=cli('run','Find the cause of the discount mismatch between cart and order and fix it.');
  const summary=JSON.parse(run.stdout);
  const archive=JSON.parse(cli('result',summary.requestId).stdout);
  const success=budget.calls===4;
  const undecided=policy==='auto'&&budget.calls===2;
  t.diagnostic(JSON.stringify({policy,budget,exit:run.status,review:summary.review,saved:archive.review,reason:archive.reason,
   decision:archive.decision??null,decisionSource:archive.decisionSource??null,edits:archive.edits.length,checks:archive.checks.map(row=>row.result),
   roles:archive.calls.map(call=>call.role),beforeSha256:hashText(original),fileSha256:fileHash(path.join(f.project,'src/order.mjs'))}));
  assert.equal(run.status,success?0:3);
  assert.equal(summary.review,success?'ACCEPTED':undecided?'UNDECIDED':'PENDING');
  assert.equal(archive.review,summary.review);
  assert.equal(summary.decision,undecided?undefined:'REVIEW');
  assert.equal(summary.decisionSource,archive.decisionSource);
  assert.equal(summary.decisionSource,undecided?undefined:budget.calls===2?'PROJECT_REQUIRED':'PREIMPLEMENTATION_DELEGATION');
  assert.equal(archive.edits.length,success?1:0);
  assert.equal(archive.checks.length,success?2:0);
  assert.equal(fs.readFileSync(path.join(f.project,'src/order.mjs'),'utf8'),success?original.replace('0.95','0.90'):original);
 });
});

test('T03 process role adapters exercise Claude streams, AGY and Gemini ACP framing, and the generic worker protocol',async t=>{
 for(const [protocol,dialect] of [['worker-rpc'],['claude-stream'],['acp','agy'],['acp','gemini']])await t.test(dialect??protocol,async t=>{
  const f=fixture(t,protocol,'ok',dialect);
  const host=await createOrchestrationHost(f.project,f.settings,{});
  const info=await host.discover();
  assert.equal(info.capabilities.independentSessions,true);
  const pick={model:null,effort:null};
  const first=await host.open(pick), second=await host.open(pick);
  const x={},y={};
  assert.equal((await host.turn(first,'Fix the typo in label.txt',{type:'object'},pick,x)).edits[0].after,'Discount');
  await host.turn(second,'Fix the typo in label.txt',{type:'object'},pick,y);
  assert.ok(x.started&&x.completion==='completed'&&x.resultItemId);
  assert.notEqual(x.executionSession,y.executionSession);
  assert.equal(x.usage?.totalTokens??null,{acp:null,'claude-stream':32,'worker-rpc':40}[protocol]);
  assert.equal(x.providerEffectiveModel??null,null);
 });
});

test('ReReview E Claude effective model requires complete matching per-model counters',async t=>{
 const f=fixture(t,'claude-stream','attested-usage');
 const host=await createOrchestrationHost(f.project,f.settings,{});
 await host.discover();
 const pick={model:null,effort:null};
 const call={};
 await host.turn(await host.open(pick),'Fix the typo in label.txt',{type:'object'},pick,call);
 assert.equal(call.providerEffectiveModel,'fixture-default');
 assert.equal(call.usage.totalTokens,32);
});

test('T09/T17 denial, cancellation, mismatched pin and unknown tool boundary block completion',async t=>{
 for(const [protocol,mode,error] of [['acp','permission','TOOL_ACTIVITY_FORBIDDEN'],['worker-rpc','tool','PROTOCOL_INVALID'],
  ['worker-rpc','weak','BOUNDARY_UNCONFIRMED'],['worker-rpc','hang','CANCELLED_OR_DEADLINE']])await t.test(mode,async t=>{
  const f=fixture(t,protocol,mode);
  const controller=new AbortController();
  const host=await createOrchestrationHost(f.project,f.settings,{signal:controller.signal});
  if(mode==='weak'){await assert.rejects(host.discover(),new RegExp(error));return;}
  await host.discover();
  const pick={model:null,effort:null}, thread=await host.open(pick), call={};
  if(mode==='hang'){
   const timer=setInterval(()=>{if(call.started){clearInterval(timer);controller.abort();}},20);
   t.after(()=>clearInterval(timer));
  }
  await assert.rejects(host.turn(thread,'Fix the typo in label.txt',{type:'object'},pick,call),new RegExp(error));
  assert.equal(call.completion,undefined);
  fs.appendFileSync(f.config,'\n');
  await assert.rejects(host.discover(),/APPROVAL_CHANGED/);
 });
});

test('worker cancellation and deadline close a process that ignores termination',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-worker-cancel-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const launcher=path.join(root,'worker.mjs');
 const writer="import fs from 'node:fs'; const [activity]=process.argv.slice(1); "+
  "process.on('SIGTERM',()=>{}); fs.writeFileSync(activity,''); console.log(JSON.stringify({pid:process.ppid,descendant:process.pid})); "+
  "const timer=setInterval(()=>fs.appendFileSync(activity,'.'),25); setTimeout(()=>clearInterval(timer),6000);";
 fs.writeFileSync(launcher,`import {spawn} from 'node:child_process'; process.on('SIGTERM',()=>{});
  spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(writer)},process.argv[2]],{stdio:'inherit',windowsHide:true});
  setTimeout(()=>{},6000);`);
 for(let trial=1;trial<=shutdownTrials;trial++)for(const abort of [true,false])await t.test((abort?'cancel':'deadline')+' '+trial,async t=>{
  const controller=new AbortController();
  const activity=path.join(root,(abort?'cancel':'deadline')+'-'+trial);
  let pid,descendant,cancelAt;
  const start=performance.now();
  const options={signal:controller.signal,timeout:2000,onEvent(event){
   ({pid,descendant}=event);
   if(abort){cancelAt=performance.now();controller.abort();}
  }};
  if(abort)options.onCancel=()=>{};
  const error=await workerProcess({launcher},[activity],options).then(()=>null,error=>error);
  const settled=performance.now();
  const parent=processState(pid), child=processState(descendant);
  const before=fs.existsSync(activity)?fs.readFileSync(activity,'utf8'):null;
  await delay(300);
  const changed=fs.existsSync(activity)?fs.readFileSync(activity,'utf8')!==before:null;
  const reason=/^[A-Z_]+$/.test(error?.message??'')?error.message:null;
  t.diagnostic(JSON.stringify({shutdown:'worker',trial,mode:abort?'cancel':'deadline',reason,
   sinceLaunchMs:Math.round(settled-start),sinceSignalMs:cancelAt===undefined?null:Math.round(settled-cancelAt),
   parent,descendant:child,changedAfterReturn:changed}));
  assert.equal(error?.message,abort?'ORCHESTRATION_CANCELLED_OR_DEADLINE':'ORCHESTRATION_HOST_TIMEOUT_AMBIGUOUS');
  assert.ok(pid&&descendant,'worker and descendant must start before termination');
  assert.ok(settled-start<5000,'must settle before the worker exits on its own');
  assert.equal(parent,'GONE');
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  if(process.platform==='win32')assert.equal(child,'GONE');
  if(process.env.JH_TEST_NON_REAPING_INIT==='1'){
   const stat=fs.readFileSync(`/proc/${descendant}/stat`,'utf8');
   assert.deepEqual(stat.slice(stat.lastIndexOf(')')+2).split(' ').slice(0,3),['Z','1',String(pid)]);
   t.diagnostic(`${abort?'Cancellation':'Deadline'} confirmed the stopped worker while its descendant remained a zombie.`);
  }
  assert.equal(changed,false);
 });
});

test('T04/T12/T17 installed CLI accepts offline pinned host, Python check and single-session review hold',async t=>{
 const python=process.env.JH_TEST_PYTHON;
 for(const mode of ['ok','middle','single'])await t.test(mode,async t=>{
  const f=fixture(t,'worker-rpc',mode);
  const runtime=path.dirname(f.entry);
  materializeRuntime(runtime);
  const exec=(entry,args,{input}={})=>spawnSync(process.execPath,[entry,'--project',f.project,...args],{
   cwd:f.project,encoding:'utf8',windowsHide:true,input,env:{...process.env,ORCA_TEST_TOKEN:'not-a-token',TEST_PROVIDER_SECRET:'not-a-secret-vault'},
  });
  function put(file,value){const target=path.join(f.project,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,value);}
  assert.equal(exec(path.join(runtime,'setup.mjs'),[]).status,0);
  const simple=mode==='ok';
  put('README.md','Synthetic test project for role isolation, provider gating, and preserving Windows or POSIX paths.');
  put(simple?'src/label.txt':'src/order.mjs',simple?'Dicount\r\n':'export const price = amount => amount * 0.95;\n');
  const usePython=Boolean(python&&simple);
  const file=usePython?'tests/check.py':'tests/check.mjs';
  put(file,usePython?"from pathlib import Path\nassert Path('src/label.txt').read_bytes()==b'Discount\\r\\n'\n":
   simple?"import assert from 'node:assert/strict'; import fs from 'node:fs'; assert.equal(fs.readFileSync('src/label.txt','utf8'),'Discount\\r\\n');":
    "import assert from 'node:assert/strict'; import {price} from '../src/order.mjs'; assert.equal(price(100),90);");
  put('.ai/harness-develop.json',JSON.stringify({client:'claude',editable:[simple?'src/label.txt':'src/order.mjs'],
   acceptance:simple?'Fix the label only.':'Apply the 10 percent discount.',review:simple?'auto':'required',
   check:usePython?{file,mode:'executable',interpreter:python}:file}));
  const cli=(...args)=>exec(f.entry,['orchestration',...args]);
  const plan=cli('host-plan');
  assert.equal(JSON.parse(plan.stdout).sha256,f.settings.host.sha256);
  assert.equal(cli('enable','claude','--allow-host','local-worker','0'.repeat(64)).status,1);
  assert.equal(fs.existsSync(path.join(f.project,'CLAUDE.md')),false);
  assert.equal(cli('enable','claude','--allow-host','local-worker',f.settings.host.sha256).status,0);
  const result=exec(f.entry,['orchestration','run','--stdin'],{input:JSON.stringify({request:simple?'Fix the typo in the label.':'Fix the local discount rate.'})});
  const row=JSON.parse(result.stdout);
  assert.equal(result.status,mode==='single'?3:0,JSON.stringify(result));
  assert.equal(row.result,mode==='single'?'INCOMPLETE':'COMPLETE_LOCAL_VERIFIED');
  assert.equal(row.workerCount,mode==='middle'?2:0);
  if(mode!=='single')assert.equal(row.checks.at(-1).result,'PASS');
  if(mode==='middle'){
   const receipt=JSON.parse(cli('result',row.requestId).stdout);
   assert.deepEqual(receipt.orchestration.roles.map(role=>role.role),['developer','reviewer']);
   assert.equal(receipt.review,'ACCEPTED');
  }
  if(mode==='single'){
   assert.equal(row.reason,'ORCHESTRATION_HOST_INDEPENDENT_REVIEW_REQUIRED');
   assert.equal(row.stop.code,'REVIEW_UNAVAILABLE');
   assert.deepEqual(row.checks,[]);
   assert.deepEqual(row.files,[]);
   assert.equal(fs.readFileSync(path.join(f.project,'src/order.mjs'),'utf8'),'export const price = amount => amount * 0.95;\n');
  }
  if(simple){
   const request='Fix the typo in the label.';
   const submit=(requestId,text=request)=>exec(f.entry,['orchestration','run','--stdin'],{
    input:JSON.stringify({requestId,request:text}),
   });
   const same=submit(row.requestId);
   assert.equal(same.status,0,same.stdout+same.stderr);
   assert.equal(JSON.parse(same.stdout).result,'REQUEST_ALREADY_RECORDED');
   for(const [target,changed] of [['src/label.txt','Dicount\r\n'],[file,'// different registered check\n'],
    ['.ai/harness-develop.json',undefined],['.ai/harness-orchestration.json',undefined]]){
    const previous=fs.readFileSync(path.join(f.project,target),'utf8');
    put(target,changed??previous+'\n');
    const stale=submit(row.requestId);
    assert.equal(stale.status,3,stale.stdout+stale.stderr);
    assert.match(JSON.parse(stale.stdout).reason,/ORCHESTRATION_REPLAY_/);
    put(target,previous);
   }
   const conflict=submit(row.requestId,'Fix a different label typo.');
   assert.equal(conflict.status,3,conflict.stdout+conflict.stderr);
   assert.equal(JSON.parse(conflict.stdout).reason,'ORCHESTRATION_REQUEST_ID_CONFLICT');
   put('src/label.txt','Dicount\r\n');
   const fresh=submit(undefined);
   assert.equal(fresh.status,0,fresh.stdout+fresh.stderr);
   assert.notEqual(JSON.parse(fresh.stdout).requestId,row.requestId);
  }
  assert.equal(cli('disable').status,0);
  assert.equal(cli('recover').status,0);
  assert.equal(fs.existsSync(path.join(f.project,'CLAUDE.md')),false);
 });
});
