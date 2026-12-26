import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {materializeRuntime} from '../portable/build-runtime.mjs';

import {workspaceChangeExclusions} from '../portable/lib/structure.mjs';
import {configureNativeCodex,nativeRequestFile} from '../lib/native-codex-mailbox.mjs';
import {createNativeCodexExchange} from '../lib/native-codex-exchange.mjs';
import {chatReadOnly} from '../lib/managed-chat.mjs';
import {selectCodexModels} from '../lib/codex-development-host.mjs';
import {registerOfflineMock,runOfflineDevelopment,runOfflineStockExchange} from './offline-development.mjs';
import {heldRequests,additionalHeldRequests,limitedRequest,universalBan,programApproval,programField} from './edit-authority-cases.mjs';
import {observeSourceWrites} from './edit-authority-observer.mjs';

const check="import { strict as assert } from 'node:assert'; import { price } from '../src/amount.mjs'; assert.equal(price(10000),9000); assert.equal(price(0),0);";
const original='export const price = amount => amount * 0.95;\n';
async function fixture(t,review='auto'){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-develop-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const runtime=path.join(root,'.agents/j-harness');
 materializeRuntime(runtime);
 const setup=spawnSync(process.execPath,[path.join(runtime,'setup.mjs'),'--project',root],{encoding:'utf8'});
 assert.equal(setup.status,0,setup.stderr);
 const api=await import(new URL('../portable/lib/portable-context.mjs?fixture='+encodeURIComponent(root),import.meta.url));
 const ctx=api.configurePortable(runtime,root,workspaceChangeExclusions);
 assert.equal(api.portableStatus().projectBinding,'BOUND_VERIFIED');
 function put(file,value){
  const out=path.join(root,file);
  fs.mkdirSync(path.dirname(out),{recursive:true});
  fs.writeFileSync(out,typeof value==='string'?value:JSON.stringify(value));
 }
 put('README.md','This fixture checks the local price calculation. Use the configured Node test before completing the change.\n');
 put('src/amount.mjs',original);
 put('tests/price.mjs',check);
 put('.ai/harness-develop.json',{client:'codex',editable:['src/amount.mjs'],check:'tests/price.mjs',
  acceptance:'A 10 percent discount on 10000 yields 9000, with zero producing zero.',review});
 return {root,read:file=>fs.readFileSync(path.join(root,file),'utf8'),put,ctx};
}
function fake(responses,{onTurn}={}){
 let opens=0,turns=0;
 const calls=[];
 const host={
  discover:async()=>({models:[{id:'local-test-model',supportedReasoningEfforts:[{reasoningEffort:'medium'}]}],config:{model:'local-test-model'},catalogStatus:'AVAILABLE'}),
  open:async()=>({id:'fake-thread-'+(++opens),acceptedModel:'local-test-model'}),
  async turn(thread,prompt,schema,selection,receipt){
   calls.push({thread:thread.id,prompt});
   const value=responses[turns++];
   onTurn?.(turns);
   if(value instanceof Error)throw value;
   Object.assign(receipt,{requested:true,turnId:'fake-turn-'+turns,started:true,completion:'completed',resultItemId:'fake-item-'+turns});
   if(value?.verdict && value.file) return {verdict:value.verdict,reason:value.reason,witnesses:[{file:value.file,evidence:value.evidence}]};
   return value;
  },close(){},
 };
 return {host,calls,opens:()=>opens};
}
const offer=(from,to,decision='direct')=>({decision,impact:'presentation_only',reason:'Check amount calculation',edits:[{file:'src/amount.mjs',before:from,after:to}]});
const run=(project,host,goal='Fix the local price calculation and test the amount')=>{
 const mock=registerOfflineMock(host.host);
 return runOfflineDevelopment(project.root,goal,{primary:mock,worker:mock});
};

