import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {materializeRuntime} from '../portable/build-runtime.mjs';
import {noLinks} from '../lib/io.mjs';

const [directory,mode,...extra]=process.argv.slice(2);
if(!directory||extra.length||mode!==undefined&&!['orca','typo'].includes(mode))
 throw Error('Usage: orchestration-live-fixture.mjs <empty project> [orca|typo]');
const project=path.resolve(directory);
noLinks(project);
if(!fs.existsSync(project))fs.mkdirSync(project);
if(fs.readdirSync(project).length)throw Error('EMPTY_SYNTHETIC_PROJECT_REQUIRED');

const runtime=path.join(project,'.agents/j-harness');
materializeRuntime(runtime);
const setup=spawnSync(process.execPath,[path.join(runtime,'setup.mjs'),'--project',project],{
 encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],
});
if(setup.status!==0)throw Error('FIXTURE_SETUP_FAILED: '+setup.stderr);

function write(file,contents){
 const target=path.join(project,file);
 fs.mkdirSync(path.dirname(target),{recursive:true});
 fs.writeFileSync(target,contents,{flag:'wx'});
}
write('README.md','Synthetic discount calculation fixture. Run node tests/discount.test.mjs to verify equivalent rounding and the 10 percent discount, including zero.');
const check='tests/discount.test.mjs';
if(mode==='typo'){
 write('src/label.txt','Dicount\n');
 write(check,`import assert from 'node:assert/strict';
import fs from 'node:fs';
assert.equal(fs.readFileSync('src/label.txt','utf8'),'Discount\\n');
`);
 write('.ai/harness-develop.json',JSON.stringify({client:'codex',editable:['src/label.txt'],check,
  acceptance:'Correct the label to Discount and keep the trailing newline.',review:'auto'}));
}else{
 write('src/cart.mjs','export function cartPrice(cents) { return Math.round(cents * 0.90); }\n');
 write('src/order.mjs','export function orderPrice(cents) { return Math.round(cents * 0.95); }\n');
 write(check,`import assert from 'node:assert/strict';
import { cartPrice } from '../src/cart.mjs';
import { orderPrice } from '../src/order.mjs';
for (const [cents, expected] of [[10000, 9000], [0, 0], [105, 95]]) {
 assert.equal(cartPrice(cents), expected);
 assert.equal(orderPrice(cents), expected);
}`);
 write('.ai/harness-develop.json',JSON.stringify({client:'codex',editable:['src/cart.mjs','src/order.mjs'],context:[],check,
  acceptance:'Both cart and order quotes apply the same 10 percent discount, using cent rounding. The registered test covers 10000, 0 and 105 cents.',review:'required'}));
}
if(mode==='orca')write('JHarness.cmd','@echo off\r\nnode "%~dp0.agents\\j-harness\\portable.mjs" --project "%~dp0." %*\r\n');
