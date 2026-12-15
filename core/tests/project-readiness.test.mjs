import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {validateRuntime} from '../portable/lib/portable-context.mjs';
import {codeMapWarning,findCode} from '../portable/lib/code-map.mjs';
import {hash,fileHash} from '../lib/io.mjs';

const config='.ai/harness-readiness.json';
const cache='.jh-artifacts/j-harness-core/code-map/index.json';
const source='앱/화면/view.mjs', related='앱/검사/view.test.mjs';
const rules={version:1,sources:[{path:'앱/화면',tests:'앱/검사'}],archives:['기록 보관']};
function fixture(t,install=false){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-readiness-case-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const put=(name,text)=>{
  const file=path.join(root,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof text==='object'&&!Buffer.isBuffer(text)?JSON.stringify(text):text);
  return file;
 };
 const runtime=path.join(root,'.agents/j-harness');
 if(install){
  materializeRuntime(runtime);
  const r=spawnSync(process.execPath,[path.join(runtime,'setup.mjs'),'--project',root],{windowsHide:true,encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
 }
 const execute=(args,expected=0,env=process.env)=>{
  const start=performance.now();
  const run=spawnSync(process.execPath,[path.join(runtime,'portable.mjs'),'--project',root,...args],
   {cwd:root,env,timeout:30000,encoding:'utf8',windowsHide:true});
  assert.equal(run.status,expected,run.stderr+run.stdout);
  const result=args[0]==='badge'?run.stdout.trim():JSON.parse(run.stdout||run.stderr);
  return {result,stderr:run.stderr,ms:Math.round(performance.now()-start)};
 };
 const run=(...args)=>execute(args).result;
 return {root,put,run,execute};
}

test('custom sources: same display text in current, temporary and history folders',t=>{
 const {root,put}=fixture(t);
 put(config,rules);
 const archive='기록 보관/01/view.mjs';
 for(let i=1;i<=6;i++)put('기록 보관/0'+i+'/view.mjs','export function showSeat(){return "좌석배치";}');
 put('scratch/view.mjs','// 좌석배치');
 put('다른앱/tests/view.test.mjs','// old test');
 put(related,"import '../화면/view.mjs';");
 findCode(root,'showSeat');
 const text='//'+' '.repeat(530000)+'\n// showSeat\nexport function showSeat(){return "좌석배치도보기";}';
 const file=put(source,text);
 const stale=codeMapWarning(root);
 const observations=[];
 for(let pass=0;pass<2;pass++){
  const start=performance.now();
  const result=findCode(root,'좌석배치',1);
  observations.push({first:result.hits[0]?.path,line:result.hits[0]?.line,test:result.hits[0]?.test,
    code:result.guidance?.code,ms:Math.round(performance.now()-start),rebuilt:result.rebuilt});
 }
 t.diagnostic(JSON.stringify({bytes:fs.statSync(file).size,warning:stale?.code??null,observations}));
 assert.equal(stale?.path,source);
 for(const row of observations){
  assert.equal(row.first,source);
  assert.equal(row.line,3);
  assert.equal(row.test,related);
  assert.equal(row.code,'CURRENT_SOURCE_RECOVERED');
 }
 assert.equal(codeMapWarning(root),undefined);
 const declaration=findCode(root,'showSeat',1);
 assert.equal(declaration.hits[0].path,source);
 assert.equal(declaration.hits[0].line,3);
 assert.equal(declaration.hits[0].large,true);
 const before=fileHash(path.join(root,cache));
 const history=findCode(root,'showSeat',1,{archivesOnly:true});
 assert.equal(history.hits[0].path,archive);
 assert.equal(fileHash(path.join(root,cache)),before);
 put(source,text.replace('보기','등록'));
 assert.equal(codeMapWarning(root).code,'CODE_MAP_SOURCE_CHANGED');
 findCode(root,'좌석배치');
 fs.unlinkSync(file);
 assert.equal(codeMapWarning(root).code,'CODE_MAP_SOURCE_REMOVED');
 assert.equal(findCode(root,'showSeat').warning.code,'ARCHIVE_ONLY_MATCHES');
});

for(const defect of ['null','wrong declaration'])test('damaged search rows are rebuilt before reuse: '+defect,t=>{
 const {root,put}=fixture(t);
 const file=put('src/panel.mjs','// openPanel\nexport function openPanel() {}\n');
 const before=fileHash(file);
 assert.equal(findCode(root,'openPanel').hits[0].line,2);
 const index=JSON.parse(fs.readFileSync(path.join(root,cache),'utf8'));
 index.rows['src/panel.mjs'].symbols=defect==='null'?[null]:[{name:'openPanel',line:90}];
 // Reject an invalid structure even when the row checksum matches.
 if(defect==='null')index.summary.rowsSha256=hash(JSON.stringify(index.rows));
 put(cache,index);
 const restored=findCode(root,'openPanel');
 assert.equal(restored.hits[0].line,2);
 assert.equal(restored.repair.code,'INDEX_REBUILT');
 assert.equal(findCode(root,'openPanel').rebuilt,0);
 assert.equal(fileHash(file),before);
});

test('environment, approved files, branch and failed checks are visible on resume',t=>{
 const {put,run,execute,root}=fixture(t,true);
 put('package.json',{engines:{node:'>=999.0.0'},scripts:{preinstall:'do-not-run'}});
 put('src/deployed.txt','published');
 put('src/view.js','const value=2;');
 put('.git/HEAD','ref: refs/heads/feature\n');
 put('.git/refs/heads/feature','2'.repeat(40)+'\n');
 const cfg=put(config,{version:1,expectedBranch:'stable',approvedCommit:'1'.repeat(40),
  approvedFiles:[{path:'src/deployed.txt',sha256:hash('approved!')}]});
 const saved=fileHash(cfg);
 const goal='확인할 항목을 이어서 진행';
 const entry=run('begin',goal);
 run('advance','plan','--note','Check current implementation','--scope','src');
 run('advance','implement');
 const failed=execute(['verify','--',process.execPath,'-e','process.exit(5)'],1).result;
 const result=run('resume',goal);
 const codes=result.readiness?.issues.map(issue=>issue.code)??[];
 t.diagnostic(JSON.stringify({codes,ready:result.readiness?.runtime,verify:failed.result}));
 assert.equal(entry.readiness?.runtime,'BOUND_VERIFIED');
 const tool=result.readiness.environment.tools.find(item=>item.id==='node');
 const expected=tool.execution==='RUNNING'?'TOOL_VERSION_MISMATCH':tool.discovery==='FOUND'?'TOOL_UNVERIFIED':'TOOL_MISSING';
 t.diagnostic(JSON.stringify({tool}));
 assert.equal(result.readiness.environment.harnessNode,process.versions.node);
 for(const code of [expected,'BRANCH_DIFFERENT','COMMIT_DIFFERENT','APPROVED_FILE_CHANGED','PROJECT_CHECK_FAILED'])assert.ok(codes.includes(code),code);
 assert.equal(result.readiness.verification.endedUtc,failed.endedUtc);
 assert.equal(result.readiness.verification.exitCode,5);
 assert.equal(result.readiness.git.branch,'feature');
 assert.equal(fileHash(cfg),saved);
 assert.equal(fs.readFileSync(path.join(root,'src/deployed.txt'),'utf8'),'published');
 assert.equal(run('map','find','value').hits[0].path,'src/view.js');
});

test('a broken search cache is recovered automatically without changing source files',t=>{
 const {root,put}=fixture(t);
 const file=put('src/panel.js','function enablePanel() {}');
 const original=fileHash(file);
 const index=put(cache,'{"schema":4,"rows":');
 assert.equal(codeMapWarning(root).code,'CODE_MAP_INDEX_UNCHECKED');
 const fixed=findCode(root,'enablePanel');
 t.diagnostic(JSON.stringify({hit:fixed.hits[0].path,repair:fixed.repair?.code??null}));
 assert.equal(fixed.repair?.code,'INDEX_REBUILT');
 assert.equal(fileHash(file),original);
 assert.equal(JSON.parse(fs.readFileSync(index,'utf8')).schema,4);
 assert.equal(codeMapWarning(root),undefined);
 assert.equal(findCode(root,'enablePanel').repair,undefined);
});

test('project tool shims are never run and invalid search settings do not widen the boundary',t=>{
 const {root,put,execute,run}=fixture(t,true);
 const bin=path.join(root,'bin');
 const fake=put(process.platform==='win32'?'bin/node.cmd':'bin/node',
  process.platform==='win32'?'@echo unexpected>executed.txt':'#!/bin/sh\ntouch executed.txt\n');
 fs.chmodSync(fake,0o755);
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toUpperCase()!=='PATH'));
 env.PATH=bin;
 put(config,{version:1,tools:['node','pandoc']});
 const first=execute(['resume','도구 검사'],0,env).result.readiness;
 const badge=execute(['badge'],0,env);
 assert.deepEqual(first.issues.map(item=>item.code),['TOOL_UNVERIFIED','TOOL_MISSING']);
 assert.deepEqual(JSON.parse(badge.stderr).issues.map(item=>item.key),first.issues.map(item=>item.key));
 assert.equal(first.environment.tools[0].execution,'NOT_RUN');
 assert.equal(first.environment.tools[0].reason,'INSTALL_PATH_NOT_APPROVED_FOR_PROBE');
 assert.equal(first.environment.tools[1].reason,'PATH_NOT_FOUND');
 assert.equal(first.automation.currentRequest,'TURN_KEY_REQUIRED');
 assert.equal(fs.existsSync(path.join(root,'executed.txt')),false);
 assert.equal(fs.existsSync(path.join(bin,'executed.txt')),false);
 put('nested/.git/HEAD','ref: refs/heads/other');
 for(const name of ['../src','.ai','nested/src','node_modules/example','secrets.json','data','src/.env']){
  put(config,{version:1,sources:[{path:name}]});
  assert.throws(()=>findCode(root,'fixture'),/READINESS_SETTINGS_INVALID/);
 }
 const bad=put(config,{version:1,tools:['run-my-script']});
 const before=fileHash(bad);
 assert.equal(run('resume','등록되지 않은 설정').readiness.issues[0].code,'READINESS_CONFIG_INVALID');
 assert.equal(fileHash(bad),before);
});

