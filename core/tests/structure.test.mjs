import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyLayout,planStructure,prepareLayout,rollbackLayout,runStructure,summarizeLayout} from '../portable/lib/structure.mjs';
import {findCode} from '../portable/lib/code-map.mjs';

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'jh-layout-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const put=(file,text)=>{
    const target=path.join(directory,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,text);
    return target;
  };
  return {directory,put,get:file=>fs.readFileSync(path.join(directory,file),'utf8')};
}

test('project layout previews, applies file and reference moves and repeats without changes',t=>{
  const {directory,put,get}=fixture(t);
  const code='print(42)\n';
  put('recorder.py',code);
  put('main.cmd','@echo off\r\npython recorder.py\r\n');
  put('usage.md','Use the recorder.');
  put('.ai/harness-layout.json',JSON.stringify({version:1,profile:'python',
    assign:{'recorder.py':'src/recorder.py','main.cmd':'scripts/main.cmd'},
    references:[{file:'main.cmd',before:'python recorder.py',after:'python src/recorder.py'}]}));
  const preview=runStructure(directory,'plan');
  assert.equal(preview.status,'CHANGES_REQUIRED');
  assert.deepEqual(preview.moves.map(row=>row.from).sort(),['main.cmd','recorder.py','usage.md']);
  assert.equal(get('recorder.py'),code);
  assert.equal(fs.existsSync(path.join(directory,'.jh-artifacts')),false);
  const installed=runStructure(directory,'apply');
  assert.equal(installed.status,'CONFORMING');
  assert.equal(get('src/recorder.py'),code);
  assert.equal(get('scripts/main.cmd'),'@echo off\r\npython src/recorder.py\r\n');
  assert.equal(get('docs/usage.md'),'Use the recorder.');
  assert.deepEqual(runStructure(directory,'apply').moves,[]);
});

test('layout preserves direct and transitive Claude imports while moving unrelated guides',t=>{
  const {directory,put,get}=fixture(t);
  put('.claude/CLAUDE.md','Read @../team.md and @../docs/next.md\n~~~md\n@../release-notes.md\n~~~\n');
  put('docs/next.md','@../shared.md\n@../team.md');
  put('team.md','@docs/next.md\n');
  put('shared.md','shared instructions');
  put('CLAUDE.local.md','@./local.md');
  put('local.md','local instructions');
  put('.claude/rules/nested/lang.md','@../../../language.md');
  put('language.md','team language');
  put('release-notes.md','notes');
  put('CLAUDE.md','Use @./style\\ guide.md\n');
  put('style guide.md','style rules');
  put('src/feature/.claude/CLAUDE.md','@../../../.team/guide.md');
  put('.team/guide.md','@../hidden-team.md');
  put('hidden-team.md','hidden team rules');
  put('src/CLAUDE.local.md','@../feature.md');
  put('feature.md','feature rules');
  assert.deepEqual(planStructure(directory).moves.map(row=>row.from),['release-notes.md']);
  assert.equal(runStructure(directory,'apply').status,'CONFORMING');
  assert.equal(get('team.md'),'@docs/next.md\n');
  assert.equal(get('shared.md'),'shared instructions');
  assert.equal(get('docs/release-notes.md'),'notes');
  put('.ai/harness-layout.json',JSON.stringify({version:1,profile:'generic',assign:{'team.md':'docs/team.md'}}));
  assert.equal(planStructure(directory).issues[0]?.reason,'CLAUDE_IMPORT_REQUIRES_ORIGINAL_PATH');
});

test('layout never overwrites a destination or moves unreviewed references and managed files',t=>{
  const {directory,put,get}=fixture(t);
  put('desktop.ps1','Write-Output demo');
  put('run.cmd','@echo off\r\npowershell -File desktop.ps1');
  put('src/desktop.ps1','different project content');
  const preview=runStructure(directory,'plan');
  assert.deepEqual(preview.issues.map(row=>row.reason),['DESTINATION_EXISTS']);
  assert.throws(()=>runStructure(directory,'apply'),/LAYOUT_REVIEW_REQUIRED/);
  fs.unlinkSync(path.join(directory,'src/desktop.ps1'));
  assert.deepEqual(runStructure(directory,'plan').issues.map(row=>row.reason),['REVIEW_REFERENCES_BEFORE_MOVING']);
  put('.ai/harness-layout.json','{"version":1,"profile":"windows","assign":{"AGENTS.md":"docs/old.md"}}');
  put('AGENTS.md','user rules');
  assert.throws(()=>runStructure(directory,'apply'),/LAYOUT_ROOT_DOCUMENT_PROTECTED/);
  assert.equal(get('desktop.ps1'),'Write-Output demo');
  assert.equal(get('AGENTS.md'),'user rules');
});

