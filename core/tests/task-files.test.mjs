import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {hash} from '../lib/io.mjs';
import {pathKey} from '../lib/project-fingerprint.mjs';
import {diagnosticSource,permitsDiagnosis,taskFiles,taskReadme} from '../lib/task-files.mjs';

function pair(t){
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'jh-scope-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const source='src/계산.mjs',spec='tests/total.test.mjs';
 const entries=[];
 const pin={key:hash(pathKey(spec))};
 for(const dir of ['src','tests'])fs.mkdirSync(path.join(project,dir));
 function put(index,body){
  const name=index?spec:source;
  fs.writeFileSync(path.join(project,name),body);
  entries[index]=[name,hash(body)];
  if(index)pin.sha256=entries[index][1];
 }
 put(0,'export const value = 0;');
 put(1,'throw Error("never execute on inspection");');
 const id='T1',stage='implement',runId='session';
 const check={todoId:id,argvSha256:hash('test'),inputs:[pin]};
 const state={stage,runId,routing:{risk:'R1',boundaries:[]},requiredChecks:[check],
  todo:{items:[{id,status:'IN_PROGRESS',scope:[source]}],baseline:{entries}}};
 const outcome={stage,runId,todo:{active:{id}},checks:{pending:[{todoId:id,digest:check.argvSha256.slice(0,12)}]}};
 return {project,source,spec,state,outcome,put,read:()=>taskFiles(project,state,outcome)};
}

test('T62: ambiguous, stale and sensitive diagnosis cannot reveal code',t=>{
 const {project,state,source,put}=pair(t);
 const r={id:'check',runId:state.runId,todoId:'T1',purpose:'reproduce',requestLimited:true,purposeSource:'EXPLICIT',
  result:'FAIL',exitCode:7,sourceChanged:false,sourceBefore:'same',sourceAfter:'same',todoSnapshotSha256:'snapshot'};
 state.stage='verify';
 state.goal='Explain the failure. No edits.';
 state.verification={id:r.id};
 state.todo.baseline.sha256=r.todoSnapshotSha256;
 Object.assign(state.requiredChecks[0],{status:'FAIL',verificationId:r.id});
 const read=(s=state,result=r,name=source)=>diagnosticSource(project,s,result,name);
 assert.deepEqual(read(),{path:source,text:'export const value = 0;'});
 for(const patch of [{purpose:'auto-retry'},{requestLimited:false},{purposeSource:'INITIAL_GOAL'},{result:'PASS'},
  {exitCode:null},{exitCode:-1},{sourceChanged:true},{sourceAfter:'other'},{environmentChanged:true},
  {identityReview:true},{error:'NO_TESTS'},{postCheckError:'interrupted'},{todoDrift:true},
  {runId:'other'},{id:'other'},{todoId:'T2'},{todoSnapshotSha256:'other'}])
  assert.equal(read(state,{...r,...patch}),undefined,JSON.stringify(patch));
 for(const change of [s=>s.resumeReview={},s=>s.finished=true,s=>s.routing.boundaries=['SECURITY'],
  s=>s.routing.risk='R3',s=>s.goal='소스 파일을 읽지 마세요.',s=>s.todo.items[0].acceptance='No source preview.',
  s=>s.todo.items[0].scope.push('src/other.js'),s=>s.requiredChecks[0].inputs[0].key=hash('other'),
  s=>s.todo.baseline.entries.push(s.todo.baseline.entries[0]),s=>s.requiredChecks[0].verificationId='old']){
  const s=structuredClone(state);change(s);
  assert.equal(read(s),undefined,String(change));
 }
 assert.equal(read(state,r,'../outside.js'),undefined);
 fs.writeFileSync(path.join(project,source),'export const changed = 2;');
 assert.equal(read(),undefined);
 for(const sample of ['const password = "placeholder";','x'.repeat(2049),Buffer.from([255])]){
  put(0,sample);
  assert.equal(read(),undefined);
 }
});

test('T63: source read or disclosure limits veto both optional code views',t=>{
 const {state,outcome,read}=pair(t);
 for(const goal of ['소스는 열람 금지','코드를 출력하지 마세요','소스 파일을 열지 말 것','파일 내용을 보여주지 마',
  '소스 비공개','Do not inspect the source','No source code access','Never show code','Avoid copying files',
  'Source files are off limits','Do not read or share any files']){
  assert.equal(permitsDiagnosis(goal),false,goal);
  outcome.requestComparison={requestedGoal:goal};
  assert.equal(read(),undefined,goal);
  delete outcome.requestComparison;
  state.goal=goal;
  assert.equal(read(),undefined,goal);
  delete state.goal;
 }
 assert.ok(permitsDiagnosis('소스 수정 금지. 원인을 확인한다.'));
 assert.ok(permitsDiagnosis('No edits. Explain the original failure.'));
 assert.ok(read());
});

