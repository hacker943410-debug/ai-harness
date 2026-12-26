// Opt-in, offline Windows test. Use only the output of Prepare-JHarnessReadiness.mjs.
// The caller supplies packages, never a project or an installation target.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {fileHash,hash} from '../lib/io.mjs';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {buildManifest, contained, noLinks, validateRuntime} from '../portable/lib/portable-context.mjs';

const packages=process.env.JH_READINESS_PACKAGES;
const prior=process.env.JH_READINESS_PREVIOUS;
const core=fileURLToPath(new URL('../',import.meta.url));
const release=process.env.JH_READINESS_RELEASE==='1';
const from840=process.env.JH_READINESS_WORKFLOW==='1';
const localCheck=process.env.JH_READINESS_WORKSPACE_CHECK==='1';
if(localCheck)assert.ok(from840&&!release,'Workspace rehearsal must be separate from published verification');
const stableLayout=release||localCheck;
const baselineVersion=from840?'8.4.0':'8.3.11';
const baselineManifest=from840?'64b9c5cfdbffe43581b4e6e2eb8d5a9266ae3bf653d20f84d0a9680fe5fd858f'
 :'b93f96aa87f38dc2d7c64551214f618b344fecf33345e3ba832e2a470be3a217';
const candidateVersion=from840?(stableLayout?'8.4.7':'8.4.7-rc.1'):release?'8.4.0':'8.4.0-readiness.5';
const restored=from840?'V8_4_0_RESTORED_VERIFIED':'V8_3_11_RESTORED_VERIFIED';
const runtime='.agents/j-harness', slot='.jh-artifacts/j-harness-core';
const binding='.ai/harness-project.json', workflow=slot+'/workflow.json';
const index=slot+'/code-map/index.json', events=slot+'/events.jsonl';
const upgrades=slot+'/upgrades';
const power=path.resolve(process.env.SystemRoot??'.','System32/WindowsPowerShell/v1.0/powershell.exe');
const read=file=>fs.readFileSync(file,'utf8');
const json=file=>JSON.parse(read(file));
const ps=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass'];

function snapshot(root,excludeTransactions=false) {
 const entries=[];
 function walk(dir,prefix='') {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
   assert.ok(!entry.isSymbolicLink());
   const relative=prefix+entry.name;
   if(excludeTransactions&&relative===upgrades)continue;
   const file=path.join(dir,entry.name);
   if(entry.isDirectory())walk(file,relative+'/');
   else entries.push([relative,fileHash(file)]);
  }
 }
 walk(root);
 return entries.sort(([a],[b])=>a.localeCompare(b,'en'));
}

// Windows allows the installer to read this file and back it up, but denies
// its replacement after activation. No production fault injection is needed.
const launchInstaller=[
 "$ErrorActionPreference='Stop'",
 '[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)',
 '$options=@{ProjectPath=$env:JH_TEST_PROJECT;Action=$env:JH_TEST_ACTION}',
 "if($env:JH_TEST_UPGRADE -eq '1'){$options.Upgrade=$true}",
 "if($env:JH_TEST_ACTION -ne 'Plan'){$options.ApproveInstall=$true}",
 'try {',
 "if($env:JH_TEST_HOLD -eq '1'){$handle=[IO.File]::Open((Join-Path $env:JH_TEST_PROJECT 'AGENTS.md'),'Open','Read','Read')}",
 '& $env:JH_TEST_INSTALLER @options',
 '} catch { [Console]::Error.WriteLine($_.Exception.Message);exit 1 }',
 'finally { if($handle){$handle.Dispose()} }',
].join('\n');

function fixture(t){
 const temp=fs.realpathSync.native(os.tmpdir());
 const project=fs.mkdtempSync(path.join(temp,'jh-준비 시험-'));
 const file=name=>contained(project,name);
 const put=(name,content)=>{
  const target=file(name);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,content);
 };
 t.after(()=>{
  noLinks(project);
  assert.equal(path.dirname(fs.realpathSync.native(project)),temp);
  assert.ok(path.basename(project).startsWith('jh-준비 시험-'));
  fs.rmSync(project,{recursive:true,force:true,maxRetries:3});
 });
 const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^NODE_(OPTIONS|PATH)$/i.test(name)));
 function invoke(command,args,extra={},failure){
  const r=spawnSync(command,args,{cwd:project,env:{...env,...extra},windowsHide:true,encoding:'utf8',
   timeout:90000,maxBuffer:4*1024*1024});
  assert.ifError(r.error);
  if(failure==='EXPECTED_TEST_FAILURE'){
   assert.equal(r.status,1);
   assert.equal(JSON.parse(r.stdout).result,'FAIL');
   return r;
  }
  if(failure){
   assert.notEqual(r.status,0);
   assert.match(r.stderr,failure);
   return;
  }
  assert.equal(r.status,0,r.stdout+'\n'+r.stderr);
  return r;
 }
 function installer(pkg,action,{upgrade=false,hold=false,failure}={}){
  const result=invoke(power,[...ps,'-Command',launchInstaller],{
   JH_TEST_PROJECT:project,JH_TEST_ACTION:action,JH_TEST_UPGRADE:upgrade?'1':'0',JH_TEST_HOLD:hold?'1':'0',
   JH_TEST_INSTALLER:contained(pkg==='previous'?prior:packages,(pkg==='previous'?'candidate':pkg)+'/Install-JHarnessLocal.ps1'),
  },failure);
  if(result)return JSON.parse(result.stdout);
 }
 function launcher(...args){
  return invoke(power,[...ps,'-File',file('JHarness.ps1'),...args]);
 }
 function command(args,failure){
  const result=invoke(file(runtime+'/vendor/win-x64/node.exe'),[file(runtime+'/portable.mjs'),'--project',project,...args],{},failure);
  if(result)return JSON.parse(result.stdout);
 }
 const run=(...args)=>command(args);
 const status=()=>JSON.parse(invoke(path.join(process.env.SystemRoot,'System32/cmd.exe'),['/d','/c','JHarness.cmd','status']).stdout);
 return {project,file,put,installer,launcher,command,run,status,invoke};
}

// Never use a hash supplied by the same package as its own trust anchor.
function verifyLaunchers(dir,version){
 const readme='f87fdab967537014ab5a33bf39749ec76ae571c2a479c9612eea504daa0ff11a';
 const expected={
  'Install-JHarness.cmd':'f80df1bdb5148ae0e16f595105efe6a22304c03d3556e2a12a998a1eff3f28d1',
  'JHarness.cmd':'ff81d970a1affc962829ea1710e02f9efec1893170262ab3e0d29bd9383087b4',
  'JHarness.ps1':'2e1444a2975d407c7f47e37faa487415cbd085955003be4248385de1c7709f17',
  'JHarness-README.md':readme,'README.md':readme,
  'Install-JHarnessLocal.ps1':version==='8.4.0'?'9d5a8e4d3332c222416fc5201f1a4af3dde8db7560eaf275129c137dda4c4332':
   version==='8.3.11'?'0a59121aba93776fc3ed01d6daa7c60dc1e7647bdc0c98a9fd78e40e0248c58c':
   hash(read(contained(core,'portable/install-project.ps1')).replace(/^\uFEFF/,'').replaceAll("'JH_PRODUCT_VERSION'","'"+version+"'")),
 };
 assert.deepEqual(fs.readdirSync(dir).sort(),['.agents',...Object.keys(expected)].sort());
 for(const [file,digest] of Object.entries(expected))assert.equal(fileHash(contained(dir,file)),digest,file);
}

