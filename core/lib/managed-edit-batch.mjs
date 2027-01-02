import fs from 'node:fs';
import path from 'node:path';
import {atomic, hash, noLinks, readJson, safeText, projectSlot} from './io.mjs';
import {pathKey, validateTodoPath} from './project-fingerprint.mjs';

const batchLimit = 64 * 1024;

export function managedSourcePath(project, input) {
 const relative = validateTodoPath(project, input);
 if (relative !== input || relative.split('/').some(part => part.startsWith('.') || /^(?:AGENTS|CLAUDE|GEMINI|JHarness)(?:\.|$)/i.test(part)))
  throw Error('MANAGED_DEVELOPMENT_FILE_OUTSIDE_CONTRACT');
 const file = path.join(project, relative);
 noLinks(file);
 const stat = fs.lstatSync(file, {bigint:true});
 if (!stat.isFile() || stat.nlink !== 1n || fs.realpathSync.native(file) !== file)
  throw Error('MANAGED_DEVELOPMENT_FILE_IDENTITY_UNVERIFIED');
 return file;
}

function contents(project, relative) {
 const file = managedSourcePath(project, relative);
 const bytes = fs.readFileSync(file);
 if (bytes.length > batchLimit || bytes.includes(0)) throw Error('MANAGED_DEVELOPMENT_TEXT_REQUIRED');
 const text = new TextDecoder('utf8', {fatal:true,ignoreBOM:true}).decode(bytes);
 if (text.trim()) safeText(text);
 return {file,text};
}

export function managedJournal(project) {
 const file = path.join(projectSlot(project,project),'managed-edit-journal.json');
 noLinks(file);
 return file;
}

function validateEntries(project, entries) {
 if (!Array.isArray(entries) || !entries.length || entries.length > 8 ||
     new Set(entries.map(entry=>pathKey(entry.path))).size !== entries.length)
  throw Error('MANAGED_DEVELOPMENT_JOURNAL_INVALID');
 let size = 0;
 for (const entry of entries) {
  validateTodoPath(project,entry.path);
  for (const text of [entry.before,entry.after]) {
   if (typeof text !== 'string') throw Error('MANAGED_DEVELOPMENT_JOURNAL_INVALID');
   if (text.trim()) safeText(text);
   size += Buffer.byteLength(text);
  }
 }
 if (size > batchLimit) throw Error('MANAGED_DEVELOPMENT_BATCH_LIMIT');
}

function restore(project, entries, write) {
 const conflicts = [], blocked = [];
 for (const entry of [...entries].reverse()) {
  try {
   const current=contents(project,entry.path);
   if (current.text === entry.before) continue;
   if (current.text !== entry.after) {conflicts.push(entry.path);continue;}
   write(current.file,entry.before,{
    retrySharing:true, durable:true,
    beforeReplace:()=>assertContents(project,entry.path,entry.after),
   });
  } catch {
   blocked.push(entry.path);
  }
 }
 return {conflicts,blocked};
}

function assertContents(project,relative,expected) {
 if (contents(project,relative).text !== expected) throw Error('MANAGED_DEVELOPMENT_CONCURRENT_EDIT');
}

export function prepareManagedEdits(changes,read) {
 return changes.map(change=>{
  const text=read(change.file);
  const at=text.indexOf(change.before);
  if (at<0 || at!==text.lastIndexOf(change.before)) throw Error('MANAGED_DEVELOPMENT_EDIT_ANCHOR_NOT_UNIQUE');
  return {path:change.file,before:text,after:text.slice(0,at)+change.after+text.slice(at+change.before.length)};
 });
}

export function applyManagedBatch(project, changes, write=atomic, beforeApply, authorize) {
 if(fs.existsSync(managedJournal(project)))throw Error('MANAGED_DEVELOPMENT_RECOVERY_REQUIRED');
 const entries=prepareManagedEdits(changes,file=>contents(project,file).text);
 beforeApply?.(entries);
 return writeManagedBatch(project,entries,write,authorize);
}

export function restoreManagedSources(project,entries){
 return writeManagedBatch(project,entries.map(({path,before,after})=>({path,before:after,after:before})),atomic);
}

function writeManagedBatch(project,entries,write,authorize){
 const journal=managedJournal(project);
 if (fs.existsSync(journal)) throw Error('MANAGED_DEVELOPMENT_RECOVERY_REQUIRED');
 validateEntries(project,entries);
 const attempted=[];
 const save=()=>atomic(journal,JSON.stringify({schema:1,entries,attempted})+'\n',{durable:true});
 save();
 try {
  for (const entry of entries) {
   assertContents(project,entry.path,entry.before);
   attempted.push(entry.path);
   save();
   authorize?.(entry.path);
   write(managedSourcePath(project,entry.path),entry.after,{
    retrySharing:true,durable:true,
    beforeReplace:()=>{
     assertContents(project,entry.path,entry.before);
     authorize?.(entry.path);
    },
   });
  }
  for (const entry of entries) assertContents(project,entry.path,entry.after);
  fs.unlinkSync(journal);
  return entries.map(entry=>({file:entry.path,sha256:hash(entry.after)}));
 } catch (error) {
  const result=restore(project,entries.filter(entry=>attempted.includes(entry.path)),write);
  if (result.conflicts.length||result.blocked.length)throw Error('MANAGED_DEVELOPMENT_RECOVERY_REQUIRED',{cause:error});
  fs.unlinkSync(journal);
  throw Error('MANAGED_DEVELOPMENT_BATCH_RESTORED',{cause:error});
 }
}

export function recoverManagedBatch(project, write=atomic, {allowed,keepCurrent=false}={}) {
 const journal=managedJournal(project);
 if (!fs.existsSync(journal)) return {result:'NO_INTERRUPTED_MANAGED_EDIT'};
 if (fs.statSync(journal).size > 400 * 1024) throw Error('MANAGED_DEVELOPMENT_JOURNAL_INVALID');
 const data=readJson(journal);
 if (data?.schema !== 1) throw Error('MANAGED_DEVELOPMENT_JOURNAL_INVALID');
 validateEntries(project,data.entries);
 if(allowed && data.entries.some(entry=>!allowed.includes(entry.path)))throw Error('MANAGED_DEVELOPMENT_RECOVERY_SCOPE_CHANGED');
 if (!Array.isArray(data.attempted) || new Set(data.attempted).size !== data.attempted.length ||
     data.attempted.some((file,i)=>file!==data.entries[i]?.path)) throw Error('MANAGED_DEVELOPMENT_JOURNAL_INVALID');
 const {conflicts,blocked}=restore(project,data.entries.slice(0,data.attempted.length),write);
 if (blocked.length || conflicts.length&&!keepCurrent) {
  return {result:'MANAGED_DEVELOPMENT_RECOVERY_REQUIRES_REVIEW',conflicts:[...conflicts,...blocked]};
 }
 fs.unlinkSync(journal);
 if (conflicts.length)return {result:'MANAGED_DEVELOPMENT_RECOVERED_KEEPING_USER_EDITS',preserved:conflicts};
 return {result:'MANAGED_DEVELOPMENT_BATCH_RESTORED'};
}