test('layout journal rolls back a changed launcher and completed move, including interruption between link and unlink',t=>{
  const {directory,put,get}=fixture(t);
  put('main.py','print(42)');
  put('run.cmd','python main.py');
  put('.ai/harness-layout.json',JSON.stringify({version:1,profile:'python',
    assign:{'main.py':'src/main.py'},
    references:[{file:'run.cmd',before:'python main.py',after:'python src/main.py'}]}));
  const first=path.join(directory,'.jh-artifacts','first');
  fs.mkdirSync(first,{recursive:true});
  prepareLayout(directory,planStructure(directory),first);
  applyLayout(directory,first);
  assert.equal(summarizeLayout(planStructure(directory)).status,'CONFORMING');
  rollbackLayout(directory,first);
  assert.equal(get('main.py'),'print(42)');
  assert.equal(get('run.cmd'),'python main.py');
  assert.equal(fs.existsSync(path.join(directory,'src/main.py')),false);

  const second=path.join(directory,'.jh-artifacts','second');
  fs.mkdirSync(second);
  prepareLayout(directory,planStructure(directory),second);
  fs.linkSync(path.join(directory,'main.py'),path.join(directory,'src/main.py'));
  rollbackLayout(directory,second);
  assert.equal(get('main.py'),'print(42)');
  assert.equal(fs.existsSync(path.join(directory,'src/main.py')),false);
});

test('code map returns bounded matches, ignores private and generated files and refreshes changed sources',t=>{
  const {directory,put}=fixture(t);
  put('.ai/harness-layout.json','{"version":1,"profile":"workspace","projects":["recorder"]}');
  put('recorder/.ai/harness-project.json','{}');
  put('recorder/src/capture.py','def capture():\n    return "녹화 시작"\n');
  put('recorder/tests/test_capture.py','def test_capture():\n    assert True\n');
  put('decoy/src/capture.py','def capture():\n    return "녹화 시작"');
  put('recorder/dist/capture.py','def capture():\n    return "녹화 시작"');
  put('recorder/src/.env','capture');
  put('recorder/src/credentials.json','{"capture":"secret"}');
  const result=findCode(directory,'capture 녹화',1);
  assert.equal(result.indexed,2);
  assert.deepEqual(result.hits.map(row=>row.path),['recorder/src/capture.py']);
  assert.equal(result.hits[0].test,'recorder/tests/test_capture.py');
  assert.equal(result.hits[0].line,1);
  assert.equal(findCode(directory,'capture').rebuilt,0);
  put('recorder/src/capture.py','def start_video():\n    return "영상 녹화"\n');
  assert.equal(findCode(directory,'start_video').rebuilt,1);
  assert.equal(findCode(directory,'start_video').hits[0].symbol,'start_video');
});

test('installer plan protects framework and managed files and reports CI or Docker callers',t=>{
  const {directory,put}=fixture(t);
  put('next.config.mjs','export default {}');
  put('next-env.d.ts','// owned by Next');
  put('CMakeLists.txt','project(test)');
  put('app/page.tsx','export default function Page() {}');
  put('src/app/page.tsx','export default function OtherPage() {}');
  put('worker.py','print(42)');
  put('Dockerfile','COPY worker.py /worker.py');
  put('.github/workflows/build.yml','steps: [run: python worker.py]');
  const plan=runStructure(directory,'plan');
  assert.equal(plan.status,'REVIEW_REQUIRED');
  assert.equal(plan.moves.length,0);
  assert.equal(plan.issues.some(row=>row.reason==='DUPLICATE_NEXT_ROUTE_ROOT'),true);
  assert.deepEqual(plan.issues.find(row=>row.path==='worker.py').callers.sort(),['.github/workflows/build.yml','Dockerfile']);
  put('AGENTS.md','managed guidance');
  put('.ai/harness-layout.json','{"version":1,"profile":"next","references":[{"file":"AGENTS.md","before":"managed","after":"modified"}]}');
  assert.throws(()=>runStructure(directory,'apply'),/LAYOUT_PROTECTED_PATH/);
});

