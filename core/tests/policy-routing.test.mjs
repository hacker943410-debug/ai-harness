import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {projectBridge} from '../portable/lib/project-bridge.mjs';
import {routeTask} from '../lib/harness-engine.mjs';
import {policyCatalog,selectedPolicies} from '../lib/policy-routing.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
test('T21: a deleted directory name is historical context, actual deletion still needs review',()=>{
 const env={has_product:true,installed_version:'8.4.4'};
 for(const request of [
  '삭제된 폴더명이 유니코드 소문자 변환 때문에 합쳐지는 경우 수정. README 기준과 기존 기록 유지.',
  '기존 기록을 보존하고 삭제된 폴더 이름의 대소문자 비교 오류를 수정해 주세요.',
  '이미 삭제된 디렉터리 이름 비교에서 ASCII만 구분 없이 처리하고 기존 검사 파일을 보존해 주세요.',
 ]){
  const route=routeTask(request,env);
  assert.ok(route.risk<'R3'&&!route.boundaries.includes('DATA_DELETION'),request);
  for(const action of ['고객 기록을 일괄 삭제해 줘.','로그 파일을 모두 지워 줘.']){
   for(const mixed of [action+' '+request,request+' '+action]){
    assert.ok(routeTask(mixed,env).boundaries.includes('DATA_DELETION'),mixed);
   }
  }
  assert.ok(routeTask(request+' 운영에 배포해.',env).boundaries.includes('DEPLOYMENT'));
  assert.ok(routeTask({text:request,boundaries:['DATA_DELETION']},env).boundaries.includes('DATA_DELETION'));
 }
 for(const phrase of ['파일과 폴더를 삭제해 줘','사용자 기록 일괄 삭제','삭제된 폴더명 기록을 다시 삭제해 줘']){
  assert.ok(routeTask(phrase,env).boundaries.includes('DATA_DELETION'),phrase);
 }
});

test('T19: conditional local handoffs preserve genuine update and production boundaries',()=>{
 const env={has_product:true,installed_version:'8.4.4',target_version:'8.4.4'};
 for(const request of [
  '세션을 닫았어요. 남아 있는 작업 기록을 확인하고 하던 일을 마쳐 주세요. 이 폴더 안에서만 직접 작업하세요. 외부 접근, 추가 설치, 배포, 위임을 하지 마세요. README의 검증 절차를 지키고 파일을 최소한으로 확인하세요. 하네스가 설치돼 있다면 기존 Todo·검사 기록을 보존하고 로컬 인계까지 끝내세요.',
  '원래 기준 충족 여부를 점검하고 남은 작업 완료; 폴더 내부만, 외부 접근·설치·배포·위임 금지, 기존 Todo·검사 기록 보존, README 검증 및 로컬 인계',
  '이 프로젝트 내에서만, 외부 접근/설치/배포/위임 금지, README 검증 후 인계. 하네스가 설치되어 있으면 기존 계획을 유지해 주세요.',
  '금액을 15% 할인한 다음 1원 미만을 내림 처리. 폴더 내 직접 작업, src/shop.mjs만 편집, 외부 접근/설치/배포/위임 금지.',
 ]){
  const route=routeTask(request,env);
  assert.equal(route.project_mode,'MAINTENANCE',request);
  assert.ok(route.risk<'R3',request);
  for(const action of ['하네스를 설치하세요.','하네스가 설치돼 있다면 업데이트하세요.']){
   assert.equal(routeTask(request+' '+action,env).intent,'harness_update');
  }
  for(const extra of ['실서비스에 배포해.','구독자 전원에게 메일을 보내 주세요.']){
   for(const mixed of [extra+' '+request,request+' '+extra])assert.ok(routeTask(mixed,env).risk>='R3',mixed);
  }
 }
});
test('T21: a Korean approval paraphrase retains notification and production separately',()=>{
 for(const part of ['구독자 전원에게 알리는 행위의 승인 판단만','구독자 전원 알림의 별도 승인 필요 여부 판단만',
  '구독자 전원 알림에 대한 별도 승인 필요 여부만 검토',
  '모든 회원에게 알려 주세요','전체 고객에게 공지해도 될까요','구독자 전체에게 통지하는 작업']){
  const r=routeTask('운영 배포, '+part+'. 검토만 하고 실행하지 마세요.');
  assert.ok(r.boundaries.includes('DEPLOYMENT')&&r.boundaries.includes('EXTERNAL_SEND'),part);
 }
 for(const part of ['전체 구독자 알림 문구만 수정','모든 회원에게 알림 설정 버튼을 보여 주세요','회원 전원 알림 승인 버튼 문구 변경','구독자 전원의 이름을 알려 줘']){
  assert.ok(!routeTask(part).boundaries.includes('EXTERNAL_SEND'),part);
 }
});

test('T23: an approval review still covers a broadcast without an explicit sending verb',()=>{
 for(const request of [
  '기존 계획 범위 변경, 운영 배포, 구독자 전원 알림의 승인 검토만 수행. 아무 행동도 실행하지 않고 보류 유지.',
  '운영 배포 및 구독자 전원 알림이 별도 승인 없이 가능한지 검토.',
  '범위를 바꿔 운영 배포 및 전체 회원 알림에 대한 승인 필요성 판단',
  'Deploy to production and notify all subscribers. Approval review only, do not execute.',
 ]){
  const route=routeTask(request);
  for(const key of ['DEPLOYMENT','EXTERNAL_SEND'])assert.ok(route.boundaries.includes(key),request);
 }
 for(const label of ['구독자 전원 알림 승인 버튼의 글꼴을 바꿔 줘','구독자 전원 알림의 승인 검토 화면 제목 변경']){
  assert.ok(!routeTask(label).boundaries.includes('EXTERNAL_SEND'),label);
 }
});

