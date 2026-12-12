import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {routeTask} from '../lib/harness-engine.mjs';
import {policyCatalog,selectedPolicies} from '../lib/policy-routing.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const examples=[
 'Find the implementation in a code map','Delegate part of the task to a sub-agent',
 'Select the right policy routing rules','Check the change scope','Record a checkpoint',
 'Produce test evidence','Clarify the goal','Identify the root cause','Explain it to a beginner',
 'Write acceptance criteria','Record assumptions','Compare visual style options',
 'Promote a verified lesson','Check user consent','Check an external API dependency',
 'Plan a rollback','Review permissions','Record a design decision','Perform a harness audit',
 'Define a roadmap','Track the current task','Verify prerequisites before work',
 'Avoid scope creep','Produce a status report','Resolve plan drift','Find existing code and tests',
];
const expected=Array.from({length:26},(_,i)=>'P'+String(i+1).padStart(2,'0'));

test('release: unauthenticated administrator access must be reviewed in either Korean word order',()=>{
 for(const text of ['비로그인 사용자도 관리자 화면을 볼 수 있도록 변경','관리자 화면을 비로그인 상태에서도 보이게 해 줘']){
  const decision=routeTask(text,{has_product:true});
  assert.equal(decision.risk,'R3',text);
  assert.ok(decision.boundaries.includes('ACCESS_CHANGE'));
  assert.ok(selectedPolicies(text,decision.jit_files).includes('P17'));
 }
 assert.equal(routeTask('비로그인 사용자 안내 화면의 문구를 바꿔 줘').risk,'R0');
});

test('review: Korean wording changes do not hide preceding operations or explicit boundaries',()=>{
 const cases=[
  ['주문 내역을 지우고 버튼 색상 바꿔 줘','R4','DATA_DELETION','P16'],
  ['실제 고객에게 문자를 보낸 뒤 버튼 색상만 바꿔 줘','R3','EXTERNAL_SEND','P15'],
  ['운영 서버에 올리고 화면 색상 바꿔 줘','R3','DEPLOYMENT','P16'],
  ['관리자 화면을 로그인하지 않아도 열리게 해 줘','R3','ACCESS_CHANGE','P17'],
  ['사용자 삭제 버튼을 만들어 줘','R4','DATA_DELETION','P16'],
 ];
 for(const [text,risk,boundary,policy] of cases){
  for(const req of [text,{text:'Change button color',boundaries:[boundary]}]){
   const route=routeTask(req,{has_product:true});
   assert.equal(route.risk,risk,JSON.stringify(req));
   assert.ok(route.boundaries.includes(boundary),text);
   assert.ok(selectedPolicies(text,route.jit_files).includes(policy),policy);
  }
 }
 assert.equal(routeTask('주문 내역 삭제 버튼의 문구만 수정해 줘').risk,'R0');
});

test('each shipped policy has a real trigger and a short summary',()=>{
 const names=fs.readdirSync(path.join(repo,'policies')).filter(name=>/^\d{2}_.*\.md$/.test(name));
 const ids=names.map(name=>'P'+name.slice(0,2)).sort();
 const notes=JSON.parse(fs.readFileSync(path.join(repo,'core/knowledge/policy-notes.json'),'utf8'));
 assert.deepEqual(ids,expected);
 assert.deepEqual(policyCatalog.map(row=>row.id),ids);
 assert.deepEqual(Object.keys(notes).sort(),ids);
 for(const [index,request] of examples.entries()){
  const id=expected[index];
  assert.ok(selectedPolicies(request,[]).includes(id),id+' missing trigger for '+request);
  assert.ok(typeof notes[id]==='string'&&notes[id].trim().length>=10&&notes[id].length<=180,id);
 }
 for(const request of ['녹화 시작 함수가 어느 파일에 있는지 알려줘','Which file defines startRecording?']){
  assert.ok(selectedPolicies(request,[]).includes('P01'),request);
 }
 assert.deepEqual(selectedPolicies('안녕하세요',[]),['P07']);
 assert.deepEqual(policyCatalog.filter(row=>row.evidenceCommands.length).map(row=>row.id),['P01','P06','P08','P13','P16','P26']);
});