function verifyCandidate(base,target){
 const expected=new Map(base.files.map(row=>[row.path,row.sha256]));
 for(const name of ['check-diagnostics','project-readiness','required-checks','workflow-summary'])expected.set('runtime/core/lib/'+name+'.mjs',null);
 expected.set('lib/related-terms.mjs',null);
 for(const name of ['check-contract','lean-progress-reads','project-quality','resume-reader','task-files','todo-history'])expected.set('runtime/core/lib/'+name+'.mjs',null);
 expected.set('PORTABLE-REFERENCE.md',null);
 for(const name of expected.keys()){
  if(name==='runtime/core/package.json'){
   expected.set(name,hash(JSON.stringify({...json(contained(core,'package.json')),version:candidateVersion},null,2)+'\n'));
  }else if(name==='PORTABLE.md'||name==='PORTABLE-REFERENCE.md'){
   const version=json(contained(core,'package.json')).version;
   const guide=read(contained(core,'portable/PORTABLE.md')).replaceAll('J Harness '+version,'J Harness '+candidateVersion)
    .replaceAll('J Harness v'+version,'J Harness v'+candidateVersion).replaceAll(version+' 패키지',candidateVersion+' 패키지');
   const manual=stableLayout?guide:guide.replace('\n','\n\n**격리 시험용 후보입니다. 정식 배포판과 실제 프로젝트에 적용하지 마세요.**\n');
   const quickstart=manual.slice(0,manual.indexOf('<!-- end-portable-quickstart -->')).trimEnd()+
    '\n\n[전체 사용 안내](PORTABLE-REFERENCE.md)에서 설치, 검색, 필수 검사, 품질과 비용, 작업 분배, 업데이트 절차를 찾을 수 있습니다.\n';
   expected.set(name,hash(name==='PORTABLE.md'?quickstart:manual));
  }else if(name.startsWith('runtime/core/')){
   expected.set(name,fileHash(contained(core,name.slice('runtime/core/'.length))));
  }else if(name.startsWith('lib/')||name.endsWith('.mjs')&&!name.includes('/')){
   expected.set(name,fileHash(contained(core,'portable/'+name)));
  }
 }
 assert.equal(target.version,candidateVersion);
 assert.equal(target.distributionVersion,candidateVersion);
 assert.deepEqual(new Map(target.files.map(row=>[row.path,row.sha256])),expected);
}

function verifiedPackages(){
 const report=json(contained(packages,'candidate.json'));
 assert.equal(report.purpose,'LOCAL_REHEARSAL_ONLY');
 assert.equal(report.workspaceCheck===true,localCheck);
 if(localCheck)assert.equal(report.publishedIdentity,false);
 assert.equal(report.baseline,baselineVersion);
 assert.equal(report.previousManifest,baselineManifest);
 if(from840)assert.equal(report.baselineSha256,'97aad1531ac840928c809a7f9a0d4ba4e7b4bd3b0df3cc2bc35420863e2a558b');
 assert.equal(report.version,candidateVersion);
 assert.equal(report.filename,'J_Harness_v'+candidateVersion+'_Windows_x64.zip');
 assert.equal(fileHash(contained(packages,'source/scripts/Install-JHarnessFromGitHub.ps1')),report.bootstrapSha256);
 assert.equal(fileHash(contained(packages,'build/'+report.filename)),report.sha256);
 let base;
 for(const name of ['baseline','candidate']){
  const dir=contained(packages,name);
  verifyLaunchers(dir,name==='baseline'?report.baseline:report.version);
  const manifest=validateRuntime(contained(dir,runtime),dir);
  assert.equal(manifest.manifestSha256,name==='baseline'?baselineManifest:report.manifest);
  if(name==='baseline')base=manifest;
  else verifyCandidate(base,manifest);
 }
 assert.deepEqual(snapshot(contained(packages,'candidate')),snapshot(contained(packages,'build/package')));
 return report;
}

const options={skip:process.platform!=='win32'?'Windows installer required':!packages&&'Pinned package fixtures unavailable',timeout:360000};

test('package rehearsal verifies every launcher before use',options,t=>{
 const {project,put,file}=fixture(t);
 const base=contained(packages,'baseline');
 fs.mkdirSync(file('.agents'));
 for(const name of fs.readdirSync(base).filter(name=>name!=='.agents'))put(name,fs.readFileSync(contained(base,name)));
 verifyLaunchers(project,baselineVersion);
 fs.appendFileSync(file('Install-JHarnessLocal.ps1'),'\n# fixture');
 assert.throws(()=>verifyLaunchers(project,baselineVersion),/Install-JHarnessLocal/);
});

test('pinned local developer build recovers and upgrades, unknown local changes are preserved',
 {...options,skip:options.skip||!prior&&'Prior release archive unavailable'},t=>{
 const report=verifiedPackages();
 const oldDir=contained(prior,'candidate');
 const oldPin=validateRuntime(contained(oldDir,runtime),oldDir).manifestSha256;
 const previous=new Map([
  ['5e871fea5b6913e9c461d8bb2cb07cc768dccb2f4624b40f2a6e8077f2770286','8.4.0-readiness.0'],
  ['6801a25f109988017793c38e6ae339efcae1d5a31d173e44266ba17ef0adebd8','8.4.0-readiness.1'],
  ['50ede3fcdc4e3ceb947b06899b0cd56b19e5b7521a86286f8bdc40501d258f45','8.4.0-readiness.2'],
  ['94a65ce77743b91d7b71295bd5b1a91c0084ef77998e39923895a38c6391a2cd','8.4.0-readiness.3'],
  ['886301b0ee67e5c9a9774fe9942fe80cf25017a1ea741b227792c4bc36d02716','8.4.0-readiness.4']
 ]).get(oldPin);
 assert.ok(previous,'Unrecognized previous local package');
 verifyLaunchers(oldDir,previous);
 const {project,file,put,installer,run,status}=fixture(t);
 const upgrade=(action,extra)=>installer('candidate',action,{upgrade:true,...extra});
 put('AGENTS.md','# Private rule kept in the fixture\n');
 put('src/summary.mjs','export const total=3;');
 assert.equal(installer('previous','Install').result,'V8_PROJECT_INSTALL_COMPLETE');
 assert.equal(status().version,previous);
 const task=run('begin','기존 작업 재개 확인');
 run('advance','plan','--note','Keep the current task','--scope','src');
 run('advance','implement');
 const original=snapshot(project,true);
 if(stableLayout){
  for(const action of ['Plan','Install']){
   upgrade(action,{failure:/PINNED_PORTABLE_UPGRADE_SOURCE_REQUIRED/});
   assert.deepEqual(snapshot(project,true),original);
  }
  t.diagnostic('A release target refuses a developer package without modifying the active Todo.');
  return;
 }
 assert.equal(upgrade('Plan').previousManifestSha256,oldPin);
 upgrade('Install',{hold:true,failure:/READINESS_PREVIEW_RESTORED_VERIFIED/});
 assert.deepEqual(snapshot(project,true),original);
 assert.equal(status().version,previous);
 assert.equal(upgrade('Install').result,'V8_PROJECT_UPGRADE_COMPLETE');
 assert.equal(status().version,report.version);
 assert.equal(run('resume','다음 단계').runId,task.runId);
 assert.equal(run('progress').todo.drift.count,0);
 assert.ok(read(file('AGENTS.md')).startsWith('# Private rule kept in the fixture'));
 t.diagnostic('Pinned developer build restored after file sharing failure and upgraded with active Todo preserved.');

 // Locally self-consistent digests and a public version label grant no trust.
 const module='runtime/core/lib/project-fingerprint.mjs';
 const manifest=runtime+'/manifest.json';
 const pin=fileHash(file(manifest));
 const data=json(file(manifest));
 fs.appendFileSync(file(runtime+'/'+module),'\n// unknown local modification');
 data.files.find(row=>row.path===module).sha256=fileHash(file(runtime+'/'+module));
 put(manifest,JSON.stringify(data,null,2)+'\n');
 put(binding,read(file(binding)).replaceAll(pin,fileHash(file(manifest))));
 assert.equal(validateRuntime(file(runtime),project).projectBinding,'BOUND_VERIFIED');
 const edited=snapshot(project,true);
 for(const action of ['Plan','Install']){
  upgrade(action,{failure:/PINNED_PORTABLE_UPGRADE_SOURCE_REQUIRED/});
  assert.deepEqual(snapshot(project,true),edited);
 }
 t.diagnostic('Unlisted local runtime rejected on plan and apply without replacing project files.');
});