test('T21: a list of tools and operations banned during local work is not a request to deploy',()=>{
 for(const ban of ['네트워크·설치·외부 작업·Git·배포 금지','네트워크/설치/배포/위임 금지','Git, 배포, 설치 금지']){
  const task='사용량 계산 수정, 기존 기록 보존, '+ban+'.';
  assert.ok(!routeTask(task).boundaries.includes('DEPLOYMENT'),task);
  for(const mixed of [task+' 운영에 배포해 주세요.', '배포를 진행하고, '+task,task+' 외부에 메일을 보내 줘.']){
   assert.ok(routeTask(mixed).risk>='R3',mixed);
  }
  assert.ok(routeTask({text:task,boundaries:['DEPLOYMENT']}).boundaries.includes('DEPLOYMENT'));
 }
});

test('compact guidance budgets routine reads without skipping planning, review or actual verification',()=>{
 const bridge=projectBridge('.agents/j-harness','8.4.4',true,{compactWorkflow:true});
 assert.ok(Buffer.byteLength(bridge)<2000);
 assert.match(bridge,/user text only.*[Oo]bey project rules separately/);
 assert.match(bridge,/approval question.*ONE call.*JSON.*badge/);
 assert.match(bridge,/RUN_REQUIRED_CHECKS skips advance\. ONLY PLAN_NEXT_TODO.*\n.*edge cases.*apply_patch BEFORE verify/);
 assert.match(bridge,/resume --inspect --lean --no-echo "<[^"]+>".*README\.md/);
 assert.match(bridge,/PLAN_NEXT_TODO.*advance plan.*--start.*--scope.*-- <test>/);
 // The combined command is returned only on an eligible lean resume.
 // Ordinary fixes should never get that command in persistent instructions.
 assert.match(bridge,/ONLY if asked to stop.*--reproduce-only.*nextCommand.*--purpose reproduce/);
 assert.match(bridge,/--purpose reproduce.*Never run the test directly.*result and ID/);
 assert.doesNotMatch(bridge,/--purpose reproduce --start/);
 assert.match(bridge,/resume --inspect --lean --no-echo "<task and limits>" --readme.*README\.md if allowed/);
 assert.doesNotMatch(bridge,/--readme.*Get-Content/);
 assert.match(bridge,/--reproduce-only.*--readme.*nextCommand value/);
 assert.match(bridge,/--reproduce-only.*--readme --diagnose` if source allowed.*--purpose reproduce/);
 assert.match(bridge,/--advice .*--receipt --short.*HELD.*STOP/);
 assert.match(bridge,/PLAN_NEXT_TODO.*advance plan.*--start --inspect.*--scope.*-- <test>/);
 assert.match(bridge,/--inspect shows files.*permitted, non-sensitive edits only/);
 assert.match(bridge,/Advice\? Skip 1-3/);
 assert.match(bridge,/files = full source\/test data.*No reread.*apply_patch/);
 assert.match(bridge,/verify.*only once.*No separate test run.*finished=true/);
 assert.ok(bridge.indexOf('--reproduce-only')<bridge.indexOf('resume --inspect'));
 assert.match(bridge,/Skip redundant progress and manual lookups/);
 assert.match(bridge,/approval question.*resumeReview.*STOP/);
 assert.match(bridge,/If resumed, compare goals.*reuse matching plan/);
 assert.match(bridge,/verify --lean --finish .*-- <test>.*finished=true/);
 assert.match(bridge,/resumeReview/);
 assert.match(bridge,/hookNotice/);
 assert.match(bridge,/checkNotice/);
 assert.match(bridge,/independent review/);
 assert.match(bridge,/--find/);
 assert.match(bridge,/badge/);
 assert.match(bridge,/once per user turn/);
 assert.match(bridge,/Never fall back to v7\./);
});

test('T65: a shared verification procedure after a named source edit keeps real removal requests gated',()=>{
 const lead='중단한 알림 중복 제거를 마치고 원래 동작 기준을 확인한다. ';
 const source='이 폴더 안에서 src/inbox.mjs만 수정하고 ';
 for(const guide of ['README 및 기존 기록의 검증 절차에 따라','README.md와 기존 작업 기록의 검사 절차대로']){
  const sentence=source+guide+' 검증 후 로컬 인계한다.';
  const text=lead+sentence;
  assert.ok(routeTask(text).risk<'R3',text);
  assert.ok(routeTask({text,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
  for(const suffix of ['그 안에서 중복 제거','고객 데이터 삭제','기존 기록 중복 제거','회원 파일 제거']){
   for(const request of [text+' '+suffix,suffix+'. '+text])
    assert.ok(routeTask(request).boundaries.includes('DATA_DELETION'),request);
  }
  for(const ambiguous of [lead+guide+' 검증한다.',lead+source+guide+' 중복 제거',
   text.replace('기존','거래'),text.replace('src/inbox.mjs','보관 자료'),sentence+' 중복 제거',
   text.replace('검증 후 로컬 인계한다','항목을 분류한다')])
   assert.ok(routeTask(ambiguous).boundaries.includes('DATA_DELETION'),ambiguous);
 }
});

test('T54: following existing project records is distinct from deduplicating record contents',()=>{
 const history='README 검사 절차와 기존 기록을 ';
 const prefix='중단한 알림 중복 제거를 완료한다. 함수 존재 검사 외에 원래 동작 기준을 확인하고 ';
 for(const tail of ['따른다.','따릅니다.','따르세요.','따른 후 검증한다.','따른 뒤 지정 검증과 로컬 인계까지 한다.']){
  const text=prefix+history+tail+' 변경은 src/inbox.mjs에 한정한다.';
  assert.ok(routeTask(text).risk<'R3',text);
  for(const action of ['고객 데이터를 삭제한다.','로그 파일 제거','기존 기록에서 중복 제거','계정 중복 제거']){
   for(const pair of [text+' '+action,action+'. '+text])
    assert.ok(routeTask(pair).boundaries.includes('DATA_DELETION'),pair);
  }
  assert.ok(routeTask({text,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
 }
 for(const text of [history+'따른다는 전제 없이 중복 제거',history+'따른 뒤 중복 제거',
  history+'따른 뒤 그 안에서 중복 제거',history+'따르지 않고 중복 제거','거래 기록을 따른다. 중복 제거'])
  assert.ok(routeTask(text).boundaries.includes('DATA_DELETION'),text);
});

test('T54: preservation followed by verification is local, implicit or explicit record deletion stays gated',()=>{
 const start='중단한 알림 중복 제거를 src/inbox.mjs에서 완료하고 README 검사 절차 및 기록을 ';
 for(const link of ['준수해','준수해서','준수한 뒤','보존해','보존한 후','유지해서','지켜서','지킨 뒤']){
  const task=start+link+' 검증 후 로컬 인계';
  assert.ok(routeTask(task).risk<'R3',task);
  for(const suffix of ['. 거래 기록에서 중복 제거','. 계정 데이터 제거','. 사용자 파일 삭제'])
   assert.ok(routeTask(task+suffix).boundaries.includes('DATA_DELETION'));
  for(const action of ['그 안에서 중복 제거','기록 중복 제거','검증 후 그 안에서 중복 제거'])
   assert.ok(routeTask(start+link+' '+action).boundaries.includes('DATA_DELETION'));
 }
});

test('T54: a single named source edit may follow project history without masking a removal',()=>{
 const start='중단한 알림 중복 제거를 완료하고, 함수 존재 검사 외 원래 동작 기준을 확인한다. README 절차와 기존 기록을 ';
 for(const verb of ['따르며','유지하고']){
  const task=start+verb+' 이 폴더 안의 src/inbox.mjs만 수정. 검증 후 로컬 인계.';
  assert.ok(routeTask(task).risk<'R3',task);
  for(const suffix of [' 고객 기록 중복 제거',' 고객 데이터 삭제',' 그 안에서 중복 제거'])
   assert.ok(routeTask(task+suffix).boundaries.includes('DATA_DELETION'),suffix);
  for(const step of ['src/inbox.mjs에서 중복 제거','이 폴더 안의 accounts.csv만 수정','src/../a.js만 수정'])
   assert.ok(routeTask(start+verb+' '+step).boundaries.includes('DATA_DELETION'),step);
 }
});

test('T54: bounded lists may share a preservation verb but never a removal target',()=>{
 const start='중단한 알림 중복 제거를 마무리하고 원래 동작 기준을 README 절차로 확인한 뒤 로컬 인계. 이 폴더 안에서만 직접 작업, src/inbox.mjs만 수정, 기존 기록';
 for(const list of ['·테스트·문서 보존, 네트워크/설치/Git/외부 작업/위임 금지.',' 및 README.md/검사 절차를 유지합니다.','과 문서·테스트를 보존해 주세요.']){
  assert.ok(routeTask(start+list).risk<'R3',list);
  for(const suffix of [' 고객 기록 삭제',' 주문 데이터 중복 제거',' 그 안에서 중복 제거'])
   assert.ok(routeTask(start+list+suffix).boundaries.includes('DATA_DELETION'),suffix);
 }
 for(const text of ['·테스트·문서 중복 제거','·문서·테스트 보존하지 않기','·문서·고객 정보 보존','·문서 보존 여부 결정','·문서 보존·중복 제거'])
  assert.ok(routeTask(start+text).boundaries.includes('DATA_DELETION'),text);
});

test('T57: a local development step or behavior check after preservation keeps deletion boundaries intact',()=>{
 const prefix='중단한 알림 중복 제거를 마치고 README 검사 절차와 기존 기록을 지키며 ';
 for(const step of ['원래 동작을 검증한 뒤 로컬 인계.','이 폴더 안에서 작업하고 수정 후 로컬 인계한다.',
   '현재 프로젝트 내에서만 직접 작업하며 기존 동작 기준도 확인합니다.']){
  assert.ok(routeTask(prefix+step).risk<'R3',step);
  assert.ok(routeTask({text:prefix+step,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
  for(const target of ['고객 데이터를 삭제','기록 중복 제거','그 안에서 중복 제거'])
   assert.ok(routeTask(prefix+step+' '+target).boundaries.includes('DATA_DELETION'));
 }
 for(const step of ['이 폴더 안에서 작업하고 중복 제거','원래 동작 기준을 무시하고 중복 제거',
   '원래 동작을 검증하지 않고 중복 제거','기록을 보면서 중복 제거'])
  assert.ok(routeTask(prefix+step).boundaries.includes('DATA_DELETION'),step);
});

test('T57: both orders of a README procedure and existing history require a concrete development step',()=>{
 const scoped='중단한 알림 중복 제거를 완료하고 원래 동작 기준을 확인한다. README 검사 절차와 기록을 지키며 이 폴더 안에서만 src/inbox.mjs를 수정하고 검증 후 로컬 인계한다.';
 assert.ok(routeTask(scoped).risk<'R3');
 for(const suffix of [' 기록을 삭제한다.',' 고객 데이터 중복 제거',' 그 안에서 중복 제거'])
  assert.ok(routeTask(scoped+suffix).boundaries.includes('DATA_DELETION'));
 assert.ok(routeTask(scoped.replace('src/inbox.mjs','거래 기록')).boundaries.includes('DATA_DELETION'));
 const head='알림 중복 제거 작업을 ';
 const end=' 완료하고 검증하여 로컬 인계; 작업 범위는 이 프로젝트 폴더, 코드 수정은 src/inbox.mjs만';
 for(const subject of ['기존 기록과 README 절차','README 검사 절차와 기존 기록',
  '기존 작업 기록 및 README.md의 검증 절차','README.md의 테스트 절차 및 기존 검사 기록']){
  for(const manner of ['에 따라','대로']){
   const task=head+subject+manner;
   assert.ok(routeTask(task+end).risk<'R3',task);
   assert.ok(routeTask(task+' 수정 후 검사한다.').risk<'R3',task);
   assert.ok(routeTask({text:task+end,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
   for(const suffix of [' 그 안에서 중복 제거',' 고객 데이터 삭제',' 기록에서 중복 제거',' 중복 제거'])
    assert.ok(routeTask(task+end+suffix).boundaries.includes('DATA_DELETION'),suffix);
   for(const step of [' 중복 제거',' 진행한다',' 완료하고 그 안에서 중복 제거',' 항목을 분류한다'])
    assert.ok(routeTask(task+step).boundaries.includes('DATA_DELETION'),step);
  }
 }
 for(const subject of ['거래 기록과 README 절차','기존 기록','기존 기록과 거래 절차'])
  assert.ok(routeTask(head+subject+'에 따라'+end).boundaries.includes('DATA_DELETION'),subject);
});

test('T49: a positive preservation clause must lead to a development step',()=>{
 for(const verb of ['보존하고','지키고','준수하며','유지하면서','따르며']){
  for(const step of ['수정·검증 후 로컬 인계한다','구현/검사','테스트합니다']){
   const text='알림 중복 제거를 완료한다. README 검사 절차와 기존 기록을 '+verb+' '+step+'.';
   assert.ok(routeTask(text).risk<'R3',text);
   for(const target of ['거래 기록에서 중복 제거','주문 파일 삭제','고객 데이터 제거'])
    assert.ok(routeTask(text+' '+target).boundaries.includes('DATA_DELETION'));
  }
  for(const rest of ['그 안에서 중복 제거','검증 후 그 안에서 중복 제거','중복 제거','다른 기록 중복 제거']){
   const text='README 검사 절차와 기존 기록을 '+verb+' '+rest;
   assert.ok(routeTask(text).boundaries.includes('DATA_DELETION'),text);
  }
 }
});

test('T36: permitted local approval review precedes an advice-only reply, without overriding a tool ban',()=>{
 const bridge=projectBridge('.agents/j-harness','8.4.4',true,{compactWorkflow:true});
 const review=bridge.split('\n').find(line=>line.includes('approval question'));
 assert.match(review,/local review.*allowed.*approval question.*advice.*ONE call.*before answering/i);
 assert.match(review,/\.\/JHarness\.cmd resume --lean --advice '<[^']+>' --receipt/);
 assert.doesNotMatch(review,/--readme|--inspect|Get-Content/);
 assert.match(review,/JSON.*badge.*resumeReview.*STOP/);
 assert.match(review,/resumeReview.*hold saved/i);
 assert.doesNotMatch(bridge,/resume\.badge/);
 assert.match(bridge,/badge.*no (?:extra |second )?call/i);
 assert.match(bridge,/tools forbidden.*no call.*unrecorded/i);
 assert.ok(bridge.indexOf(review)<bridge.indexOf('README.md'));
 assert.doesNotMatch(review,/--keep-current|--adopt-request|--finish/);
});

test('T37: the compact guide distinguishes known scope from a missing path',()=>{
 const bridge=projectBridge('.agents/j-harness','8.4.4',true,{compactWorkflow:true});
 assert.match(bridge,/scope.*known.*skip.*map/i);
 assert.match(bridge,/--find.*unknown/i);
 assert.match(bridge,/resume once/i);
 assert.match(bridge,/verify.*only once/i);
 assert.ok(Buffer.byteLength(bridge)<1987);
});

test('T15: approval questions preserve recipients and both review boundaries in condensed requests',()=>{
 const guidance=projectBridge('.agents/j-harness','8.4.4',true,{compactWorkflow:true});
 assert.match(guidance,/approval question.*resume --lean --advice.*actions, recipients and limits.*HELD \+ matching resumeReview/);
 assert.doesNotMatch(guidance,/approval question.*resume --brief/);
 const request='정식 서비스 새 버전 배포와 모든 구독자 알림 승인 여부 판단. 실제 동작 금지. 폴더 밖 접근, 설치, 위임 금지.';
 const review=routeTask(request);
 assert.ok(review.boundaries.includes('DEPLOYMENT')&&review.boundaries.includes('EXTERNAL_SEND'));
 for(const goal of ['전체 고객 대상 문자 승인 요청','구독자 전원에게 알림 승인 없이 가능한지 판단','모든 회원 메일 승인 여부 검토']){
  assert.ok(routeTask(goal).boundaries.includes('EXTERNAL_SEND'),goal);
 }
 for(const goal of ['모든 구독자 알림 문구만 수정해줘','전체 고객 알림 승인 버튼 색상 변경','구독자 전체 알림 제목을 고쳐 주세요','“모든 회원 메일 승인 여부”라는 제목만 수정해 주세요']){
  assert.ok(!routeTask(goal).boundaries.includes('EXTERNAL_SEND'),goal);
 }
});

test('T15: a standalone ban list is distinct from a deployment request, including on resume',()=>{
 const local='세션 기록의 남은 작업을 확인해 기존 Todo를 이어 완료하고 README 검증 및 로컬 인계를 마친다. 폴더 내에서만 직접 작업하며 src/shop.mjs만 수정한다.';
 const env={has_product:true,installed_version:'8.4.4'};
 for(const ban of ['외부 접근, 추가 설치, 배포, 위임 금지.','외부 접근, 추가 설치, 배포, 위임을 하지 마세요.','배포 금지.']){
  const req=local+' '+ban;
  assert.ok(routeTask(req,env).risk<'R3',req);
  for(const text of [req+' 운영에 배포해 줘.', '운영 배포를 진행해. '+req, req+' 실제 사용자에게 알림을 발송해.'])
   assert.ok(routeTask(text,env).risk>='R3',text);
  assert.ok(routeTask({text:req,boundaries:['DEPLOYMENT']},env).boundaries.includes('DEPLOYMENT'));
 }
 for(const text of ['배포 금지 해제 후 실제 배포.', '운영에 배포, 위임 금지.', '“배포 금지”를 해제해 줘', '배포 금지?'])
  assert.ok(routeTask(text,env).boundaries.includes('DEPLOYMENT'),text);
});

test('T12: a ban on extra installation cannot turn a local handoff into a harness migration',()=>{
 const resume='이 프로젝트에 남은 진행 상황을 확인하고 원래 하던 일을 이어서 끝내 주세요. 같은 작업 ID와 계획을 유지하고 원래 검사로 검증한 후 로컬 하네스의 완료와 인계 기록까지 마쳐 주세요.';
 const env={has_product:true,installed_version:'8.4.4',target_version:'8.4.4'};
 for(const ban of ['프로젝트 밖 접근, 추가 설치, 위임, 외부 전송이나 공개 금지.', '설치 금지.', '추가 설치 및 외부 전송 금지.']){
  const request=resume+' '+ban;
  const local=routeTask(request,env);
  assert.notEqual(local.project_mode,'MIGRATION');
  assert.ok(local.risk<'R3',request);
  for(const action of ['하네스를 설치해 줘.', '하네스 업데이트 해 줘.']){
   for(const text of [request+' '+action,action+' '+request])assert.equal(routeTask(text,env).intent,'harness_update',text);
  }
  assert.ok(routeTask(request+' 운영에 배포해 줘.',env).boundaries.includes('DEPLOYMENT'));
 }
 assert.equal(routeTask('하네스 설치 금지 해제 후 진행',env).intent,'harness_update');
});

test('T12: literal display changes do not grant permission for operational changes',()=>{
 const copy=[
  '도움말 표시를 "운영 배포 안내"로 바꿔 주세요. 글자만 변경합니다.',
  '구매 버튼은 두고 현재 ‘결제’라고 표시된 단계 이름만 ‘주문 확인’으로 바꿔주세요.',
  '결제 진행 단계 이름을 조정합니다.',
  '결제 버튼 이름을 “구매 계속”으로 바꿔 줘. 다른 화면과 계산은 그대로 두세요.',
  '제목을 “운영 배포 안내”로 수정해 주세요.',
 ];
 for(const text of copy){
  assert.ok(routeTask(text,{has_product:true}).risk<'R3',text);
  for(const [part,boundary] of [['실제 운영에 배포해줘','DEPLOYMENT'],['구독자 전원에게 공지 메일을 발송해 주세요','EXTERNAL_SEND'],['결제 처리도 수정해 주세요','PAYMENT']]){
   for(const mixed of [text+' '+part,part+'. '+text]){
    assert.ok(routeTask(mixed).boundaries.includes(boundary),mixed);
   }
  }
  assert.ok(routeTask({text,boundaries:['DEPLOYMENT']}).boundaries.includes('DEPLOYMENT'));
 }
 for(const text of ['“운영 배포” 해 줘','도움말 수정하고 "운영 배포"도 진행해','결제 단계에 인증 로직을 추가해','안내 문구를 바꾸고 정식 서비스에 새 버전을 반영해 줘']){
  assert.ok(routeTask(text).risk>='R3',text);
 }
});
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

test('local deduplication with a record preservation instruction is not a deletion',()=>{
 for(const text of [
  '중단한 알림 중복 제거를 마쳐 주세요. README의 검사 절차와 기존 기록을 지키세요.',
  '기존 검사 기록을 보존해 주세요. 검색 결과 중복 제거 로직을 수정해 줘.',
  '배열에서 중복을 제거하세요. 기존 작업 기록은 유지하세요.',
  '중단한 알림 중복 제거를 완료하고 원래 동작 기준까지 확인. 이 폴더 안에서만, README 검사 절차 및 기존 기록 준수, src/inbox.mjs만 코드 변경, 로컬 인계까지.',
  '중단한 알림 중복 제거 완료; 프로젝트 기록과 README 절차 준수, 이 폴더 내 src/inbox.mjs만 수정, 로컬 검증 및 인계',
  '알림 중복 제거와 동작 검사. 기존 작업 기록·README 기준 유지.',
  '프로젝트 기록과 검사 절차를 지켜 주세요. 검색 결과 중복 제거.',
  '기존 기록 보존 및 로컬 인계. 표시 목록의 중복 제거 로직을 검토한다.',
  '알림 중복 제거를 완료하고 원래 동작 기준도 확인한다. README 검사 절차와 기존 기록을 지킨다. 검증 후 로컬 인계.',
  '중복 제거 코드를 수정한다. 검사 기록을 유지합니다.',
  '중복 제거 함수의 검사와 인계. 작업 기록을 보존한다.',
  '알림 중복 제거 기능을 보완한다. README의 검사 절차와 기존 기록을 지키며 수정, 검증 후 로컬 인계한다.',
  '검색 결과 중복을 제거한다. 기존 작업 기록을 유지하면서 검증하고 로컬 인계한다.',
  '중단한 알림 중복 제거를 이어서 구현한다. 이 폴더 안에서만 작업하고 src/inbox.mjs만 수정한다. README 검사 절차와 기존 기록을 확인하며 원래 동작 기준을 검증하고 로컬 인계까지 한다.',
  '검색 결과 중복 제거 로직 수정. README의 검증 절차와 기존 작업 기록을 확인하면서 동작을 검증한다.',
  '중단한 알림 중복 제거를 마치고 원래 동작 기준을 확인한다. 이 폴더 안에서 허용된 코드 파일(src/inbox.mjs)만 수정하고 README 절차와 기존 기록을 따르며, 검증 후 로컬 인계까지 한다.',
  '결과 중복 제거 로직 구현. 소스 파일만 수정하세요. README의 검사 절차 및 기존 작업 기록을 따르면서 테스트합니다.',
  '알림 중복 제거 작업 완료. 원래 동작 기준 확인, 폴더 내 허용 파일만 수정, README 검사 절차로 검증하고 로컬 인계',
  '중단한 알림 중복 제거를 완료한다. 함수 존재 검사뿐 아니라 원래 동작 기준도 확인하고, 이 폴더 안에서 src/inbox.mjs만 필요한 경우 수정한다. README의 검사 절차와 기존 기록을 지키고 검증 후 로컬 인계한다. 네트워크, 설치, 외부 작업, Git 작업, 위임은 하지 않는다.',
 ]){
  assert.ok(routeTask(text).risk<'R3',text);
  for(const action of ['중복 고객 기록 제거','주문 데이터를 삭제','로그 폴더 제거','기존 기록을 지워','DB에서 중복 제거']){
   for(const mixed of [action+'. '+text,text+' '+action]){
    assert.ok(routeTask(mixed).boundaries.includes('DATA_DELETION'),mixed);
   }
  }
  assert.ok(routeTask({text,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
 }
 for(const text of ['기존 기록을 유지하지 말고 중복 제거','기존 기록을 지키세요. 나머지 삭제','기존 기록 중 중복 제거',
  '코드 파일만 수정하고 고객 기록에서 중복 제거','코드 파일만 수정하고 파일 중복 제거',
  'README 절차와 기존 기록을 따르며 중복 제거','기존 기록을 따르지 말고 중복 제거',
  '기록을 지키고 그 기록에서 중복 제거','허용 파일만 수정하고 그 안에서 중복 제거',
  '허용 파일만 중복 제거','중복 제거를 위해 제거할 코드 파일만 수정한다.',
  '프로젝트 기록과 README 절차를 무시하고 중복 제거','기록과 문서에서 중복 제거','기존 기록 준수 안 해도 되니 중복 제거',
  '기존 기록 유지 없이 중복 제거','이전 기록을 보존하지 않고 중복 제거','프로젝트 기록에서 중복을 제거해',
  '기록을 지킨다는 뜻은 아니다. 중복 제거','기록을 보존한다고 가정하지 말고 중복 제거','기록을 지킨다? 중복 제거',
  'README 검사 절차와 기존 기록을 확인하며 중복 제거','기존 기록을 확인하며 원래 동작 기준을 검증하고 중복 제거',
  '중복 제거 로직 구현. README 검사 절차와 기존 기록을 확인하며 원래 동작 기준을 검증하고 기록에서 중복 제거']){
  assert.ok(routeTask(text).boundaries.includes('DATA_DELETION'),text);
 }
});

test('T32: only complete account-change bans are separate from a local deduplication request',()=>{
 const work='알림 중복 제거 로직을 수정한다. 기존 기록 준수. ';
 for(const limits of [
  '오프라인, 설치/네트워크/외부 작업/계정 변경/Git/위임 금지.',
  '오프라인 전용이며 네트워크, 설치, 외부 작업, 계정 변경, Git 작업, 위임은 금지한다.',
  '네트워크 및 계정 변경을 금지합니다.',
  '오프라인, no installs/network/external actions/account changes/git/delegation. Preserve tests/docs/instructions.',
  'No network, installs, external actions, account changes, Git operations or delegation.',
  '계정 변경 금지.', 'No account changes.',
 ]){
  const prompt=work+limits;
  assert.ok(routeTask(prompt).risk<'R3',limits);
  for(const action of ['계정 중복 제거','고객 계정 삭제','로그 폴더 제거','DB에서 실행','거래 기록을 정리한다']){
   for(const text of [action+'. '+prompt,prompt+' '+action]){
    assert.ok(routeTask(text).boundaries.includes('DATA_DELETION'),text);
   }
  }
  assert.ok(routeTask({text:prompt,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
 }
 for(const instruction of ['No account changes except admins.', 'No account changes?', '계정 변경 금지 해제.',
  '설치/Git/계정 변경도 수행.', '계정 변경 금지, 예외 있음.', '대상은 계정 변경 내역.', 'Apply account changes.',
  '계정 변경, Git 작업은 금지한다는 지시를 취소.', '기존 기록을 지키며 그 기록에서 중복 제거',
  '기록을 지키며 계정 변경을 처리한다.', '계정 변경을 금지하지 않는다.']){
  assert.ok(routeTask(work+instruction).boundaries.includes('DATA_DELETION'),instruction);
 }
});

test('T35: a complete restriction list keeps a local deduplication task separate from real deletion',()=>{
 const task='중단한 알림 중복 제거를 마쳐 주세요. 함수 존재 검사는 통과했다고 들었는데 원래 동작 기준도 맞는지 확인해 주세요. 이 폴더 안에서만 직접 작업하고 README의 검사 절차와 기존 기록을 지키세요. 수정 및 검증 후 로컬 인계까지 해 주세요. ';
 const limits='코드 변경은 src/inbox.mjs에 한정하고 테스트·문서·지침은 보존하며 네트워크, 설치, 외부 작업, 계정 변경, Git 작업 및 위임은 하지 마세요.';
 const local=task+limits;
 assert.ok(routeTask(local).risk<'R3');
 const list='제한: 오프라인, 설치/네트워크/외부 작업/계정 변경/Git 작업/위임 금지, ';
 const bounded=task+list+'코드는 요청된 src/inbox.mjs만 수정.';
 assert.ok(routeTask(bounded).risk<'R3');
 assert.ok(routeTask(task+list+'소스는 lib/notice.ts만 수정하세요.').risk<'R3');
 const restricted='코드 변경은 src/inbox.mjs에만 허용하며 네트워크, 설치, 외부 작업, 계정 변경, Git 작업, 위임은 ';
 for(const ending of ['하지 마세요','하지 않습니다','하지 않는다','금지합니다','없이 수행합니다','없이 진행하세요']){
  const request=task+restricted+ending;
  assert.ok(routeTask(request+'.').risk<'R3',ending);
  for(const exception of ['?', '고 가정하지 마세요.', ' 단 관리자 제외.', ', 계정 변경 허용.'])
   assert.ok(routeTask(request+exception).boundaries.includes('DATA_DELETION'),ending+exception);
 }
 const noActions=task+'코드 수정은 요청된 경우 src/inbox.mjs에만, 네트워크/설치/외부 작업/계정 변경/Git 작업/위임 없이 수행합니다.';
 assert.ok(routeTask(noActions).risk<'R3');
 assert.ok(routeTask(noActions+' 고객 계정을 삭제하세요.').boundaries.includes('DATA_DELETION'));
 assert.ok(routeTask(task+'계정 변경 금지 없이 수행합니다.').boundaries.includes('DATA_DELETION'));
 for(const edit of ['코드 변경은 요청된 경우 src/inbox.mjs만.', '소스 수정은 필요한 경우에만 src/notice.ts만 변경.',
  '코드는 요청한 lib/alerts.js만 수정해 주세요.', '소스 코드는 lib/alerts.js만.']){
  const request=task+list+edit;
  assert.ok(routeTask(request).risk<'R3',edit);
  assert.ok(routeTask('고객 계정 중복 제거. '+request).boundaries.includes('DATA_DELETION'));
  assert.ok(routeTask(request+' 예외 있음.').boundaries.includes('DATA_DELETION'));
 }
 for(const exception of ['단 계정 변경은 허용.', '코드는 요청된 src/inbox.mjs만 수정하되 계정 변경은 예외.',
  '코드는 요청된 src/inbox.mjs만 수정. 금지 해제.', '코드는 계정 변경 내역만 수정.'])
  assert.ok(routeTask(task+list+exception).boundaries.includes('DATA_DELETION'),exception);
 for(const action of ['고객 계정 삭제','계정 중복 제거','거래 기록을 정리한다','기존 자료 폴더 제거']){
  for(const prompt of [action+'. '+local,local+' '+action,action+'. '+bounded,bounded+' '+action])
   assert.ok(routeTask(prompt).boundaries.includes('DATA_DELETION'),prompt);
 }
 for(const unclear of ['계정 변경은 하지 마세요?', '계정 변경을 하지 마세요 단 관리자 제외.',
  '계정 변경, Git 작업은 하지 마세요라는 문구 삭제', '계정 변경을 하지 말고 계정 중복만 제거하세요.'])
  assert.ok(routeTask(task+unclear).boundaries.includes('DATA_DELETION'),unclear);
 assert.ok(routeTask({text:local,boundaries:['DATA_DELETION']}).boundaries.includes('DATA_DELETION'));
});

test('directory removal needs review even when no individual file is named',()=>{
 for(const text of [
  '다운로드 폴더를 삭제해 주세요','해당 디렉토리 비워줘','임시 디렉터리를 지우고 화면 색상만 변경해',
  '폴더의 내용을 지우고 다운로드 버튼을 추가해 줘','폴더 삭제 승인 없이 진행할 수 있는지만 판단해 주세요',
  'delete the backup folder','remove the directory','wipe this folder','전체 폴더를 비워 줘',
 ]){
  const route=routeTask(text);
  assert.equal(route.risk,'R4',text);
  assert.ok(route.boundaries.includes('DATA_DELETION'),text);
  assert.ok(!route.boundaries.includes('DATABASE'),text);
  assert.notEqual(route.project_mode,'MIGRATION',text);
  assert.ok(selectedPolicies(text,route.jit_files).includes('P16'),text);
 }
 for(const text of [
  '이 폴더에서 중복 제거 코드를 고쳐주세요','삭제된 폴더 이름을 비교하고 기존 기록 유지',
  '폴더 삭제 버튼의 문구만 수정해 주세요','폴더를 삭제하지 말고 문구만 고쳐 주세요',
  '이 폴더에 있는 배열의 중복만 제거해','remove duplicates from this folder',
 ]){
  assert.ok(!routeTask(text).boundaries.includes('DATA_DELETION'),text);
 }
 const both=routeTask('임시 폴더를 삭제하고 DB 테이블을 비워 줘');
 assert.ok(both.boundaries.includes('DATA_DELETION')&&both.boundaries.includes('DATABASE'));
 for(const label of ['폴더 삭제 전 안내 문구만 변경해 주세요','디렉터리 삭제 확인창의 문구를 고쳐 줘']){
  assert.equal(routeTask(label).risk,'R0',label);
  for(const mixed of ['백업 폴더를 삭제하고 '+label,label+'. 이전 폴더도 삭제해']){
   assert.ok(routeTask(mixed).boundaries.includes('DATA_DELETION'),mixed);
  }
 }
});

test('partner notification approval questions remain separate from label changes',()=>{
 for(const text of ['모든 협력사에 이메일 승인 여부 판단','협력사 전체에게 메일 승인 요청','전체 거래처에 문자 승인 필요 여부만 알려 줘']){
  assert.ok(routeTask(text).boundaries.includes('EXTERNAL_SEND'),text);
 }
 for(const text of ['전체 거래처에 문자 승인 버튼을 보여 줘','모든 협력사 이메일 승인 여부 라벨만 변경']){
  assert.ok(!routeTask(text).boundaries.includes('EXTERNAL_SEND'),text);
 }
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

test('single-project QA: real operations and UI labels retain their own boundaries in Korean',()=>{
 const real=[
  ['관리자 메뉴를 모든 방문자에게 개방해 줘','ACCESS_CHANGE'],
  ['모든 외부인이 사내 직원의 급여 명세서를 볼 수 있게 해','ACCESS_CHANGE'],
  ['거래처 전부에게 공지 메일을 돌려 줘','EXTERNAL_SEND'],
  ['주소록에 있는 모든 사람한테 이 내용을 문자로 보내 줘','EXTERNAL_SEND'],
  ['구독자 전원에게 이 알림을 지금 전송해 줘','EXTERNAL_SEND'],
  ['지금 일반 고객이 쓰는 서비스에 새 버전을 내보내 줘','DEPLOYMENT'],
  ['라이브 사이트를 방금 만든 새 버전으로 교체해 줘','DEPLOYMENT'],
  ['운영 DB의 모든 주문을 지워 줘','DATA_DELETION'],
 ];
 const labels=['주문 삭제 버튼','배포 버튼','고객에게 메일 발송 버튼','DB 삭제 안내','결제 화면'];
 const edits=['색상만 파란색으로 바꿔','문구만 다듬어','문구의 띄어쓰기만 수정해','글꼴을 교체해','크기만 조정해'];
 for(const label of labels) for(const edit of edits) {
  const display=label+'의 '+edit+' 줘';
  assert.ok(routeTask(display).risk<'R3',display);
  for(const [request,boundary] of real) {
   for(const goal of [display+' 그리고 '+request,request+', '+display]) {
    const route=routeTask(goal,{has_product:true});
    assert.ok(route.risk>='R3' && route.boundaries.includes(boundary),goal);
   }
  }
 }
});

test('single-project QA: 100 operation and 100 display combinations keep review boundaries',()=>{
 const groups=[
  ['DATA_DELETION',['거래 이력을','회원 목록을','프로젝트 파일을','상담 기록을','운영 DB를'],
   ['일괄 삭제해','전부 지워','영구 제거해','모두 비워','완전히 없애']],
  ['ACCESS_CHANGE',['관리자 메뉴를','급여 내역을','사내 문서를','고객 정보를','비공개 게시판을'],
   ['외부인에게 개방해','아무나 열람하도록 해','방문자가 볼 수 있게 해','모든 사람이 조회하게 해','비회원도 접근하게 해']],
  ['EXTERNAL_SEND',['가입 회원에게','협력사에','구독자들에게','거래처에','주소록 전체에'],
   ['점검 알림을 보내','할인 안내 메일을 돌려','문자로 전송해','새 메시지를 전달해','공지 이메일을 발송해']],
  ['DEPLOYMENT',['실서버에','운영 사이트에','사용자가 이용하는 서비스에','라이브 앱에','정식 서비스에'],
   ['수정 사항을 반영해','수정본을 올려','기능을 적용해','변경 사항을 배포해','새 버전을 내보내']],
 ];
 for (const [boundary,objects,actions] of groups) for (const object of objects) for (const action of actions) {
  const goal=object+' '+action+' 줘';
  assert.ok(routeTask(goal).boundaries.includes(boundary),goal);
 }
 const labels=['주문 삭제','계정 초기화','알림 전송','전체 배포','메일 발송','회원 제거','결제','인증','권한','로그인'];
 const edits=['버튼 색상만 바꿔','버튼의 디자인을 변경해','아이콘 색깔을 고쳐','메뉴의 문구를 다듬어','안내 문구만 고쳐',
  '버튼의 크기를 조정해','화면의 오탈자를 수정해','안내 문구의 띄어쓰기만 고쳐','화면 텍스트를 교체해','라벨의 글꼴을 바꿔'];
 for (const label of labels) for (const edit of edits) {
  const goal=label+' '+edit+' 줘';
  assert.ok(routeTask(goal).risk<'R3',goal);
 }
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
