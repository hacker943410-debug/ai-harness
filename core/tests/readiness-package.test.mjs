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
import {contained, noLinks, validateRuntime} from '../portable/lib/portable-context.mjs';

const packages=process.env.JH_READINESS_PACKAGES;
const prior=process.env.JH_READINESS_PREVIOUS;
const core=fileURLToPath(new URL('../',import.meta.url));
const release=process.env.JH_READINESS_RELEASE==='1';
const candidateVersion=release?'8.4.0':'8.4.0-readiness.5';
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
 return {project,file,put,installer,launcher,command,run,status};
}

// Never use a hash supplied by the same package as its own trust anchor.
function verifyLaunchers(dir,version){
 const readme='f87fdab967537014ab5a33bf39749ec76ae571c2a479c9612eea504daa0ff11a';
 const expected={
  'Install-JHarness.cmd':'f80df1bdb5148ae0e16f595105efe6a22304c03d3556e2a12a998a1eff3f28d1',
  'JHarness.cmd':'ff81d970a1affc962829ea1710e02f9efec1893170262ab3e0d29bd9383087b4',
  'JHarness.ps1':'2e1444a2975d407c7f47e37faa487415cbd085955003be4248385de1c7709f17',
  'JHarness-README.md':readme,'README.md':readme,
  'Install-JHarnessLocal.ps1':version==='8.3.11'?'0a59121aba93776fc3ed01d6daa7c60dc1e7647bdc0c98a9fd78e40e0248c58c':
   hash(read(contained(core,'portable/install-project.ps1')).replace(/^\uFEFF/,'').replaceAll("'JH_PRODUCT_VERSION'","'"+version+"'")),
 };
 assert.deepEqual(fs.readdirSync(dir).sort(),['.agents',...Object.keys(expected)].sort());
 for(const [file,digest] of Object.entries(expected))assert.equal(fileHash(contained(dir,file)),digest,file);
}

function verifyCandidate(base,target){
 const expected=new Map(base.files.map(row=>[row.path,row.sha256]));
 for(const name of ['check-diagnostics','project-readiness'])expected.set('runtime/core/lib/'+name+'.mjs',null);
 for(const name of expected.keys()){
  if(name==='runtime/core/package.json'){
   expected.set(name,hash(JSON.stringify({...json(contained(core,'package.json')),version:candidateVersion},null,2)+'\n'));
  }else if(name==='PORTABLE.md'){
   const guide=read(contained(core,'portable/PORTABLE.md')).replaceAll('J Harness 8.4.0','J Harness '+candidateVersion)
    .replaceAll('J Harness v8.4.0','J Harness v'+candidateVersion).replaceAll('8.4.0 패키지',candidateVersion+' 패키지');
   expected.set(name,hash(release?guide:guide.replace('\n','\n\n**격리 시험용 후보입니다. 정식 배포판과 실제 프로젝트에 적용하지 마세요.**\n')));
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
 assert.equal(report.baseline,'8.3.11');
 assert.equal(report.version,candidateVersion);
 assert.equal(report.filename,'J_Harness_v'+candidateVersion+'_Windows_x64.zip');
 assert.equal(fileHash(contained(packages,'source/scripts/Install-JHarnessFromGitHub.ps1')),report.bootstrapSha256);
 assert.equal(fileHash(contained(packages,'build/'+report.filename)),report.sha256);
 let base;
 for(const name of ['baseline','candidate']){
  const dir=contained(packages,name);
  verifyLaunchers(dir,name==='baseline'?report.baseline:report.version);
  const manifest=validateRuntime(contained(dir,runtime),dir);
  assert.equal(manifest.manifestSha256,name==='baseline'?'b93f96aa87f38dc2d7c64551214f618b344fecf33345e3ba832e2a470be3a217':report.manifest);
  if(name==='baseline')base=manifest;
  else verifyCandidate(base,manifest);
 }
 assert.deepEqual(snapshot(contained(packages,'candidate')),snapshot(contained(packages,'build/package')));
 return report;
}

const options={skip:process.platform!=='win32'||!packages,timeout:360000};

test('package rehearsal verifies every launcher before use',options,t=>{
 const {project,put,file}=fixture(t);
 const base=contained(packages,'baseline');
 fs.mkdirSync(file('.agents'));
 for(const name of fs.readdirSync(base).filter(name=>name!=='.agents'))put(name,fs.readFileSync(contained(base,name)));
 verifyLaunchers(project,'8.3.11');
 fs.appendFileSync(file('Install-JHarnessLocal.ps1'),'\n# fixture');
 assert.throws(()=>verifyLaunchers(project,'8.3.11'),/Install-JHarnessLocal/);
});

test('pinned local developer build recovers and upgrades, unknown local changes are preserved',
 {...options,skip:options.skip||!prior},t=>{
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
 if(release){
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

test('readiness ZIP preserves an 8.3.11 project through failure, recovery, upgrade and verification',options,t=>{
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
 assert.equal(run('map','find',label,'--limit','1').hits[0].path,'backup/v1/receipt.mjs');
 assert.equal(json(file(index)).schema,3);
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
 t.diagnostic('8.3.11 and candidate installation plans, active Todo and read-only upgrade plan verified');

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
 upgrade('Install',{hold:true,failure:/V8_3_11_RESTORED_VERIFIED/});
 assert.deepEqual(snapshot(project,true),original);
 assert.equal(status().version,report.baseline);
 assert.equal(fs.existsSync(file(upgrades+'/upgrade.lock')),false);
 t.diagnostic('Locked workflow and modified launcher blocked. File sharing failure restored the original 8.3.11 bytes.');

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
 const recovered=upgrade('Recover');
 assert.equal(recovered.result,'V8_3_11_RESTORED_VERIFIED');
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
 assert.equal(JSON.parse(badge.stderr).code,'CODE_MAP_SOURCE_NOT_INDEXED');
 const resumed=JSON.parse(launcher('resume',goal).stdout);
 assert.equal(resumed.runId,task.runId);
 assert.equal(resumed.todo.active.id,'T1');
 assert.equal(resumed.warning.path,source);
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