const workflowOptions={...options,skip:options.skip||!from840&&'v8.4.0 recovery fixture unavailable'};

test('workflow ZIP interruption during receipt or recovery can be retried safely',workflowOptions,async t=>{
 const report=verifiedPackages();
 for(const phase of ['journal','receipt','recover','after-unlock']){
  await t.test(phase,child=>{
   const {project,file,put,installer,status}=fixture(child);
   put('AGENTS.md','Keep the custom project rules.\n');
   put('src/main.mjs','export const value=1;\n');
   assert.equal(installer('baseline','Install').productVersion,report.baseline);
   const preload=slot+'/interrupt.cjs';
   // Only the synthetic subprocess imports this probe. End it at a storage
   // boundary, without changing the installer, package or Windows settings.
   put(preload,`const fs=require('node:fs'),path=require('node:path');
const point=process.env.JH_TEST_POINT;
const open=fs.openSync,read=fs.readFileSync,unlink=fs.unlinkSync;
fs.openSync=function(name,...args){
 const fd=open.call(this,name,...args);
 if(['journal','receipt'].includes(point) && path.basename(String(name)).startsWith(point+'.json') && args[0]==='wx')process.exit(86);
 return fd;
};
fs.readFileSync=function(name,...args){
 if(point==='recover' && path.basename(String(name))==='journal.json')process.exit(86);
 return read.call(this,name,...args);
};
fs.unlinkSync=function(name,...args){
 const result=unlink.call(this,name,...args);
 if(point==='after-unlock' && path.basename(String(name))==='upgrade.lock')process.exit(86);
 return result;
};`);
   const original=snapshot(project,true);
   const upgrade=(action,extra)=>installer('candidate',action,{upgrade:true,...extra});
   const activating=['journal','receipt'].includes(phase);
   if(!activating){
    const applied=upgrade('Install');
    assert.equal(applied.result,'V8_PROJECT_UPGRADE_COMPLETE');
    if(phase==='recover')fs.renameSync(file(applied.transaction+'/receipt.json'),file(applied.transaction+'/simulated-interruption.json'));
    put(upgrades+'/upgrade.lock',JSON.stringify({run:path.basename(applied.transaction),pid:2147483647}));
   }
   const candidate=contained(packages,'candidate/'+runtime);
   const interrupted=spawnSync(contained(candidate,'vendor/win-x64/node.exe'),[
    '--require',file(preload),contained(candidate,'upgrade.mjs'),activating?'Install':'Recover',project
   ],{cwd:project,windowsHide:true,timeout:90000,encoding:'utf8',env:{...process.env,NODE_OPTIONS:'',NODE_PATH:'',JH_TEST_POINT:phase}});
   assert.equal(interrupted.status,86,interrupted.stderr);
   if(phase==='after-unlock'){
    assert.equal(upgrade('Plan').result,'ALREADY_CURRENT');
    assert.equal(status().version,report.version);
   }else{
    if(phase==='recover'){
     const run=json(file(upgrades+'/upgrade.lock')).run;
     const claim=upgrades+'/'+run+'/recover.lock/owner.json';
     const owner=json(file(claim));
     const interrupted=snapshot(project,true);
     put(claim,JSON.stringify({...owner,pid:process.pid}));
     upgrade('Recover',{failure:/UPGRADE_PROCESS_STILL_RUNNING/});
     put(claim,JSON.stringify({...owner,targetPin:'0'.repeat(64)}));
     upgrade('Recover',{failure:/RECOVERY_OWNER_REQUIRES_REVIEW/});
     assert.deepEqual(snapshot(project,true),interrupted);
     put(claim,JSON.stringify(owner));
    }
    const recovered=upgrade('Recover');
    assert.equal(recovered.result,phase==='journal'?'V8_4_0_PREPARATION_INTERRUPTED_ORIGINAL_VERIFIED':restored);
    assert.deepEqual(snapshot(project,true),original);
    assert.equal(status().version,report.baseline);
   }
  });
 }
});

test('workflow ZIP preserves a real 8.4.0 failed check even after another command passed',workflowOptions,t=>{
 const report=verifiedPackages();
 const {file,put,run,command,installer,status,project}=fixture(t);
 const upgrade=(action,extra)=>installer('candidate',action,{upgrade:true,...extra});
 const executable=file(runtime+'/vendor/win-x64/node.exe');
 const test=['verify','--',executable,'tests/price.mjs'];
 const smoke=['verify','--',executable,'tests/export.mjs'];
 put('src/price.mjs','export const price=9500;');
 put('tests/price.mjs',"import {price} from '../src/price.mjs'; if(price!==9000)process.exit(7)");
 put('tests/export.mjs',"import {price} from '../src/price.mjs'; if(typeof price!=='number')process.exit(8)");
 put('README.md','Use the price and export checks from tests with the bundled Node to verify the price is exactly 9000.');
 assert.equal(installer('baseline','Install').productVersion,report.baseline);
 // Cover a project retaining both package launchers, including a local installer.
 for(const name of ['Install-JHarnessLocal.ps1','Install-JHarness.cmd'])
  put(name,fs.readFileSync(contained(packages,'baseline/'+name)));
 const goal='할인 결과를 9000원으로 수정';
 const started=run('begin',goal);
 run('advance','plan','--scope','src','--note','Verify 9000 and export');
 run('advance','implement');
 run('todo','add','Later document change','--later','--reason','Follow-up');
 const failure=command(test,'EXPECTED_TEST_FAILURE');
 assert.equal(failure.exitCode,7);
 const oldPass=command(smoke);
 assert.equal(oldPass.result,'PASS');
 const before=json(file(workflow));
 assert.equal(before.requiredChecks,undefined);
 const eventsBefore=fileHash(file(events));
 const ledger=read(file(events));
 const rows=ledger.trim().split('\n').map(line=>JSON.parse(line));
 const failedPolicy=rows.find(row=>row.kind==='policy_executed' && row.policyId==='P06' && row.evidenceId===failure.id);
 assert.equal(failedPolicy.result,'FAIL');
 put(events,rows.filter(row=>row.id!==failure.id).map(row=>JSON.stringify(row)).join('\n')+'\n');
 const partial=snapshot(project);
 upgrade('Plan',{failure:/ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW/});
 assert.deepEqual(snapshot(project),partial);
 put(events,rows.map(row=>JSON.stringify(row.id===failure.id?{...row,result:'PASS',exitCode:0}:row)).join('\n')+'\n');
 upgrade('Plan',{failure:/ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW/});
 put(events,rows.map(row=>JSON.stringify(row.id===failure.id?{...row,commandSha256:undefined}:row)).join('\n')+'\n');
 upgrade('Plan',{failure:/ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW/});
 put(events,rows.filter(row=>row!==failedPolicy).map(row=>JSON.stringify(row)).join('\n')+'\n');
 upgrade('Plan',{failure:/ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW/});
 put(events,ledger);
 const preview=upgrade('Plan');
 assert.ok(preview.managedChanges.includes('Install-JHarnessLocal.ps1'));
 const applied=upgrade('Install');
 assert.equal(applied.result,'V8_PROJECT_UPGRADE_COMPLETE');
 assert.equal(status().version,report.version);
 assert.equal(fileHash(file('Install-JHarnessLocal.ps1')),fileHash(contained(packages,'candidate/Install-JHarnessLocal.ps1')));
 assert.equal(fileHash(file(events)),eventsBefore);
 assert.deepEqual(json(file(workflow)).todo.items,before.todo.items);
 const resumed=run('resume','계속 진행');
 assert.equal(resumed.runId,started.runId);
 assert.equal(resumed.todo.deferred[0].id,'T2');
 assert.equal(resumed.summary.checks.pending[0].verificationId,failure.id);
 assert.equal(resumed.summary.verification.currentResult,'FAIL');
 const newPass=command(smoke);
 command(['todo','done','T1','--evidence',newPass.id],/TODO_REQUIRED_CHECKS/);
 put('src/price.mjs','export const price=9000;');
 const corrected=command(test);
 assert.equal(corrected.commandSha256,failure.commandSha256);
 assert.equal(corrected.checks.pending.length,0);
 run('todo','done','T1','--evidence',corrected.id);
 run('advance','handoff');
 assert.equal(run('finish','--guide','README.md').result,'COMPLETE_LOCAL_VERIFIED');
 t.diagnostic('8.4.0 failed price, unrelated PASS, preserved ID and follow-up, blocked early completion, same command rechecked.');
});