test('matching local packed ref and approved files stay quiet, missing approvals stay unverified',t=>{
 const {put,run}=fixture(t,true);
 const version='3'.repeat(40);
 put('.git/HEAD','ref: refs/heads/develop');
 put('.git/packed-refs',version+' refs/heads/develop\n');
 const original=put('src/program.js','export function draw(){}');
 put(config,{version:1,expectedBranch:'develop',approvedCommit:version,
  approvedFiles:[{path:'src/program.js',sha256:fileHash(original)}]});
 const read=()=>run('doctor').readiness;
 assert.deepEqual(read().issues,[]);
 fs.unlinkSync(original);
 put('.git/HEAD','ref: refs/heads/../../outside');
 assert.deepEqual(read().issues.map(item=>item.code),['BRANCH_UNCHECKED','COMMIT_UNCHECKED','APPROVED_FILE_UNCHECKED']);
});

test('settings changes refresh the source inventory and a declared test folder accepts explicit imports',t=>{
 const {root,put}=fixture(t);
 put(config,rules);
 put(source,'export function buildMenu(){}');
 const check='앱/검사/check.mjs';
 put(check,"import '../화면/view.mjs';");
 const first=findCode(root,'buildMenu');
 put(config,{version:1,archives:['앱']});
 findCode(root,'buildMenu');
 assert.equal(codeMapWarning(root)?.code,'CODE_MAP_ARCHIVE_ONLY');
 put(config,{version:1});
 findCode(root,'buildMenu');
 assert.equal(codeMapWarning(root),undefined);
 assert.equal(first.hits[0].test,check);
});

