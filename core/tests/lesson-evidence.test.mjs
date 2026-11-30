import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import {verificationCommandHash,findVerifiedLessonPair,saveLesson,readProjectLessons,withLessonEvidence} from '../lib/lesson-evidence.mjs';

const hash='1'.repeat(64);
const otherHash='2'.repeat(64);
const proof=(id,result,overrides={})=>({
 kind:'verification',id,runId:'run-a',result,commandSha256:hash,
 exitCode:result==='PASS'?0:1,error:null,sourceChanged:false,
 startedUtc:result==='PASS'?'2026-01-01T00:00:02.000Z':'2026-01-01T00:00:00.000Z',
 endedUtc:result==='PASS'?'2026-01-01T00:00:03.000Z':'2026-01-01T00:00:01.000Z',
 runtimeManifestSha256:'runtime-a',sourceAfter:'source-'+id,...overrides,
});

test('test invocation identity includes arguments and scope definitions, not the source bytes',()=>{
 const invocation={
  runId:'run-a',project:process.cwd(),executable:'node',args:['tests/feature.mjs'],env:{PATH:'/fixture/bin'},
  sourceScope:{sha256:'old',files:1,scope:{include:['src'],exclude:[]}},
 };
 const before=verificationCommandHash(invocation);
 assert.match(before,/^[0-9a-f]{64}$/);
 assert.equal(verificationCommandHash({...invocation,sourceScope:{...invocation.sourceScope,sha256:'fixed',files:2}}),before);
 assert.notEqual(verificationCommandHash({...invocation,args:['tests/unrelated.mjs']}),before);
 assert.notEqual(verificationCommandHash({...invocation,sourceScope:{scope:{include:['tests'],exclude:[]}}}),before);
 assert.notEqual(verificationCommandHash({...invocation,env:{PATH:'/different/bin'}}),before);
});

test('a lesson pairs only a real prior failure for the same test and runtime',()=>{
 const fail=proof('first','FAIL');
 const pass=proof('fixed','PASS');
 for(const mismatch of [
  {commandSha256:otherHash},{runId:'other-run'},{runtimeManifestSha256:'other-runtime'},
  {error:'ENOENT',exitCode:null},{sourceChanged:true},{exitCode:0},{commandSha256:undefined},
  {endedUtc:'2026-01-01T00:00:02.500Z'},{endedUtc:undefined},
 ]){
  assert.equal(findVerifiedLessonPair([{...fail,...mismatch},pass],pass),null,JSON.stringify(mismatch));
 }
 assert.equal(findVerifiedLessonPair([pass,fail],pass),null);
 assert.equal(findVerifiedLessonPair([fail,pass],{...pass,sourceAfter:'mismatch'}),null);
 assert.deepEqual(findVerifiedLessonPair([fail,proof('other','FAIL',{commandSha256:otherHash}),pass],pass),{
  failedVerificationId:'first',passedVerificationId:'fixed',commandSha256:hash,
 });
});

test('legacy lesson bytes remain intact and a missing verification link is reported',t=>{
 const slot=fs.mkdtempSync(path.join(os.tmpdir(),'jh-lesson-'));
 t.after(()=>fs.rmSync(slot,{recursive:true,force:true}));
 const old=path.join(slot,'lessons.json');
 const legacy='[{"id":"legacy","cause":"preserve prior work","scope":"VERIFIED_LOCAL_CASE_NOT_UNIVERSAL_RULE"}]\n';
 fs.writeFileSync(old,legacy);
 const fail=proof('first','FAIL');
 const pass=proof('fixed','PASS');
 const first=saveLesson(slot,{utc:'2026-01-01T00:00:00Z',runId:'run-a',verificationId:pass.id,sourceHash:pass.sourceAfter,
  evidence:{schema:1,failedVerificationId:fail.id,passedVerificationId:pass.id,commandSha256:hash}});
 const second=saveLesson(slot,{utc:'2026-01-01T00:00:01Z',runId:'run-a',verificationId:'not-in-history',sourceHash:'unknown',
  evidence:{schema:1,failedVerificationId:fail.id,passedVerificationId:'not-in-history',commandSha256:hash}});
 const lessons=withLessonEvidence(readProjectLessons(slot),()=>[fail,pass]);
 assert.deepEqual(lessons.map(row=>row.id),['legacy',first.id,second.id]);
 assert.deepEqual(lessons.map(row=>row.evidenceStatus),['UNVERIFIED_LEGACY','MATCHED_VERIFICATION','EVIDENCE_UNAVAILABLE']);
 assert.equal(fs.readFileSync(old,'utf8'),legacy);
});
