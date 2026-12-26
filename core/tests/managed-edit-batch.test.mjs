import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {atomic} from '../lib/io.mjs';
import {applyManagedBatch, managedJournal, managedSourcePath, recoverManagedBatch} from '../lib/managed-edit-batch.mjs';

const files=['cart.mjs','checkout.mjs'];
const edits=files.map(file=>({file,before:'9500',after:'9000'}));
function fixture(t){
 const project=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'jh-batch-')));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const put=(file,text)=>fs.writeFileSync(path.join(project,file),text);
 const read=file=>fs.readFileSync(path.join(project,file),'utf8');
 files.forEach(file=>put(file,'export const total=9500;\n'));
 return {project,put,read,state:()=>files.map(read)};
}
const originals=files.map(()=> 'export const total=9500;\n');
test('preflights both originals before editing and rejects duplicate, alias or escaped path',t=>{
 const {project,state}=fixture(t);
 assert.throws(()=>applyManagedBatch(project,[edits[0],{...edits[1],before:'9900'}]),/ANCHOR_NOT_UNIQUE/);
 assert.throws(()=>applyManagedBatch(project,[edits[0],edits[0]]),/JOURNAL_INVALID/);
 assert.deepEqual(state(),originals);
 assert.throws(()=>managedSourcePath(project,'../cart.mjs'),/PROJECT_RELATIVE_PATH_REQUIRED/);
 fs.linkSync(path.join(project,files[0]),path.join(project,'alias.mjs'));
 assert.throws(()=>managedSourcePath(project,'alias.mjs'),/FILE_IDENTITY_UNVERIFIED/);
 assert.equal(fs.existsSync(managedJournal(project)),false);
});

test('the second write failure rolls back the first atomic write',t=>{
 const {project,state}=fixture(t);
 const locked=Error('simulated sharing violation');
 assert.throws(()=>applyManagedBatch(project,edits,(file,text,options)=>{
  if(file.endsWith(files[1]))throw locked;
  atomic(file,text,options);
 }),error=>error.message==='MANAGED_DEVELOPMENT_BATCH_RESTORED' && error.cause===locked);
 assert.deepEqual(state(),originals);
 assert.equal(fs.existsSync(managedJournal(project)),false);
});

test('a late authority change stops before writing a source temporary file',t=>{
 const {project,state}=fixture(t);
 const invoked=[];
 let revoked=false;
 assert.throws(()=>applyManagedBatch(project,edits,(file,text,options)=>{
  invoked.push(file);
  atomic(file,text,options);
 },()=>{revoked=true;},()=>{
  if(revoked)throw Error('ORCHESTRATION_PROJECT_APPROVAL_CHANGED');
 }),error=>error.message==='MANAGED_DEVELOPMENT_BATCH_RESTORED'&&error.cause?.message==='ORCHESTRATION_PROJECT_APPROVAL_CHANGED');
 assert.deepEqual(invoked,[]);
 assert.deepEqual(state(),originals);
 assert.equal(fs.existsSync(managedJournal(project)),false);
});

test('concurrent change to an unattempted target is kept and any partial managed edit is restored',t=>{
 const {project,state,put}=fixture(t);
 assert.throws(()=>applyManagedBatch(project,edits,(file,text,options)=>{
  atomic(file,text,options);
  if(text.includes('9000'))put(files[1],'independent user edit');
 }),/BATCH_RESTORED/);
 assert.deepEqual(state(),[originals[0],'independent user edit']);
 assert.equal(fs.existsSync(managedJournal(project)),false);
});

test('a process that exits after its first replacement leaves a recoverable durable journal',t=>{
 const {project,state}=fixture(t);
 const child=spawnSync(process.execPath,['--input-type=module','-e',[
  'import {applyManagedBatch} from '+JSON.stringify(new URL('../lib/managed-edit-batch.mjs',import.meta.url).href)+';',
  'import {atomic} from '+JSON.stringify(new URL('../lib/io.mjs',import.meta.url).href)+';',
  'applyManagedBatch(process.argv[1],'+JSON.stringify(edits)+',(file,text,options)=>{atomic(file,text,options);process.exit(41);});',
 ].join(''),project],{encoding:'utf8',timeout:20000});
 assert.equal(child.status,41,child.stderr);
 assert.deepEqual(state(),['export const total=9000;\n',originals[1]]);
 assert.throws(()=>applyManagedBatch(project,edits),/RECOVERY_REQUIRED/);
 assert.deepEqual(recoverManagedBatch(project),{result:'MANAGED_DEVELOPMENT_BATCH_RESTORED'});
 assert.deepEqual(state(),originals);
 assert.deepEqual(recoverManagedBatch(project),{result:'NO_INTERRUPTED_MANAGED_EDIT'});
});

test('recovery keeps a new user edit and retains the journal until that conflict is reconciled',t=>{
 const {project,put,state}=fixture(t);
 assert.throws(()=>applyManagedBatch(project,edits,(file,text,options)=>{
  if(file.endsWith(files[1])){
   put(files[0],'independent new content');
   throw Error('save failed');
  }
  atomic(file,text,options);
 }),/RECOVERY_REQUIRED/);
 assert.deepEqual(recoverManagedBatch(project),{result:'MANAGED_DEVELOPMENT_RECOVERY_REQUIRES_REVIEW',conflicts:[files[0]]});
 assert.deepEqual(state(),['independent new content',originals[1]]);
 assert.ok(fs.existsSync(managedJournal(project)));
 assert.deepEqual(recoverManagedBatch(project,undefined,{keepCurrent:true}),{
  result:'MANAGED_DEVELOPMENT_RECOVERED_KEEPING_USER_EDITS',preserved:[files[0]],
 });
 assert.deepEqual(state(),['independent new content',originals[1]]);
 assert.equal(fs.existsSync(managedJournal(project)),false);
});