test('workflow ZIP blocks missing active history and unknown local runtime changes',workflowOptions,t=>{
 verifiedPackages();
 const {file,put,run,project,installer}=fixture(t);
 const upgrade=failure=>installer('candidate','Plan',{upgrade:true,failure});
 const reject=failure=>{
  const before=snapshot(project);
  upgrade(failure);
  assert.deepEqual(snapshot(project),before);
 };
 put('src/main.mjs','export const result=42;');
 installer('baseline','Install');
 run('begin','Check result');
 run('advance','plan','--scope','src','--note','Run check');
 run('advance','implement');
 run('verify','--',file(runtime+'/vendor/win-x64/node.exe'),'-e','process.exit(0)');
 // A later event displaces the pending duplicate of the verification.
 run('todo','add','Later check','--later','--reason','Future task');
 const manifest=runtime+'/manifest.json';
 const original=fs.readFileSync(file(manifest));
 fs.appendFileSync(file(manifest),' ');
 reject(/PINNED_PORTABLE_UPGRADE_SOURCE_REQUIRED/);
 put(manifest,original);
 fs.renameSync(file(events),file(events+'.saved'));
 reject(/ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW/);
 const ledger=read(file(events+'.saved'));
 const rows=ledger.trim().split('\n').map(line=>JSON.parse(line));
 for(const missing of ['workflow_begin','verification']){
  put(events,rows.filter(row=>row.kind!==missing).map(row=>JSON.stringify(row)).join('\n')+'\n');
  reject(/ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW/);
 }
 fs.renameSync(file(events+'.saved'),file(events));
 assert.equal(upgrade().result,'PLAN_ONLY_NOT_UPGRADED');
});

test('workflow ZIP public bootstrap with local archives rejects replacements and recovers the same 8.4.0 project',
 {...workflowOptions,skip:workflowOptions.skip||!process.env.JH_WORKFLOW_ZIP&&'Workflow ZIP unavailable'},t=>{
 const report=verifiedPackages();
 const {project,file,put,status,invoke,run}=fixture(t);
 const official=path.resolve(process.env.JH_WORKFLOW_ZIP);
 const candidate=contained(packages,'build/'+report.filename);
 const original=contained(packages,'baseline-installer.ps1');
 const published=path.resolve(core,'../scripts/Install-JHarnessFromGitHub.ps1');
 // Verify both installer copies against the released source before executing either one.
 assert.equal(fileHash(original),'f5ab5ad75e5eecaf908c31a7fec32d4dd08c07294ef84efc9286f9f88019f9fd');
 assert.equal(read(published),read(original).replaceAll(report.baselineSha256,
  'e2f8abed6ab16190b23fb05c3159a2892460cb5f36e37796c2b70341f277c425').replaceAll('8.4.0','8.4.7'));
 const staged=contained(packages,'source/scripts/Install-JHarnessFromGitHub.ps1');
 assert.equal(fileHash(official),report.baselineSha256);
 assert.equal(read(staged),read(original).replaceAll(report.baselineSha256,report.sha256)
  .replaceAll('8.4.0',report.version));
 if(release)assert.equal(read(staged),read(published));
 const call=(script,zip,action,upgrade=false,failure)=>{
  const r=invoke(power,[...ps,'-File',script,'-ProjectPath',project,'-PackagePath',zip,'-Action',action,
   ...(upgrade?['-Upgrade']:[]),...(action==='Plan'?[]:['-ApproveInstall'])],{},failure);
  if(r)return JSON.parse(r.stdout);
 };
 put('AGENTS.md','Keep my local preferences.\n');
 put('src/view.mjs','export const screen="demo";');
 assert.equal(call(original,official,'Install').productVersion,'8.4.0');
 const goal='주문 내역을 삭제하는 버튼을 만들어 줘';
 const task=run('begin',goal);
 assert.ok(task.routing.risk<'R3');
 run('advance','plan','--note','Check old request before implementation','--scope','src');
 // Same-label development builds must not replace the stable package.
 const local=file(slot+'/developer/'+runtime);
 const vendor=contained(packages,'baseline/'+runtime+'/vendor/win-x64');
 materializeRuntime(local,{nodeBinary:contained(vendor,'node.exe'),nodeLicense:contained(vendor,'LICENSE')});
 // Keep the development fixture at the installed version even after bumping the source.
 const pkg=contained(local,'runtime/core/package.json');
 fs.writeFileSync(pkg,JSON.stringify({...json(pkg),version:baselineVersion},null,2)+'\n');
 fs.writeFileSync(contained(local,'manifest.json'),JSON.stringify({...buildManifest(local),distributionVersion:baselineVersion},null,2)+'\n');
 assert.notEqual(validateRuntime(local,path.dirname(path.dirname(local))).manifestSha256,baselineManifest);
 const before=snapshot(project,true);
 invoke(contained(vendor,'node.exe'),[contained(local,'upgrade.mjs'),'Plan',project],{},/NEWER_PORTABLE_TARGET_REQUIRED/);
 call(staged,official,'Plan',true,/V8_PACKAGE_SHA256_MISMATCH_NO_FALLBACK/);
 assert.equal(call(staged,candidate,'Plan',true).result,'PLAN_ONLY_NOT_UPGRADED');
 assert.deepEqual(snapshot(project,true),before);
 const updated=call(staged,candidate,'Install',true);
 assert.equal(updated.result,'V8_PROJECT_UPGRADE_COMPLETE');
 assert.equal(status().version,report.version);
 const receipt=updated.transaction+'/receipt.json';
 fs.renameSync(file(receipt),file(receipt+'.interrupted'));
 put(upgrades+'/upgrade.lock',JSON.stringify({run:path.basename(updated.transaction),pid:2147483647}));
 assert.equal(call(staged,candidate,'Recover',true).result,restored);
 assert.deepEqual(snapshot(project,true),before);
 assert.equal(status().version,'8.4.0');
 assert.equal(call(staged,candidate,'Install',true).effective,'READY_LOCAL');
 const early=run('progress');
 assert.equal(early.state.routing.risk,'R4');
 assert.equal(early.summary.next,'REVIEW_CHANGED_REQUEST');
 const resume=run('resume','이어서 진행해 줘');
 assert.equal(resume.runId,task.runId);
 assert.equal(resume.resumeReview.goal,goal);
 assert.equal(resume.resumeReview.reclassified,true);
 assert.equal(resume.stage,'plan');
 assert.equal(read(file('src/view.mjs')),'export const screen="demo";');
});

