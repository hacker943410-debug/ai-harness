import fs from 'node:fs';
import path from 'node:path';
import {fileChecks, largeProjectFiles} from './check-diagnostics.mjs';
import {credentialPathName, fileHash, fileHashWithStat, hash, portableContext, sameFileStat, scopedFingerprint} from './io.mjs';

const defaultExclusions = ['.git', 'node_modules', '.jh-artifacts'];
const cacheFolders = ['.pytest_cache', '__pycache__', '.mypy_cache', '.ruff_cache'];
const privateFolders = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.codex', '.gemini']);

export const pathKey = relative => process.platform === 'win32' ? relative.toLowerCase() : relative;
export function isWithin(relative, scope) {
 return relative === scope || relative.startsWith(scope + '/');
}

function runtimePath(project) {
 const runtime = portableContext()?.root;
 if (!runtime) return null;
 const relative = path.relative(project, runtime).replaceAll('\\', '/');
 return !relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)
  ? null : pathKey(relative);
}

function isTodoExcluded(runtime, relative, name) {
 const key = pathKey(relative);
 return credentialPathName(name) || defaultExclusions.includes(pathKey(name)) ||
  privateFolders.has(name.toLowerCase()) || isWithin(key, 'dist') ||
  Boolean(runtime && isWithin(key, runtime));
}

export function validateTodoPath(project, input) {
 if (typeof input !== 'string' || input.length > 500 || /[:*?"<>|\u0000-\u001f]/.test(input))
  throw Error('TODO_PROJECT_RELATIVE_PATH_REQUIRED');
 const relative = input.replaceAll('\\', '/').replace(/\/$/, '');
 const parts = relative.split('/');
 if (parts.some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part)))
  throw Error('TODO_PROJECT_RELATIVE_PATH_REQUIRED');
 const runtime = runtimePath(project);
 if (portableContext()?.isChangeExcluded(relative))
  throw Error('TODO_SCOPE_MUST_USE_MONITORED_PATHS');
 if (parts.some((name, index) => cacheFolders.includes(pathKey(name)) ||
  isTodoExcluded(runtime, parts.slice(0, index + 1).join('/'), name)))
  throw Error('TODO_SCOPE_MUST_USE_MONITORED_PATHS');
 return relative;
}

function fileEntries(project, todo, digestFile, includeFile) {
 const root = fs.realpathSync(project);
 const context = portableContext();
 const portable = Boolean(context);
 const excluded = portable ? defaultExclusions : [...defaultExclusions, 'data'];
 const tracksTodos = todo || context?.projectBinding === 'BOUND_VERIFIED';
 const runtime = todo ? runtimePath(root) : null;
 const independent = context?.changeExclusions() ?? [];
 // These are resolved directory entry names. A Windows directory can opt in
 // to case sensitivity, so folding them could hide a different application.
 const skipRoots = new Set(independent);
 const rows = [];
 function walk(folder) {
  for (const item of fs.readdirSync(folder, {withFileTypes: true})) {
   const full = path.join(folder, item.name);
   const relative = path.relative(root, full).replaceAll('\\', '/');
   if (tracksTodos && item.isDirectory() && cacheFolders.includes(pathKey(item.name))) continue;
   if (todo ? isTodoExcluded(runtime, relative, item.name) :
    excluded.includes(item.name) || credentialPathName(item.name) ||
    (portable && relative === 'dist' && item.isDirectory())) continue;
   if (item.isSymbolicLink()) throw Error('PROJECT_LINK_REQUIRES_REVIEW');
   if (folder === root && item.isDirectory() && skipRoots.has(item.name)) continue;
   if (item.isDirectory()) walk(full);
   else if (item.isFile()) {
    // Keep walking every directory so a scope filter never hides a link.
    if (includeFile && !includeFile(relative)) continue;
    // A Todo needs complete snapshots on resume and the same coverage during verification.
    if (!tracksTodos && rows.length > 10000) throw Error('PROJECT_TOO_LARGE_NEEDS_TARGETED_VERIFICATION');
    rows.push([relative, digestFile(full, relative)]);
   }
  }
 }
 walk(root);
 rows.sort((a, b) => a[0].localeCompare(b[0], 'en'));
 return {rows, excluded: [...excluded,...independent.map(name => '/'+name+'/')], portable, excludeCaches: tracksTodos};
}