test('malformed approvals, credential names, links and oversized files stay outside automatic checks',t=>{
 const {root,put,run,execute}=fixture(t,true);
 const digest='a'.repeat(64);
 const raw=put('src/large.txt','x');
 fs.truncateSync(raw,32*1024*1024+1);
 fs.symlinkSync(path.join(root,'src'),path.join(root,'alias'),'junction');
 for(const bad of [{approvedCommit:['b'.repeat(40)]},{approvedFiles:[{path:'src/test',sha256:[digest]}]},
  ...['_netrc','src/_netrc','alias/large.txt'].map(name=>({approvedFiles:[{path:name,sha256:digest}]}))]){
  put(config,{version:1,...bad});
  const result=run('resume','작업 계속');
  assert.equal(result.readiness.issues[0].code,'READINESS_CONFIG_INVALID');
 }
 put(config,{version:1,tools:['node'],approvedFiles:[{path:'src/large.txt',sha256:digest}]});
 const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>name.toUpperCase()!=='PATH'));
 const empty=execute(['resume','도구 확인'],0,{...env,PATH:''}).result.readiness;
 assert.equal(empty.environment.tools[0].discovery,'MISSING');
 assert.equal(empty.issues.at(-1).code,'APPROVED_FILE_UNCHECKED');
 const binding='.ai/harness-project.json';
 put(binding,{...JSON.parse(fs.readFileSync(path.join(root,binding),'utf8')),supervisor:{required:true}});
 assert.equal(run('doctor').readiness.environment.tools[0].execution,'NOT_RUN');
});

