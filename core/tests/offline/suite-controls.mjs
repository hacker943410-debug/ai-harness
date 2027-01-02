import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Run the shipped runner in a disposable miniature checkout. The runner
// preflights and restricts every process that executes these synthetic tests.
const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'jh-offline-controls-'));
const tests=path.join(root,'core','tests');
const offline=path.join(tests,'offline');
const source=fileURLToPath(new URL('.',import.meta.url));
fs.mkdirSync(offline,{recursive:true});
for(const file of ['suite.mjs','canary.mjs','guard.mjs','mock-entry-guard.mjs','discover-todo.mjs','reporter.mjs']){
 fs.copyFileSync(path.join(source,file),path.join(offline,file));
}
const write=(name,text)=>fs.writeFileSync(path.join(tests,name),text);
const fixture="import {test} from 'node:test';\n";
const orchestration='orchestration.test.mjs';
write('rereview-offline-adapters.test.mjs',fixture+"test('ReReview refuses missing fixture',()=>{});");
write('orchestration-host.test.mjs',fixture+"test('P1 rework synthetic host fixture',()=>{});"+
 "test('request authority holds installed CLI edits before worker or write',()=>{});");
write('managed-development.test.mjs',fixture+"test('request authority holds the native mailbox before any edit challenge',()=>{});");
let uncertainTermination=false;
try{
 const entry=path.join(offline,'suite.mjs');
 function rejected(name,args,label,reason){
  const result=spawnSync(process.execPath,[entry,...args],{cwd:root,encoding:'utf8',windowsHide:true,timeout:180000});
  if(result.error){uncertainTermination=true;throw result.error;}
  assert.equal(result.status,1,'CONTROL_DID_NOT_PROPAGATE_FAILURE');
  const rows=result.stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  if(rows.some(row=>row.kind==='cleanup'&&row.status==='RETAINED_UNCONFIRMED_TERMINATION')){
   uncertainTermination=true;
   throw Error('CONTROL_CHILD_TERMINATION_UNCONFIRMED');
  }
  assert.ok(rows.some(row=>row.kind==='preflight'&&row.label===label&&row.code===0),'CONTROL_PREFLIGHT_MISSING');
  const failure=rows.find(row=>row.kind==='failure'&&row.label===label);
  assert.ok(failure?.reason.startsWith(reason),name+' did not exercise '+reason);
  assert.equal(rows.some(row=>row.kind==='complete'),false,'CONTROL_EMITTED_FALSE_SUCCESS');
  process.stdout.write(JSON.stringify({kind:'control',name,exit:result.status,reason:failure.reason,timedOut:failure.timedOut})+'\n');
 }
 write(orchestration,fixture+"test('Exact replacement synthetic failure',()=>{throw Error('intentional failure')});");
 rejected('child-failure',['--isolation-only'],'isolation','OFFLINE_SHARD_EXIT');
 write(orchestration,fixture+"test('Exact replacement synthetic timeout',()=>new Promise(resolve=>setTimeout(resolve,60000)));");
 rejected('child-timeout',['--isolation-only','--timeout-ms=1200'],'isolation','OFFLINE_SHARD_TIMEOUT');
 const authority="test('program conditions reach verification while edit approval is held at intake',()=>{});"+
  "test('request authority scopes named exclusions and separates display literals from directives',()=>{});";
 write(orchestration,fixture+authority);
 const discover="process.argv[1]?.endsWith('discover-todo.mjs')";
 for(const [name,outside] of [['missing-todo',"test('First synthetic Todo',()=>{});"],
  ['duplicate-todo',"test('First synthetic Todo',()=>{});test('First synthetic Todo',()=>{});"]]){
  write('todo.test.mjs',fixture+'if('+discover+"){test('First synthetic Todo',()=>{});test('Second synthetic Todo',()=>{});}else{"+outside+'}');
  rejected(name,['--todo-shards=1','--jobs=2'],'todo-1','OFFLINE_SHARD_TEST_COVERAGE');
 }
 write('todo.test.mjs',fixture+"test('First synthetic Todo',()=>{});");
 write(orchestration,fixture+authority.replace("intake',()=>{}","intake',{skip:'Injected exclusion'},()=>{}"));
 rejected('required-case-excluded',['--todo-shards=1','--jobs=2'],'core','OFFLINE_REQUIRED_CASE_MISSING_OR_EXCLUDED');
}finally{
 if(!uncertainTermination&&/^jh-offline-controls-[a-zA-Z0-9]+$/.test(path.basename(root))&&fs.realpathSync.native(root)===root){
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
 }
}
