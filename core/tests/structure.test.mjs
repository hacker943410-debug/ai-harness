import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyLayout,planStructure,prepareLayout,projectTextFiles,rollbackLayout,runStructure,summarizeLayout} from '../portable/lib/structure.mjs';
import {codeMapWarning,codeMapWarningAsync,findCode} from '../portable/lib/code-map.mjs';
import {existingSource} from '../portable/lib/portable-context.mjs';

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

test('related terms: Korean paraphrases, project-only aliases and ambiguous results stay local',t=>{
 const {directory,put,get}=fixture(t);
 const sample=[
  ['amount','주문할인금액','구매할 때 깎아 주는 가격'],
  ['shipping','제주배송비추가','섬 지역 택배 요금'],
  ['returns','반품요청완료','물건을 다시 보내는 신청'],
  ['login','loginError','접속이 안되는 화면'],
  ['password','resetPassword','암호를 초기화하는 곳']
 ];
 for (const [id,label] of sample) put('src/'+id+'.js','// header\nexport const value="'+label+'"');
 put('tests/copy.js','주문할인금액');
 put('archive/src/copy.js','반품요청완료');
 put('src/vendor/.git/marker','nested');
 put('src/vendor/copy.js','반품요청완료');
 for (const [id,,query] of sample) {
  const result=findCode(directory,query);
  assert.equal(result.guidance.code,'CURRENT_SOURCE_CANDIDATES',query);
  assert.equal(result.guidance.total,1,query);
  assert.equal(result.hits[0].path,'src/'+id+'.js',query);
  assert.equal(result.hits[0].match,'RELATED_TERMS');
  assert.equal(result.hits[0].line,2);
  assert.equal(result.hits[0].archived,undefined);
 }
 assert.equal(findCode(directory,'주문할인금액').guidance.code,'CURRENT_SOURCE_MATCH');
 assert.equal(findCode(directory,'물건을 다시 보내는 신청',5,{archivesOnly:true}).hits.length,0);
 assert.doesNotMatch(get('.jh-artifacts/j-harness-core/code-map/index.json'),/다시 보내는 신청|깎아 주는/);
 put('src/copy.js','반송접수');
 assert.equal(findCode(directory,sample[2][2]).guidance.total,2);
 put('src/palette.js','colorWheel');
 const lookup=()=>findCode(directory,'물감 선택판');
 assert.equal(lookup().status,'NO_MATCH');
 put('.ai/harness-readiness.json',JSON.stringify({version:1,searchAliases:[['물감','color'],['선택판','wheel']]}));
 assert.equal(lookup().hits[0].path,'src/palette.js');
 put('.ai/harness-readiness.json',JSON.stringify({version:1,searchAliases:[['물감','.*']]}));
 assert.throws(lookup,/READINESS_SETTINGS_INVALID/);
});

test('related terms: 30 paraphrases across ten features return current paths before archive copies',t=>{
 const {directory,put}=fixture(t);
 const features=[
  ['purchaseDiscountAmount','구입할 때 깎인 금액','구매한 물건의 할인 가격','주문 가격 인하'],
  ['jejuShippingFee','도서산간의 배달 비용','제주 지역 운송 요금','섬지역의 배송 단가'],
  ['productReturnRequest','물품을 돌려보내는 요청','반송 접수','물건 되돌려 보내기 신청'],
  ['refundRequest','돈을 돌려 받는 신청','결제 취소 요청','환불 접수'],
  ['loginFailure','로그온 오류','로그인 에러','접속 실패'],
  ['resetPassword','비밀번호 다시 설정','패스워드 재설정','암호 초기화'],
  ['userLookup','이용자 찾기','회원 검색','사용자를 조회하는 곳'],
  ['saveSettings','옵션 보관','환경설정 기록하기','설정을 저장하는 곳'],
  ['sendNotification','통지 보내기','알림 발송','안내 메시지 전송'],
  ['orderSearch','구입 내역 찾는 곳','주문서 조회','구매 기록 검색'],
 ];
 for (const [i,[symbol]] of features.entries()) {
  for(const base of ['src/','archive/src/']) put(base+i+'.js','export function '+symbol+'(){}');
 }
 for (const [i,[, ...queries]] of features.entries()) for (const query of queries) {
  const result=findCode(directory,query);
  assert.ok(result.hits.some(hit=>hit.path==='src/'+i+'.js'),query);
  assert.ok(!result.guidance.candidates.some(row=>row.path.startsWith('archive/')),query);
 }
});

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

for (const name of ['credentials-guide.md','credentials.md','secrets.md'])
test('layout holds moves when a reference cannot be checked: '+name,t=>{
  const {directory,put,get}=fixture(t);
  put('guide.md','User guide');
  const link='[Read](../guide.md)';
  put('docs/'+name,link);
  assert.ok(!projectTextFiles(directory).includes('docs/'+name));
  const plan=planStructure(directory);
  assert.ok(!plan.moves.some(row=>row.from==='guide.md'));
  assert.ok(plan.issues.some(row=>row.path==='guide.md'&&/REFERENCE/.test(row.reason)));
  assert.equal(get('guide.md'),'User guide');
});

