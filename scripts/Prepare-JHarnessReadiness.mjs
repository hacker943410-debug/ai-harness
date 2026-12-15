// Isolated Windows rehearsal. Never publish, install into a caller's project,
// change the source version, or treat a local rebuild as a published baseline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {copyTree, fileHash} from '../core/lib/io.mjs';
import {contained, noLinks, validateRuntime} from '../core/portable/lib/portable-context.mjs';

const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// A development rehearsal compares an unpublished working tree at its
// existing version. Never route this mode through the release identity gate.
const localCheck = process.argv[4] === '--workspace-check';
const patch = process.argv[4] === '--workflow-release';
const release = patch || process.argv[4] === '--release-rehearsal';
const workflow = localCheck || patch || process.argv[4] === '--workflow-rehearsal';
const version = patch || localCheck ? '8.4.7' : workflow ? '8.4.7-rc.1' : release ? '8.4.0' : '8.4.0-readiness.5';
// Each installer copy must originate from the approved release pins.
const published='8.4.7';
const publishedPin='e2f8abed6ab16190b23fb05c3159a2892460cb5f36e37796c2b70341f277c425';
const previousPin='97aad1531ac840928c809a7f9a0d4ba4e7b4bd3b0df3cc2bc35420863e2a558b';
const baseline = workflow ? '8.4.0' : '8.3.11';
const pin = workflow ? previousPin : 'd8f9d04d2948d605946706f87d6a0eec288363668e59a845d517d9a484295f3d';
const baselineManifest = workflow ? '64b9c5cfdbffe43581b4e6e2eb8d5a9266ae3bf653d20f84d0a9680fe5fd858f'
  : 'b93f96aa87f38dc2d7c64551214f618b344fecf33345e3ba832e2a470be3a217';
function installerFor(version,filename,sha256) {
  let source=fs.readFileSync(contained(repo,'scripts/Install-JHarnessFromGitHub.ps1'),'utf8');
  for (const [key,oldValue,value] of [
    ['productVersion',published,version],['coreVersion',published,version],['releaseTag','v'+published,'v'+version],
    ['assetName','J_Harness_v'+published+'_Windows_x64.zip',filename],['expectedZipSha',publishedPin,sha256],
  ]) {
    const previous="$"+key+"='"+oldValue+"'";
    assert.equal(source.split(previous).length,2,'Unexpected public installer pin: '+key);
    source=source.replace(previous,()=>"$"+key+"='"+value+"'");
  }
  return source;
}
const [input,output] = process.argv.slice(2);
if (process.platform !== 'win32' || !input || !output || process.argv.length !== (release || workflow ? 5 : 4)) {
  throw Error('Usage: node scripts/Prepare-JHarnessReadiness.mjs <official-zip> <new-directory> [--release-rehearsal | --workflow-rehearsal | --workflow-release | --workspace-check (8.4.0 ZIP)]');
}
const zip = path.resolve(input), out = path.resolve(output);
noLinks(zip);
noLinks(out);
assert.equal(fileHash(zip),pin,'Official '+baseline+' ZIP required');
assert.equal(fs.readFileSync(path.join(repo,'J_HARNESS_VERSION'),'utf8').trim(),published);
assert.equal(fs.existsSync(out),false,'Use a new candidate directory');
fs.mkdirSync(out);
const powershell = path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
const ps = (...args) => {
  const r=spawnSync(powershell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',...args],
    {cwd:out,encoding:'utf8',windowsHide:true,timeout:180000});
  assert.ifError(r.error);
  assert.equal(r.status,0,r.stdout+r.stderr);
};
const prior=contained(out,'baseline');
const previousInstaller=contained(out,'baseline-installer.ps1');
fs.writeFileSync(previousInstaller,installerFor(baseline,'J_Harness_v'+baseline+'_Windows_x64.zip',pin),{flag:'wx'});
ps('-File',previousInstaller,'-Action','Package',
  '-PackagePath',zip,'-Destination',prior);
const runtime='.agents/j-harness';
const base=validateRuntime(contained(prior,runtime),prior);
assert.equal(base.version,baseline);
assert.equal(base.manifestSha256,baselineManifest);

// Copy only inputs of the standard builder into a disposable versioned source tree.
const stage=contained(out,'source');
for (const relative of ['LICENSE','scripts/Build-JHarnessPortable.ps1','core/cli.mjs',
  'core/environment/doctor.mjs','core/knowledge','core/skills','core/lib','core/portable',
  'core/package.json','harness/runtime','policies','workflows/CAPABILITY_ACQUISITION.md','skills/dashboard-builder']) {
  const src=contained(repo,relative), dst=contained(stage,relative);
  fs.mkdirSync(path.dirname(dst),{recursive:true});
  if (fs.statSync(src).isDirectory()) copyTree(src,dst);
  else fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
}
fs.writeFileSync(contained(stage,'J_HARNESS_VERSION'),version+'\n',{flag:'wx'});
const pkg=contained(stage,'core/package.json');
const metadata=JSON.parse(fs.readFileSync(pkg,'utf8'));
assert.equal(metadata.version,published);
fs.writeFileSync(pkg,JSON.stringify({...metadata,version},null,2)+'\n');
const guide=contained(stage,'core/portable/PORTABLE.md');
const instructions=fs.readFileSync(guide,'utf8')
  .replaceAll('J Harness '+published,'J Harness '+version)
  .replaceAll('J Harness v'+published,'J Harness v'+version)
  .replaceAll(published+' 패키지',version+' 패키지');