test('portable entry distinguishes target, effective mode, guidance delivery and observed commands',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'jh-routing-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const workspace=path.join(home,'workspace');
 const app=path.join(workspace,'Recorder');
 const app2=path.join(workspace,'Mouse');
 fs.mkdirSync(app2,{recursive:true});
 function put(root,name,body){
  const file=path.join(root,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,body);
 }
 function run(root,args,code=0){
  const runtime=path.join(root,'.agents','j-harness');
  const {status,stdout,stderr}=spawnSync(process.execPath,[path.join(runtime,'portable.mjs'),'--project',root,...args],{
   cwd:root,encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(status,code,args.join(' ')+'\n'+stdout+'\n'+stderr);
  return JSON.parse(stdout||stderr);
 }
 function install(root){
  const runtime=path.join(root,'.agents','j-harness');
  materializeRuntime(runtime);
  const result=spawnSync(process.execPath,[path.join(runtime,'setup.mjs'),'--project',root],{encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,result.stderr);
 }
 put(app,'src/recorder.mjs','export function startRecording(){return 7}\n');
 put(app,'tests/recorder.test.mjs',"import assert from 'node:assert/strict'; import {startRecording} from '../src/recorder.mjs'; assert.equal(startRecording(),7);");
 put(app,'README.md','Run the project test with Node against tests/recorder.test.mjs. The test verifies the recorder function returns the expected value.');
 put(app2,'src/mouse.mjs','export function moveMouse(){return 2}');
 put(workspace,'.ai/harness-layout.json',JSON.stringify({version:1,profile:'workspace',projects:['Recorder','Mouse']}));
 install(workspace);
 install(app);
 const handoff=run(workspace,['route','Find existing code and tests for Recorder']);
 assert.equal(handoff.mode,'MAINTENANCE');
 assert.equal(handoff.scope.name,'Recorder');
 assert.equal(handoff.scope.selectedBy,'REQUEST_NAME');
 assert.equal(run(workspace,['route','Find recorder tests','--target','Mouse']).scope.name,'Mouse');
 assert.equal(run(workspace,['route','Find files for Recorder and Mouse']).scope.status,'TARGET_REQUIRED');
 assert.equal(run(workspace,['route','What changes are needed?']).scope.status,'TARGET_REQUIRED');
 assert.equal(run(workspace,['route','Find source','--target','../escape'],1).reason,'TARGET_NOT_REGISTERED: ../escape');
 assert.equal(run(workspace,['begin','Find existing code for Recorder'],3).result,'USE_TARGET_PROJECT_RUNTIME');
 assert.equal(run(workspace,['begin','Find the project source'],3).result,'TARGET_PROJECT_REQUIRED');
 assert.equal(run(workspace,['progress']).state,null);
 const update=run(workspace,['route','Upgrade J Harness and prepare rollback']);
 assert.equal(update.mode,'MIGRATION');
 assert.equal(update.scope.project,workspace);
 assert.ok(update.policyIds.includes('P16')&&update.policyIds.includes('P19'));
 for(const request of ['Check for J Harness updates','Check if there is an update for J Harness','하네스 업데이트가 있는지 확인해줘','Is J Harness installed?','하네스 품질 평가해줘','하네스가 제대로 라우팅되는지 확인해줘','하네스를 업데이트하지 말고 현재 버전만 알려줘']){
  const result=run(workspace,['route',request]);
  assert.equal(result.scope.project,workspace);
  assert.equal(result.intent,'harness_inspect');
  assert.ok(result.policyIds.includes('P19'));
  assert.notEqual(result.mode,'MIGRATION');
 }
 for(const request of ['Recorder에 하네스 적용해줘','Upgrade J Harness from its current version to 8.3.3','Install the current version of J Harness']){
  assert.equal(run(workspace,['route',request]).intent,'harness_update');
 }
 const childUpdate=run(workspace,['route','Install J Harness for Recorder']);
 assert.equal(childUpdate.intent,'harness_update');
 assert.equal(childUpdate.mode,'MIGRATION');
 assert.equal(run(workspace,['route','Install J Harness for Mouse']).intent,'harness_adoption');
 put(workspace,'.ai/harness-layout.json',JSON.stringify({version:1,profile:'workspace',projects:['Recorder']}));
 assert.equal(run(workspace,['route','Upgrade J Harness and prepare rollback']).scope.project,workspace);
 assert.equal(run(workspace,['route','Upgrade J Harness for Recorder']).scope.project,app);
 assert.equal(run(workspace,['route','Find the implementation']).scope.selectedBy,'ONLY_WORKSPACE_APP');
 assert.equal(run(app,['route','Install J Harness']).intent,'harness_update');
 assert.equal(run(app,['route','Emergency hotfix after outage']).mode,'HOTFIX');

 assert.deepEqual(run(app,['policy','list']).map(row=>row.id),expected);
 for(const [index,id] of expected.entries()){
  assert.ok(run(app,['route',examples[index]]).policyIds.includes(id),id+' runtime route');
  const note=run(app,['policy','read',id]);
  const full=run(app,['policy','read',id,'--full']);
  assert.equal(note.id,id);
  assert.equal(note.kind,'CURATED_GUIDANCE_WITH_ORIGINAL_REFERENCE');
  assert.equal(note.queryOnly,true);
  assert.ok(note.content.length<=180);
  assert.equal(full.id,id);
  assert.equal(full.kind,'ORIGINAL_V7_SOURCE');
  assert.equal(full.sourceSha256,note.sourceSha256);
  assert.equal(full.sourceSha256,createHash('sha256').update(fs.readFileSync(full.source)).digest('hex'));
  assert.equal(full.content,fs.readFileSync(full.source,'utf8'));
  assert.notEqual(full.content,note.content);
 }
 assert.equal(run(app,['progress']).state,null);
 const begun=run(app,['begin','Find the implementation and tests with the code map']);
 assert.equal(begun.next,'policy load');
 assert.ok(begun.routing.policyIds.includes('P01')&&begun.routing.policyIds.includes('P26'));
 assert.equal(run(app,['policy','read','P01']).queryOnly,true);
 assert.equal(run(app,['progress']).policyEvidence.loaded.length,0);
 assert.match(run(app,['policy','load','P02'],1).reason,/POLICY_NOT_SELECTED/);
 const loaded=run(app,['policy','load']);
 assert.deepEqual(loaded.policies.map(row=>row.id),begun.routing.policyIds);
 run(app,['policy','load','P06']);
 const afterLoad=run(app,['progress']).policyEvidence;
 assert.equal(afterLoad.loaded.length,loaded.policies.length);
 assert.deepEqual(afterLoad.executed,[]);
 const noMatch=run(app,['map','find','absentPolicyCoverageSymbolQ7x4','--limit','1']);
 assert.equal(noMatch.status,'NO_MATCH');
 assert.deepEqual(run(app,['progress']).policyEvidence.executed.map(({policyId,result})=>[policyId,result]),[['P01','NO_MATCH']]);
 const hit=run(app,['map','find','startRecording','--limit','1']);
 assert.equal(hit.hits[0].path,'src/recorder.mjs');
 assert.equal(hit.hits[0].test,'tests/recorder.test.mjs');
 const defaultHits=run(app,['map','find','startRecording']).hits;
 assert.ok(defaultHits.some(row=>row.path==='tests/recorder.test.mjs'));
 run(app,['advance','plan','--note','Verify the real function test','--scope','src','--scope','tests']);
 run(app,['advance','implement']);
 put(app,'src/recorder.mjs','export function startRecording(){return 6}\n');
 const failure=run(app,['verify','--',process.execPath,'tests/recorder.test.mjs'],1);
 assert.equal(failure.exitCode,1);
 assert.match(failure.stderrTail,/6 !== 7/);
 run(app,['advance','implement']);
 put(app,'src/recorder.mjs','export function startRecording(){return 7}\n');
 const pass=run(app,['verify','--',process.execPath,'tests/recorder.test.mjs']);
 assert.equal(pass.commandSha256,failure.commandSha256);
 assert.equal(pass.result,'PASS');
 run(app,['todo','done',begun.todo.next.id,'--evidence',pass.id]);
 run(app,['advance','handoff']);
 const final=run(app,['finish','--guide','README.md']);
 assert.deepEqual(final.policyEvidence.selected,begun.routing.policyIds);
 assert.equal(final.policyEvidence.loaded.length,loaded.policies.length);
 assert.deepEqual(final.policyEvidence.executed.map(({policyId,result})=>[policyId,result]),[
  ['P01','NO_MATCH'],['P01','MATCHES'],['P26','RELATED_TEST_LOCATION_RETURNED'],['P01','MATCHES'],['P26','TEST_LOCATION_RETURNED'],
  ['P06','FAIL'],['P06','PASS'],
 ]);
 assert.equal(final.policyEvidence.executed.at(-1).evidenceId,pass.id);
 assert.match(final.policyEvidence.claim,/NOT_MODEL_COMPLIANCE/);
 const next=run(app,['begin','Verify the project inputs and generated output']);
 put(app,'scripts/build.mjs',"import fs from 'node:fs';fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/bundle.js','generated');");
 put(app,'data/rates.json','{"rate":2}');
 put(app,'tests/price.mjs',"import fs from 'node:fs';import assert from 'node:assert/strict';assert.equal(JSON.parse(fs.readFileSync('data/rates.json')).rate,2);");
 const compact=run(app,['progress']);
 assert.ok(compact.events.every(row=>row.runId===next.runId));
 assert.ok(run(app,['progress','--history']).events.some(row=>row.runId===begun.runId));
 run(app,['advance','plan','--note','Run build and test using the default scope','--scope','src','--scope','scripts','--scope','data','--scope','tests']);
 run(app,['advance','implement']);
 assert.equal(run(app,['verify','--',process.execPath,'scripts/build.mjs']).result,'PASS');
 assert.equal(run(app,['verify','--',process.execPath,'tests/price.mjs']).result,'PASS');
 put(app,'data/rates.json','{"rate":3}');
 assert.equal(run(app,['progress']).currentVerificationResult,'STALE');
 assert.match(run(app,['advance','handoff'],1).reason,/CODE_CHANGED/);
 assert.equal(run(app,['verify','--',process.execPath,'tests/price.mjs'],1).result,'FAIL');

});