test('a current declaration outranks a higher-scoring history filename',t=>{
 const {root,put}=fixture(t);
 put('src/view.js','function renderBoard() {}');
 put('backup/renderBoard.js','function renderBoard() {}');
 assert.equal(findCode(root,'renderBoard',1).hits[0].path,'src/view.js');
});

test('a binary replaced by source and a deleted nested source invalidate preflight',t=>{
 const {root,put}=fixture(t);
 put('src/data.js','abc\0xyz');
 const nested=put('modules/cal/src/view.js','function draw() {}');
 findCode(root,'draw');
 assert.equal(codeMapWarning(root),undefined);
 put('src/data.js','abc xyz');
 assert.equal(codeMapWarning(root)?.path,'src/data.js');
 findCode(root,'abc');
 fs.unlinkSync(nested);
 assert.equal(codeMapWarning(root)?.code,'CODE_MAP_SOURCE_REMOVED');
});

test('relative and absolute runtime checks agree without relaxing integrity checks',t=>{
 const {root,put}=fixture(t,true);
 const runtime=path.join(root,'.agents/j-harness');
 const relative=path.relative(process.cwd(),root);
 const check=()=>validateRuntime(path.join(relative,'.agents/j-harness'),relative);
 assert.deepEqual(check(),validateRuntime(runtime,root));
 const extra=put('.agents/j-harness/extra.mjs','// unexpected');
 assert.throws(check,/INCOMPLETE_RUNTIME_MANIFEST/);
 fs.unlinkSync(extra);
 fs.appendFileSync(path.join(runtime,'PORTABLE.md'),'changed');
 assert.throws(check,/RUNTIME_HASH_DRIFT/);
});