test('layout leaves private root documents in place without opening them',t=>{
  const {directory,put,get}=fixture(t);
  const files=['credentials.md','secrets.md','credentials-guide.md'].map(name=>put(name,'private fixture'));
  for (const method of ['readFileSync','openSync']) {
    const original=fs[method];
    t.mock.method(fs,method,(file,...args)=>{
      assert.ok(!files.includes(file),'private document opened');
      return original(file,...args);
    });
  }
  assert.deepEqual(runStructure(directory,'plan').moves,[]);
  assert.deepEqual(runStructure(directory,'apply').moves,[]);
  t.mock.restoreAll();
  for(const file of files)assert.equal(get(path.basename(file)),'private fixture');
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

test('workspace source mappings cannot claim tests from a sibling app',t=>{
  const {directory,put}=fixture(t);
  put('.ai/harness-layout.json','{"version":1,"profile":"workspace","projects":["alpha","beta"]}');
  put('alpha/src/app.js','export function renderGrid() {}');
  put('beta/tests/app.test.js','// unrelated');
  const settings=tests=>put('.ai/harness-readiness.json',JSON.stringify({version:1,sources:[{path:'alpha/src',tests}]}));
  settings('beta/tests');
  assert.throws(()=>findCode(directory,'renderGrid'),/READINESS_SETTINGS_INVALID/);
  settings('alpha/checks');
  put('alpha/checks/app.test.js','// local');
  assert.equal(findCode(directory,'renderGrid',1).hits[0].test,'alpha/checks/app.test.js');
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

test('proactive search recovers a current label and related test before a matching backup', t => {
  const {directory,put,get}=fixture(t);
  const source='planner/src/pay.js';
  put(source,'export function pay() {\n  return "결제완료되었습니다";\n}');
  put('planner/src/AGENTS.md','결제완료');
  put('planner/tests/payment.test.js',"import '../src/pay.js';");
  put('planner/backup/pay.js','function 결제완료() {}');
  for (const rebuilt of [3,0]) {
    const result=findCode(directory,'결제완료',1);
    assert.equal(result.rebuilt,rebuilt);
    assert.equal(result.warning,undefined);
    assert.equal(result.guidance.code,'CURRENT_SOURCE_RECOVERED');
    assert.deepEqual(result.guidance.candidates,[{path:source,line:2,reason:'SOURCE_TEXT'}]);
    assert.equal(result.hits[0].path,source);
    assert.equal(result.hits[0].line,2);
    assert.equal(result.hits[0].test,'planner/tests/payment.test.js');
    assert.equal(result.hits[0].testReason,'RELATIVE_IMPORT');
  }
  assert.doesNotMatch(get('.jh-artifacts/j-harness-core/code-map/index.json'),/결제완료되었습니다|SOURCE_TEXT/);
  assert.equal(codeMapWarning(directory),undefined);
  const explicit=findCode(directory,'planner/backup/pay.js',1);
  assert.equal(explicit.hits[0].path,'planner/backup/pay.js');
});

test('proactive search recovers a label across long-line blocks without caching the query', t => {
  const {directory,put,get}=fixture(t);
  const line='x'.repeat(256*1024-521)+'targetLabel'+'y'.repeat(320*1024);
  put('scripts/long.js','//\n'+line);
  for (const rebuilt of [1,0]) {
    const result=findCode(directory,'targetLabel');
    assert.equal(result.rebuilt,rebuilt);
    assert.equal(result.guidance.code,'CURRENT_SOURCE_RECOVERED');
    assert.equal(result.hits[0].line,2);
    assert.equal(result.hits[0].testReason,'NO_IMPORT_OR_MIRRORED_PATH');
    assert.ok(result.guidance.testMessage);
  }
  assert.doesNotMatch(get('.jh-artifacts/j-harness-core/code-map/index.json'),/targetLabel/i);
});

test('proactive search explains ambiguous, archive-only and absent source matches before limiting hits', t => {
  const {directory,put}=fixture(t);
  for (const app of ['a','b']) put(app+'/src/view.js','const text="좌석배치도보기";');
  put('a/backup/src/view.js','function renderRetiredView() {}');
  put('a/backup/tests/view.test.js',"import '../../src/view.js';");
  const ambiguous=findCode(directory,'좌석배치',1);
  assert.equal(ambiguous.hits.length,1);
  assert.equal(ambiguous.hits[0].test,undefined);
  assert.equal(ambiguous.guidance.code,'CURRENT_SOURCE_CANDIDATES');
  assert.deepEqual(ambiguous.guidance.candidates.map(c=>[c.path,c.reason]),
    [['a/src/view.js','SOURCE_TEXT'],['b/src/view.js','SOURCE_TEXT']]);
  const archived=findCode(directory,'renderRetiredView');
  assert.equal(archived.warning.code,'ARCHIVE_ONLY_MATCHES');
  assert.equal(archived.guidance.code,'CURRENT_SOURCE_NOT_FOUND');
  assert.equal(archived.guidance.candidates[0].reason,'SAME_FILENAME');
  assert.equal(archived.hits[0].test,undefined);
  const absent=findCode(directory,'missingEntirely');
  assert.equal(absent.status,'NO_MATCH');
  assert.equal(absent.guidance.code,'CURRENT_SOURCE_NOT_FOUND');
  assert.deepEqual(absent.guidance.candidates,[]);
});

test('proactive archive search leaves the current index intact and respects exclusions', t => {
  const {directory,put,get}=fixture(t);
  const cache='.jh-artifacts/j-harness-core/code-map/index.json';
  const label='lookupArchivedLabel';
  put('src/view.js',label);
  put('Archives/v1/src/view.js',label);
  put('Archives/old/.git/config','');
  for (const file of ['.env.js','credentials.json','auth.json','tokens.json','client_secret.json',
    'service-account.json','dist/a.js','generated/b.js','AGENTS.md','old/src/file.js']) put('Archives/'+file,label);
  put('Archives/binary.js',label+'\0');
  const target=path.dirname(put('generated/outside.js',label));
  fs.symlinkSync(target,path.join(directory,'Archives','link'),'junction');
  assert.deepEqual(findCode(directory,label).hits.map(hit=>hit.path),['src/view.js']);
  const before=get(cache);
  const history=findCode(directory,label,5,{archivesOnly:true});
  assert.equal(history.guidance.code,'ARCHIVE_LOOKUP');
  assert.equal(history.warning.code,'ARCHIVE_ONLY_MATCHES');
  assert.deepEqual(history.hits.map(hit=>hit.path),['Archives/v1/src/view.js']);
  assert.equal(get(cache),before);
  assert.equal(codeMapWarning(directory),undefined);
});

test('code map prioritizes current source over backup and scratch copies', t => {
  const {directory, put, get} = fixture(t);
  const source = 'planner/src/calendar.js';
  const sourceTest = 'planner/tests/calendar.test.js';
  put('.ai/harness-layout.json','{"version":1,"profile":"workspace","projects":["planner","clock"]}');
  put(source, 'export function renderCalendar() { return "공연 일정 보기"; }\n');
  put(sourceTest, `import {renderCalendar} from '../src/calendar.js';
import assert from 'node:assert/strict';
assert.ok(renderCalendar());
`);
  put('clock/tests/calendar.test.js', `import assert from 'node:assert/strict';
assert.equal(new Date('2026-01-01').getUTCDate(), 1);
`);
  // Four backups and one scratch file can fill the default five results.
  for (const revision of [1, 2, 3, 4]) {
    put(`planner/backup/v${revision}/calendar.js`,
      `export function renderCalendar() { return "공연 일정 보기 (v${revision})"; }\n`);
  }
  put('planner/scratch/calendar.js', 'export function renderCalendar() { return "공연 일정 보기 (임시)"; }\n');

  const queries = ['공연 일정 보기', 'calendar.js', 'renderCalendar'];
  const observed = queries.map(query => {
    const result = findCode(directory, query);
    t.diagnostic(JSON.stringify({query, ...result}));
    const current = result.hits.find(hit => hit.path === source);
    // A test returned as its own hit is not repeated on the source hit.
    const directTest = result.hits.find(hit => hit.path === sourceTest);
    return {
      query,
      first: result.hits[0]?.path,
      test: current?.test ?? directTest?.path
    };
  });
  const {rows} = JSON.parse(get('.jh-artifacts/j-harness-core/code-map/index.json'));
  t.diagnostic(JSON.stringify({indexedPaths: Object.keys(rows)}));
  assert.deepEqual(observed, queries.map(query => ({query, first: source, test: sourceTest})));
});

test('code map prefers the live filename while keeping explicit copies searchable', t => {
  const {directory, put} = fixture(t);
  const source = 'app/src/board.js';
  const backup = 'app/Backup/v1/src/board.js';
  const scratch = 'app/scratch/src/board.js';
  const panel = 'export function drawPanel() {}\n';
  put(source, panel);
  put('app/tests/board.test.js', "import {drawPanel} from '../src/board.js';");
  put(backup, panel + 'export function boardOld() {}\n');
  put(scratch, panel);

  const [hit] = findCode(directory, 'board.js', 1).hits;
  assert.equal(hit.path, source);
  assert.equal(hit.test, 'app/tests/board.test.js');
  assert.equal(findCode(directory, 'drawPanel', 1).hits[0].path, source);
  assert.equal(findCode(directory, 'backup/v1/src/board.js', 1).hits[0].path, backup);
  assert.equal(findCode(directory, 'scratch drawPanel', 1).hits[0].path, scratch);
  assert.equal(findCode(directory, 'boardOld', 1).hits[0].path, backup);
});

for (const offset of [-1, 0, 1]) {
  const bytes = 512 * 1024 + offset;
  test(`code map finds current source at the 512 KiB boundary (${bytes} bytes)`, t => {
    const {directory, put, get} = fixture(t);
    const source = 'src/calendar.js';
    // Keep all searchable text on line one. Only the trailing comment changes size.
    const prefix = 'export function renderCalendar() { return "공연 일정 보기"; }\n//';
    const file = put(source, prefix + ' '.repeat(bytes - Buffer.byteLength(prefix)));
    assert.equal(fs.statSync(file).size, bytes);
    put('backup/v1/calendar.js', 'export function showLegacySchedule() { return "공연 일정 보기"; }\n');

    const queries = ['공연 일정 보기', 'calendar.js', 'renderCalendar'];
    const searches = queries.map(query => {
      const {status, hits} = findCode(directory, query);
      return {query, status, paths: hits.map(hit => hit.path)};
    });
    const {rows} = JSON.parse(get('.jh-artifacts/j-harness-core/code-map/index.json'));
    t.diagnostic(JSON.stringify({bytes, indexedPaths: Object.keys(rows), searches}));
    assert.equal(Object.hasOwn(rows, source), true, `${source} missing from index at ${bytes} bytes`);
    for (const {query, paths} of searches) {
      assert.equal(paths[0], source, query);
    }
  });
}

test('code map finds late declarations and Korean text beyond the large file summary', t => {
  const {directory, put, get} = fixture(t);
  const source = 'src/venue.js';
  const prefix = Array.from({length: 2100}, (_, i) => `export function section${i}() {}`).join('\r\n');
  const padding = '// ' + ' '.repeat(1024 * 1024);
  const body = name => `${prefix}\r\n${padding}\r\nexport function ${name}() { return "좌석 배치도"; }\n`;
  put(source, body('showPlan'));
  put('tests/venue.test.js', "import '../src/venue.js';");

  const [hit] = findCode(directory, 'showPlan', 1).hits;
  assert.equal(hit?.path, source);
  assert.equal(hit.symbol, 'showPlan');
  assert.equal(hit.line, 2102);
  assert.equal(hit.test, 'tests/venue.test.js');
  const {rows} = JSON.parse(get('.jh-artifacts/j-harness-core/code-map/index.json'));
  assert.equal(rows[source].partial, true);
  assert.equal(rows[source].symbols.length, 120);
  assert.equal(rows[source].words.length, 2000);
  const repeated = findCode(directory, '좌석 배치도');
  assert.equal(repeated.rebuilt, 0);
  assert.equal(repeated.hits[0]?.line, 2102);

  put(source, body('showZone'));
  const changed = findCode(directory, 'showPlan');
  assert.equal(changed.rebuilt, 1);
  assert.equal(changed.status, 'NO_MATCH');
  assert.equal(findCode(directory, 'showZone').hits[0]?.symbol, 'showZone');
});

test('code map excludes large binary, private and generated files and preserves the layout limit', t => {
  const {directory, put} = fixture(t);
  const content = 'export function loadVenue() {}\n//' + ' '.repeat(512 * 1024);
  put('src/venue.js', content);
  put('src/binary.js', content + '\0');
  put('src/credentials.json', content);
  put('dist/venue.js', content);
  assert.deepEqual(projectTextFiles(directory), []);
  const result = findCode(directory, 'loadVenue');
  assert.equal(result.indexed, 1);
  assert.deepEqual(result.hits.map(hit => hit.path), ['src/venue.js']);
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session skips excluded files and reports a missing path before hashing unchanged sources', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const source = 'scripts/ui/calendar.js';
  const board = put('src/board.js', 'export function drawBoard() {}');
  assert.equal(codeMapWarning(directory), undefined);
  assert.equal(fs.existsSync(path.join(directory, cache)), false);
  findCode(directory, 'drawBoard');
  const before = get(cache);
  for (const file of ['src/credentials.json', 'src/.env', 'src/generated/hidden.js', 'src/dist/out.js',
    'src/tests/example.js', 'src/temp/work.js', 'src/Backup/v1/old.js', 'scripts/vendor/external.js',
    'scripts/app/.git/config', 'scripts/app/code.js']) put(file, 'ignored');
  const open = t.mock.method(fs, 'openSync');
  assert.equal(codeMapWarning(directory), undefined);
  assert.deepEqual(open.mock.calls.map(call => call.arguments[0]), [path.join(directory, cache), board]);
  put(source, 'export function renderCalendar() {}');
  open.mock.resetCalls();
  const warning = codeMapWarning(directory);
  const opened = open.mock.calls.map(call => call.arguments[0]);
  open.mock.restore();
  assert.deepEqual(opened, [path.join(directory, cache)]);
  assert.equal(warning?.code, 'CODE_MAP_SOURCE_NOT_INDEXED');
  assert.equal(warning.path, source);
  assert.equal(get(cache), before);
  findCode(directory, 'renderCalendar');
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session checks a same-size edit at the end of a large file with restored mtime', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const source = 'scripts/venue.js';
  const prefix = '// ' + ' '.repeat(600 * 1024) + '\n';
  const fixedTime = 1730000000;
  const unchanged = put('src/unchanged.js', 'export function drawBoard() {}');
  const file = put(source, prefix + 'export function showPlan() {}');
  fs.utimesSync(file, fixedTime, fixedTime);
  const before = fs.statSync(file, {bigint: true});
  findCode(directory, 'showPlan');
  const saved = get(cache);
  put(source, prefix + 'export function showZone() {}');
  fs.utimesSync(file, fixedTime, fixedTime);
  const after = fs.statSync(file, {bigint: true});
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeNs, before.mtimeNs);
  const lstat = fs.lstatSync;
  // The file system may give both writes the same ctime. Verify both search paths.
  for (const [ctimeNs, expectedReads] of [
    [before.ctimeNs + 1n, [file]],
    [before.ctimeNs, [unchanged, file]],
  ]) {
    const stat = t.mock.method(fs, 'lstatSync', (name, options) => {
      const observed = lstat(name, options);
      if (name === file && options?.bigint) observed.ctimeNs = ctimeNs;
      return observed;
    });
    const open = t.mock.method(fs, 'openSync');
    const warning = codeMapWarning(directory);
    const opened = open.mock.calls.map(call => call.arguments[0]);
    open.mock.restore();
    stat.mock.restore();
    assert.equal(warning?.code, 'CODE_MAP_SOURCE_CHANGED');
    assert.equal(warning.path, source);
    assert.deepEqual(opened, [path.join(directory, cache), ...expectedReads]);
  }
  assert.equal(get(cache), saved);
  assert.equal(findCode(directory, 'showZone').hits[0]?.line, 2);
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session detects a late edit beyond 128 paths with identical file metadata', async t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  for (let i = 0; i < 128; i++) put('src/item' + i + '.js', 'export const item = 1;');
  const source = 'scripts/venue.js';
  const prefix = '// ' + ' '.repeat(600 * 1024) + '\n';
  const file = put(source, prefix + 'export function showPlan() {}');
  const before = fs.lstatSync(file, {bigint: true});
  assert.equal(findCode(directory, 'showPlan').indexed, 129);
  const saved = get(cache);
  put(source, prefix + 'export function showZone() {}');
  assert.equal(fs.lstatSync(file, {bigint: true}).size, before.size);

  // Return the original source attributes while reading the actual file and saved index.
  const lstat = fs.lstatSync;
  const same = t.mock.method(fs, 'lstatSync', (name, options) =>
    name === file && options?.bigint ? before : lstat(name, options));
  const warning = codeMapWarning(directory);
  assert.deepEqual(await codeMapWarningAsync(directory), warning);
  same.mock.restore();
  assert.equal(warning?.code, 'CODE_MAP_SOURCE_CHANGED');
  assert.equal(warning.path, source);
  assert.equal(get(cache), saved);
  assert.equal(findCode(directory, 'showZone').hits[0]?.line, 2);
  assert.equal(codeMapWarning(directory), undefined);
  assert.equal(await codeMapWarningAsync(directory), undefined);
});

test('code map session reports the first changed source even when a later open finishes first', async t => {
  const {directory, put} = fixture(t);
  const sources = ['src/first.js', 'scripts/second.js'];
  const files = sources.map(name => put(name, 'export const value = 1;'));
  findCode(directory, 'value');
  const stats = new Map(files.map(file => [file, fs.lstatSync(file, {bigint: true})]));
  for (const name of sources) put(name, 'export const value = 2;');
  const lstat = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (name, options) =>
    options?.bigint && stats.has(name) ? stats.get(name) : lstat(name, options));
  const open = fs.promises.open;
  const completed = [];
  let release;
  const secondReady = new Promise(resolve => { release = resolve; });
  t.mock.method(fs.promises, 'open', async (name, flags) => {
    if (name === files[0]) await secondReady;
    const handle = await open(name, flags);
    completed.push(name);
    if (name === files[1]) release();
    return handle;
  });
  const warning = await codeMapWarningAsync(directory);
  assert.deepEqual(completed, [files[1], files[0]]);
  assert.equal(warning?.code, 'CODE_MAP_SOURCE_CHANGED');
  assert.equal(warning.path, sources[0]);
});

test('code map session bounds concurrent opens and closes the whole batch on failure', async t => {
  const {directory, put} = fixture(t);
  for (let i = 0; i < 33; i++) put('src/item' + i + '.js', 'export const item = 1;');
  findCode(directory, 'item');
  const open = fs.promises.open;
  const handles = [];
  let calls = 0;
  const failed = t.mock.method(fs.promises, 'open', async (...args) => {
    if (++calls === 3) throw Error('source unavailable');
    const handle = await open(...args);
    handles.push(handle);
    return handle;
  });
  const warning = await codeMapWarningAsync(directory);
  failed.mock.restore();
  assert.equal(warning?.code, 'CODE_MAP_INDEX_UNCHECKED');
  assert.equal(calls, 16);
  assert.equal(handles.length, 15);
  assert.ok(handles.every(handle => handle.fd === -1));
  assert.equal(await codeMapWarningAsync(directory), undefined);
});

test('code map session refuses redirected paths and verifies the opened file before reading it', async t => {
  const {directory, put} = fixture(t);
  const board = put('src/board.js', 'export const board = 1;');
  put('src/other.js', 'export const other = 1;');
  const copy = put('backup/board.js', 'export const board = 1;');
  findCode(directory, 'board');
  fs.symlinkSync(path.dirname(copy), path.join(directory, 'src/linked'),
    process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => existingSource(directory, 'src/linked/board.js'), /LINK_PATH_REFUSED/);
  assert.throws(() => existingSource(directory, '../board.js'), /INVALID_RELATIVE_PATH/);
  assert.equal(await codeMapWarningAsync(directory), undefined);

  // Simulate the path being replaced after resolution but before open.
  const open = fs.promises.open, read = fs.readSync;
  let replacement, reads = 0;
  t.mock.method(fs.promises, 'open', async (name, flags) => {
    if (name !== board) return open(name, flags);
    replacement = await open(copy, flags);
    return replacement;
  });
  t.mock.method(fs, 'readSync', (fd, ...args) => {
    if (fd === replacement?.fd) reads++;
    return read(fd, ...args);
  });
  assert.equal((await codeMapWarningAsync(directory))?.code, 'CODE_MAP_INDEX_UNCHECKED');
  assert.equal(reads, 0);
  assert.equal(replacement.fd, -1);
});

test('code map session ignores timestamp-only changes and checks content even after the stamp is refreshed', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const stamp = () => Object.values(JSON.parse(get(cache)).summary.versions)[0].stamp;
  const file = put('scripts/task.js', 'export function renderCalendar() {}');
  findCode(directory, 'renderCalendar');
  const before = stamp();
  fs.utimesSync(file, 1730000000, 1730000000);
  assert.equal(codeMapWarning(directory), undefined);
  assert.equal(findCode(directory, 'renderCalendar').rebuilt, 0);
  assert.notEqual(stamp(), before);
  const open = t.mock.method(fs, 'openSync');
  assert.equal(codeMapWarning(directory), undefined);
  const opened = open.mock.calls.map(call => call.arguments[0]);
  open.mock.restore();
  assert.deepEqual(opened, [path.join(directory, cache), file]);
});

test('code map session reports an unchecked index when a matching stamp cannot be verified', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const file = put('src/board.js', 'export function drawBoard() {}');
  findCode(directory, 'drawBoard');
  const saved = get(cache);
  const open = fs.openSync;
  const blocked = t.mock.method(fs, 'openSync', (name, ...args) => {
    if (name === file) throw Error('source unavailable');
    return open(name, ...args);
  });
  const warning = codeMapWarning(directory);
  blocked.mock.restore();
  assert.equal(warning?.code, 'CODE_MAP_INDEX_UNCHECKED');
  assert.equal(get(cache), saved);
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session detects changed content with a previous path-only summary', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const file = 'src/board.js';
  put(file, 'export function showPlan() {}');
  findCode(directory, 'showPlan');
  const {schema, summary, rows} = JSON.parse(get(cache));
  delete summary.versions;
  const legacy = JSON.stringify({schema, summary}).slice(0, -1) + ',\n"rows":' + JSON.stringify(rows) + '}';
  put(cache, legacy);
  assert.equal(codeMapWarning(directory), undefined);
  put(file, 'export function showZone() {}');
  assert.equal(codeMapWarning(directory)?.code, 'CODE_MAP_SOURCE_CHANGED');
  assert.equal(get(cache), legacy);
  assert.equal(findCode(directory, 'showZone').rebuilt, 1);
  assert.ok(JSON.parse(get(cache)).summary.versions);
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session detects a new script after several batches of indexed source paths', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  for (let i = 0; i < 512; i++) put('src/item' + i + '.js', 'export const item = 1;');
  assert.equal(findCode(directory, 'renderCalendar').indexed, 512);
  assert.equal(codeMapWarning(directory), undefined);
  const before = get(cache);
  const source = 'scripts/ui/calendar.js';
  put(source, 'export function renderCalendar() {}');
  const open = t.mock.method(fs, 'openSync');
  const warning = codeMapWarning(directory);
  const opened = open.mock.calls.map(call => call.arguments[0]);
  open.mock.restore();
  assert.deepEqual(opened, [path.join(directory, cache)]);
  assert.equal(get(cache), before);
  assert.equal(warning?.code, 'CODE_MAP_SOURCE_NOT_INDEXED');
  assert.equal(warning.path, source);
  const refreshed = findCode(directory, 'renderCalendar');
  assert.equal(refreshed.rebuilt, 1);
  assert.equal(refreshed.hits[0].path, source);
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session reaches later workspace apps after excluded entries', t => {
  const {directory, put} = fixture(t);
  put('.ai/harness-layout.json', JSON.stringify({version: 1, profile: 'workspace', projects: ['clock', 'planner']}));
  put('clock/src/clock.js', 'export function drawClock() {}');
  for (let i = 0; i < 130; i++) put('clock/src/.hidden' + i + '.js', 'ignored');
  assert.equal(findCode(directory, 'drawClock').indexed, 1);
  const source = 'planner/src/calendar.js';
  put(source, 'export function renderCalendar() {}');
  assert.equal(codeMapWarning(directory)?.path, source);
});

