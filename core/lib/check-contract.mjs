import fs from 'node:fs';
import path from 'node:path';
import {fileHash,hash,noLinks,safeText} from './io.mjs';
import {pathKey,validateTodoPath} from './project-fingerprint.mjs';

// A plan never executes text. Only a direct script argument can satisfy a
// named test implicitly. A filename passed to an unrelated script cannot.
function entryPoints(argv) {
 if (!argv?.length) return [];
 const [exe,...args] = argv;
 const runner=path.basename(exe).replace(/\.exe$/i,'').toLowerCase();
 if (!/^(?:node|python(?:3(?:\.\d+)?)?|py|ruby|bun|deno|pytest)$/.test(runner)) return [exe];
 const suite=runner==='pytest'||runner==='node' && args[0]==='--test' ||
  /^(?:python|py)/.test(runner) && args[0]==='-m' && args[1]==='pytest';
 if (suite) return args.slice(args[0]==='-m'?2:0).filter(arg=>!arg.startsWith('-'));
 for (const arg of args) {
  if (['--','--no-warnings','-q','-v'].includes(arg)) continue;
  return arg.startsWith('-')?[]:[arg];
 }
 return [];
}

function relativeFile(project, raw) {
 const file = path.relative(project,path.resolve(project,raw));
 return validateTodoPath(project,file);
}

function pin(project, relative, required = false) {
 const file = path.join(project,relative);
 noLinks(file);
 const stat = fs.lstatSync(file,{throwIfNoEntry:false});
 if (stat && !stat.isFile() || required && !stat) throw Error('TEST_INPUT_FILE_REQUIRED');
 // Keep command arguments out of the event log and the workflow.
 return {key:hash(pathKey(relative)),sha256:stat ? fileHash(file) : null};
}

function testPaths(project,argv) {
 const suite=argv[1]==='--test' || /^pytest(?:\.exe)?$/i.test(path.basename(argv[0])) ||
  argv[1]==='-m' && argv[2]==='pytest';
 return entryPoints(argv).filter(name=>/\.(?:[cm]?[jt]sx?|py|rb|ps1|php|sh|lua|luau)$/i.test(name))
  .filter(name=>!path.isAbsolute(name)||!path.relative(project,name).startsWith('..'+path.sep))
  .map(name=>relativeFile(project,name))
  .filter(name=>suite || /(?:^|\/)(?:tests?|specs?|__tests__|checks?)\/|(?:^|[./_-])(?:test|spec|check|verify)(?:[._-]|$)/i.test(name));
}

export function namedTests(project,note) {
 const paths = new Set();
 const pattern = /(?:^|[\s"'`(])(?:\.[\\/])?((?:[\p{L}\d_.-]+[\\/])*[\p{L}\d_.-]+\.(?:[cm]?[jt]sx?|py|rb|ps1|php|sh|lua|luau))(?![a-z0-9_-]|\.[a-z0-9])/giu;
 if (!/(?:검증|확인|실행|테스트|통과|\b(?:verify|run|test|check|pass)\b)/i.test(note.replace(pattern,' '))) return [];
 for (const [,name] of note.matchAll(pattern)) {
  if (/(?:^|[\\/])(?:tests?|specs?|__tests__)[\\/]|(?:^|[./\\_-])(?:test|spec)[._-]/i.test(name))
   paths.add(validateTodoPath(project,name));
 }
 return [...paths].map(name=>pin(project,name));
}

export function checkContract(project,argv,{expect,testFiles=[]}) {
 const fields = {};
 if (expect !== undefined) {
  if (safeText(expect).length>256 || /[\u0000-\u001f]/.test(expect)) throw Error('SINGLE_LINE_EXPECTATION_REQUIRED');
  fields.expectedSha256=hash(expect);
  if (numericResult(expect)) fields.expectedNumber=expect;
 }
 const inputs = testFiles.map(file=>pin(project,validateTodoPath(project,safeText(file)),true));
 for (const script of testPaths(project,argv)) inputs.push(pin(project,script));
 if (inputs.length) fields.inputs=[...new Map(inputs.map(row=>[row.key,row])).values()];
 return fields;
}

// Plain, short decimal results can be compared in the local progress view.
// Keep arbitrary text, identifiers and multiline output out of the ledger.
const numericResult=text=>/^-?(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(text);

// The snapshot belongs to a single read pass. Multiple closed Todos can
// reference its immutable digests without recomputing path hashes per item.
const inputIndexes=new WeakMap();
function observedInputs(snapshot) {
 if (inputIndexes.has(snapshot)) return inputIndexes.get(snapshot);
 const result = new Map();
 for (const [name,digest] of snapshot.entries) {
  const key=hash(pathKey(name));
  result.set(key,result.has(key)?null:digest);
 }
 inputIndexes.set(snapshot,result);
 return result;
}

export function changedInputs(inputs,snapshot) {
 if (!inputs?.length) return false;
 const current = observedInputs(snapshot);
 return inputs.some(row=>row.sha256!==current.get(row.key));
}

// Bind a named test only when the actual command is known. From this point
// it follows the same exact-invocation and retry rules as a planned command.
export function bindContract(state,project,todoId,argv,argvSha256,snapshot) {
 const rows=state.requiredChecks.filter(row=>row.todoId===todoId);
 let row=rows.find(check=>check.argvSha256===argvSha256);
 let original;
 if (!row && rows.some(check=>check.namedSha256)) {
  const scripts=testPaths(project,argv).map(name=>hash(pathKey(name)));
  const matches=rows.filter(check=>scripts.includes(check.namedSha256));
  row=matches[0];
  if (row) {
   original=row.namedSha256;
   row.inputs=matches.flatMap(check=>check.inputs);
   for (const other of matches.slice(1)) state.requiredChecks.splice(state.requiredChecks.indexOf(other),1);
   row.argvSha256=argvSha256;
   delete row.namedSha256;
  }
 }
 if (!row) return;
 if (row.inputs?.length) {
  const current=observedInputs(snapshot);
  for (const input of row.inputs) {
   const observed=current.get(input.key);
   // Tests written during implementation are pinned at first execution.
   input.sha256??=observed;
   if (!observed || observed!==input.sha256) {
    const id=(original??row.commandSha256??argvSha256).slice(0,12);
    throw Error('TEST_INPUT_CHANGED_REVIEW_REQUIRED: '+id+' input='+input.key.slice(0,12)+
     ' planned='+(input.sha256?.slice(0,12)??'MISSING')+' current='+(observed?.slice(0,12)??'MISSING')+
     ' 검사 내용을 대조하고 동등성을 확인한 뒤 --replace-check '+id+' --reason 으로 다시 계획하세요.');
   }
  }
 }
 if (row.inputs || row.expectedSha256) return {
  sha256:hash(JSON.stringify([row.expectedSha256,row.inputs])),expectedSha256:row.expectedSha256,expectedNumber:row.expectedNumber,
 };
}

export function checkOutput(contract,stdout) {
 if (!contract?.expectedSha256) return;
 // Exactly one optional final line ending. Other whitespace and extra lines
 // are significant. Do not persist arbitrary process output as a criterion.
 const text=stdout.toString('utf8').replace(/\r?\n$/,'');
 const actualSha256=hash(text);
 return {status:actualSha256===contract.expectedSha256?'MATCH':'MISMATCH',
  ...(contract.expectedNumber!==undefined?{expected:contract.expectedNumber,actual:numericResult(text)?text:null}:{}),
  expectedSha256:contract.expectedSha256,actualSha256};
}
