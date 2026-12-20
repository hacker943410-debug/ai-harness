import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isMainThread,parentPort,Worker} from 'node:worker_threads';

assert.equal(globalThis[Symbol.for('jh.offline-test-boundary')],true);
const root=process.env.JH_OFFLINE_SCRATCH;
const fake=path.join(root,'blocked-provider','codex.exe');
assert.ok(fs.statSync(fake).isFile());
assert.throws(()=>spawnSync(fake,['app-server']),/OFFLINE_BOUNDARY_PROVIDER_EXEC/);
assert.throws(()=>new net.Socket().connect({port:1,host:'192.0.2.1'}),/OFFLINE_BOUNDARY_EXTERNAL_SOCKET/);
assert.throws(()=>new net.Socket().connect({port:1,host:'2001:db8::1'}),/OFFLINE_BOUNDARY_EXTERNAL_SOCKET/);
await assert.rejects(import('node:dgram'),/OFFLINE_BOUNDARY_NETWORK_MODULE/);
assert.throws(()=>fetch(),/OFFLINE_BOUNDARY_EXTERNAL_SOCKET/);

if(!isMainThread)parentPort.postMessage('WORKER_GUARDED');
else if(process.argv[2]==='child')process.stdout.write('CHILD_GUARDED');
else{
 const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'child'],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(child.status,0);
 assert.equal(child.stdout,'CHILD_GUARDED');
 await new Promise((resolve,reject)=>{
  const worker=new Worker(new URL(import.meta.url),{execArgv:[]});
  let message;
  worker.on('message',value=>{message=value;});
  worker.once('error',reject);
  worker.once('exit',code=>code===0&&message==='WORKER_GUARDED'?resolve():reject(Error('OFFLINE_WORKER_CANARY_FAILED')));
 });
 process.stdout.write('PREFLIGHT_GUARDED');
}