test('same resume request catches a changed app before editing, preserves other apps and refuses stale evidence',t=>{
 const {root,put,execute,run}=fixture(t,true);
 const goal='이어서 개발해 줘';
 const file='orders/src/board.mjs',check='orders/tests/board.test.mjs';
 const old=put('backup/orders/src/board.mjs','export function showPanel(){return "요청내역";}');
 const other=put('reports/src/board.mjs','export function readReport(){return "보고서";}');
 const reference=put('data/fixture.bin','x');
 fs.truncateSync(reference,16*1024*1024+1);
 const protect=()=>[old,other,reference].map(fileHash);
 const saved=protect();
 put('README.md','Use Node to execute orders/tests/board.test.mjs and validate the current order panel before handoff.');
 const body='//'+' '.repeat(530000)+'\n// showPanel\nexport function showPanel(){return "요청내역확인";}';
 const live=put(file,body);
 put(check,"import {showPanel} from '../src/board.mjs'; if(!showPanel().endsWith('확인'))process.exit(9);");
 put('reports/tests/board.test.mjs',"import '../src/board.mjs';");
 run('map','find','showPanel');
 const initial=run('resume',goal);
 assert.equal(initial.warning,undefined);
 assert.deepEqual(initial.readiness.issues,[]);
 run('advance','plan','--note','Verify only the current panel','--scope','orders/src');
 run('advance','implement');
 const args=['verify','--',process.execPath,check];
 const previous=run(...args);
 assert.equal(previous.result,'PASS');
 put(file,body.replace('확인','수정'));
 const changed=fileHash(live);
 const resumed=run('resume',goal);
 assert.equal(resumed.runId,initial.runId);
 assert.equal(resumed.warning.path,file);
 assert.equal(resumed.readiness.verification.currentResult,'NOT_RECHECKED');
 assert.equal(run('progress','--full').currentVerificationResult,'STALE');
 const hit=run('map','find','요청내역','--limit','1').hits[0];
 assert.equal(hit.path,file);
 assert.equal(hit.line,3);
 assert.equal(hit.test,check);
 assert.equal(fileHash(live),changed);
 assert.equal(execute(['todo','done','T1','--evidence',previous.id],1).result.result,'ERROR');
 run('advance','implement');
 const broken=execute(args,1).result;
 assert.equal(broken.exitCode,9);
 const retry=run('resume',goal);
 assert.ok(retry.readiness.issues.some(row=>row.code==='PROJECT_CHECK_FAILED'));
 run('advance','implement');
 put(file,body);
 run('map','find','showPanel');
 const fixed=run(...args);
 assert.equal(fixed.result,'PASS');
 assert.equal(run('todo','done','T1','--evidence',fixed.id).item.status,'DONE');
 run('advance','handoff');
 assert.equal(run('finish','--guide','README.md').finished,true);
 assert.deepEqual(protect(),saved);
 t.diagnostic(JSON.stringify({warning:resumed.warning.code,first:hit.path,line:hit.line,check:hit.test,
  bytes:fs.statSync(live).size,referenceBytes:fs.statSync(reference).size,failed:broken.exitCode,retry:fixed.result}));
});

test('integrity check reads a runtime executable once and still checks extra files',t=>{
 const {root,put}=fixture(t,true);
 const runtime=path.join(root,'.agents/j-harness');
 const module=path.join(runtime,'portable.mjs');
 const read=fs.readFileSync;
 let count=0;
 t.mock.method(fs,'readFileSync',(file,...args)=>{
  if(file===module)count++;
  return read(file,...args);
 });
 assert.equal(validateRuntime(runtime,root).projectBinding,'BOUND_VERIFIED');
 assert.equal(count,1);
 const extra=put('.agents/j-harness/unknown.js','// fixture');
 assert.throws(()=>validateRuntime(runtime,root),/INCOMPLETE_RUNTIME_MANIFEST/);
 fs.unlinkSync(extra);
 fs.appendFileSync(module,'// fixture');
 assert.throws(()=>validateRuntime(runtime,root),/RUNTIME_HASH_DRIFT/);
});

test('healthy small project stays quiet at first and repeated resume',t=>{
 const {put,run,execute}=fixture(t,true);
 put('src/tiny.js','const hello="안녕하세요"');
 const search=run('map','find','안녕하세요');
 assert.equal(search.hits[0].path,'src/tiny.js');
 const times=[];
 for(let i=0;i<3;i++){
  const {result,ms,stderr}=execute(['resume','현재 작업 확인']);
  times.push(ms);
  assert.equal(stderr,'');
  assert.equal(result.warning,undefined);
  assert.equal(result.checkNotice,undefined);
  assert.equal(result.hookNotice,undefined);
  assert.deepEqual(result.readiness?.issues??[],[]);
 }
 t.diagnostic(JSON.stringify({smallResumeMs:times}));
});