test('managed direct and independent review use one request and actual required checks',async t=>{
 await t.test('direct with no reviewer',async t=>{
  const p=await fixture(t);
  const labelCheck="import assert from 'node:assert/strict'; import {label,price} from '../src/amount.mjs'; assert.equal(label,'Discount'); assert.equal(price(100),95);";
  p.put('src/amount.mjs',"export const label = 'Dicount';\n"+original);
  p.put('tests/price.mjs',labelCheck);
  p.put('.ai/harness-develop.json',{client:'codex',editable:['src/amount.mjs'],check:'tests/price.mjs',
   acceptance:'The label says Discount and the price calculation stays unchanged.',review:'auto'});
  const a=fake([offer('Dicount','Discount')]);
  const row=await run(p,a,'Fix the typo in the discount label.');
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
  assert.equal(row.workerCount,0);
  assert.equal(a.opens(),1);
  assert.deepEqual(row.checks.map(c=>c.result),['FAIL','PASS']);
  assert.equal(p.read('tests/price.mjs'),labelCheck);
 });
 await t.test('original criterion and edited excerpt independently checked',async t=>{
  const p=await fixture(t,'required');
  const a=fake([offer('0.95','0.9'),{verdict:'accept',file:'src/amount.mjs',evidence:'amount * 0.9;',reason:'The registered check confirms the expected amount.'}]);
  const row=await run(p,a,'Fix the local price from 9500 to 9000');
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
  assert.equal(row.review,'ACCEPTED');
  assert.equal(row.workerCount,1);
  assert.equal(a.opens(),2);
  const prompt=a.calls[1].prompt;
  const packet=JSON.parse(prompt.slice(prompt.indexOf('\n{')+1));
  assert.equal(packet.request,'Fix the local price from 9500 to 9000');
  assert.deepEqual(packet.changes,[{file:'src/amount.mjs',before:original,after:original.replace('0.95','0.9')}]);
  assert.deepEqual(Object.keys(packet.files).sort(),['src/amount.mjs','tests/price.mjs']);
  assert.equal(JSON.parse(p.read('.jh-artifacts/j-harness-core/workflow.json')).finished,true);
 });
});
test('managed repair retries the same required check exactly once',async t=>{
 for(const [name,newAfter,status] of [['recovered','0.9','COMPLETE_LOCAL_VERIFIED'],['unresolved','0.92','INCOMPLETE']]){
  await t.test(name,async t=>{
   const p=await fixture(t,'required');
   const complete=status==='COMPLETE_LOCAL_VERIFIED';
   const replies=[offer('0.95','0.94'),offer('0.94',newAfter)];
   if(complete)replies.push({verdict:'accept',file:'src/amount.mjs',evidence:'amount * 0.9;',reason:'Matches both original cases.'});
   const a=fake(replies);
   const row=await run(p,a);
   assert.equal(row.repairs,1,JSON.stringify(row));
   assert.deepEqual(row.calls.map(call=>call.role),complete?['primary','primary_repair','reviewer']:['primary','primary_repair']);
   assert.equal(row.review,complete?'ACCEPTED':'PENDING');
   assert.equal(row.result,status);
   assert.deepEqual(row.checks.map(c=>c.result),['FAIL','FAIL',status==='INCOMPLETE'?'FAIL':'PASS']);
   assert.equal(new Set(row.checks.map(c=>c.commandSha256)).size,1);
   assert.equal(p.read('tests/price.mjs'),check);
   assert.equal(JSON.parse(p.read('.jh-artifacts/j-harness-core/workflow.json')).finished,status!=='INCOMPLETE');
  });
 }
});
test('passing after a repair restores the original bytes and cannot complete an edit request',async t=>{
 const p=await fixture(t,'required');
 p.put('tests/price.mjs',"import assert from 'node:assert/strict'; import { price } from '../src/amount.mjs'; assert.equal(price(100),95);");
 const a=fake([offer('0.95','0.90'),offer('0.90','0.95')]);
 const row=await run(p,a);
 assert.equal(row.result,'INCOMPLETE');
 assert.equal(row.reason,'MANAGED_DEVELOPMENT_NO_EFFECTIVE_CHANGE');
 assert.deepEqual(row.checks.map(check=>check.result),['PASS','FAIL','PASS']);
 assert.deepEqual(row.calls.map(call=>call.role),['primary','primary_repair']);
 assert.equal(p.read('src/amount.mjs'),original);
});
test('managed edits fail closed on concurrent changes, refusal, bad review and external boundaries',async t=>{
 await t.test('concurrent source update',async t=>{
  const p=await fixture(t);
  const a=fake([offer('0.95','0.9')],{onTurn(){p.put('src/amount.mjs',original+'// other editor\n');}});
  const row=await run(p,a);
  assert.equal(row.reason,'MANAGED_DEVELOPMENT_CONCURRENT_EDIT');
  assert.equal(p.read('src/amount.mjs'),original+'// other editor\n');
 });
 await t.test('unverified worker cannot satisfy required review',async t=>{
  const p=await fixture(t,'required');
  const refused=fake([offer('0.95','0.9'),new Error('CODEX_REQUEST_REJECTED:turn/start')]);
  const row=await run(p,refused);
  assert.equal(row.result,'INCOMPLETE');
  assert.equal(row.review,'PENDING');
  assert.equal(row.stop.code,'REVIEW_UNAVAILABLE');
  assert.equal(row.sourceDisposition,'ORIGINAL_RESTORED');
  assert.equal(p.read('src/amount.mjs'),original);
  assert.equal(JSON.parse(p.read('.jh-artifacts/j-harness-core/workflow.json')).finished,false);
 });
 await t.test('wrong source witness is not accepted',async t=>{
  const p=await fixture(t,'required');
  const row=await run(p,fake([offer('0.95','0.9'),{verdict:'accept',file:'src/amount.mjs',evidence:'amount * 0.8',reason:'Different proof'}]));
  assert.equal(row.reason,'CODEX_REVIEW_EVIDENCE_MISMATCH');
 });
 await t.test('external request blocked before the host',async t=>{
  const p=await fixture(t);
  await assert.rejects(run(p,fake([]),'Deploy the product and push the changes to GitHub'),/REQUIRES_EXISTING_REVIEW_PATH/);
  assert.equal(p.read('src/amount.mjs'),original);
 });
});
test('Codex model decisions honor the configuration and a changed or missing catalog',()=>{
 const model=(id,list,isDefault=false)=>({id,isDefault,supportedReasoningEfforts:list.map(reasoningEffort=>({reasoningEffort}))});
 const first=[model('current',['low','medium'],true),model('frontier',['medium','xhigh'])];
 assert.equal(selectCodexModels(first,{},true).primary.model,'frontier');
 assert.equal(selectCodexModels(first,{},true).reviewer.model,'current');
 assert.equal(selectCodexModels(first,{model:'current',model_reasoning_effort:'low'},true).primary.model,'current');
 const changed=first.slice(0,1);
 assert.equal(selectCodexModels(changed,{},true).primary.model,'current');
 assert.throws(()=>selectCodexModels(changed,{model:'frontier'},true),/UNAVAILABLE/);
 assert.equal(selectCodexModels([],{},true).reviewer.model,null);
});