test('code map session reads a bounded summary even when saved rows are large', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const words = Array.from({length: 2000}, (_, i) => 'token' + i).join(' ');
  for (let i = 0; i < 6; i++) put('src/page' + i + '.js', words);
  findCode(directory, 'token1');
  const size = Buffer.byteLength(get(cache));
  assert.ok(size > 256 * 1024);
  put('src/calendar.js', 'function renderCalendar() {}');
  const read = t.mock.method(fs, 'readSync');
  const warning = codeMapWarning(directory);
  const bytes = read.mock.calls.reduce((sum, call) => sum + call.result, 0);
  read.mock.restore();
  t.diagnostic(JSON.stringify({indexBytes: size, sessionBytes: bytes}));
  assert.ok(bytes > 0 && bytes <= 4096);
  assert.equal(warning?.path, 'src/calendar.js');
});

test('code map session checks registered workspace sources and skips other projects and links', t => {
  const {directory, put} = fixture(t);
  put('.ai/harness-layout.json', JSON.stringify({version: 1, profile: 'workspace', projects: ['planner']}));
  put('planner/.ai/harness-project.json', '{}');
  put('planner/src/board.js', 'export function drawBoard() {}');
  findCode(directory, 'drawBoard');
  put('unlisted/src/calendar.js', 'function renderCalendar() {}');
  fs.symlinkSync(path.join(directory, 'unlisted/src'), path.join(directory, 'planner/src/linked'),
    process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(codeMapWarning(directory), undefined);
  put('planner/src/calendar.js', 'function renderCalendar() {}');
  assert.equal(codeMapWarning(directory)?.path, 'planner/src/calendar.js');
  findCode(directory, 'renderCalendar');
  assert.equal(codeMapWarning(directory), undefined);
});

test('code map session reads long path summaries without loading the search rows', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  put('src/board.js', 'function drawBoard() {}');
  findCode(directory, 'drawBoard');
  const {schema, summary} = JSON.parse(get(cache));
  // Keep the real file key at the end of a synthetic 10,000-key summary.
  const keys = Array.from({length: 9999}, (_, i) => i.toString(16).padStart(24, '0'));
  summary.sources = keys.concat(summary.sources);
  const header = JSON.stringify({schema, summary}).slice(0, -1) + ',\n';
  assert.ok(header.length > 256 * 1024);
  put(cache, header + '"rows":' + JSON.stringify({'src/board.js': {text: 'x'.repeat(128 * 1024)}}) + '}');
  assert.equal(codeMapWarning(directory), undefined);
  put('scripts/calendar.js', 'function renderCalendar() {}');
  const read = t.mock.method(fs, 'readSync');
  const warning = codeMapWarning(directory);
  const bytes = read.mock.calls.reduce((sum, call) => sum + call.result, 0);
  read.mock.restore();
  assert.equal(warning?.path, 'scripts/calendar.js');
  assert.ok(bytes >= header.length && bytes < header.length + 4096);
});