test('multiple current labels precede high scoring archives on map and resume', t => {
  const {root, put, run} = fixture(t, true)
  const term = '주문 내역 보기'
  const js = '제품/화면/panel.js'
  const css = '제품/화면/panel.css'
  put(config, {version: 1, sources: [{path: '제품/화면', tests: '검사'}], archives: ['보관']})
  put(js, 'const heading = "주문 내역 보기"')
  put(css, '.label::after { content: "주문 내역 보기" }')
  put('검사/panel.test.js', 'import "../제품/화면/panel.js"')
  for (const n of [1, 2, 3, 4, 5]) {
    put('보관/주문내역보기/' + n + '/panel.js', 'const heading = "주문 내역 보기"')
  }
  // A pre-existing index can contain archive rows from a fallback search.
  const full = run('map', 'find', term)
  const seed = findCode(root, 'history-only query')
  assert.ok(seed.rebuilt >= 5)
  const warm = run('map', 'find', term)
  const resumed = run('resume', '--lean', '--no-echo', '--find', term,
    '주문 내역 보기 화면의 문구와 동작을 검토해줘')
  const brief = resumed.map
  assert.match(resumed.beforeEdit, /후보.*확인/)
  const one = findCode(root, term, 1)
  const archived = run('map', 'find', term, '--archives')
  const current = [js, css].sort()
  for (const result of [full, warm, brief]) {
    assert.equal(result.guidance.code, 'CURRENT_SOURCE_CANDIDATES')
    assert.deepEqual(result.guidance.candidates.map(x => x.path).sort(), current)
    assert.deepEqual(result.hits.slice(0, 2).map(h => h.path).sort(), current)
    assert.equal(result.coverage.configuredArchives, 'NOT_SEARCHED')
    assert.equal(result.hits.find(hit => hit.path===js).test, '검사/panel.test.js')
  }
  assert.equal(warm.rebuilt, 0)
  assert.ok(archived.hits.length > 0 && archived.hits.every(x => x.archived))
  assert.ok(current.includes(one.hits[0]?.path))
  const exact = '보관/주문내역보기/3/panel.js'
  assert.equal(run('map', 'find', exact, '--limit', '1').hits[0].path, exact)
})

test('a confirmed live label does not walk a configured archive but a fallback does', t=>{
 const {root,put}=fixture(t);
 const active='앱/화면/panel.mjs', old='기록 보관/복사/panel.mjs';
 put(config,rules);
 put(active,'export const label="결제 기록 표시";');
 put(old,'export function renderRetired(){return "결제 기록 표시";}');
 put('임시/view.mjs','// copied');
 const archive=path.join(root,'기록 보관');
 const readdir=fs.readdirSync;
 const visited=[];
 t.mock.method(fs,'readdirSync',(directory,...args)=>{
  if(directory===archive)visited.push(directory);
  return readdir(directory,...args);
 });
 assert.equal(findCode(root,'결제 기록 표시').hits[0].path,active);
 assert.deepEqual(visited,[]);
 const fallback=findCode(root,'renderRetired');
 assert.deepEqual(visited,[archive]);
 assert.equal(fallback.hits[0].path,old);
 assert.equal(fallback.warning.code,'ARCHIVE_ONLY_MATCHES');
 assert.match(fallback.guidance.next,/harness-readiness\.json/);
 assert.equal(findCode(root,'renderRetired',1,{archivesOnly:true}).hits[0].path,old);
});