test('review rejection reuses one reviewer and repeats the original required check after one repair',async t=>{
 const p=await fixture(t,'required');
 const a=fake([
  offer('0.95','0.9'),
  {verdict:'reject',file:'src/amount.mjs',evidence:'amount * 0.9',reason:'Recheck the selected rate using the agreed fixed decimal representation.'},
  offer('0.9','0.90'),
  {verdict:'accept',file:'src/amount.mjs',evidence:'amount * 0.90',reason:'The same test passed after the correction.'},
 ]);
 const row=await run(p,a);
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
 assert.equal(row.workerCount,1);
 assert.equal(row.repairs,1);
 assert.equal(a.opens(),2);
 assert.equal(a.calls[1].thread,a.calls[3].thread);
 assert.deepEqual(row.checks.map(c=>c.result),['FAIL','PASS','PASS']);
 assert.equal(new Set(row.checks.map(c=>c.commandSha256)).size,1);
 assert.equal(p.read('tests/price.mjs'),check);
});

test('two registered source files are committed together and covered by the original check',async t=>{
 const p=await fixture(t);
 const check2=check+" import {total} from '../src/checkout.mjs'; assert.equal(total(10000),9000);";
 p.put('src/checkout.mjs','export const total = amount => amount * 0.975;\n');
 p.put('tests/price.mjs',check2);
 p.put('.ai/harness-develop.json',{client:'codex',editable:['src/amount.mjs','src/checkout.mjs'],
  check:'tests/price.mjs',acceptance:'The two local amounts are 9000 on 10000.'});
 const first=offer('0.95','0.9');
 first.edits.push({file:'src/checkout.mjs',before:'0.975',after:'0.9'});
 const row=await run(p,fake([first,{verdict:'accept',witnesses:[{file:'src/amount.mjs',evidence:'amount * 0.9;'},{file:'src/checkout.mjs',evidence:'amount * 0.9;'}],reason:'Both checked'}]));
 assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
 assert.deepEqual(row.edits.map(edit=>edit.file),['src/amount.mjs','src/checkout.mjs']);
 assert.deepEqual(row.reviewEvidence.map(row=>row.file),['src/amount.mjs','src/checkout.mjs']);
 assert.equal(row.workerCount,1);
 assert.deepEqual(row.checks.map(c=>c.result),['FAIL','PASS']);
 assert.equal(p.read('tests/price.mjs'),check2);
});

