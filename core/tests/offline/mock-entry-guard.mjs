import {registerHooks} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const tests=fileURLToPath(new URL('../',import.meta.url));
const adapter=fileURLToPath(new URL('../offline-development.mjs',import.meta.url));

// This preload governs test imports. Portable entry points and production
// modules still resolve their normal API, including in a materialized fixture.
registerHooks({
 resolve(specifier,context,next){
  const result=next(specifier,context);
  if(!context.parentURL?.startsWith('file:')||!result.url.startsWith('file:'))return result;
  const target=fileURLToPath(result.url);
  if(path.basename(target).toLowerCase()!=='managed-development.mjs'||
     path.basename(path.dirname(target)).toLowerCase()!=='lib')return result;
  const parent=fileURLToPath(context.parentURL);
  const relative=path.relative(tests,parent);
  if(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&path.relative(adapter,parent)){
   throw Object.assign(new Error('Tests must use offline-development.mjs for managed development'),{code:'OFFLINE_MOCK_ENTRY_REQUIRED'});
  }
  return result;
 },
});