test('code map preflight uses 8.3.11 hashes to report gaps but always rebuilds its old rows on search', t => {
  const {directory,put,get}=fixture(t);
  const cache='.jh-artifacts/j-harness-core/code-map/index.json';
  const file='src/label.js';
  put(file,'// showLabel\nfunction showLabel(){return "one"}');
  findCode(directory,'showLabel');
  const {rows}=JSON.parse(get(cache));
  rows[file].symbols=[{name:'showLabel',line:1}];
  const legacy=JSON.stringify({schema:3,rows});
  put(cache,legacy);
  assert.equal(codeMapWarning(directory).code,'CODE_MAP_INDEX_UNCHECKED');
  put(file,'// showLabel\nfunction showLabel(){return "two"}');
  assert.equal(codeMapWarning(directory).code,'CODE_MAP_SOURCE_CHANGED');
  put(file,'// showLabel\nfunction showLabel(){return "one"}');
  put('scripts/new.js','const text="added";');
  assert.equal(codeMapWarning(directory).path,'scripts/new.js');
  assert.equal(get(cache),legacy);
  const refreshed=findCode(directory,'showLabel');
  assert.equal(refreshed.rebuilt,2);
  assert.equal(refreshed.hits[0].line,2);
  assert.equal(codeMapWarning(directory),undefined);
});