test('chat rejects explicit no-edit and explanation-only requests at the mutation gate',()=>{
 assert.ok(chatReadOnly('코드는 수정하지 말고 설명해 줘.'));
 assert.ok(chatReadOnly('할인 방법은 설명만 해 줘.'));
 assert.ok(chatReadOnly("Do not change the project."));
 assert.ok(!chatReadOnly('주문 확인 화면의 10% 할인 계산을 고쳐 줘.'));
});

test('review evidence must witness a changed value or the removed text',async t=>{
 await t.test('unchanged return token does not prove the calculation change',async t=>{
  const p=await fixture(t,'required');
  const before='export function price(amount) { return amount * 0.95; }\n';
  p.put('src/amount.mjs',before);
  const a=fake([offer('0.95','0.90','review'),{verdict:'accept',reason:'This token exists both before and after.',
   file:'src/amount.mjs',evidence:'return'}]);
  const row=await run(p,a);
  assert.equal(row.reason,'CODEX_REVIEW_EVIDENCE_MISMATCH');
  assert.equal(row.sourceDisposition,'ORIGINAL_RESTORED');
  assert.equal(p.read('src/amount.mjs'),before);
 });
 await t.test('deletion-only witness can quote removed text',async t=>{
  const p=await fixture(t,'required');
  const a=fake([offer('0.95','0.9','review'),{verdict:'accept',reason:'The final digit was removed to produce the required factor.',
   file:'src/amount.mjs',evidence:'0.95;'}]);
  const row=await run(p,a);
  assert.equal(row.result,'COMPLETE_LOCAL_VERIFIED',JSON.stringify(row));
  assert.equal(row.review,'ACCEPTED');
 });
});

