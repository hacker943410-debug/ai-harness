import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomic,noLinks,projectSlot} from './io.mjs';
import {linuxProcessGroupStopped,terminationUnconfirmed} from './owned-process-tree.mjs';

function ownerFor(file) {
 noLinks(file);
 return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function assertStopped(owner) {
 const pid = Number(owner.trim().split(/\s+/)[0]);
 if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647) throw Error('WORKFLOW_LOCK_OWNER_UNKNOWN');
 try { process.kill(pid, 0); }
 catch (error) {
  if (error.code === 'ESRCH') return;
  throw error;
 }
 throw Error('WORKFLOW_OWNER_STILL_RUNNING');
}

function claim(file) {
 noLinks(file);
 const fd = fs.openSync(file, 'wx', 0o600);
 const owner = process.pid + ' ' + randomUUID() + '\n';
 try { fs.writeFileSync(fd, owner); }
 catch (error) { fs.closeSync(fd); fs.unlinkSync(file); throw error; }
 fs.closeSync(fd);
 return owner;
}

function removeClaim(file, owner) {
 if (ownerFor(file) !== owner) throw Error('WORKFLOW_LOCK_CHANGED');
 fs.unlinkSync(file);
}

function withLock(h, project, name, mutate) {
 const slot = projectSlot(h, project);
 const lock = path.join(slot, name+'.lock');
 fs.mkdirSync(slot, {recursive: true});
 let owner;
 try { owner = claim(lock); }
 catch (error) {
  if (error.code === 'EEXIST') throw Error(name==='workflow'?'WORKFLOW_BUSY: retry or run todo recover after an interruption':'MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED');
  throw error;
 }
 const unconfirmedGroups=new Set();
 const retainForLinuxGroup=pid=>{
  if(unconfirmedGroups.has(pid))return;
  unconfirmedGroups.add(pid);
  const next=owner+`linux-process-group ${pid}\n`;
  atomic(lock,next,{durable:true,beforeReplace:()=>{
   if(ownerFor(lock)!==owner)throw Error('WORKFLOW_LOCK_CHANGED');
  }});
  owner=next;
 };
 const release=()=>{if(!unconfirmedGroups.size)removeClaim(lock,owner);};
 let result;
 try {
  const upgrade = path.join(slot, 'upgrades', 'upgrade.lock');
  if (fs.existsSync(upgrade)) throw Error('UPGRADE_IN_PROGRESS_OR_RECOVERY_REQUIRED');
  result = mutate(retainForLinuxGroup);
 } catch (error) {
  release();
  throw error;
 }
 // The resume scan may still be reading the saved scope. Keep the same lock
 // until all readers settle, including when one of the readers fails.
 if (result instanceof Promise) return result.finally(release);
 release();
 return result;
}

function recoverLock(h, project, name) {
 const slot = projectSlot(h, project);
 const lock = path.join(slot, name+'.lock');
 const recovery = path.join(slot, name+'.recover.lock');
 const previous = ownerFor(recovery);
 if (previous !== null) {
  assertStopped(previous);
  removeClaim(recovery, previous);
 }
 if (ownerFor(lock) === null) return {result: previous===null?'NO_INTERRUPTED_WORKFLOW':'WORKFLOW_LOCK_RECOVERED'};
 const guard = claim(recovery);
 try {
  const owner = ownerFor(lock);
  if (owner === null) return {result: 'NO_INTERRUPTED_WORKFLOW'};
  assertStopped(owner);
  for(const line of owner.trim().split('\n').slice(1)){
   const group=/^linux-process-group ([1-9]\d*)$/.exec(line);
   if(!group||!linuxProcessGroupStopped(Number(group[1])))throw Error(terminationUnconfirmed);
  }
  removeClaim(lock, owner);
  return {result: 'WORKFLOW_LOCK_RECOVERED'};
 } finally { removeClaim(recovery, guard); }
}

export const withWorkflowLock = (h,project,mutate) => withLock(h,project,'workflow',mutate);
export const withManagedDevelopmentLock = (project,mutate) => withLock(project,project,'managed-development',mutate);
export const recoverWorkflowLock = (h,project) => recoverLock(h,project,'workflow');
export const recoverManagedDevelopmentLock = project => recoverLock(project,project,'managed-development');