fs.writeFileSync(guide,release || localCheck ? instructions :
  instructions.replace('\n','\n\n**격리 시험용 후보입니다. 정식 배포판과 실제 프로젝트에 적용하지 마세요.**\n'));
const vendor=contained(prior,runtime+'/vendor/win-x64');
const build=contained(out,'build');
ps('-File',contained(stage,'scripts/Build-JHarnessPortable.ps1'),'-Destination',build,
  '-NodeBinary',contained(vendor,'node.exe'),'-NodeLicense',contained(vendor,'LICENSE'));

const filename='J_Harness_v'+version+'_Windows_x64.zip';
const candidate=contained(build,filename);
const sha256=fileHash(candidate);
assert.equal(fs.readFileSync(contained(build,'SHA256SUMS.txt'),'utf8').trim(),sha256+'  '+filename);
// Exercise the public installer's real integrity and extraction checks on the
// local ZIP. Pin only this disposable copy. Never edit the published bootstrap.
const bootstrap=contained(stage,'scripts/Install-JHarnessFromGitHub.ps1');
if (release) assert.equal(sha256,patch ? publishedPin : previousPin,'Rebuilt ZIP differs from the published pin');
const source=installerFor(version,filename,sha256);
fs.writeFileSync(bootstrap,source,{flag:'wx'});
const unpacked=contained(out,'candidate');
ps('-File',bootstrap,'-Action','Package','-PackagePath',candidate,'-Destination',unpacked);
const target=validateRuntime(contained(unpacked,runtime),unpacked);
assert.equal(target.version,version);
assert.equal(target.distributionVersion,version);
for (const name of ['JHarness.ps1','JHarness.cmd','Install-JHarness.cmd','Install-JHarnessLocal.ps1','README.md','JHarness-README.md']) {
  assert.equal(fileHash(contained(unpacked,name)),fileHash(contained(build,'package/'+name)));
}
const old=new Map(base.files.map(row=>[row.path,row.sha256]));
const changed=target.files.filter(row=>old.get(row.path)!==row.sha256).map(row=>row.path).sort();
const removed=[...old.keys()].filter(file=>!target.files.some(row=>row.path===file));
assert.deepEqual(removed,[]);
const workflowFiles=[
  'PORTABLE.md','PORTABLE-REFERENCE.md','runtime/core/package.json','runtime/core/cli.mjs','runtime/core/skills/jh-guided-development/SKILL.md',
  ...['events','harness-engine','lean-progress-reads','project-readiness','required-checks','routing-target','todo','workflow','workflow-summary'].map(name=>'runtime/core/lib/'+name+'.mjs'),
];
const priorFiles=[
  'lib/code-map.mjs','lib/portable-context.mjs','lib/project-bridge.mjs','lib/structure.mjs','portable.mjs','lib/related-terms.mjs','setup.mjs',
  ...['check-contract','lesson-evidence','project-quality','resume-reader','task-files','todo-history','verification-process','workflow-lock','check-diagnostics','codex-distribution-inspect','distribution','distribution-host','io','project-fingerprint'].map(name=>'runtime/core/lib/'+name+'.mjs'),
];
const workspaceFiles=['lib/portable-context.mjs','lib/project-bridge.mjs','lib/structure.mjs','portable.mjs','runtime/core/lib/project-fingerprint.mjs'];
workspaceFiles.push('lib/code-map.mjs','lib/related-terms.mjs','setup.mjs',
 ...['check-contract','io','lesson-evidence','project-quality','resume-reader','task-files','todo-history','verification-process','workflow-lock'].map(name=>'runtime/core/lib/'+name+'.mjs'));
assert.deepEqual(changed,['upgrade.mjs',...workflowFiles,...(workflow?workspaceFiles:priorFiles)].sort(),
  'Review unexpected runtime changes before updating the candidate');
const report={purpose:'LOCAL_REHEARSAL_ONLY',bootstrapSha256:fileHash(bootstrap),baseline,baselineSha256:pin,previousManifest:base.manifestSha256,
  ...(localCheck?{workspaceCheck:true,publishedIdentity:false}:{}),
  version,filename,sha256,manifest:target.manifestSha256,files:target.files.length,changed,removed};
fs.writeFileSync(contained(out,'candidate.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report,null,2));