test('code map session handles legacy and broken indexes without changing them', t => {
  const {directory, put, get} = fixture(t);
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  put('Archive/src/calendar.js', 'function renderCalendar() {}');
  findCode(directory, 'renderCalendar');
  const {schema, rows} = JSON.parse(get(cache));
  const legacy = JSON.stringify({schema, rows});
  put(cache, legacy);
  assert.equal(codeMapWarning(directory)?.code, 'CODE_MAP_ARCHIVE_ONLY');
  assert.equal(get(cache), legacy);
  const repaired = findCode(directory, 'renderCalendar');
  assert.equal(repaired.rebuilt, 1);
  assert.equal(repaired.repair.code, 'INDEX_REBUILT');
  assert.equal(repaired.hits[0].path, 'Archive/src/calendar.js');
  assert.equal(findCode(directory, 'renderCalendar').rebuilt, 0);
  assert.equal(JSON.parse(get(cache)).summary.archiveOnly, true);
  for (const content of ['{', JSON.stringify({schema: schema - 1, rows}), legacy + ' '.repeat(256 * 1024)]) {
    put(cache, content);
    assert.equal(codeMapWarning(directory)?.code, 'CODE_MAP_INDEX_UNCHECKED');
    assert.equal(get(cache), content);
  }
});

const calendarMention = ['', '// renderCalendar 호출 위치는 화면 초기화 코드에 있다.', ''];
const calendarDeclaration = 'function renderCalendar() { return "공연 일정"; }';
for (const [form, comment, definition] of [
  ['function declaration', calendarMention, calendarDeclaration],
  ['function expression', calendarMention, 'const renderCalendar = function () { return "공연 일정"; };'],
  ['property assignment', calendarMention, 'view.renderCalendar = function () { return "공연 일정"; };'],
  ['commented-out declaration', ['/*', 'function renderCalendar() { return "이전 일정"; }', '*/'], calendarDeclaration],
]) {
  test(`code map prefers the function definition over an earlier comment (${form})`, t => {
    const {directory, put, get} = fixture(t);
    const source = 'src/schedule.js';
    const query = 'renderCalendar';
    const lines = ['const view = {};', ...comment, ...Array(500).fill(''), definition];
    const expectedLine = lines.length;
    put(source, lines.join('\n'));

    const first = findCode(directory, query, 1);
    const repeated = findCode(directory, query, 1);
    const {rows} = JSON.parse(get('.jh-artifacts/j-harness-core/code-map/index.json'));
    t.diagnostic(JSON.stringify({query, expectedLine, symbols: rows[source].symbols, first, repeated}));
    for (const result of [first, repeated]) {
      assert.equal(result.hits[0]?.path, source);
      assert.equal(result.hits[0].line, expectedLine);
      assert.equal(result.hits[0].symbol, query);
    }
  });
}

