import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

assert.equal(globalThis[Symbol.for('jh.offline-test-boundary')],true);
const todo=new URL('../todo.test.mjs',import.meta.url).href;
const sink=Symbol.for('jh.offline-test-discovery');
globalThis[sink]=[];
const stub='data:text/javascript,'+encodeURIComponent(`
export function test(name) { globalThis[Symbol.for('jh.offline-test-discovery')].push(name); }
`);
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==='node:test'&&context.parentURL===todo)return {url:stub,format:'module',shortCircuit:true};
 return next(specifier,context);
}});
try{await import(todo);}finally{hook.deregister();}
const names=globalThis[sink];
assert.ok(names.length&&names.every(name=>typeof name==='string'&&name.length));
assert.equal(new Set(names).size,names.length);
process.stdout.write(JSON.stringify(names));