// The optional input is a detached runtime only. Never run the input in place
// or import project data, launchers or any unlisted files from its directory.
const todoRuntime=process.env.JH_TODO_PREVIEW_RUNTIME;
test('pinned Todo preview upgrades and restores an active project without accepting a modified runtime',
 {...workflowOptions,skip:workflowOptions.skip||(!stableLayout||!todoRuntime)&&'Stable Todo workflow ZIP unavailable'},t=>{
 const report=verifiedPackages();
 const {project,put,file,installer,launcher,run,status}=fixture(t);
 const pin='5e77793a695a0eedcd893b5fb356899fd8e337455c16d8ac5bc21d6a58721adb';
 const input=path.resolve(todoRuntime);
 noLinks(input);
 const manifest=contained(input,'manifest.json');
 assert.equal(fileHash(manifest),pin);
 put(runtime+'/manifest.json',read(manifest));
 for(const row of json(manifest).files){
  const bytes=fs.readFileSync(contained(input,row.path));
  assert.equal(hash(bytes),row.sha256);
  put(runtime+'/'+row.path,bytes);
 }
 for(const name of ['JHarness.cmd','JHarness.ps1','JHarness-README.md'])
  put(name,fs.readFileSync(contained(packages,'baseline/'+name)));
 assert.equal(validateRuntime(file(runtime),project).manifestSha256,pin);
 put('AGENTS.md','Keep this instruction.\n');
 put('README.md','Verify the current user project using the bundled Node and tests/check.mjs before handoff.');
 put('src/view.mjs','export const value=2;');
 put('tests/check.mjs',"import {value} from '../src/view.mjs';if(value!==2)process.exit(1);");
 assert.equal(JSON.parse(launcher('setup').stdout).version,'8.3.11-todo.1');
 const goal='Verify the current view';
 const task=run('begin',goal);
 run('advance','plan','--note','Check the view','--scope','src');
 run('advance','implement');
 const check=['verify','--',file(runtime+'/vendor/win-x64/node.exe'),'tests/check.mjs'];
 assert.equal(run(...check).result,'PASS');
 const before=snapshot(project,true);
 const upgrade=(action,more={})=>installer('candidate',action,{upgrade:true,...more});
 const bytes=read(file(runtime+'/manifest.json'));
 put(runtime+'/manifest.json',bytes+' ');
 upgrade('Plan',{failure:/PINNED_PORTABLE_UPGRADE_SOURCE_REQUIRED/});
 put(runtime+'/manifest.json',bytes);
 assert.equal(upgrade('Plan').result,'PLAN_ONLY_NOT_UPGRADED');
 assert.deepEqual(snapshot(project,true),before);
 const trial=upgrade('Install');
 assert.equal(trial.previousManifestSha256,pin);
 const receipt=file(trial.transaction+'/receipt.json');
 fs.renameSync(receipt,receipt+'.interrupted');
 put(upgrades+'/upgrade.lock',JSON.stringify({run:path.basename(trial.transaction),pid:2147483647}));
 assert.equal(upgrade('Recover').result,'V8_3_11_TODO_1_RESTORED_VERIFIED');
 assert.deepEqual(snapshot(project,true),before);
 assert.equal(upgrade('Install').effective,'READY_LOCAL');
 assert.equal(status().version,report.version);
 assert.ok(read(file('AGENTS.md')).startsWith('Keep this instruction.\n'));
 assert.equal(run('progress','--full').currentVerificationResult,'STALE');
 assert.equal(run('resume',goal).runId,task.runId);
 const pass=run(...check);
 assert.equal(pass.result,'PASS');
 run('todo','done','T1','--evidence',pass.id);
 run('advance','handoff');
 assert.equal(run('finish','--guide','README.md').result,'COMPLETE_LOCAL_VERIFIED');
});

