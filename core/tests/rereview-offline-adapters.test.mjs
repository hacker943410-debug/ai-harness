import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {test} from 'node:test';

test('ReReview refuses missing or unregistered adapters before dispatch under an offline boundary', t => {
 const env = Object.fromEntries(['SystemRoot', 'windir'].filter(name => process.env[name])
  .map(name => [name, process.env[name]]));
 const child = spawnSync(process.execPath, [
  '--permission', '--allow-fs-read=*', '--input-type=module', '-e', `
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {registerHooks} from 'node:module';

assert.equal(process.permission.has('ChildProcess'), false);
assert.equal(process.permission.has('WorkerThreads'), false);
let childAttempts = 0, childStarts = 0, deniedStarts = 0;
assert.throws(() => {
 childAttempts++;
 try {
  const result = spawnSync(process.execPath, ['--version']);
  if (result.pid) childStarts++;
 } catch (error) {
  if (error.code === 'ERR_ACCESS_DENIED') deniedStarts++;
  throw error;
 }
}, {code: 'ERR_ACCESS_DENIED', permission: 'ChildProcess'});

// The isolated negative probe needs exactly one local module and no other imports.
const helper = ${JSON.stringify(new URL('./rereview-offline-adapters.mjs', import.meta.url).href)};
const blocked = () => { throw Error('REREVIEW_OFFLINE_IO_BLOCKED'); };
let networkAttempts = 0, deniedNetwork = 0;
const denyNetwork = () => { networkAttempts++; deniedNetwork++; return blocked(); };
registerHooks({resolve(specifier, context, next) {
 if (specifier !== helper) return blocked();
 return next(specifier, context);
}});
for (const key of ['fetch', 'WebSocket', 'EventSource']) Object.defineProperty(globalThis, key, {value: denyNetwork});
for (const key of ['getBuiltinModule', 'binding', '_linkedBinding']) Object.defineProperty(process, key, {value: blocked});

for (const builtin of ['node:net', 'node:http', 'node:https', 'node:http2', 'node:tls', 'node:dgram', 'node:dns']) {
 await assert.rejects(import(builtin), /REREVIEW_OFFLINE_IO_BLOCKED/);
}
assert.throws(() => process.getBuiltinModule('net'), /REREVIEW_OFFLINE_IO_BLOCKED/);
assert.throws(() => fetch(), /REREVIEW_OFFLINE_IO_BLOCKED/);

const {developWithOfflineAdapters, registerOfflineMock} = await import(helper);
let dispatches = 0;
const unexpected = () => { dispatches++; assert.fail('negative probe reached dispatch'); };
const shape = () => ({discover: unexpected, open: unexpected, turn: unexpected, close: unexpected});
const primary = registerOfflineMock(shape());
const worker = registerOfflineMock(shape());
const negativeCases = [
 [undefined, 'PRIMARY'], [{worker}, 'PRIMARY'], [{primary}, 'WORKER'],
 [{primary: shape(), worker}, 'PRIMARY'], [{primary, worker: shape()}, 'WORKER'],
];
for (const [adapters, missing] of negativeCases) {
 assert.throws(() => developWithOfflineAdapters(unexpected, 'synthetic', 'synthetic', adapters),
  new RegExp('REREVIEW_OFFLINE_' + missing + '_REQUIRED'));
}
assert.equal(dispatches, 0);
const routed = developWithOfflineAdapters((_project, _request, factories) => [
 factories.createHost(), factories.createWorkerHost(), factories.checkStructure(),
], 'synthetic', 'synthetic', {primary, worker});
assert.equal(routed[0], primary);
assert.equal(routed[1], worker);
assert.equal(routed[2], true);
process.stdout.write(JSON.stringify({negativeCases: negativeCases.length, dispatches,
 childAttempts, childStarts, deniedStarts, networkAttempts, deniedNetwork}));
`], {cwd: path.dirname(process.execPath), env, encoding: 'utf8', windowsHide: true, timeout: 10000});
 assert.equal(child.status, 0, child.error?.message ?? child.stderr);
 const observed = JSON.parse(child.stdout);
 assert.deepEqual(observed, {negativeCases: 5, dispatches: 0, childAttempts: 1, childStarts: 0,
  deniedStarts: 1, networkAttempts: 1, deniedNetwork: 1});
 t.diagnostic(JSON.stringify(observed));
});