test('T41: inspections need matching active work, exact scope, one pinned test and low risk',t=>{
 const {project,state,outcome,read,source,spec}=pair(t);
 assert.deepEqual(read().map(f=>f.path),[source,spec]);
 for(const change of [
  s=>s.runId='changed',s=>s.stage='handoff',s=>s.finished=true,s=>s.routing.risk='R3',
  s=>s.routing.boundaries=['EXTERNAL_SEND'],s=>s.resumeReview={},s=>s.initialReproduction='REQUEST_ONLY',
  s=>s.verification={id:'different'},s=>s.todo.items[0].id='T2',s=>s.todo.items[0].scope=['src'],
  s=>s.todo.items[0].scope.push('src/second.js'),s=>s.todo.items[0].status='BLOCKED',
  s=>s.requiredChecks[0].inputs.push({}),s=>s.requiredChecks[0].inputs[0].sha256=hash('changed'),
  s=>s.requiredChecks[0].inputs[0].key=hash('other'),s=>s.requiredChecks[0].expectedSha256=hash('yes'),
  s=>s.requiredChecks[0].argvSha256=hash('other'),s=>s.todo.baseline.entries.push(s.todo.baseline.entries[1]),
  s=>s.todo.items[0].scope[0]=s.todo.baseline.entries[0][0]='src/../outside.js',
  s=>s.todo.items[0].scope[0]=s.todo.baseline.entries[0][0]='src/.private/a.mjs'
 ]){
  const changed=structuredClone(state);
  change(changed);
  assert.equal(taskFiles(project,changed,outcome),undefined,String(change));
 }
});

test('T41: the whole pair is withheld for sensitive, invalid, oversized or changed content',t=>{
 const {project,spec,put,read}=pair(t);
 for(const index of [0,1]){
  put(index,'a '.repeat(1024));
  assert.equal(read()[index].text.length,2048);
  for(const content of ['a '.repeat(1024)+'b','password="example"','const apiKey="placeholder"',
    'Bearer example','sk-'+'z'.repeat(28),'x'.repeat(48),'ab\u0000cd','\u202eabc',Buffer.from([0xff,0xfe])]){
   put(index,content);
   assert.equal(read(),undefined);
  }
  put(index,'// ordinary code');
 }
 fs.writeFileSync(path.join(project,spec),'// another input');
 assert.equal(read(),undefined);
 fs.unlinkSync(path.join(project,spec));
 assert.equal(read(),undefined);
});

test('T41: even byte-identical linked input is excluded',t=>{
 const {project,spec,read}=pair(t);
 const file=path.join(project,spec);
 fs.linkSync(file,path.join(project,'alias.js'));
 assert.equal(read(),undefined);
});

test('T54: a no-edit limit in the goal or a later comparison suppresses the pair even outside a stop template',t=>{
 const {state,outcome,read}=pair(t);
 for(const text of ['Diagnosis. No source edits.','No code changes','Do not modify the files.',
  '이유만 확인. 소스 수정 금지','코드 변경 없이 결과만 확인','파일 수정하지 마세요',
  '소스 수정과 완료 처리는 하지 않는다','소스 수정·완료 처리 금지','원래 검사로 재현하고 원인만 설명한다.',
  'Reproduce the original problem and explain the cause only.']){
  state.goal=text;
  assert.equal(read(),undefined,text);
  state.goal='Fix the counter';
  outcome.requestComparison={requestedGoal:text};
  assert.equal(read(),undefined,text);
  delete outcome.requestComparison;
  assert.equal(read().length,2);
 }
});

test('T54: a named exception must match the single edit scope and cannot override another ban',t=>{
 const {state,outcome,source,read}=pair(t);
 state.goal=`이 폴더 안에서만 작업하고 ${source} 외에는 코드 수정 금지.`;
 assert.equal(read()?.length,2);
 for(const ban of ['소스 수정 금지','No edits.','재현하고 원인만 설명한다.','src/other.mjs 외에는 코드 수정 금지.',
  `../${source} 외에는 파일 변경 금지.`,`${source} 이외에는 소스 수정 금지. 코드 변경 금지.`]){
  outcome.requestComparison={requestedGoal:ban};
  assert.equal(read(),undefined,ban);
  delete outcome.requestComparison;
  const saved=state.goal;
  state.goal+=` ${ban}`;
  assert.equal(read(),undefined,ban);
  state.goal=saved;
 }
});

test('T53: preview only the bounded, plain UTF-8 root README, never an alias or credential',t=>{
 const {project}=pair(t);
 const doc=path.join(project,'README.md');
 assert.equal(taskReadme(project),undefined);
 const body='전체 규칙\r\nCSV "quoted" \\\\n';
 fs.writeFileSync(doc,body);
 assert.deepEqual(taskReadme(project),{path:'README.md',text:body});
 for(const bad of ['접근 secret','Bearer demo','API_KEY=abc','https://user:data@example.invalid',
  'abc\u0000def','a\u202eb',Buffer.from([0xff,0xfe]),'한'.repeat(683),'','\u001b[0m']){
  fs.writeFileSync(doc,bad);
  assert.equal(taskReadme(project),undefined);
 }
 fs.writeFileSync(doc,body);
 fs.linkSync(doc,path.join(project,'alias.md'));
 assert.equal(taskReadme(project),undefined);
 fs.unlinkSync(doc);
 fs.mkdirSync(doc);
 assert.equal(taskReadme(project),undefined);
});