test('code map ranks a function above a filename and comment match', t => {
  const {directory, put} = fixture(t);
  put('src/openStage.js', '// openStage is defined in the main panel');
  put('src/panel.js', 'export function openStage() {}');
  assert.equal(findCode(directory, 'openStage', 1).hits[0].path, 'src/panel.js');
  assert.equal(findCode(directory, 'openStage.js', 1).hits[0].path, 'src/openStage.js');
  assert.equal(findCode(directory, 'defined', 1).hits[0].path, 'src/openStage.js');
});

test('code map finds named default exports and declarations after JSX apostrophes', t => {
  const {directory, put} = fixture(t);
  put('src/calendar.ts', '// openGrid\nexport default async function openGrid() {}');
  put('src/stage.jsx', "// mountView\nconst label = <p>Don't close</p>;\nfunction mountView() {}");
  assert.equal(findCode(directory, 'openGrid').hits[0].line, 2);
  assert.equal(findCode(directory, 'mountView').hits[0].line, 3);
});

test('code map rebuilds legacy comment locations and keeps quoted delimiters out of comment state', t => {
  const {directory, put, get} = fixture(t);
  const source = 'src/view.mjs';
  put(source, [
    '// drawResults',
    'const marker = "/*";',
    "const quote = /[']/;",
    '/* active view */ view.drawResults = async function () {};',
  ].join('\n'));
  findCode(directory, 'drawResults');
  const cache = '.jh-artifacts/j-harness-core/code-map/index.json';
  const legacy = JSON.parse(get(cache));
  legacy.schema = 3;
  legacy.rows[source].symbols = [{name: 'drawResults', line: 1}];
  put(cache, JSON.stringify(legacy));
  const refreshed = findCode(directory, 'drawResults');
  assert.equal(refreshed.rebuilt, 1);
  assert.equal(refreshed.hits[0].line, 4);
  assert.equal(refreshed.hits[0].symbol, 'drawResults');
});

