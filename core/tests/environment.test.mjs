import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspectEnvironment,planEnvironment,findExecutable,stagePinnedLocalFile,sha256} from '../environment/doctor.mjs';

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-env-'));
 const bin=path.join(root,'bin');fs.mkdirSync(bin);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return {root,bin,tool(id){const p=path.join(bin,id);fs.writeFileSync(p,'DISCOVERY ONLY',{mode:0o755});return p}};
}
function inspect(f,extra={}){
 return inspectEnvironment({client:'codex',profile:'general',platform:'linux',nodeVersion:'22.16.0',
   envPath:f.bin,separator:path.delimiter,...extra});
}
function linkOrSkip(t,target,link,type){
 try{fs.symlinkSync(target,link,type);return true;}
 catch(e){
  if(type==='file'&&process.env.JH_REQUIRE_FILE_SYMLINKS==='1')throw e;
  if(['EPERM','EACCES','ENOTSUP'].includes(e.code)){t.skip('symlink unavailable: '+e.code);return false;}
  throw e;
 }
}
test('one CLI is enough, and read-only inventory cannot change user files',t=>{
 const f=fixture(t);f.tool('codex');const before=fs.readdirSync(f.bin);
 const result=inspect(f);
 assert.equal(result.state,'DISCOVERED_UNVERIFIED');
 assert.deepEqual(result.blocked,[]);
 assert.deepEqual(result.unusedClients,['claude','agy']);
 assert.equal(result.evidence.packageInstalled,false);
 assert.equal(result.evidence.modelSessionVerified,false);
 assert.deepEqual(fs.readdirSync(f.bin),before);
 const plan=planEnvironment(result);
 assert.equal(plan.installation,'GUIDED_MANUAL');
 assert.equal(plan.installGuide,null);
 assert.match(plan.requiredNext,/codex --version/);
 assert.equal(plan.hostChanged,false);
});
test('AGY or Claude works without other CLI installed',t=>{
 const f=fixture(t);f.tool('agy');f.tool('claude');
 for(const client of ['agy','claude']){
   const result=inspect(f,{client});
   assert.equal(result.state,'DISCOVERED_UNVERIFIED',client);
   assert.equal(result.steps.some(step=>step.id==='codex'),false);
 }
 assert.throws(()=>inspect(f,{client:'gemini'}),/UNKNOWN_CLIENT/);
 assert.throws(()=>inspect(f,{profile:'unknown'}),/UNKNOWN_PROFILE/);
});
test('old runtime and missing active CLI cause BLOCKED, never silent installation',t=>{
 const f=fixture(t);f.tool('codex');
 for(const version of ['v18.19.0','20.0.0','0.0.0']){
   const result=inspect(f,{nodeVersion:version});
   assert.equal(result.state,'SETUP_REQUIRED');
   assert.deepEqual(result.blocked,['node']);
   assert.equal(planEnvironment(result).state,'SETUP_REQUIRED');
   assert.match(planEnvironment(result).requiredNext,/Node/);
 }
 const missing=inspect(f,{client:'agy'});
 assert.deepEqual(missing.blocked,['agy']);
 assert.match(planEnvironment(missing).requiredNext,/https:\/\/antigravity\.google\//);
});
test('Roblox dependencies are conditional only',t=>{
 const f=fixture(t);f.tool('codex');
 const a=inspect(f),b=inspect(f,{profile:'roblox'});
 assert.equal(a.steps.some(x=>x.id==='rojo'),false);
 for(const name of ['rojo','stylua','selene']){
   assert.equal(b.steps.find(x=>x.id===name)?.required,false);
 }
 assert.deepEqual(b.blocked,[]);
});
test('unsafe executable names are rejected',()=>{
 assert.throws(()=>findExecutable('../../bin/sh'),/INVALID_TOOL_NAME/);
});
test('discovery follows a linked PATH directory without executing its CLI',t=>{
 const f=fixture(t);f.tool('codex');
 const link=path.join(f.root,'linked-bin');
 if(!linkOrSkip(t,f.bin,link,process.platform==='win32'?'junction':'dir'))return;
 const result=inspect(f,{envPath:link});
 assert.deepEqual(result.blocked,[]);
 assert.equal(result.steps.find(x=>x.id==='codex').observed,'FOUND_NOT_EXECUTED');
 assert.equal(result.steps.find(x=>x.id==='codex').path,path.join(link,'codex'));
 assert.equal(result.evidence.modelSessionVerified,false);
});
test('discovery follows package-manager CLI launchers without executing them',t=>{
 const f=fixture(t);const real=f.tool('codex');
 const link=path.join(f.bin,'agy');
 if(!linkOrSkip(t,real,link,'file'))return;
 const result=inspect(f,{client:'agy'});
 assert.deepEqual(result.blocked,[]);
 assert.equal(result.steps.find(x=>x.id==='agy').path,link);
 assert.equal(result.steps.find(x=>x.id==='agy').observed,'FOUND_NOT_EXECUTED');
});
test('a broken launcher does not hide a valid later PATH entry',t=>{
 const f=fixture(t),first=path.join(f.root,'first');fs.mkdirSync(first);
 if(!linkOrSkip(t,path.join(f.root,'missing'),path.join(first,'codex'),'file'))return;
 const real=f.tool('codex');
 assert.equal(findExecutable('codex',{envPath:[first,f.bin].join(path.delimiter),platform:'linux'}),real);
});
test('a broken Windows extension does not hide a valid fallback in the same directory',t=>{
 const f=fixture(t);
 if(!linkOrSkip(t,path.join(f.root,'missing'),path.join(f.bin,'codex.exe'),'file'))return;
 const real=f.tool('codex.cmd');
 assert.equal(findExecutable('codex',{envPath:f.bin,platform:'win32'}),real);
});
// Standard Windows accounts can normally create directory junctions even
// when the three file-symlink tests above require privileges. Exercise real
// linked paths and broken targets separately, without emulating fs.stat.
test('T58: discovery follows a package launcher through a linked installation directory',t=>{
 const f=fixture(t),packages=path.join(f.root,'packages');
 fs.mkdirSync(packages);
 const bin=path.join(packages,'bin');
 if(!linkOrSkip(t,f.bin,bin,process.platform==='win32'?'junction':'dir'))return;
 f.tool('agy.cmd');
 const result=inspect(f,{client:'agy',platform:'win32',envPath:bin});
 const launcher=result.steps.find(row=>row.id==='agy');
 assert.equal(launcher.path,path.join(bin,'agy.cmd'));
 assert.equal(launcher.observed,'FOUND_NOT_EXECUTED');
 assert.equal(result.evidence.modelSessionVerified,false);
});

for(const sameDir of [false,true]){
 test('T58: a real dangling directory link at a launcher falls through to '+(sameDir?'the next extension':'the next PATH directory'),t=>{
  const f=fixture(t),missing=path.join(f.root,'gone'),first=path.join(f.root,'earlier');
  fs.mkdirSync(missing);fs.mkdirSync(first);
  const bad=path.join(sameDir?f.bin:first,sameDir?'codex.exe':'codex');
  if(!linkOrSkip(t,missing,bad,process.platform==='win32'?'junction':'dir'))return;
  fs.rmdirSync(missing);
  assert.equal(fs.lstatSync(bad).isSymbolicLink(),true);
  assert.throws(()=>fs.statSync(bad),{code:'ENOENT'});
  const expected=f.tool(sameDir?'codex.cmd':'codex');
  const options={envPath:sameDir?f.bin:[first,f.bin].join(path.delimiter),platform:sameDir?'win32':'linux'};
  assert.equal(findExecutable('codex',options),expected);
  fs.unlinkSync(expected);
  assert.equal(findExecutable('codex',options),null);
 });
}

test('T64: an installation can disappear and return without caching a stale launcher across clients',t=>{
 const first=fixture(t),later=fixture(t);
 const linked=path.join(first.root,'linked installation'),moved=path.join(first.root,'offline');
 if(!linkOrSkip(t,first.bin,linked,process.platform==='win32'?'junction':'dir'))return;
 const clients=['codex','claude','agy'];
 for(const id of clients){
  first.tool(id+'.cmd');
  later.tool(id+'.exe');
 }
 const lookup=(root,ext)=>{
  for(const client of clients){
   const result=inspect(first,{client,platform:'win32',envPath:[linked,later.bin].join(path.delimiter)});
   const step=result.steps.find(s=>s.id===client);
   assert.equal(step.path,path.join(root,client+ext));
   assert.equal(step.observed,'FOUND_NOT_EXECUTED');
   assert.equal(result.evidence.modelSessionVerified,false);
   assert.equal(result.evidence.packageInstalled,false);
  }
 };
 lookup(linked,'.cmd');
 fs.renameSync(first.bin,moved);
 assert.ok(fs.lstatSync(linked).isSymbolicLink());
 assert.throws(()=>fs.statSync(linked),{code:'ENOENT'});
 lookup(later.bin,'.exe');
 fs.renameSync(moved,first.bin);
 lookup(linked,'.cmd');
 for(const client of clients)first.tool(client+'.exe');
 lookup(linked,'.exe');
});

// A file hard link is possible on many Windows machines that do not grant
// symlink creation. Keep the dangling symlink cases above independent.
test('a hard-linked launcher and its removal respect Windows extension and PATH order',t=>{
 const f=fixture(t),other=fixture(t);
 const source=f.tool('package-runner'),alias=path.join(f.bin,'codex.exe');
 const fallback=f.tool('codex.cmd'),later=other.tool('codex.exe');
 try{fs.linkSync(source,alias);}
 catch(error){
  if(!['EPERM','EACCES','ENOTSUP','ENOSYS'].includes(error.code))throw error;
  t.skip('hard link unavailable: '+error.code);
  return;
 }
 const discover=()=>inspect(f,{platform:'win32',envPath:[f.bin,other.bin].join(path.delimiter)})
  .steps.find(x=>x.id==='codex');
 assert.equal(discover().path,alias);
 assert.equal(discover().observed,'FOUND_NOT_EXECUTED');
 fs.unlinkSync(alias);
 assert.equal(discover().path,fallback);
 fs.unlinkSync(fallback);
 assert.equal(discover().path,later);
 assert.equal(fs.readFileSync(source,'utf8'),'DISCOVERY ONLY');
});
test('a linked bin directory exposes a launcher without running it',t=>{
 const f=fixture(t),alias=path.join(f.root,'package-bin');
 f.tool('agy.cmd');
 if(!linkOrSkip(t,f.bin,alias,process.platform==='win32'?'junction':'dir'))return;
 const info=inspect(f,{envPath:alias,platform:'win32',client:'agy'});
 const found=info.steps.find(x=>x.id==='agy');
 assert.equal(found.path,path.join(alias,'agy.cmd'));
 assert.equal(found.observed,'FOUND_NOT_EXECUTED');
});
test('a missing linked PATH directory does not hide a later Windows launcher',t=>{
 const f=fixture(t),alias=path.join(f.root,'removed-bin'),target=path.join(f.root,'empty');
 fs.mkdirSync(target);
 if(!linkOrSkip(t,target,alias,process.platform==='win32'?'junction':'dir'))return;
 fs.rmdirSync(target);
 const real=f.tool('codex.exe');
 assert.equal(findExecutable('codex',{envPath:[alias,f.bin].join(path.delimiter),platform:'win32'}),real);
});
test('an unavailable directory link in the first Windows extension slot allows the next extension',t=>{
 const f=fixture(t),target=path.join(f.root,'empty');
 fs.mkdirSync(target);
 if(!linkOrSkip(t,target,path.join(f.bin,'codex.exe'),process.platform==='win32'?'junction':'dir'))return;
 fs.rmdirSync(target);
 const real=f.tool('codex.cmd');
 assert.equal(findExecutable('codex',{envPath:f.bin,platform:'win32'}),real);
});
test('unavailable Windows executable and directory entries do not mask a working launcher',t=>{
 const f=fixture(t);
 const first=path.join(f.root,'earlier directory');
 fs.mkdirSync(path.join(first,'codex.exe'),{recursive:true});
 fs.mkdirSync(path.join(f.bin,'codex.exe'));
 const fallback=f.tool('codex.cmd');
 const envPath=[first,f.bin].join(path.delimiter);
 assert.equal(findExecutable('codex',{envPath,platform:'win32'}),fallback);
});
test('pinned staging still refuses linked source and managed-root paths',t=>{
 const f=fixture(t),source=f.tool('source.bin'),linkedRoot=path.join(f.root,'linked-bin');
 if(!linkOrSkip(t,f.bin,linkedRoot,process.platform==='win32'?'junction':'dir'))return;
 const base={source,expectedSha256:sha256(fs.readFileSync(source)),component:'node',fileName:'node.exe',managedRoot:path.join(f.root,'managed'),approved:true};
 assert.throws(()=>stagePinnedLocalFile({...base,source:path.join(linkedRoot,'source.bin')}),/SYMLINK_PATH_REFUSED/);
 assert.throws(()=>stagePinnedLocalFile({...base,managedRoot:path.join(linkedRoot,'managed')}),/SYMLINK_PATH_REFUSED/);
 assert.equal(fs.existsSync(base.managedRoot),false);
 assert.equal(fs.existsSync(path.join(f.bin,'managed')),false);
});
test('offline pinned file preparation is opt-in, verifies SHA, and never overwrites',t=>{
 const f=fixture(t),source=path.join(f.root,'source.bin'),managedRoot=path.join(f.root,'managed');
 fs.writeFileSync(source,'OWNER-PINNED-BINARY');
 const digest=sha256(fs.readFileSync(source));
 const base={source,expectedSha256:digest,component:'node',fileName:'node.exe',managedRoot};
 assert.throws(()=>stagePinnedLocalFile(base),/EXPLICIT_APPROVAL_REQUIRED/);
 assert.throws(()=>stagePinnedLocalFile({...base,approved:true,expectedSha256:'f'.repeat(64)}),/SOURCE_SHA256_MISMATCH/);
 assert.equal(fs.existsSync(managedRoot),false);
 const result=stagePinnedLocalFile({...base,approved:true});
 assert.equal(result.status,'VERIFIED_STAGED_NOT_INSTALLED');
 assert.equal(sha256(fs.readFileSync(result.path)),digest);
 assert.equal(result.executed,false);
 assert.throws(()=>stagePinnedLocalFile({...base,approved:true}),/EXISTING_COMPONENT_PRESERVED/);
 assert.throws(()=>stagePinnedLocalFile({...base,approved:true,component:'../escape'}),/INVALID_COMPONENT/);
});
test('command line implements only inspect and plan, never install/apply',t=>{
 const f=fixture(t),file=fileURLToPath(new URL('../environment/doctor.mjs',import.meta.url));
 const before=fs.readdirSync(f.root);
 const ok=spawnSync(process.execPath,[file,'plan','--client','agy','--profile','general'],
   {cwd:f.root,encoding:'utf8',timeout:15000});
 assert.equal(ok.status,0,ok.stderr);
 assert.equal(JSON.parse(ok.stdout).hostChanged,false);
 const denied=spawnSync(process.execPath,[file,'apply'],{cwd:f.root,encoding:'utf8',timeout:15000});
 assert.equal(denied.status,2);
 assert.deepEqual(fs.readdirSync(f.root),before);
});

test('candidate jh environment command is read-only and does not require installed Core',t=>{
 const f=fixture(t),cli=fileURLToPath(new URL('../cli.mjs',import.meta.url));
 const before=fs.readdirSync(f.root);
 const test=spawnSync(process.execPath,[cli,'environment','plan','--client','agy','--profile','roblox'],{cwd:f.root,encoding:'utf8',timeout:15000});
 assert.equal(test.status,0,test.stderr);
 const result=JSON.parse(test.stdout);
 assert.equal(result.kind,'J_HARNESS_BOOTSTRAP_PLAN');
 assert.equal(result.selectedClient,'agy');
 assert.equal(result.hostChanged,false);
 assert.deepEqual(fs.readdirSync(f.root),before);
 const denied=spawnSync(process.execPath,[cli,'environment','install'],{cwd:f.root,encoding:'utf8',timeout:15000});
 assert.equal(denied.status,1);
});