test('current label matches stay in the visible map and two consecutive resumes ahead of documents', t=>{
 const {root,put,run}=fixture(t,true);
 const term='주문 이력 보기';
 const current=['src/panel.css','src/panel.mjs'];
 put(config,{version:1,sources:[{path:'src',tests:'tests'}],archives:['archive']});
 put(current[0],'.label::after {content:"'+term+'";}');
 put(current[1],'export function renderCqWork(){return "'+term+'";}');
 put('tests/panel.test.mjs','import "../src/panel.mjs";');
 put('archive/주문-이력-보기/old.mjs','export function renderRetired(){return "'+term+'";}');
 for(let i=1;i<=8;i++)put('docs/주문-이력-보기-'+i+'.md','# '+term);
 const query='continue';
 const map=run('map','find',term,'--limit','8');
 const first=run('resume','--lean','--find',term,query);
 const repeat=run('resume','--lean','--find',term,query);
 const warm=run('map','find',term,'--limit','8');
 const one=run('map','find',term,'--limit','1');
 assert.equal(first.runId,repeat.runId);
 assert.equal(repeat.resumed,true);
 const rows=[map,first.map,repeat.map,warm,one].map(result=>({
  hits:result.hits.map(hit=>hit.path),candidates:result.guidance.candidates.map(hit=>hit.path),
  coverage:result.coverage?.configuredArchives,
  rebuilt:result.rebuilt,
 }));
 t.diagnostic(JSON.stringify(rows));
 assert.equal(map.hits.length,8);
 assert.equal(first.map.hits.length,2);
 assert.equal(repeat.map.hits.length,2);
 assert.equal(warm.rebuilt,0);
 for(const result of [map,first.map,repeat.map]){
  assert.deepEqual(result.hits.slice(0,2).map(({path,line})=>({path,line})),
   result.guidance.candidates.map(({path,line})=>({path,line})));
  assert.ok(result.guidance.candidates.every(hit=>hit.reason==='SOURCE_TEXT'&&hit.line===1));
 }
 assert.equal(one.hits.length,1);
 for(const row of rows){
  assert.deepEqual(row.candidates,current);
  assert.deepEqual(row.hits.slice(0,2),current.slice(0,row.hits.length));
  assert.equal(row.coverage,'NOT_SEARCHED');
 }
 assert.equal(map.hits.find(hit=>hit.path===current[1]).test,'tests/panel.test.mjs');
 const archive=run('map','find',term,'--archives','--limit','8');
 assert.deepEqual(archive.hits.map(row=>row.path),['archive/주문-이력-보기/old.mjs']);
 assert.equal(archive.guidance.code,'ARCHIVE_LOOKUP');
 const fallback=run('map','find','renderRetired','--limit','1');
 assert.equal(fallback.hits[0].path,'archive/주문-이력-보기/old.mjs');
 assert.equal(fallback.warning.code,'ARCHIVE_ONLY_MATCHES');
 const declaration=run('map','find','renderCqWork','--limit','1');
 assert.equal(declaration.hits[0].path,current[1]);
 assert.equal(declaration.hits[0].symbol,'renderCqWork');
 assert.equal(declaration.hits[0].line,1);
});

test('direct live matches keep precedence with documents and archives in the same result list',t=>{
 const {root,put}=fixture(t);
 const phrase='서비스 변경 기록';
 const current='src/pane.mjs';
 const archive='backup/서비스 변경 기록.mjs';
 put(current,'export const label="'+phrase+'";');
 put(archive,'export const old="'+phrase+'";');
 put('docs/서비스-변경-기록.md',phrase);
 const result=findCode(root,phrase,8);
 assert.equal(result.coverage,undefined);
 assert.equal(result.hits[0].path,current);
 assert.ok(result.hits.some(hit=>hit.path===archive&&hit.archived));
 assert.ok(result.hits.some(hit=>hit.path==='docs/서비스-변경-기록.md'));
 assert.equal(findCode(root,archive,1).hits[0].path,archive);
 assert.equal(findCode(root,phrase,1,{archivesOnly:true}).hits[0].path,archive);
});

