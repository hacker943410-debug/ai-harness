import fs from 'node:fs';
import path from 'node:path';
import {largeProjectFiles} from './check-diagnostics.mjs';
import {atomic, fileHashWithStat, fileStamp, noLinks, portableContext, projectSlot} from './io.mjs';

const limit = 8 * 1024 * 1024;
const digestPattern = /^[a-f0-9]{64}$/;

function load(file, manifest) {
 try {
  noLinks(file);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) return new Map();
  const input = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (input.schema !== 1 || input.manifest !== manifest || !Array.isArray(input.files)) return new Map();
  return new Map(input.files.filter(row => Array.isArray(row) && typeof row[0] === 'string' &&
   typeof row[1]?.stamp === 'string' && digestPattern.test(row[1]?.hash)));
 } catch {
  return new Map();
 }
}

// These digests are advisory. Required checks and full progress always
// read file contents using their existing verification paths.
export function leanProgressReads(h, project, state) {
 if (!state?.todo?.baseline || state.finished || state.todo.baseline.entries.length < largeProjectFiles) return null;
 const manifest = portableContext().manifestSha256;
 const file = path.join(projectSlot(h, project), 'progress-file-cache.json');
 const previous = load(file, manifest);
 const files = new Map();
 let reusedFiles = 0, readFiles = 0, contentBytes = 0;
 function read(full) {
  const relative = path.relative(project, full);
  const saved = files.get(relative) ?? previous.get(relative);
  if (saved) {
   const stat = fs.lstatSync(full, {bigint:true});
   if (stat.isFile() && stat.ino !== 0n && saved.stamp === fileStamp(stat)) {
    if (!files.has(relative)) reusedFiles++;
    files.set(relative,saved);
    return {hash:saved.hash, stat};
   }
  }
  const result = fileHashWithStat(full);
  readFiles++;
  contentBytes += Number(result.stat.size);
  files.set(relative, {stamp:fileStamp(result.stat), hash:result.hash});
  return result;
 }
 function save() {
  if (files.size === 0) return;
  const changed = files.size !== previous.size || readFiles > 0;
  if (changed) {
   try {
    const bytes = JSON.stringify({schema:1, manifest, files:[...files]});
    if (Buffer.byteLength(bytes) <= limit) atomic(file,bytes);
   } catch {
    // A missing or unavailable cache only affects the next lean query.
   }
  }
  return {mode:reusedFiles ? 'SNAPSHOT_REUSED' : 'CONTENT_RECHECKED', reusedFiles, readFiles, contentBytes,
   ...(reusedFiles ? {unchecked:['REUSED_FILE_CONTENT'], message:'같은 경로와 파일 속성의 지난 지문을 사용했습니다. 본문 재확인은 progress --full을 실행하세요.'} : {})};
 }
 return {read, save};
}