test('deletion review requires a removed token or a new two-sided junction',async t=>{
 const cases=[
  ['end with LF','Amber\nKeep this line.\nDEPRECATED\n','DEPRECATED\n','Keep this line.\n',false],
  ['end with CRLF','Amber\r\nKeep this line.\r\nDEPRECATED\r\n','DEPRECATED\r\n','Keep this line.\r\n',false],
  ['end without LF','Amber\nKeep this line.\nDEPRECATED','DEPRECATED','Keep this line.\n',false],
  ['quote without LF','Amber\nKeep this line.\nDEPRECATED\n','DEPRECATED\n','Keep this line.',false],
  ['weak check','Amber\nKeep this line.\nDEPRECATED\n','DEPRECATED\n','Keep this line.\n',false,true],
  ['start with LF','DEPRECATED\nKeep this line.\nAmber\n','DEPRECATED\n','Keep this line.\n',false],
  ['start with CRLF','DEPRECATED\r\nKeep this line.\r\nAmber','DEPRECATED\r\n','Keep this line.\r\n',false],
  ['distant quote','Amber\nKeep this line.\nDEPRECATED\n','DEPRECATED\n','Amber\n',false],
  ['removed text','Amber\nKeep this line.\nDEPRECATED\n','DEPRECATED\n','DEPRECATED',true],
  ['interior junction','Amber\nDEPRECATED\nKeep this line.\n','DEPRECATED\n','Amber\nKeep this line.\n',true],
 ];
 for(const [name,before,removed,evidence,passes,weak] of cases)await t.test(name,async t=>{
  const p=await fixture(t,'required');
  const file='note.txt',checkFile='tests/note.mjs', after=before.replace(removed,'');
  p.put(file,before);
  p.put(checkFile,"import fs from 'node:fs';import assert from 'node:assert/strict';const text=fs.readFileSync('note.txt','utf8');"+
   (weak?'':`assert.equal(text,${JSON.stringify(after)});`));
  p.put('.ai/harness-develop.json',{client:'codex',editable:[file],check:checkFile,acceptance:'Remove the deprecated line and keep the remaining content.',review:'required'});
  const answer={verdict:'accept',reason:'Controlled witness for the deletion.',witnesses:[{file,evidence}]};
  const host=fake([{decision:'review',impact:'presentation_only',reason:'Controlled deletion',edits:[{file,before:removed,after:''}]},answer,answer]);
  const writes=[],stop=observeSourceWrites(p.root,[file,checkFile],row=>writes.push(row));
  let row;
  try{row=await run(p,host,'Please delete the deprecated line from note.txt.');}
  finally{stop();}
  assert.deepEqual(row.checks.map(check=>check.result),[weak?'PASS':'FAIL','PASS']);
  assert.equal(row.result,passes?'COMPLETE_LOCAL_VERIFIED':'INCOMPLETE',row.reason);
  assert.equal(p.read(file),passes?after:before);
  assert.deepEqual(writes.map(write=>write.kind),passes?['temporary','replacement']:['temporary','replacement','temporary','replacement']);
  assert.ok(writes.every(write=>write.file===file));
  if(!passes)assert.equal(row.reason,'CODEX_REVIEW_EVIDENCE_MISMATCH');
 });
});


async function exchangePacket(project,role){
 const file=path.join(project,'.jh-artifacts/j-harness-core/native-codex/exchange.json');
 const until=Date.now()+15000;
 while(Date.now()<until){
  if(fs.existsSync(file)){
   const packet=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
   if(packet.role===role)return packet;
  }
  await wait(40);
 }
 throw Error('test did not receive '+role);
}
function exchangeReply(project,packet,answer,reviewerId){
 project.put('.jh-artifacts/j-harness-core/native-codex/response.json',{
  exchangeId:packet.exchangeId,packetHash:packet.packetHash,answer,...(reviewerId?{reviewerId}:{}),
 });
}