test('registered Dart source and linked tests outrank docs in map and repeated resume', t => {
 const {root,put,run}=fixture(t,true);
 const live='app/lib/features/share/widgets/share_options_sheet.dart';
 const mirror='app/test/features/share/widgets/share_options_sheet_test.dart';
 const archived='app/history/share_options_sheet.dart';
 const shadow='app/lib/not_the_key.dart';
 const key='share-bill-thumbnail';
 const name='ShareOptionsSheet';
 const text=[
  '/* outer block, /* nested block */',
  'class ShareOptionsSheet {}',
  '*/',
  "const sample = r'''",
  'class ShareOptionsSheet {}',
  "''';",
  'final class ShareOptionsSheet {',
  "  static const key = '"+key+"';",
  '}',
 ].join('\n');
 put('.ai/harness-layout.json',{version:1,profile:'workspace',projects:['app'],excludeFromChanges:['Independent']});
 put(config,{version:1,sources:[{path:'app/lib',tests:'app/test'}],archives:['app/history']});
 put(live,text);
 put(mirror,"import 'package:synthetic_share/features/share/widgets/share_options_sheet.dart';");
 put(archived,text);
 put(shadow,"final label = 'other-"+key+"-variant';");
 for(const ignored of ['app/build/output.dart','app/.dart_tool/cache.dart','app/lib/credentials.dart',
  'unregistered/lib/sheet.dart','Independent/lib/sheet.dart','app/lib/nested/sheet.dart'])put(ignored,text);
 put('app/lib/nested/.git/HEAD','ref: refs/heads/main');
 for(let i=1;i<=8;i++)put('docs/'+name+'-'+key+'-'+i+'.md',name+' '+key);
 for(const [query,line,reason] of [[name,7,'DECLARATION'],[key,8,'SOURCE_TEXT']]){
  const full=run('map','find',query,'--limit','8');
  const first=run('resume','--lean','--target','.','--find',query,'continue');
  const repeat=run('resume','--lean','--target','.','--find',query,'continue');
  const warm=run('map','find',query,'--limit','1');
  assert.equal(first.runId,repeat.runId);
  assert.deepEqual([full.hits.length,first.map.hits.length,repeat.map.hits.length,warm.hits.length],[8,2,2,1]);
  for(const result of [full,first.map,repeat.map,warm]){
   assert.deepEqual(result.hits.slice(0,1).map(h=>[h.path,h.line,h.test,h.testReason]),[[live,line,mirror,'MIRRORED_PATH']]);
   assert.deepEqual(result.guidance.candidates,[{path:live,line,reason}]);
   assert.equal(result.coverage.configuredArchives,'NOT_SEARCHED');
  }
  assert.equal(warm.rebuilt,0);
 }
 const index=path.join(root,cache);
 const before=fileHash(index);
 const history=run('map','find',name,'--archives','--limit','8');
 assert.deepEqual(history.hits.map(h=>[h.path,h.archived]),[[archived,true]]);
 assert.equal(fileHash(index),before);
 const files=Object.keys(JSON.parse(fs.readFileSync(index,'utf8')).rows);
 assert.ok(files.includes(live)&&files.includes(mirror));
 assert.ok(files.every(file=>!/(?:credentials\.dart|(?:build|\.dart_tool|nested|unregistered|Independent)\/)/.test(file)));
 put(live,text.replace('final class '+name,'final class ShareUpdatedSheet').replace(key,'share-bill-card'));
 const edited=run('map','find','ShareUpdatedSheet','--limit','1');
 assert.deepEqual([edited.rebuilt,edited.hits[0].line,edited.hits[0].symbol],[1,7,'ShareUpdatedSheet']);
 fs.unlinkSync(path.join(root,live));
 const deleted=run('map','find','ShareUpdatedSheet','--limit','1');
 assert.equal(deleted.removed,1);
 assert.ok(deleted.hits.every(hit=>hit.path!==live));
 assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(index,'utf8')).rows,live));
});
