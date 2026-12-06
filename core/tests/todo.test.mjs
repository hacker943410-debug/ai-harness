import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {materializeRuntime} from '../portable/build-runtime.mjs';

function fixture(t) {
 const project = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-todo-'));
 t.after(() => fs.rmSync(project, {recursive: true, force: true}));
 const runtime = path.join(project, '.agents', 'j-harness');
 materializeRuntime(runtime);
 const slot = path.join(project, '.jh-artifacts', 'j-harness-core');
 const args = command => [path.join(runtime, 'portable.mjs'), '--project', project, ...command];
 const put = (name, value) => {
  const file = path.join(project, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
  return file;
 };
 function execute(command, expected = 0) {
  const result = spawnSync(process.execPath, args(command), {cwd: project, encoding: 'utf8', windowsHide: true, timeout: 15000});
  assert.equal(result.status, expected, JSON.stringify(command)+'\n'+result.stdout+result.stderr);
  const output = (result.stdout || result.stderr).trim();
  return {result: output.startsWith('{') ? JSON.parse(output) : output, stderr: result.stderr};
 }
 const run = (...command) => execute(command).result;
 const refuse = (command, reason) => assert.match(execute(command, 1).result.reason, reason);
 const plan = (...scopes) => run('advance', 'plan', '--note', 'Verify the selected change',
  ...scopes.flatMap(scope => ['--scope', scope]));
 const verify = () => run('verify', '--', process.execPath, 'tests/check.mjs');
 put('README.md', 'Run the project with local Node and use the command in tests/check.mjs to check whether the selected behavior works.');
 put('src/value.mjs', 'export const value = 1;');
 put('tests/check.mjs', "import fs from 'node:fs'; import {value} from '../src/value.mjs'; fs.mkdirSync('.pytest_cache',{recursive:true}); fs.writeFileSync('.pytest_cache/known-output.json',String(value)); if(value!==2)process.exit(7);");
 const setup = spawnSync(process.execPath, [path.join(runtime, 'setup.mjs'), '--project', project], {encoding: 'utf8'});
 assert.equal(setup.status, 0, setup.stderr);
 return {project, slot, put, args, run, plan, verify, execute, refuse};
}

test('resume captures ongoing work after installation and keeps the original task on later calls', t => {
 const {project, run, plan, put, verify, refuse} = fixture(t);
 assert.equal(run('doctor').todo.nextAction, 'REGISTER_CURRENT_TASK');
 const goal = ('Resume the existing counter fix. ' + 'Inspect the current application code. '.repeat(14)).trim();
 const begun = run('resume', goal);
 assert.equal(begun.mode, 'MAINTENANCE');
 assert.equal(begun.goal, goal);
 assert.equal(begun.todo.next.id, 'T1');
 assert.ok(begun.todo.next.title.length <= 500);
 assert.equal(fs.readFileSync(path.join(project, 'src/value.mjs'), 'utf8'), 'export const value = 1;');
 const continued = run('resume', 'Continue my existing task');
 assert.equal(continued.resumed, true);
 assert.equal(continued.runId, begun.runId);
 assert.equal(continued.goal, begun.goal);
 assert.equal(run('todo', 'list').items.length, 1);
 refuse(['advance', 'implement'], /SEQUENTIAL_WORKFLOW_STAGE_REQUIRED/);
 plan('src');
 run('advance', 'implement');
 put('src/value.mjs', 'export const value = 2;');
 run('todo', 'done', 'T1', '--evidence', verify().id);
 run('advance', 'handoff');
 assert.equal(run('finish', '--guide', 'README.md').result, 'COMPLETE_LOCAL_VERIFIED');
});

test('Todos resume across launches and CLI selections, protect order, and carry follow-up work', t => {
 const {put, run, plan, verify, refuse} = fixture(t);
 assert.equal(run('todo', 'list').tracking, 'NO_WORKFLOW');
 const opened = run('begin', 'Fix the local counter');
 assert.equal(opened.todo.next.id, 'T1');
 run('advance', 'plan', '--note', 'Verify the counter result');
 refuse(['advance', 'implement'], /TODO_SCOPE_AND_ACCEPTANCE_REQUIRED/);
 plan('src/value.mjs', 'tests');
 run('todo', 'add', 'Check project instructions');
 run('todo', 'plan', 'T2', '--accept', 'Verify the README exists', '--scope', 'README.md', '--after', 'T1');
 run('todo', 'add', 'Optional extra feature', '--later', '--reason', 'Evaluate after the counter works');
 refuse(['todo', 'plan', 'T1', '--scope', 'src', '--accept', 'Change order', '--after', 'T2', '--reason', 'Review order'], /TODO_DEPENDENCY_CYCLE/);
 refuse(['todo', 'start', 'T2'], /TODO_DEPENDENCIES_INCOMPLETE/);
 refuse(['todo', 'defer', 'T1', '--reason', 'Waiting for context'], /TODO_DEPENDENCY_REQUIRES_REPLAN/);
 run('advance', 'implement');
 run('todo', 'add', 'Another prerequisite');
 refuse(['todo', 'plan', 'T1', '--scope', 'src', '--accept', 'New prerequisite', '--after', 'T4', '--reason', 'Update plan'], /TODO_DEPENDENCIES_INCOMPLETE/);
 run('todo', 'defer', 'T4', '--reason', 'Keep the original order');
 for (const client of ['codex', 'claude', 'agy']) {
  // Each CLI selection and progress read starts its own Harness process.
  assert.match(run('select', client),new RegExp('^'+client));
  const progress = run('progress');
  assert.equal(progress.state.runId, opened.runId);
  assert.equal(progress.todo.active.id, 'T1');
  assert.equal(progress.todo.deferred[0].id, 'T3');
  assert.equal(progress.state.todo, undefined);
 }
 refuse(['begin', 'Unrelated request'], /ACTIVE_WORKFLOW_EXISTS/);
 refuse(['todo', 'plan', 'T1', '--scope', 'src', '--accept', 'Change the target'], /TODO_CHANGE_REASON_REQUIRED/);
 refuse(['todo', 'done', 'T1', '--evidence', 'missing'], /TODO_NEEDS_PASS_FOR_THIS_ITEM/);
 put('src/value.mjs', 'export const value = 2;');
 const result = verify();
 assert.equal(result.todoId, 'T1');
 refuse(['advance', 'handoff'], /TODO_OPEN_ITEMS: T1, T2/);
 run('todo', 'done', 'T1', '--evidence', result.id);
 run('todo', 'reopen', 'T1', '--reason', 'Repeat after review');
 run('todo', 'start', 'T1');
 refuse(['todo', 'done', 'T1', '--evidence', result.id], /TODO_NEEDS_PASS_FOR_THIS_ITEM/);
 run('todo', 'done', 'T1', '--evidence', verify().id);
 run('todo', 'start', 'T2');
 refuse(['todo', 'done', 'T2', '--evidence', result.id], /TODO_NEEDS_PASS_FOR_THIS_ITEM/);
 put('README.md', 'Run the updated project with local Node. The tests/check.mjs check reports whether the counter result matches the expected value.');
 const finishedDoc = run('todo', 'done', 'T2', '--file', 'README.md');
 assert.equal(run('progress').currentVerificationResult, 'PASS');
 assert.equal(finishedDoc.item.evidence.kind, 'FILE');
 assert.match(finishedDoc.item.evidence.sha256, /^[a-f0-9]{64}$/);
 run('advance', 'handoff');
 const completed = run('finish', '--guide', 'README.md');
 assert.equal(completed.result, 'COMPLETE_LOCAL_VERIFIED');
 assert.equal(completed.todo.counts.DONE, 2);
 const events = run('progress', '--history').events;
 assert.ok(events.some(row => row.kind === 'todo_updated' && row.action === 'done' && row.item.id === 'T1'));
 assert.ok(events.some(row => row.kind === 'todo_updated' && row.item.id === 'T3' && row.item.reason === 'Evaluate after the counter works'));
 const next = run('begin', 'Review the optional feature', '--todo', 'T3');
 assert.equal(next.todo.next.id, 'T3');
 assert.notEqual(next.runId, opened.runId);
 assert.equal(run('todo', 'list').items[0].title, 'Optional extra feature');
});

test('scope drift, failed checks, and stale evidence bar completion without replacing user files', t => {
 const {project, put, run, plan, verify, execute, refuse} = fixture(t);
 const userFile = put('outside.txt', 'work already present');
 // A verification scope cannot hide changes from the Todo path check.
 const bindingPath = path.join(project, '.ai', 'harness-project.json');
 const binding = JSON.parse(fs.readFileSync(bindingPath, 'utf8'));
 binding.verification_scope = {include: ['tests/check.mjs']};
 fs.writeFileSync(bindingPath, JSON.stringify(binding));
 run('begin', 'Fix the failing regression');
 refuse(['todo', 'plan', 'T1', '--scope', '../outside', '--accept', 'Pass'], /TODO_PROJECT_RELATIVE_PATH_REQUIRED/);
 refuse(['todo', 'plan', 'T1', '--scope', '.env', '--accept', 'Pass'], /TODO_SCOPE_MUST_USE_MONITORED_PATHS/);
 plan('src', 'tests', 'README.md');
 run('advance', 'implement');
 const failure = execute(['verify', '--', process.execPath, 'tests/check.mjs'], 1).result;
 assert.equal(failure.exitCode, 7);
 refuse(['todo', 'done', 'T1', '--evidence', failure.id], /TODO_NEEDS_PASS_FOR_THIS_ITEM/);
 run('todo', 'block', 'T1', '--reason', 'Inspect the failing implementation');
 assert.equal(run('progress').todo.blocked[0].reason, 'Inspect the failing implementation');
 run('todo', 'start', 'T1');
 put('src/value.mjs', 'export const value = 2;');
 put('outside.txt', 'user changed this during work');
 assert.deepEqual(run('progress').todo.drift.paths, ['outside.txt']);
 refuse(['verify', '--', process.execPath, 'tests/check.mjs'], /TODO_SCOPE_DRIFT: outside.txt/);
 assert.equal(fs.readFileSync(userFile, 'utf8'), 'user changed this during work');
 put('outside.txt', 'work already present');
 const passed = verify();
 assert.equal(passed.result, 'PASS');
 assert.equal(passed.sourceScope.files, 1);
 assert.deepEqual(run('progress').todo.drift.paths, []);
 put('src/value.mjs', 'export const value = 2; // edited after passing');
 refuse(['todo', 'done', 'T1', '--evidence', passed.id], /TODO_VERIFICATION_STALE/);
 refuse(['todo', 'done', 'T1', '--file', 'README.md'], /TODO_FILE_EVIDENCE_FOR_DOCUMENT_CHANGES_ONLY/);
 refuse(['todo', 'defer', 'T1', '--reason', 'Try another task'], /TODO_UNFINISHED_FILE_CHANGES/);
 run('todo', 'done', 'T1', '--evidence', verify().id);
 run('advance', 'handoff');
 put('outside.txt', 'edited between handoff and finish');
 refuse(['finish', '--guide', 'README.md'], /TODO_SCOPE_DRIFT/);
 put('outside.txt', 'work already present');
 assert.equal(run('finish', '--guide', 'README.md').todo.counts.DONE, 1);
});

test('an interrupted write can recover without losing Todo history or accepting stale process results', async t => {
 const {project, slot, put, args, run, plan, refuse} = fixture(t);
 run('begin', 'Keep checkpoint when another client edits the plan');
 plan('src', 'tests');
 run('advance', 'implement');
 const upgradeLock = put('.jh-artifacts/j-harness-core/upgrades/upgrade.lock', String(process.pid));
 refuse(['resume', 'Resume during the installation'], /UPGRADE_IN_PROGRESS_OR_RECOVERY_REQUIRED/);
 fs.unlinkSync(upgradeLock);
 const lock = path.join(slot, 'workflow.lock');
 fs.writeFileSync(lock, String(process.pid));
 refuse(['todo', 'add', 'Should be refused'], /WORKFLOW_BUSY/);
 refuse(['todo', 'recover'], /WORKFLOW_OWNER_STILL_RUNNING/);
 fs.writeFileSync(lock, '2147483647');
 assert.equal(run('todo', 'recover').result, 'WORKFLOW_LOCK_RECOVERED');
 const guard = path.join(slot, 'workflow.recover.lock');
 fs.writeFileSync(guard, '2147483647');
 assert.equal(run('todo', 'recover').result, 'WORKFLOW_LOCK_RECOVERED');
 fs.writeFileSync(lock, '2147483647');
 fs.writeFileSync(guard, '2147483647');
 assert.equal(run('todo', 'recover').result, 'WORKFLOW_LOCK_RECOVERED');
 const ledger = path.join(slot, 'events.jsonl');
 const history = fs.readFileSync(ledger, 'utf8').trimEnd().split('\n').map(JSON.parse);
 const last = history.pop();
 const partial = JSON.stringify(last);
 fs.writeFileSync(ledger, '\ufeff' + history.map(row => JSON.stringify(row)+'\n').join('') + partial.slice(0, partial.length >> 1));
 const interruptedBytes = fs.readFileSync(ledger);
 assert.equal(run('progress', '--history').events.filter(row => row.eventId === last.eventId).length, 1);
 assert.deepEqual(fs.readFileSync(ledger), interruptedBytes);
 run('todo', 'add', 'Separate request', '--later', '--reason', 'After the current run');
 assert.equal(run('progress', '--history').events.filter(row => row.eventId === last.eventId).length, 1);
 assert.equal(fs.readFileSync(ledger,'utf8').trim().split('\n').map(JSON.parse).filter(row=>row.eventId===last.eventId).length,1);

 const marker = path.join(slot, 'verification-started');
 put('tests/wait.cjs', "const fs=require('node:fs'); fs.writeFileSync(process.argv[2],'ready'); const timer=setInterval(()=>{if(fs.existsSync(process.argv[3]))clearInterval(timer)},25); setTimeout(()=>process.exit(8),12000).unref();");
 const release = path.join(slot, 'verification-proceed');
 const child = spawn(process.execPath, args(['verify', '--', process.execPath, 'tests/wait.cjs', marker, release]), {cwd: project, windowsHide: true});
 t.after(() => { if (child.exitCode === null) child.kill(); });
 const result = new Promise((resolve, reject) => {
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.once('error', reject);
  child.once('close', status => resolve({status, stderr}));
 });
 let started = false;
 for (let i = 0; i < 200 && !started; i++) {
  started = fs.existsSync(marker);
  if (!started) await delay(30);
 }
 assert.ok(started, 'the verification subprocess did not start');
 run('todo', 'add', 'Another deferred request', '--later', '--reason', 'Preserve a concurrent update');
 fs.writeFileSync(release, 'release');
 const concluded = await result;
 assert.equal(concluded.status, 1, concluded.stderr);
 assert.match(concluded.stderr, /WORKFLOW_CHANGED_DURING_VERIFICATION/);
 assert.equal(run('progress').state.verification, null);
 assert.equal(run('todo', 'list').deferred.length, 2);
});

test('a document-only workflow uses a file check and finishes without a software test', t => {
 const {put, run, plan} = fixture(t);
 run('begin', 'Update the usage guide');
 plan('README.md');
 run('advance', 'implement');
 put('README.md', 'Use the command in tests/check.mjs with the bundled Node binary and confirm the displayed result before starting production work.');
 run('todo', 'done', 'T1', '--file', 'README.md');
 run('advance', 'handoff');
 assert.equal(run('finish', '--guide', 'README.md').result, 'COMPLETE_LOCAL_VERIFIED');
});


test('a later change in a completed Todo scope requires fresh evidence before handoff', t => {
 const {put, run, plan, verify, refuse, execute} = fixture(t);
 put('tests/check.mjs', "import {value} from '../src/value.mjs'; if(value!==2)process.exit(7);");
 run('begin', 'Fix the value then add another behavior');
 plan('src/value.mjs', 'tests/check.mjs', 'README.md');
 run('advance', 'implement');
 refuse(['todo', 'done', 'T1', '--file', 'README.md'], /TODO_FILE_EVIDENCE_FOR_DOCUMENT_CHANGES_ONLY/);
 put('src/value.mjs', 'export const value = 2;');
 run('todo', 'done', 'T1', '--evidence', verify().id);
 run('todo', 'add', 'Add a second verification');
 run('todo', 'plan', 'T2', '--accept', 'Validate the new value', '--scope', 'src/value.mjs', '--scope', 'tests/second.mjs', '--after', 'T1');
 run('todo', 'start', 'T2');
 put('src/value.mjs', 'export const value = 3;');
 put('tests/second.mjs', "import {value} from '../src/value.mjs'; if(value!==3)process.exit(1);");
 const second = run('verify', '--', process.execPath, 'tests/second.mjs');
 run('todo', 'done', 'T2', '--evidence', second.id);
 assert.deepEqual(run('progress').todo.stale.map(item => item.id), ['T1']);
 refuse(['advance', 'handoff'], /TODO_COMPLETION_STALE: T1/);
 const recheck = run('todo', 'reopen', 'T1', '--reason', 'Recheck after the shared source changed');
 assert.equal(recheck.item.requiresVerification, true);
 run('todo', 'start', 'T1');
 refuse(['todo', 'done', 'T1', '--file', 'README.md'], /TODO_FILE_EVIDENCE_FOR_DOCUMENT_CHANGES_ONLY/);
 assert.equal(execute(['verify', '--', process.execPath, 'tests/check.mjs'], 1).result.exitCode, 7);
 put('tests/check.mjs', "import {value} from '../src/value.mjs'; if(value!==3)process.exit(7);");
 run('todo', 'done', 'T1', '--evidence', verify().id);
 run('advance', 'handoff');
 assert.equal(run('finish', '--guide', 'README.md').todo.counts.DONE, 2);
});

test('another Todo passing cannot mask failed whole-project verification', t => {
 const {put, run, plan, verify, refuse, execute} = fixture(t);
 run('begin', 'Check the usage guide with a whole-project test');
 plan('README.md');
 run('advance', 'implement');
 run('todo', 'done', 'T1', '--file', 'README.md');
 const failed = execute(['verify', '--', process.execPath, 'tests/check.mjs'], 1).result;
 assert.equal(failed.result, 'FAIL');
 assert.equal(failed.todoId, null);
 refuse(['advance', 'handoff'], /REAL_VERIFICATION_REQUIRED_BEFORE_HANDOFF/);
 run('todo', 'add', 'Repair the failing test');
 run('todo', 'plan', 'T2', '--accept', 'Validate the expected project value', '--scope', 'src');
 run('todo', 'start', 'T2');
 put('src/value.mjs', 'export const value = 2;');
 const itemPass = verify();
 assert.equal(itemPass.todoId, 'T2');
 run('todo', 'done', 'T2', '--evidence', itemPass.id);
 const progress = run('progress');
 assert.equal(progress.state.finalVerification.id, failed.id);
 assert.equal(progress.todo.nextAction, 'REVERIFY_PROJECT');
 refuse(['advance', 'handoff'], /FINAL_VERIFICATION_REQUIRED_BEFORE_HANDOFF/);
 assert.equal(verify().todoId, null);
 run('advance', 'handoff');
 assert.equal(run('finish', '--guide', 'README.md').result, 'COMPLETE_LOCAL_VERIFIED');
});