test('request authority holds the native mailbox before any edit challenge',async t=>{
 const previous=process.env.CODEX_THREAD_ID;
 process.env.CODEX_THREAD_ID='authority-test-thread';
 t.after(()=>{if(previous===undefined)delete process.env.CODEX_THREAD_ID;else process.env.CODEX_THREAD_ID=previous;});
 for(const [name,request] of [...heldRequests,...additionalHeldRequests])await t.test(name,async t=>{
  const p=await fixture(t,'required');
  const writes=[],stop=observeSourceWrites(p.root,['src/amount.mjs','tests/price.mjs'],row=>writes.push(row));
  t.after(stop);
  configureNativeCodex(p.ctx,'enable');
  p.put(nativeRequestFile,{request});
  const exchange=path.join(p.root,'.jh-artifacts/j-harness-core/native-codex/exchange.json');
  const answered=new Set();
  let result,finished=false;
  const done=runOfflineStockExchange(p.root,{verifiedReview:true}).then(row=>{result=row;}).finally(()=>{finished=true;});
  while(!finished){
   if(fs.existsSync(exchange)){
    let packet;
    try{packet=JSON.parse(fs.readFileSync(exchange,'utf8').replace(/^\uFEFF/,''));}
    catch(error){if(error.code!=='ENOENT')throw error;}
    if(packet&&!answered.has(packet.exchangeId)){
     answered.add(packet.exchangeId);
     exchangeReply(p,packet,packet.role==='reviewer'?{verdict:'accept',reason:'Controlled positive witness',
      witnesses:[{file:'src/amount.mjs',evidence:'amount * 0.9'}]}:offer('0.95','0.9','review'),packet.role==='reviewer'?'/root/explorer':undefined);
    }
   }
   await wait(40);
  }
  await done;
  const observed={result:result.result,reason:result.reason,stop:result.stop?.code,calls:answered.size,writes:result.edits?.length??0,
   sourceIntact:p.read('src/amount.mjs')===original,checkIntact:p.read('tests/price.mjs')===check,runStarted:Boolean(result.runId)};
  t.diagnostic(JSON.stringify(observed));
  assert.equal(observed.result,'NO_MANAGED_CHANGE');
  assert.ok(['EDIT_PROHIBITED','REQUEST_CONDITION_UNCONFIRMED'].includes(observed.stop));
  assert.equal(observed.calls,0);
  assert.equal(observed.writes,0);
  assert.deepEqual(writes,[]);
  assert.ok(observed.sourceIntact&&observed.checkIntact);
  assert.equal(observed.runStarted,false);
 });
});