export function fingerprint(project, observedFiles) {
 const start = performance.now();
 let reused = 0;
 function report(result) {
  fileChecks.publish({kind:'verification',files:result.files,ms:Math.round(performance.now()-start),reused});
  return result;
 }
 // Walk the verification scope independently. Share content only with the Todo
 // snapshot taken in this pass, after checking the path and file identity again.
 function digestFile(full) {
  const observed = observedFiles?.get(full);
  if (observed) {
   const current = fs.lstatSync(full, {bigint: true});
   if (!current.isFile()) throw Error('FINGERPRINT_REQUIRES_REGULAR_FILE');
   if (sameFileStat(current, observed.stat)) {
    reused++;
    return observed.hash;
   }
  }
  return fileHash(full);
 }
 if (portableContext()) {
  const scoped = scopedFingerprint(project, digestFile);
  if (scoped) return report(scoped);
 }
 const {rows, excluded, portable, excludeCaches} = fileEntries(project, false, digestFile);
 return report({
  sha256: hash(JSON.stringify(rows)), files: rows.length,
  exclusions: [...excluded, ...(portable ? ['/dist/'] : []), ...(excludeCaches ? cacheFolders : []), 'credential-like filenames'],
 });
}

function fileStamp(stat) {
 return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
}

// A metadata match is only a hint for progress. It cannot certify a content hash.
export function todoMetadataMatches(project, expected) {
 const start = performance.now();
 const {rows} = fileEntries(project, true, full => {
  const stat = fs.lstatSync(full, {bigint: true});
  if (!stat.isFile()) throw Error('FINGERPRINT_REQUIRES_REGULAR_FILE');
  return fileStamp(stat);
 });
 const matches = hash(JSON.stringify(rows)) === expected;
 fileChecks.publish({kind:'metadata',files:rows.length,ms:Math.round(performance.now()-start),matches});
 return matches;
}

export function todoSnapshot(project, observedFiles, checkpoint, previous) {
 const start = performance.now();
 const stamps = checkpoint && new Map();
 const {rows} = fileEntries(project, true, (full, relative) => {
  const observed = fileHashWithStat(full);
  observedFiles?.set(full, observed);
  stamps?.set(relative, fileStamp(observed.stat));
  return observed.hash;
 });
 const ms = Math.round(performance.now()-start);
 const previousMs = previous?.contentCheckMs;
 fileChecks.publish({kind:'todo',files:rows.length,ms,
  ...(Number.isSafeInteger(previousMs) && previousMs > 0 ? {previousMs} : {})});
 if (checkpoint) checkpoint.contentCheckMs = ms;
 if (checkpoint && rows.length >= largeProjectFiles) {
  checkpoint.files = rows.length;
  checkpoint.metadataSha256 = hash(JSON.stringify(rows.map(([name]) => [name, stamps.get(name)])));
  checkpoint.checkedUtc = new Date().toISOString();
 }
 return {sha256: hash(JSON.stringify(rows)), entries: rows};
}

export function pathsChanged(baseline, snapshot) {
 if (!baseline || !snapshot || baseline.sha256 === snapshot.sha256) return [];
 return changedEntries(baseline.entries, snapshot.entries);
}

export function todoChangesOutsideScope(project, baseline, inScope) {
 const start = performance.now();
 const outside = file => !inScope(file);
 const {rows} = fileEntries(project, true, fileHash, outside);
 fileChecks.publish({kind:'outside',files:rows.length,ms:Math.round(performance.now()-start)});
 return changedEntries(baseline.entries.filter(([file]) => outside(file)), rows);
}

function changedEntries(previousEntries, currentEntries) {
 const before = new Map(previousEntries.map(([file, digest]) => [pathKey(file), [file, digest]]));
 const changed = [];
 for (const [file, digest] of currentEntries) {
  const key = pathKey(file);
  const previous = before.get(key);
  if (!previous || previous[0] !== file || previous[1] !== digest) changed.push(file);
  before.delete(key);
 }
 return [...changed, ...Array.from(before.values(), row => row[0])].sort((a, b) => a.localeCompare(b, 'en'));
}
