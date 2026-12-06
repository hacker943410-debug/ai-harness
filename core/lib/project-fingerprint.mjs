import fs from 'node:fs';
import path from 'node:path';
import {credentialPathName, fileHash, hash, portableContext, scopedFingerprint} from './io.mjs';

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
 if (parts.some((name, index) => cacheFolders.includes(pathKey(name)) ||
  isTodoExcluded(runtime, parts.slice(0, index + 1).join('/'), name)))
  throw Error('TODO_SCOPE_MUST_USE_MONITORED_PATHS');
 return relative;
}

function fileEntries(project, todo) {
 const root = fs.realpathSync(project);
 const context = portableContext();
 const portable = Boolean(context);
 const excluded = portable ? defaultExclusions : [...defaultExclusions, 'data'];
 const excludeCaches = todo || context?.projectBinding === 'BOUND_VERIFIED';
 const runtime = todo ? runtimePath(root) : null;
 const rows = [];
 function walk(folder) {
  for (const item of fs.readdirSync(folder, {withFileTypes: true})) {
   const full = path.join(folder, item.name);
   const relative = path.relative(root, full).replaceAll('\\', '/');
   if (excludeCaches && item.isDirectory() && cacheFolders.includes(pathKey(item.name))) continue;
   if (todo ? isTodoExcluded(runtime, relative, item.name) :
    excluded.includes(item.name) || credentialPathName(item.name) ||
    (portable && relative === 'dist' && item.isDirectory())) continue;
   if (item.isSymbolicLink()) throw Error('PROJECT_LINK_REQUIRES_REVIEW');
   if (item.isDirectory()) walk(full);
   else if (item.isFile()) {
    if (rows.length > 10000) throw Error('PROJECT_TOO_LARGE_NEEDS_TARGETED_VERIFICATION');
    rows.push([relative, fileHash(full)]);
   }
  }
 }
 walk(root);
 rows.sort((a, b) => a[0].localeCompare(b[0], 'en'));
 return {rows, excluded, portable, excludeCaches};
}

export function fingerprint(project) {
 if (portableContext()) {
  const scoped = scopedFingerprint(project);
  if (scoped) return scoped;
 }
 const {rows, excluded, portable, excludeCaches} = fileEntries(project, false);
 return {
  sha256: hash(JSON.stringify(rows)), files: rows.length,
  exclusions: [...excluded, ...(portable ? ['/dist/'] : []), ...(excludeCaches ? cacheFolders : []), 'credential-like filenames'],
 };
}

export function todoSnapshot(project) {
 const {rows} = fileEntries(project, true);
 return {sha256: hash(JSON.stringify(rows)), entries: rows};
}

export function pathsChanged(baseline, snapshot) {
 if (!baseline || !snapshot || baseline.sha256 === snapshot.sha256) return [];
 const before = new Map(baseline.entries.map(([file, digest]) => [pathKey(file), [file, digest]]));
 const changed = [];
 for (const [file, digest] of snapshot.entries) {
  const key = pathKey(file);
  const previous = before.get(key);
  if (!previous || previous[0] !== file || previous[1] !== digest) changed.push(file);
  before.delete(key);
 }
 return [...changed, ...Array.from(before.values(), row => row[0])].sort((a, b) => a.localeCompare(b, 'en'));
}