test('native mailbox enforces file scope and program conditions without attesting a claimed review',async t=>{
 const saved=process.env.CODEX_THREAD_ID;
 process.env.CODEX_THREAD_ID='authority-boundary-test';
 t.after(()=>{if(saved===undefined)delete process.env.CODEX_THREAD_ID;else process.env.CODEX_THREAD_ID=saved;});
 for(const [name,request,target,permits,expectedCalls] of [
  ['universal-example',universalBan,'side.txt',false,0],['scope-wrong',limitedRequest,'side.txt',false,1],
  ['scope-mixed',limitedRequest,'mixed',false,1],['scope-grant',limitedRequest,'note.txt',true,1],
  ['program-approval',programApproval,'calc.cjs',true,2],['program-field',programField,'calc.cjs',true,2],
  ['program-unless','Update calc.cjs so it returns Pending unless the invoice approved field is true.','calc.cjs',true,2],
 ])await t.test(name,async t=>{
  const p=await fixture(t),program=target==='calc.cjs',files=program?[target]:['note.txt','side.txt'];
  const checkFile='tests/scope.mjs';
  const before=program?"module.exports=invoice=>invoice.approved?'Pending review':'Pending';\n":'Draft caption\n';
  const targetFile=target==='mixed'?'side.txt':target;
  for(const file of files)p.put(file,before);
  const check=program?"import assert from 'node:assert/strict';import calc from '../calc.cjs';assert.equal(calc({approved:true}),'Ready');assert.equal(calc({approved:false}),'Pending');":
   "import assert from 'node:assert/strict';import fs from 'node:fs';assert.equal(fs.readFileSync("+JSON.stringify(targetFile)+",'utf8'),'Ready caption\\n');";
  p.put(checkFile,check);
  p.put('.ai/harness-develop.json',{client:'codex',editable:files,check:checkFile,acceptance:'The registered check confirms the proposed change.',review:program?'required':'auto'});
  configureNativeCodex(p.ctx,'enable');
  p.put(nativeRequestFile,{request});
  const writes=[],stop=observeSourceWrites(p.root,[...files,checkFile],row=>writes.push(row));
  const response={decision:program?'review':'direct',impact:program?'runtime_behavior':'presentation_only',reason:'Synthetic scope proposal',
   edits:(target==='mixed'?['note.txt','side.txt']:[target]).map(file=>({file,before:program?'Pending review':'Draft caption',after:program?'Ready':'Ready caption'}))};
  let result,finished=false;
  const seen=new Set(), file=path.join(p.root,'.jh-artifacts/j-harness-core/native-codex/exchange.json');
  try{
   const done=runOfflineStockExchange(p.root).then(row=>{result=row;}).finally(()=>{finished=true;});
   while(!finished){
    let packet;
    try{packet=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(packet&&!seen.has(packet.exchangeId)){
     seen.add(packet.exchangeId);
     exchangeReply(p,packet,packet.role==='reviewer'?{verdict:'accept',reason:'Synthetic valid witness',witnesses:[{file:target,evidence:"'Ready'"}]}:response,
      packet.role==='reviewer'?'/root/explorer':undefined);
    }
    await wait(25);
   }
   await done;
  }finally{stop();}
  assert.equal(seen.size,expectedCalls);
  assert.equal(result.result,permits?program?'VERIFIED_AWAITING_HANDOFF':'COMPLETE_LOCAL_VERIFIED':expectedCalls?'INCOMPLETE':'NO_MANAGED_CHANGE',result.reason);
  assert.equal(writes.length,permits?program?4:2:0);
  assert.ok(writes.every(write=>write.file===targetFile));
  assert.equal(p.read(checkFile),check);
  assert.deepEqual(files.filter(file=>p.read(file)!==before),permits&&!program?[target]:[]);
  if(program)assert.equal(result.reason,'NATIVE_REVIEW_ATTESTATION_UNAVAILABLE');
 });
});

test('stock exchange applies approved edits and never promotes a claimed reviewer into completion',async t=>{
 const p=await fixture(t,'required');
 const originalThread=process.env.CODEX_THREAD_ID;
 process.env.CODEX_THREAD_ID='controlled-test-thread';
 t.after(()=>{if(originalThread===undefined)delete process.env.CODEX_THREAD_ID;else process.env.CODEX_THREAD_ID=originalThread;});
 configureNativeCodex(p.ctx,'enable');
 p.put(nativeRequestFile,{request:'Fix the local price calculation and test the amount'});
 const running=runOfflineStockExchange(p.root);
 const first=await exchangePacket(p.root,'primary');
 exchangeReply(p,first,offer('0.95','0.9'));
 const pending=await exchangePacket(p.root,'reviewer');
 assert.equal(pending.payload.check.result,'PASS');
 assert.match(pending.payload.fileSha256['src/amount.mjs'],/^[a-f0-9]{64}$/);
 exchangeReply(p,pending,{verdict:'accept',reason:'Controlled witness',witnesses:[{file:'src/amount.mjs',evidence:'amount * 0.9;'}]},'/root/explorer');
 const receipt=await running;
 assert.equal(receipt.result,'VERIFIED_AWAITING_HANDOFF');
 assert.equal(receipt.reason,'NATIVE_REVIEW_ATTESTATION_UNAVAILABLE');
 assert.equal(receipt.review,'PENDING');
 assert.equal(receipt.workerCount,null);
 assert.equal(receipt.reviewSubmission.evidence,'UNVERIFIED_CLIENT_STATEMENT');
 assert.equal(receipt.reviewSubmission.files[0].sha256,pending.payload.fileSha256['src/amount.mjs']);
 const cli=path.join(p.root,'.agents/j-harness/portable.mjs');
 const rejected=spawnSync(process.execPath,[cli,'--project',p.root,'todo','done',receipt.todoId,'--evidence',receipt.checks.at(-1).id],{encoding:'utf8'});
 assert.notEqual(rejected.status,0);
 assert.match(rejected.stderr||rejected.stdout,/NATIVE_REVIEW_ATTESTATION_UNAVAILABLE/);
});
test('stock exchange rejects a delayed response bound to a different challenge',async t=>{
 const p=await fixture(t);
 const adapter=createNativeCodexExchange(p.root,{threadSha256:'owner',requestSha256:'request'},{waitMs:2500});
 const pending=adapter.turn(await adapter.open(),'Task\n{}',null,null,{role:'primary'});
 const packet=await exchangePacket(p.root,'primary');
 exchangeReply(p,{...packet,exchangeId:'different'},offer('0.95','0.9'));
 await assert.rejects(pending,/NATIVE_CODEX_RESPONSE_STALE_OR_INVALID/);
 assert.equal(p.read('src/amount.mjs'),original);
});