test('code map never links a sibling project test with the same file name',t=>{
  const {directory,put}=fixture(t);
  put('.ai/harness-layout.json','{"version":1,"profile":"workspace","projects":["alpha","beta"]}');
  put('alpha/src/app.py','def alpha_feature(): pass');
  put('alpha/tests/test_app.py','def test_alpha(): pass');
  put('beta/src/app.py','def beta_feature(): pass');
  put('beta/tests/test_app.py','def test_beta(): pass');
  const [hit]=findCode(directory,'beta_feature',1).hits;
  assert.equal(hit.path,'beta/src/app.py');
  assert.equal(hit.test,'beta/tests/test_app.py');
});

test('a moved guide retains local link targets and flags markup needing review',t=>{
  const {directory,put}=fixture(t);
  put('assets/example.txt','example');
  put('GUIDE.md','[sample](assets/example.txt#example)\n[ref]: assets/example.txt\n');
  const plan=runStructure(directory,'plan');
  assert.deepEqual(plan.edits,['GUIDE.md']);
  runStructure(directory,'apply');
  assert.equal(fs.readFileSync(path.join(directory,'docs/GUIDE.md'),'utf8'),
    '[sample](../assets/example.txt#example)\n[ref]: ../assets/example.txt\n');
  assert.equal(runStructure(directory,'check').status,'CONFORMING');
  put('INSTALL.md','[asset](assets/example.txt)');
  put('.ai/harness-layout.json',JSON.stringify({version:1,profile:'generic',assign:{'INSTALL.md':'docs/INSTALL.md'}}));
  runStructure(directory,'apply');
  assert.equal(fs.readFileSync(path.join(directory,'docs/INSTALL.md'),'utf8'),'[asset](../assets/example.txt)');
  put('REF.md','[logo][i]\n\n[i]:assets/example.txt');
  runStructure(directory,'apply');
  assert.match(fs.readFileSync(path.join(directory,'docs/REF.md'),'utf8'),/\[i\]:\.\.\/assets\/example\.txt/);
  for (const body of ['[logo][i]\n\n[i]:\n  assets/example.txt','> [i]: assets/example.txt','~~~md\n[example](assets/example.txt)\n~~~']) {
    put('MORE.md',body);
    assert.equal(runStructure(directory,'plan').issues[0].reason,'REVIEW_DOCUMENT_LINKS_BEFORE_MOVING');
  }
  put('MORE.md','[nested](assets/example(1).txt)');
  assert.equal(runStructure(directory,'plan').issues[0].reason,'REVIEW_DOCUMENT_LINKS_BEFORE_MOVING');
});

test('code map resolves test modules and reports ambiguity without selecting the first filename',t=>{
  const {directory,put}=fixture(t);
  put('src/ui/adapter.mjs','export function attachButton(){}');
  put('src/engine/adapter.mjs','export function tickEngine(){}');
  put('tests/engine/adapter.test.mjs',"import {tickEngine} from '../../src/engine/adapter.mjs';");
  put('tests/ui/adapter.test.mjs',"import {tickEngine} from '../../src/engine/adapter.mjs';");
  assert.equal(findCode(directory,'attachButton',1).hits[0].test,undefined);
  put('tests/ui/adapter.test.mjs',"import {attachButton} from '../../src/ui/adapter.mjs';");
  assert.equal(findCode(directory,'attachButton',1).hits[0].test,'tests/ui/adapter.test.mjs');
  put('tests/another.test.mjs',"import '../src/ui/adapter.mjs';");
  const hit=findCode(directory,'attachButton',1).hits[0];
  assert.equal(hit.test,undefined);
  assert.deepEqual(hit.testCandidates.sort(),['tests/another.test.mjs','tests/ui/adapter.test.mjs']);
  put('src/window.cpp','int NativeWindowCloseHandler() { return 17; }');
  assert.equal(findCode(directory,'NativeWindowCloseHandler',1).hits[0].path,'src/window.cpp');
});