test('code map tracks block comments beyond the cached symbol limit across large file reads', t => {
  const {directory, put} = fixture(t);
  const lines = Array.from({length: 120}, (_, i) => `function pane${i}() {}`);
  lines.push('/*', ' '.repeat(600 * 1024), 'function showSeat() {}', '*/', 'view.showSeat = () => 1;');
  put('src/view.ts', lines.join('\r\n'));
  const first = findCode(directory, 'showSeat');
  const repeated = findCode(directory, 'showSeat');
  assert.equal(first.hits[0].line, lines.length);
  assert.equal(first.hits[0].symbol, 'showSeat');
  assert.equal(repeated.rebuilt, 0);
  assert.deepEqual(repeated.hits, first.hits);
});

function searchSnapshot(t, project, query = 'renderCalendar') {
  const result = findCode(project.directory, query);
  const {rows} = JSON.parse(project.get('.jh-artifacts/j-harness-core/code-map/index.json'));
  const indexedPaths = Object.keys(rows).sort();
  t.diagnostic(JSON.stringify({query, ...result, indexedPaths}));
  return {...result, indexedPaths};
}

test('code map re-search removes the deleted source from results and the saved index', t => {
  const project = fixture(t);
  const source = 'src/calendar.js';
  const file = project.put(source, calendarDeclaration);
  assert.equal(searchSnapshot(t, project).hits[0].path, source);

  fs.unlinkSync(file);
  const deleted = searchSnapshot(t, project);
  assert.equal(deleted.removed, 1);
  assert.equal(deleted.status, 'NO_MATCH');
  assert.deepEqual(deleted.hits, []);
  assert.deepEqual(deleted.indexedPaths, []);
  const repeated = searchSnapshot(t, project);
  assert.equal(repeated.removed, 0);
  assert.equal(repeated.status, 'NO_MATCH');
});