// Run the public baselines on Windows CI. The preview fixture is opt-in and
// accepts only the original workspace preview ZIP, never a live project.
for(const source of [
 {version:'8.4.1',archive:process.env.JH_WORKSPACE_841_ZIP,restore:'V8_4_1_RESTORED_VERIFIED',
  sha:'2a37e19a5a147605f31b0067cf663d6e0c1c7bb7f93d190851b53368a13083eb',
  manifest:'fa5c7fa44e3544e2fb3ce145f8256b76e6fcf2e8ed18bfd1d522e604aa93f245'},
 {version:'8.4.2',archive:process.env.JH_WORKSPACE_842_ZIP,restore:'V8_4_2_RESTORED_VERIFIED',
  sha:'42b50b1543c5a4ea3110d5642fb0417f400c80d93064a2a35934be7f2634f7e2',
  manifest:'ff305290451bbcf7ac90b6ab8b59cdfc73e67d2e0c0ffb3b2f71dbd3c17ebda9'},
 {version:'8.4.3',archive:process.env.JH_WORKSPACE_843_ZIP,restore:'V8_4_3_RESTORED_VERIFIED',
  sha:'27844187afa823cd5b49a984dab62d718421e4619c2e7b7e7660c093dc514b10',
  manifest:'42cdf5aa2d8fa8ca9caedadcfc8a25fae56c94afab77ebb4e608ded18ec99e33'},
 {version:'8.4.4',archive:process.env.JH_WORKSPACE_844_ZIP,restore:'V8_4_4_RESTORED_VERIFIED',
  sha:'bc94748c1aee9b065f25249ad411d6d094375e95e2e1422f66480307f7c0d02d',
  manifest:'d320b7bf5fa7c00a202121257753c3cc48b6be715b4db81d475f2d39b4cf4606'},
 {version:'8.4.5',archive:process.env.JH_WORKSPACE_845_ZIP,restore:'V8_4_5_RESTORED_VERIFIED',
  sha:'e938a7808b93fb833851bb18da61f2fa8a45a252aa83598da1d3889a74a3fd6f',
  manifest:'f5d8b89eca2385ff6b5f1d734240c1d8bcadd96edd3e95ebbcd1a1bc67d728ac'},
 {version:'8.4.6',archive:process.env.JH_WORKSPACE_846_ZIP,restore:'V8_4_6_RESTORED_VERIFIED',
  sha:'a5c4e99865a3c0fba9a746bd24333a8bc3720746f2e9b811828dd37aa2894cb5',
  manifest:'b648319bfcdf00e59c035756c105fd0e81f2a0591779cbf35d36126dfb9bf712'},
 {version:'8.4.2-workspace.1',archive:process.env.JH_WORKSPACE_PREVIEW_ZIP,restore:'V8_4_2_WORKSPACE_1_RESTORED_VERIFIED',
  sha:'2673bd20966576bf142bcfbf2a597b0fb3417e8558903e5001e8d0df0e52f79d',
  manifest:'ef73b9d226231a8859fab49455308c94cbe646b95e9d48edb36132c3ada610dd'},
])test('workspace ZIP from '+source.version+' preserves exclusions, active work and recovery',
 {...workflowOptions,skip:workflowOptions.skip||(!stableLayout||!source.archive)&&'Pinned workspace ZIP unavailable'},t=>{
 const report=verifiedPackages();
 const {project,put,file,invoke,run,status,installer}=fixture(t);
 const archive=path.resolve(source.archive);
 noLinks(archive);
 assert.equal(fileHash(archive),source.sha);
 const next=contained(packages,'source/scripts/Install-JHarnessFromGitHub.ps1');
 const original=file(slot+'/prior.ps1');
 put(slot+'/prior.ps1',read(next).replaceAll(report.sha256,source.sha).replaceAll(report.version,source.version));
 if(source.version==='8.4.6')assert.equal(fileHash(original),'930595a8cc5590afd85b11ffd8386251eb209c6b2cc482de8557772a0b7e8e60');
 if(source.version==='8.4.5')assert.equal(fileHash(original),'77a0ef327c9c0003394785d8e63b1b7250ffde884a58b3ec31c4164123cfd606');
 if(source.version==='8.4.4')assert.equal(fileHash(original),'578baa8f9023dcb92a8fdad3b9a580dde24223459e234780af571c7c17a3d0e1');
 if(source.version==='8.4.3')assert.equal(fileHash(original),'b53a427465fbe8b2b249cb260543d5207e4ce14e3a7cd23b19ce68f6d84c64a1');
 if(source.version==='8.4.2')assert.equal(fileHash(original),'89f04da527c6b1da4671cbe3d1273dc2b1fde338f8b05395583218ace7ea0b23');
 if(source.version==='8.4.1')assert.equal(fileHash(original),'946341d2af6b8077e8b4b0a527f6f44d3421c4d0fcf505719f7eeca2aef4b7b7');
 const call=(script,zip,action,upgrade)=>JSON.parse(invoke(power,[...ps,'-File',script,'-ProjectPath',project,
  '-PackagePath',zip,'-Action',action,...(upgrade?['-Upgrade']:[]),...(action==='Plan'?[]:['-ApproveInstall'])]).stdout);
 const upgrade=action=>call(next,contained(packages,'build/'+report.filename),action,true);
 const layout='.ai/harness-layout.json';
 const distinct='i\u0307App/kept.txt';
 const config=JSON.stringify({version:1,profile:'workspace',projects:[],excludeFromChanges:['SeparateApp','별도 앱','AbsentApp','\u0130App']},null,2)+'\n';
 put('AGENTS.md','Keep the user instructions.\n');
 put('README.md','Run tests/check.mjs using the bundled Node to check that the managed source file has the expected contents.');
 put('src/view.mjs','export const value=2;');
 put('tests/check.mjs',"import {value} from '../src/view.mjs';if(value!==2)process.exit(1);");
 assert.equal(call(original,archive,'Install',false).productVersion,source.version);
 assert.equal(fileHash(file(runtime+'/manifest.json')),source.manifest);
 put(layout,config);
 put('SeparateApp/state.txt','present before the update');
 put('별도 앱/old.txt','pre-existing');
 const insensitive=fs.existsSync(file('separateapp/state.txt'));
 if(insensitive)put('absentapp/old.txt','removed before upgrading');
 put(distinct,'tracked');
 const distinctNames=!fs.existsSync(file('\u0130App/kept.txt'));
 const goal='Check the managed source';
 const task=run('begin',goal);
 run('advance','plan','--scope','src','--note','Verify value with tests/check.mjs');
 if(source.version==='8.4.1'){
  run('todo','add','Separate follow-up');
  run('todo','plan','T2','--scope','SeparateApp','--accept','Review later');
  run('todo','defer','T2','--reason','Keep the original request');
 }
 run('advance','implement');
 const check=['verify','--',file(runtime+'/vendor/win-x64/node.exe'),'tests/check.mjs'];
 assert.equal(run(...check).result,'PASS');
 if(insensitive){
  fs.unlinkSync(file('absentapp/old.txt'));
  fs.rmdirSync(file('absentapp'));
 }
 if(distinctNames){
  // Both stable versions tracked this file. The workspace preview lowercased both
  // spellings and never recorded it. Exercise the real baseline of each:
  // the new runtime must flag the deletion OR the previously unseen file.
  assert.equal(json(file(workflow)).todo.baseline.entries.some(([name])=>name===distinct),source.version!=='8.4.2-workspace.1');
  if(source.version!=='8.4.2-workspace.1'){
   fs.unlinkSync(file(distinct));
   fs.rmdirSync(path.dirname(file(distinct)));
  }
 }
 if(source.version==='8.4.1'&&insensitive){
  fs.renameSync(file('SeparateApp'),file('transient-name'));
  fs.renameSync(file('transient-name'),file('separateapp'));
 }
 const before=snapshot(project,true);
 const blocked=(pattern)=>{
  const unchanged=snapshot(project,true);
  installer('candidate','Plan',{upgrade:true,failure:pattern});
  assert.deepEqual(snapshot(project,true),unchanged);
 };
 const bindingBytes=read(file(binding));
 put(binding,JSON.stringify({...json(file(binding)),verification_scope:{include:['SeparateApp/state.txt']}}));
 blocked(/VERIFICATION_SCOPE_CONFLICTS_WITH_WORKSPACE_EXCLUSION/);
 put(binding,bindingBytes);
 if(source.version==='8.4.1'){
  assert.ok(json(file(workflow)).todo.baseline.entries.some(([name])=>name==='SeparateApp/state.txt'));
  put(layout,config+' ');
  blocked(/ACTIVE_TODO_WORKSPACE_EXCLUSIONS_REQUIRE_REVIEW/);
  // A directory created after start has no rows to drop. Changing the
  // exclusion list must still require review, even for a layout-only Todo.
  put('NewIndependent/new.txt','unreviewed');
  put(layout,JSON.stringify({...JSON.parse(config),excludeFromChanges:['NewIndependent']}));
  blocked(/ACTIVE_TODO_WORKSPACE_EXCLUSIONS_REQUIRE_REVIEW/);
  fs.unlinkSync(file('NewIndependent/new.txt'));
  fs.rmdirSync(file('NewIndependent'));
  put(layout,config);
  // An item that explicitly owns the excluded tree cannot be silently retired.
  const originalWorkflow=read(file(workflow));
  const active=json(file(workflow));
  active.todo.items[0].scope.push('SeparateApp/state.txt');
  put(workflow,JSON.stringify(active));
  blocked(/TODO_SCOPE_CONFLICTS_WITH_WORKSPACE_EXCLUSION/);
  put(workflow,originalWorkflow);
  // The process stopped before preparing the journal. An edit affecting the
  // next migration must not strand the verified, untouched old installation.
  put(upgrades+'/upgrade.lock',JSON.stringify({run:'fc08b575-3ee6-45e8-90ca-477fa84197bf',pid:2147483647}));
  put(layout,config+' ');
  assert.equal(upgrade('Recover').result,'V8_4_1_PREPARATION_INTERRUPTED_ORIGINAL_VERIFIED');
  assert.equal(read(file(layout)),config+' ');
  blocked(/ACTIVE_TODO_WORKSPACE_EXCLUSIONS_REQUIRE_REVIEW/);
  put(layout,config);
 }
 assert.equal(upgrade('Plan').result,'PLAN_ONLY_NOT_UPGRADED');
 assert.deepEqual(snapshot(project,true),before);
 const trial=upgrade('Install');
 assert.equal(trial.result,'V8_PROJECT_UPGRADE_COMPLETE');
 assert.equal(trial.previousManifestSha256,source.manifest);
 if(distinctNames){
  assert.equal(json(file(workflow)).todo.baseline.entries.some(([name])=>name===distinct),source.version!=='8.4.2-workspace.1');
  assert.deepEqual(run('progress','--full').todo.drift.paths,[distinct]);
 }
 const receipt=file(trial.transaction+'/receipt.json');
 fs.renameSync(receipt,receipt+'.interrupted');
 put(upgrades+'/upgrade.lock',JSON.stringify({run:path.basename(trial.transaction),pid:2147483647}));
 put(layout,config+' ');
 assert.equal(upgrade('Recover').result,source.restore);
 assert.equal(read(file(layout)),config+' ');
 put(layout,config);
 assert.deepEqual(snapshot(project,true),before);
 assert.equal(status().version,source.version);
 assert.equal(upgrade('Install').effective,'READY_LOCAL');
 assert.equal(upgrade('Plan').result,'ALREADY_CURRENT');
 assert.equal(status().version,report.version);
 assert.equal(read(file(layout)),config);
 assert.equal(read(file('SeparateApp/state.txt')),'present before the update');
 assert.equal(read(file('별도 앱/old.txt')),'pre-existing');
 const migrated=json(file(workflow)).todo;
 if(distinctNames){
  assert.deepEqual(run('progress','--full').todo.drift.paths,[distinct]);
  if(source.version!=='8.4.2-workspace.1')put(distinct,'tracked');
  else{
   assert.equal(read(file(distinct)),'tracked');
   fs.unlinkSync(file(distinct));
  }
 }
 assert.ok(!migrated.baseline.entries.some(([name])=>/^(SeparateApp|별도 앱|absentapp)\//i.test(name)));
 if(source.version==='8.4.1'){
  assert.equal(migrated.items[1].status,'DEFERRED');
  assert.deepEqual(migrated.items[1].scope,['SeparateApp']);
 }
 assert.ok(read(file('AGENTS.md')).startsWith('Keep the user instructions.\n'));
 assert.equal(run('progress','--full').currentVerificationResult,'STALE');
 assert.equal(run('resume',goal).runId,task.runId);
 put('SeparateApp/state.txt','unrelated change');
 put('별도 앱/log.txt','created');
 const pass=run(...check);
 assert.equal(pass.result,'PASS');
 fs.unlinkSync(file('별도 앱/log.txt'));
 const valid=run('progress','--full');
 assert.equal(valid.currentVerificationResult,'PASS');
 assert.deepEqual(valid.todo.drift.paths,[]);
 put('SeparateApp-next/state.txt','unexpected');
 const drift=run('progress','--full');
 assert.deepEqual(drift.todo.drift.paths,['SeparateApp-next/state.txt']);
 assert.equal(drift.currentVerificationResult,'STALE');
 fs.unlinkSync(file('SeparateApp-next/state.txt'));
 run('todo','done','T1','--evidence',pass.id);
 run('advance','handoff');
 assert.equal(run('finish','--guide','README.md').result,'COMPLETE_LOCAL_VERIFIED');
});

test('fresh readiness ZIP works offline and rejects a damaged diagnostic module',options,t=>{
 const report=verifiedPackages();
 const {file,put,installer,command,status,launcher}=fixture(t);
 put('AGENTS.md','# Local project rules\n');
 const receipt=installer('candidate','Install');
 assert.equal(receipt.result,'V8_PROJECT_INSTALL_COMPLETE');
 assert.equal(receipt.manifestSha256,report.manifest);
 assert.equal(receipt.globalConnectionRequired,false);
 const current=status();
 assert.equal(current.effective,'READY_LOCAL');
 assert.equal(current.projectBinding,'BOUND_VERIFIED');
 assert.equal(current.version,report.version);
 assert.ok(read(file('AGENTS.md')).startsWith('# Local project rules\n'));
 assert.equal(launcher('badge').stderr,'');
 put(runtime+'/runtime/core/lib/check-diagnostics.mjs',"throw Error('DAMAGED_MODULE_EXECUTED');");
 command(['status'],/RUNTIME_HASH_DRIFT: runtime\/core\/lib\/check-diagnostics\.mjs/);
});

test('readiness ZIP preserves an '+baselineVersion+' project through failure, recovery, upgrade and verification',options,t=>{
 const report=verifiedPackages();
 const {project,file,put,installer,launcher,command,run,status}=fixture(t);
 const upgrade=(action,extra)=>installer('candidate',action,{upgrade:true,...extra});
 const prefix='\uFEFF# 사용자 규칙\r\n단위 테스트를 유지한다.\r\n',suffix='\r\n사용자 설정을 보존한다.\r\n';
 const goal='결제 화면의 안내 문구를 확인해 주세요';
 const source='src/receipt.mjs',check='tests/checkout.test.mjs';
 const label='결제완료';
 put('AGENTS.md',prefix);
 put('.agents/skills/local/SKILL.md','Keep this user-owned rule unchanged.\r\n');
 put('README.md','Run the bundled Node with tests/checkout.test.mjs. It checks the current receipt label before handoff.');
 put('backup/v1/receipt.mjs','export function 결제완료() {}');
 put(source,'//'+' '.repeat(512*1024)+'\n// renderReceipt\nexport function renderReceipt(){return "결제완료되었습니다";}\n');
 put(check,"import assert from 'node:assert/strict';\nimport {renderReceipt} from '../src/receipt.mjs';\nassert.ok(renderReceipt().startsWith('결제'+'완료'));\n");
 const pristine=snapshot(project);
 for(const pkg of ['baseline','candidate']){
  const plan=installer(pkg,'Plan');
  assert.equal(plan.result,'PLAN_ONLY_NOT_INSTALLED');
  assert.equal(plan.productVersion,pkg==='baseline'?report.baseline:report.version);
  assert.deepEqual(snapshot(project),pristine);
 }
 assert.equal(installer('baseline','Install').result,'V8_PROJECT_INSTALL_COMPLETE');
 assert.equal(status().version,report.baseline);
 put('.codex/hooks.json','{"description":"user-owned","hooks":{}}');
 assert.equal(run('distribution','hooks','install').changed,true);
 const hooks=fileHash(file('.codex/hooks.json'));
 fs.appendFileSync(file('AGENTS.md'),suffix);
 const custom='"custom": {"version": "8.3.11", "large": 9007199254740993, "keep": ["한국어"]},';
 put(binding,read(file(binding)).replace('"schema_version": 4,','"schema_version": 4, '+custom));
 assert.ok(read(file(binding)).includes(custom));
 put('.ai/harness-state.json','{"development_state":"IN_PROGRESS","operation_in_progress":false}\r\n');
 const task=run('begin',goal);
 run('advance','plan','--note','Check receipt text and test','--scope','src');
 run('advance','implement');
 assert.equal(run('map','find',label,'--limit','1').hits[0].path,from840?source:'backup/v1/receipt.mjs');
 assert.equal(json(file(index)).schema,from840?4:3);
 const verify=()=>run('verify','--',file(runtime+'/vendor/win-x64/node.exe'),check);
 const first=verify();
 assert.equal(first.result,'PASS');
 assert.equal(run('progress').currentVerificationResult,'PASS');
 const previous=json(file(workflow));
 put('notes.md','Do not move active files automatically.');
 const pendingLayout=snapshot(project);
 // The oversized source leaves potential references unchecked. No move may
 // be inferred from an incomplete scan. Also test a real pending assignment.
 const review=upgrade('Plan');
 assert.equal(review.structure.status,'REVIEW_REQUIRED');
 assert.ok(review.structure.issues.some(issue=>issue.path==='notes.md' && issue.reason==='REVIEW_UNCHECKED_REFERENCES_BEFORE_MOVING'));
 assert.deepEqual(review.structure.moves,[]);
 assert.deepEqual(snapshot(project),pendingLayout);
 const layout='.ai/harness-layout.json';
 assert.equal(fs.existsSync(file(layout)),false);
 put(layout,JSON.stringify({version:1,profile:'generic',assign:{'notes.md':'docs/notes.md'}}));
 const assigned=snapshot(project);
 upgrade('Plan',{failure:/ACTIVE_TODO_LAYOUT_CHANGE_REQUIRES_REVIEW/});
 assert.deepEqual(snapshot(project),assigned);
 fs.unlinkSync(file(layout));
 assert.deepEqual(snapshot(project),pendingLayout);
 fs.unlinkSync(file('notes.md'));
 const original=snapshot(project,true);
 const preview=upgrade('Plan');
 assert.equal(preview.result,'PLAN_ONLY_NOT_UPGRADED');
 assert.equal(preview.previousManifestSha256,report.previousManifest);
 assert.equal(preview.manifestSha256,report.manifest);
 assert.equal(preview.previousVerification,'REVERIFY_AFTER_UPGRADE');
 assert.deepEqual(snapshot(project),original);
 t.diagnostic(baselineVersion+' and candidate installation plans, active Todo and read-only upgrade plan verified');

 // A live operation and modified launcher must fail before activation.
 put(slot+'/workflow.lock',String(process.pid));
 upgrade('Plan',{failure:/ACTIVE_WORKFLOW_COMMAND_BLOCKS_UPGRADE/});
 fs.unlinkSync(file(slot+'/workflow.lock'));
 const launcherBytes=fs.readFileSync(file('JHarness-README.md'));
 fs.appendFileSync(file('JHarness-README.md'),suffix);
 const changed=snapshot(project);
 upgrade('Plan',{failure:/CUSTOM_LAUNCHER_REQUIRES_REVIEW/});
 assert.deepEqual(snapshot(project),changed);
 put('JHarness-README.md',launcherBytes);
 upgrade('Install',{hold:true,failure:new RegExp(restored)});
 assert.deepEqual(snapshot(project,true),original);
 assert.equal(status().version,report.baseline);
 assert.equal(fs.existsSync(file(upgrades+'/upgrade.lock')),false);
 t.diagnostic('Locked workflow and modified launcher blocked. File sharing failure restored the original '+baselineVersion+' bytes.');

 const applied=upgrade('Install');
 assert.equal(applied.result,'V8_PROJECT_UPGRADE_COMPLETE');
 assert.equal(applied.effective,'READY_LOCAL');
 assert.equal(applied.policyEvidence.id,'P16');
 const receipt=file(applied.transaction+'/receipt.json');
 assert.equal(json(receipt).manifestSha256,report.manifest);
 assert.equal(json(file(applied.transaction+'/journal.json')).result,'PREPARED');
 assert.equal(fileHash(file(applied.transaction+'/previous-runtime/manifest.json')),report.previousManifest);
 // Simulate interruption between activation and receipt using the real journal.
 fs.renameSync(receipt,receipt+'.test');
 const lock=upgrades+'/upgrade.lock',runId=path.basename(applied.transaction);
 put(lock,JSON.stringify({run:runId,pid:process.pid}));
 upgrade('Recover',{failure:/UPGRADE_PROCESS_STILL_RUNNING/});
 put(lock,JSON.stringify({run:runId,pid:2147483647}));
 const guide=read(file('AGENTS.md'));
 put('AGENTS.md',guide+suffix);
 upgrade('Recover',{failure:/PROJECT_FILE_CHANGED_PRESERVED/});
 assert.equal(read(file('AGENTS.md')),guide+suffix);
 put('AGENTS.md',guide);
 if(from840){
  const ledger=read(file(events));
  fs.appendFileSync(file(events),JSON.stringify({kind:'manual-review',runId:task.runId})+'\n');
  const edited=snapshot(project,true);
  upgrade('Recover',{failure:/PROJECT_WORK_CHANGED_PRESERVED/});
  assert.deepEqual(snapshot(project,true),edited);
  put(events,ledger);
 }
 const recovered=upgrade('Recover');
 assert.equal(recovered.result,restored);
 assert.equal(recovered.transaction,applied.transaction);
 assert.deepEqual(snapshot(project,true),original);
 assert.equal(status().version,report.baseline);
 assert.equal(run('progress').currentVerificationResult,'PASS');
 t.diagnostic('Interrupted activation refused a live PID and post-upgrade edits, then recovered baseline hashes and evidence');

 const finalUpgrade=upgrade('Install');
 assert.equal(finalUpgrade.result,'V8_PROJECT_UPGRADE_COMPLETE');
 assert.equal(status().version,report.version);
 assert.equal(status().effective,'READY_LOCAL');
 const installed=snapshot(project);
 assert.equal(upgrade('Install').result,'ALREADY_CURRENT');
 assert.deepEqual(snapshot(project),installed);
 const changedFiles=new Set([binding,workflow,'AGENTS.md']);
 assert.deepEqual(snapshot(project,true).filter(([name])=>!changedFiles.has(name)&&!name.startsWith(runtime+'/')),
  original.filter(([name])=>!changedFiles.has(name)&&!name.startsWith(runtime+'/')));
 const updatedGuide=read(file('AGENTS.md'));
 assert.ok(updatedGuide.startsWith(prefix)&&updatedGuide.endsWith(suffix));
 assert.match(updatedGuide,/checkNotice/);
 assert.ok(read(file(binding)).includes(custom));
 const active=json(file(workflow));
 assert.equal(active.runId,task.runId);
 assert.deepEqual(active.todo.items,previous.todo.items);
 assert.deepEqual(active.verification,previous.verification);
 assert.equal(active.goal,goal);
 const progress=run('progress');
 assert.equal(progress.currentVerificationResult,'STALE');
 assert.equal(progress.staleVerificationReason,'RUNTIME_CHANGED_PREVIOUS_PASS_INVALID');
 assert.equal(progress.todo.drift.count,0);
 command(['todo','done','T1','--evidence',first.id],/RUNTIME_CHANGED_PREVIOUS_PASS_INVALID/);
 const saved=fileHash(file(index));
 const badge=launcher('badge');
 assert.equal(badge.stdout.trim(),'[J Harness v'+report.version+']');
 if(from840)assert.ok(JSON.parse(badge.stderr).issues.some(row=>row.code==='VERIFICATION_STALE'));
 else assert.equal(JSON.parse(badge.stderr).code,'CODE_MAP_SOURCE_NOT_INDEXED');
 const resumed=JSON.parse(launcher('resume',goal).stdout);
 assert.equal(resumed.runId,task.runId);
 assert.equal(resumed.todo.active.id,'T1');
 if(from840)assert.equal(resumed.warning,undefined);
 else assert.equal(resumed.warning.path,source);
 assert.equal(resumed.readiness.verification.lastResult,'PASS');
 assert.equal(resumed.readiness.verification.currentResult,'STALE');
 assert.ok(resumed.readiness.issues.some(row=>row.code==='VERIFICATION_STALE'));
 assert.equal(resumed.hookNotice.code,'HOOK_CONFIGURATION_REVIEW');
 assert.equal(fileHash(file('.codex/hooks.json')),hooks);
 assert.equal(fileHash(file(index)),saved);
 const found=JSON.parse(launcher('map','find',label,'--limit','1').stdout);
 assert.equal(found.guidance.code,'CURRENT_SOURCE_RECOVERED');
 assert.equal(found.hits[0].path,source);
 assert.equal(found.hits[0].line,3);
 assert.equal(found.hits[0].test,check);
 assert.equal(found.hits[0].testReason,'RELATIVE_IMPORT');
 assert.equal(json(file(index)).schema,4);
 assert.equal(run('map','find','renderReceipt','--limit','1').hits[0].line,3);
 const current=fileHash(file(index));
 assert.equal(run('map','find',label,'--archives').warning.code,'ARCHIVE_ONLY_MATCHES');
 assert.equal(fileHash(file(index)),current);
 assert.equal(run('resume',goal).warning,undefined);
 t.diagnostic('Original Todo resumed, old PASS refused. First search recovered src/receipt.mjs:3 and its importing test.');

 run('advance','implement');
 for(let i=0;i<999;i++)put('src/extra'+i+'.mjs','export const item=1;');
 const updated=run('map','find',label,'--limit','1');
 assert.ok(updated.checkNotice.scans.some(scan=>scan.kind==='map'&&scan.files>=1000));
 const large=run('resume',goal);
 const search=large.checkNotice.scans.find(scan=>scan.kind==='search');
 assert.equal(search.reused,1000);
 assert.equal(large.warning,undefined);
 assert.equal(large.todo.drift.count,0);
 const passed=verify();
 assert.equal(passed.result,'PASS');
 assert.notEqual(passed.id,first.id);
 assert.equal(passed.runtimeManifestSha256,report.manifest);
 const quick=run('progress');
 assert.equal(quick.progressCheck.mode,'METADATA_ONLY');
 assert.equal(quick.currentVerificationResult,'NOT_RECHECKED');
 assert.equal(run('progress','--full').currentVerificationResult,'PASS');
 assert.equal(run('todo','done','T1','--evidence',passed.id).item.status,'DONE');
 run('advance','handoff');
 const final=run('finish','--guide','README.md');
 assert.equal(final.finished,true);
 assert.equal(final.runId,task.runId);
 assert.ok(final.policyEvidence.executed.some(row=>row.policyId==='P26'));
 assert.ok(fs.statSync(file(events)).size>0);
 t.diagnostic(JSON.stringify({resume:large.checkNotice,verification:passed.result,finished:final.finished}));
});