test('code map re-search follows source and test moves and drops a deleted test link', t => {
  const project = fixture(t);
  const source = project.put('src/calendar.js', calendarDeclaration);
  const testFile = project.put('tests/calendar.test.js', "import '../src/calendar.js';");
  const movedSource = 'web/src/calendar.js';
  const movedTest = 'web/tests/calendar.test.js';
  fs.mkdirSync(path.join(project.directory, 'web/src'), {recursive: true});
  fs.mkdirSync(path.join(project.directory, 'web/tests'), {recursive: true});
  const initial = searchSnapshot(t, project);
  assert.equal(initial.hits[0].path, 'src/calendar.js');
  assert.equal(initial.hits[0].test, 'tests/calendar.test.js');

  fs.renameSync(source, path.join(project.directory, movedSource));
  const moved = searchSnapshot(t, project);
  assert.deepEqual(moved.indexedPaths, ['tests/calendar.test.js', movedSource]);
  assert.deepEqual(moved.hits.map(hit => hit.path), [movedSource]);
  assert.equal(moved.hits[0].test, undefined);

  const newTestFile = path.join(project.directory, movedTest);
  fs.renameSync(testFile, newTestFile);
  const linked = searchSnapshot(t, project);
  assert.deepEqual(linked.indexedPaths, [movedSource, movedTest]);
  assert.equal(linked.hits[0].test, movedTest);
  assert.deepEqual(searchSnapshot(t, project).hits, linked.hits);

  fs.unlinkSync(newTestFile);
  const unlinked = searchSnapshot(t, project);
  assert.deepEqual(unlinked.indexedPaths, [movedSource]);
  assert.equal(unlinked.hits[0].test, undefined);
});

test('code map re-search warns while only a matching backup remains after deletion', t => {
  const project = fixture(t);
  const source = 'src/calendar.js';
  const backup = 'backup/v1/calendar.js';
  const file = project.put(source, calendarDeclaration);
  project.put(backup, 'function showLegacySchedule() { return "공연 일정"; }');
  const initial = searchSnapshot(t, project, '공연 일정');
  assert.deepEqual(initial.hits.map(hit => hit.path), [source, backup]);
  assert.equal(initial.warning, undefined);

  fs.unlinkSync(file);
  const remaining = searchSnapshot(t, project, '공연 일정');
  assert.deepEqual(remaining.indexedPaths, [backup]);
  assert.equal(remaining.status, 'MATCHES');
  assert.deepEqual(remaining.hits.map(hit => hit.path), [backup]);
  assert.equal(remaining.warning?.code, 'ARCHIVE_ONLY_MATCHES');
  assert.match(remaining.warning.message, /보관본.*현행/);

  const repeated = searchSnapshot(t, project, '공연 일정');
  assert.equal(repeated.rebuilt, 0);
  assert.deepEqual(repeated.warning, remaining.warning);
  const missing = searchSnapshot(t, project);
  assert.equal(missing.status, 'NO_MATCH');
  assert.equal(missing.warning, undefined);

  project.put(source, calendarDeclaration);
  const restored = searchSnapshot(t, project, '공연 일정');
  assert.equal(restored.hits[0].path, source);
  assert.equal(restored.warning, undefined);
});

test('code map re-search keeps archived matches visible with a warning on the first search and explicit lookup', t => {
  const project = fixture(t);
  const archive = 'app/Archive/v1/src/calendar.js';
  project.put(archive, calendarDeclaration);
  project.put('app/snapshots/v2/src/calendar.js', calendarDeclaration);
  const first = searchSnapshot(t, project);
  assert.equal(first.hits.length, 2);
  assert.equal(first.warning?.code, 'ARCHIVE_ONLY_MATCHES');
  const explicit = findCode(project.directory, archive, 1);
  assert.equal(explicit.hits[0].path, archive);
  assert.deepEqual(explicit.warning, first.warning);
});

test('code map re-search checks for non-archive matches before limiting results', t => {
  const {directory, put} = fixture(t);
  put('backups/src/calendar.js', calendarDeclaration);
  put('src/board.js', '// renderCalendar');
  const first = findCode(directory, 'renderCalendar', 1);
  assert.deepEqual(first.hits.map(hit => hit.path), ['backups/src/calendar.js']);
  assert.equal(first.warning, undefined);
  assert.equal(first.guidance.code,'CURRENT_SOURCE_CANDIDATES');
  assert.deepEqual(first.guidance.candidates,[{path:'src/board.js',line:1,reason:'SOURCE_TEXT'}]);
  put('scratch/notes.js', 'function draftSchedule() {}');
  assert.equal(findCode(directory, 'draftSchedule').warning, undefined);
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
  const result=findCode(directory,'attachButton',1);
  const hit=result.hits[0];
  assert.equal(hit.testReason,'MULTIPLE_MATCHES');
  assert.match(result.guidance.testMessage,/testCandidates/);
  assert.equal(hit.test,undefined);
  assert.deepEqual(hit.testCandidates.sort(),['tests/another.test.mjs','tests/ui/adapter.test.mjs']);
  put('src/window.cpp','int NativeWindowCloseHandler() { return 17; }');
  assert.equal(findCode(directory,'NativeWindowCloseHandler',1).hits[0].path,'src/window.cpp');
});
