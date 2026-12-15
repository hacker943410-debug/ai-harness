import fs from 'node:fs';
import path from 'node:path';
import {createHash, hash, randomUUID} from 'node:crypto';
import {contained, existingSource, sha256} from './portable-context.mjs';
import {relatedTerms} from './related-terms.mjs';
import {archiveFolder, archivedPath, inTree, readinessSettings, digest as fileDigest, digestHandle, projectTextFiles, sourcePathSample} from './structure.mjs';

const schema = 4;
const cachePath = '.jh-artifacts/j-harness-core/code-map/index.json';
const excludedMapFile = /(?:^|\/)(?:(?:AGENTS|CLAUDE|GEMINI|JHarness-README)\.md|(?:run|build)\.log)$/i;
const summaryPrefix = '{"schema":' + schema + ',"summary":';
const maxLegacyIndexBytes = 256 * 1024;
const maxTerms = 8;
const maxWords = 2000;
const maxSymbols = 120;
const tokenize = text => [...new Set(text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}_]{2,}/gu)??[])];
const wordKey = word => hash('sha256',word).slice(0,24);
const scriptFile = /\.[cm]?[jt]sx?$/i;
const dartFile = /\.dart$/i;
const dartSymbol = /^\s*(?:(?:abstract|base|final|interface|sealed|mixin)\s+)*(?:class|enum|mixin|extension(?:\s+type)?)\s+(?!on\b)([\p{L}_$][\p{L}\p{N}_$]*)/u;
const compoundKey = /^[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)+$/u;
const assignment = /^\s*(?:export\s+)?(?:(?:const|let|var)\s+)?(?:[\p{L}\p{N}_$]+\s*\.\s*)*([\p{L}\p{N}_$]+)\s*=\s*/u;
const functionValue = /^(?:async\s+)?(?:function\b|(?:\([^)]*\)|[\p{L}\p{N}_$]+)\s*=>)/u;
const regexLiteral = /\/(?:\\.|[^/\\[]|\[(?:\\.|[^\]\\])*\])+\/[a-z]*/y;
const symbol = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:(?:def|function|class|struct|interface|func)\s+([\p{L}\p{N}_-]+)|(?:const|let|var)\s+([\p{L}\p{N}_-]+)\s*=\s*(?:async\s*)?\()/u;
const signature = name => name.replace(/[._-](?:test|spec)$/i,'').replace(/^test[_-]/i,'').toLowerCase();
export const isTestPath = file => /(?:^|\/)tests\//i.test(file) || /(?:^|\/)test[_-]|[._-](?:test|spec)\.[^/]+$/i.test(file);
export const isCurrentTest = file => isTestPath(file) && !archiveFolder.test(file) &&
  !/(?:^|\/)(?:scratch|temp|tmp)\//i.test(file);
const appScope = file => {
  const boundary=file.search(/(?:^|\/)(?:src|tests|docs|scripts)\//);
  return boundary<0?'':file.slice(0,boundary);
};

const configuredTest=(file,rules)=>rules.sources.some(row=>row.tests&&inTree(file,row.tests));
function collectTestImports(file, text, targets) {
  // Only store hashes of literal relative module references.
  const imports=/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/g;
  for (const match of text.matchAll(imports)) {
    targets.add(wordKey(path.posix.join(path.posix.dirname(file),match[1])));
  }
}

function* largeTextBlocks(filename, digest) {
  const buffer = Buffer.allocUnsafe(128 * 1024);
  const decoder = new TextDecoder('utf-8', {ignoreBOM: true});
  const handle = fs.openSync(filename, 'r');
  try {
    let pending = '';
    let count;
    while ((count = fs.readSync(handle, buffer)) > 0) {
      const bytes = buffer.subarray(0, count);
      if (bytes.includes(0)) {
        yield null;
        return;
      }
      digest.update(bytes);
      pending += decoder.decode(bytes, {stream: true});
      let end = pending.lastIndexOf('\n') + 1;
      if (!end && pending.length > buffer.length) {
        // Bound even a single minified line. Carry a token across the read boundary.
        const tail = pending.slice(-512);
        const separator = tail.search(/[^\p{L}\p{N}_]/u);
        end = pending.length - tail.length + separator + 1;
      }
      if (end) {
        yield pending.slice(0, end);
        pending = pending.slice(end);
      }
    }
    yield pending + decoder.decode();
  } finally {
    fs.closeSync(handle);
  }
}

function declarationName(code, script) {
  if (script?.dart) return dartSymbol.exec(code)?.[1];
  const match = symbol.exec(code);
  if (match) return match[1] ?? match[2];
  if (!script) return;
  const target = assignment.exec(code);
  if (target && functionValue.test(code.slice(target[0].length))) return target[1];
}

// Mask comments and quoted text only for declaration detection. Text search uses the original line.
function scriptCode(line, state, continued) {
  // Block comments, templates, Dart triple quotes and escaped strings can span lines.
  if (!continued && !state.escaped && state.end.length !== 3 && state.end !== '*/' && state.end !== '`') state.end = '';
  if (state.end === '//') return '';
  let code = '', start = 0;
  const offset = continued && state.escaped ? 1 : 0;
  state.escaped = false;
  for (let i = offset; i < line.length; i++) {
    const char = line[i];
    if (state.end) {
      if (state.dart && state.end === '*/' && line.startsWith('/*', i)) {
        state.depth++;
        i++;
      } else if (state.end !== '*/' && !state.raw && char === '\\') {
        i++;
        state.escaped = i === line.length;
      } else if (line.startsWith(state.end, i)) {
        i += state.end.length - 1;
        if (state.dart && state.end === '*/' && --state.depth > 0) continue;
        state.end = '';
        start = i + 1;
      }
      continue;
    }
    if (char === '/' && line[i + 1] === '/') {
      state.end = '//';
      return code + line.slice(start, i);
    }
    if (char === '/' && line[i + 1] === '*') {
      code += line.slice(start, i) + ' ';
      state.end = '*/';
      state.depth = 1;
      i++;
    } else if (!state.dart && char === '/') {
      // Quotes and comment markers inside a regular expression are literal characters.
      let previous = i - 1;
      while (previous >= 0 && /\s/.test(line[previous])) previous--;
      if (previous < 0 || '=(:,[!&|?{;>'.includes(line[previous]) || line.endsWith('return', previous + 1)) {
        regexLiteral.lastIndex = i;
        if (regexLiteral.test(line)) i = regexLiteral.lastIndex - 1;
      }
    } else if (char === '"' || char === "'" || char === '`') {
      code += line.slice(start, i) + ' ';
      state.raw = state.dart && line[i-1] === 'r' && !/[\p{L}\p{N}_$]/u.test(line[i-2] ?? '');
      state.end = state.dart && line.startsWith(char.repeat(3), i) ? char.repeat(3) : char;
      i += state.end.length - 1;
    }
  }
  return state.end ? code : code + line.slice(start);
}

// The literal is query-local. Never put it, or the matching text, in an index row.
function literalLine(text, {needle, keyPattern}) {
  const normalized = text.toLowerCase().normalize('NFKC');
  const offset = keyPattern ? normalized.search(keyPattern) : normalized.indexOf(needle);
  if (offset < 0) return;
  let line = 1;
  for (let i = 0; i < offset; i++) if (normalized[i] === '\n') line++;
  return line;
}

// Older index rows have the same bounds but no explicit partial marker.
const partialSummary = row => row.partial || row.words.length >= maxWords || row.symbols.length >= maxSymbols;

function summarize(file, blocks, terms, cached, query, customTest) {
  const {needle,related}=query??{};
  let candidate;
  const complete = cached && !partialSummary(cached);
  const words = new Map(), symbols = [], imports = new Set();
  const dart = dartFile.test(file);
  const script = dart || scriptFile.test(file) ? {dart, end: '', escaped: false} : null;
  // Overflow matches are query-specific and must not be written into the cache.
  const overflow = {words: new Map(), symbols: new Map()};
  let firstLine = 1, continued = false, literal, tail = '';
  for (const text of blocks) {
    if (text === null) return null;
    if (related && !literal) {
      const hit=related(text);
      if (hit && (!candidate || candidate.terms.length<hit.terms.length))
        candidate={...hit,line:firstLine+hit.line-1};
    }
    if (needle && !literal) {
      const line = literalLine(tail + text, query);
      if (line) literal = firstLine + line - 1;
      // Block boundaries can split a token on a single long line.
      tail = text.endsWith('\n') ? '' : text.slice(-needle.length);
    }
    if (complete) {
      // The hash and literal are all we need for a warm, fully indexed large file.
      if (!literal) for (let i = 0; i < text.length; i++) if (text[i] === '\n') firstLine++;
      continue;
    }
    if (!cached && (customTest || isTestPath(file))) collectTestImports(file, text, imports);
    const lines = text.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const number = firstLine + index;
      const continuation = continued && index === 0;
      // A line without a query term can open or close a multi-line comment.
      const code = script ? scriptCode(line, script, continuation) : line;
      if (cached) {
        const normalized = line.toLowerCase().normalize('NFKC');
        if (!terms.some(term => normalized.includes(term))) continue;
      }
      const name = continuation ? undefined : declarationName(code, script);
      if (name && !cached && symbols.length < maxSymbols) {
        symbols.push({name, line: number});
      } else if (name) {
        for (const term of terms) {
          if (!overflow.symbols.has(term) && name.toLowerCase().includes(term)) {
            overflow.symbols.set(term, {name, line: number});
          }
        }
      }
      for (const word of tokenize(line)) {
        if (cached || words.size >= maxWords) {
          if (terms.includes(word) && !overflow.words.has(word)) overflow.words.set(word, number);
          continue;
        }
        const key = wordKey(word);
        if (!words.has(key)) words.set(key, number);
      }
    }
    firstLine += lines.length - 1;
    continued = !text.endsWith('\n');
  }
  if (cached) return {row: cached, overflow, literal, candidate};
  const row = {words: [...words], symbols, imports: [...imports]};
  if(customTest)row.configuredTest=true;
  if (words.size === maxWords || symbols.length === maxSymbols) row.partial = true;
  return {row, overflow, literal, candidate};
}

function scanLargeFile(filename, file, terms, cached, query, customTest) {
  const digest = createHash('sha256');
  const entry = summarize(file, largeTextBlocks(filename, digest), terms, cached, query, customTest);
  if (!entry) return null;
  const hash = digest.digest('hex');
  // Discard the query-only pass if the cached summary is stale.
  if (cached && hash !== cached.hash) return scanLargeFile(filename, file, terms, null, query, customTest);
  entry.row.hash = hash;
  return entry;
}

function indexFile(filename, file, large, cached, terms, query, customTest) {
  const partial = cached && partialSummary(cached);
  if (large) {
    if (partial || query) return scanLargeFile(filename, file, terms, cached, query, customTest);
    if (cached && fileDigest(filename) === cached.hash) return {row: cached};
    return scanLargeFile(filename, file, terms, null, undefined, customTest);
  }
  const bytes = fs.readFileSync(filename);
  if (bytes.includes(0)) return null;
  const hash = sha256(bytes);
  if (cached?.hash === hash && !partial) {
    if (!query) return {row:cached};
    const text=bytes.toString('utf8');
    const literal=literalLine(text,query);
    return {row:cached,literal,candidate:!literal && query.related?.(text)};
  }
  const entry = summarize(file, [bytes.toString('utf8')], terms, cached?.hash === hash ? cached : null, query, customTest);
  entry.row.hash = hash;
  return entry;
}

function parseCache(text, {preflight = false} = {}) {
  const data = JSON.parse(text);
  // 8.3.11 stores content hashes but has older symbol and size limits. Use
  // these rows only to flag a gap. A real search must rebuild them.
  if ((data?.schema === schema || (preflight && data?.schema === 3)) &&
      data.rows && typeof data.rows === 'object' && !Array.isArray(data.rows)) return data;
  return null;
}

function readCache(file) {
  try {
    const data=parseCache(fs.readFileSync(file,'utf8'));
    // File hashes alone cannot detect a damaged line number or missing symbol
    // in an otherwise valid JSON index. Check the rows only on an actual search.
    if (!data || data.summary?.rowsSha256 !== sha256(JSON.stringify(data.rows))) return null;
    return data;
  }
  catch { return null; }
}

function validRow(row) {
  const line = n => Number.isSafeInteger(n) && n > 0;
  const token = value => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value);
  return typeof row?.hash === 'string' && /^[0-9a-f]{64}$/.test(row.hash) &&
    Array.isArray(row.words) && row.words.length <= maxWords &&
    row.words.every(pair=>Array.isArray(pair) && pair.length===2 && token(pair[0]) && line(pair[1])) &&
    Array.isArray(row.symbols) && row.symbols.length <= maxSymbols &&
    row.symbols.every(entry=>typeof entry?.name === 'string' && line(entry.line)) &&
    Array.isArray(row.imports) && row.imports.every(token);
}

const pathKey = file => wordKey(process.platform === 'win32' ? file.toLowerCase() : file);
function sourceVersion(stat) {
  if (!stat.isFile()) throw Error('CODE_MAP_EXPECTED_REGULAR_FILE');
  // A writer can restore mtime. Include the filesystem change time and file identity.
  const stamp = wordKey([stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs].join('/'));
  return {size: Number(stat.size), stamp};
}

function pathSummary(rows, skipped, versions, rules) {
  const paths = Object.keys(rows);
  return {
    archiveOnly: paths.length > 0 && paths.every(file => archivedPath(file,rules)),
    sources: Object.keys(versions),
    skipped,
    versions
  };
}

function hasPathSummary(summary) {
  return typeof summary?.archiveOnly === 'boolean' && Array.isArray(summary.sources) && Array.isArray(summary.skipped);
}

function save(file, rows, summary) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp = contained(path.dirname(file),'index-'+randomUUID()+'.tmp');
  try {
    // Publish the first-line summary and search results together in one atomic write.
    const body = JSON.stringify(rows);
    const header = summaryPrefix + JSON.stringify({...summary,rowsSha256:sha256(body)});
    fs.writeFileSync(temp,header + ',\n"rows":' + body + '}',{flag:'wx',mode:0o600});
    fs.renameSync(temp,file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function refresh(root, terms, query, archivesOnly, rules) {
  const {needle, phrase} = query;
  const candidates=new Map();
  const cache = contained(root,cachePath);
  const previous = archivesOnly ? null : readCache(cache);
  let repair = !archivesOnly && !previous && fs.existsSync(cache);
  const old = previous?.rows ?? {}, rows = Object.create(null), skipped = [];
  // Reuse the size check from directory discovery instead of statting every file twice.
  const metadata = new Map();
  const onFileStat = (file, stat) => {
    if (isSourceCandidate(file,rules)) metadata.set(file, sourceVersion(stat));
  };
  const versions = Object.create(null);
  let stampsChanged = !previous?.summary?.versions;
  const largeFiles = new Set(), overflow = new Map(), literals = new Map();
  const deferredArchives = !archivesOnly && rules.sources.length && rules.archives.length ? [] : undefined;
  let rebuilt = 0;
  function read(file) {
    if (excludedMapFile.test(file)) return;
    const prior = Object.hasOwn(old,file) ? old[file] : null;
    const customTest=configuredTest(file,rules);
    const usable = validRow(prior);
    if (prior && !usable) repair = true;
    const cached = usable && Boolean(prior.configuredTest)===customTest ? prior : null;
    const version = metadata.get(file);
    const entry = indexFile(contained(root,file), file, largeFiles.has(file), cached, terms, version || archivesOnly ? query : undefined, customTest);
    if (!entry) {
      // Binary content with a source extension was examined and deliberately omitted.
      if (version) skipped.push(pathKey(file));
      return;
    }
    if (version) {
      const key = pathKey(file);
      const saved = previous?.summary?.versions?.[key];
      versions[key] = {...version, hash: entry.row.hash};
      if (saved?.stamp !== version.stamp || saved.size !== version.size || saved.hash !== entry.row.hash) stampsChanged = true;
    }
    rows[file] = entry.row;
    if (entry.literal) literals.set(file, entry.literal);
    if (entry.candidate) candidates.set(file,entry.candidate);
    if (entry.row.hash !== cached?.hash) rebuilt++;
    if (entry.overflow?.words.size || entry.overflow?.symbols.size) overflow.set(file, entry.overflow);
  }
  for (const file of projectTextFiles(root,{includeProjects:true,archivesOnly,rules,largeFiles,onFileStat,deferredArchives})) read(file);
  const requestedPath = needle.replaceAll('\\','/');
  const direct = deferredArchives?.length && !archivedPath(requestedPath,rules) && Object.entries(rows).some(([file,row])=>{
    if (!isSourceCandidate(file,rules) || !rules.sources.some(source=>inTree(file,source.path))) return false;
    const name=file.toLowerCase().normalize('NFKC');
    return name===requestedPath || name.endsWith('/'+requestedPath) ||
      phrase && literals.has(file) || row.symbols.some(item=>item.name.toLowerCase()===needle) ||
      overflow.get(file)?.symbols.get(needle)?.name.toLowerCase()===needle;
  });
  if (!direct) for (const visit of deferredArchives??[]) for (const file of visit()) read(file);
  // Keep cached archive rows when their trees were deferred. They do not
  // supply search results until their files are read in this invocation.
  const savedRows = direct ? Object.assign(Object.create(null),rows) : rows;
  if (direct) for (const file of Object.keys(old)) {
    if (rules.archives.some(folder=>inTree(file,folder)) && validRow(old[file])) savedRows[file]=old[file];
  }
  const removed = Object.keys(old).filter(file=>!Object.hasOwn(savedRows,file)).length;
  const priorSkipped = previous?.summary?.skipped;
  if (!archivesOnly) {
    const summary=pathSummary(rows,skipped,versions,rules);
    const saved=previous?.summary;
    if (repair || rebuilt || removed || stampsChanged || !hasPathSummary(saved) ||
        summary.archiveOnly!==saved.archiveOnly || summary.sources.length!==saved.sources.length ||
        summary.sources.some((key,i)=>key!==saved.sources[i]) ||
        priorSkipped.length !== skipped.length || skipped.some((key, i) => key !== priorSkipped[i])) {
      save(cache, savedRows, summary);
    }
  }
  return {rows,rebuilt,removed,overflow,literals,candidates,skipped:skipped.length,largeFiles,repair,archivesDeferred:Boolean(direct)};
}

function sourcePriority(file, archived, rules) {
  // A copied tree can contain its own src/ or scripts/ directory.
  if (archived || /(?:^|\/)(?:scratch|temp|tmp)\//.test(file)) return -1;
  if (configuredTest(file,rules)) return 0;
  if (!isTestPath(file)&&rules.sources.some(row=>inTree(file,row.path))) return 1;
  if (/(?:^|\/)(?:src|scripts)\//.test(file) && !isTestPath(file)) return 1;
  return 0;
}

function isSourceCandidate(file,rules) {
  if (excludedMapFile.test(file)) return false;
  const normalized = file.toLowerCase().normalize('NFKC');
  return sourcePriority(normalized, archivedPath(normalized,rules),rules) === 1;
}

function readSessionSummary(file, size,rules) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(4096);
    const decoder = new TextDecoder();
    const parts = [];
    let hasHeader = false;
    for (let offset = 0; offset < size;) {
      const count = fs.readSync(fd, buffer, 0, Math.min(size - offset, buffer.length));
      if (!count) return null;
      const part = decoder.decode(buffer.subarray(0, count), {stream: offset + count < size});
      if (offset === 0) {
        hasHeader = part.startsWith(summaryPrefix);
        // Legacy indexes require parsing all search rows, so keep their byte limit.
        if (!hasHeader && size > maxLegacyIndexBytes) return null;
      }
      const newline = hasHeader ? part.indexOf('\n') : -1;
      parts.push(part);
      offset += count;
      if (newline >= 0) {
        const header = parts.join('').split('\n', 1)[0];
        if (!header.endsWith(',')) return null;
        const summary = JSON.parse(header.slice(summaryPrefix.length, -1));
        if (!hasPathSummary(summary)) return null;
        if (summary.versions || !summary.sources.length || size > maxLegacyIndexBytes) return summary;
        // Small path-only indexes still contain content hashes in their rows.
        hasHeader = false;
        continue;
      }
      // A full block within a long summary always contains complete path hashes.
      if (hasHeader && count === buffer.length && !/"[0-9a-f]{24}"/.test(part)) return null;
    }
    if (size > maxLegacyIndexBytes) return null;
    const legacy = parseCache(parts.join(''), {preflight:true});
    if (!legacy) return null;
    const versions = Object.create(null);
    for (const [name, row] of Object.entries(legacy.rows)) {
      if (isSourceCandidate(name,rules)) versions[pathKey(name)] = {hash: row.hash};
    }
    if (legacy.schema === 3) return {...pathSummary(legacy.rows, [], versions,rules), needsRebuild:true};
    return pathSummary(legacy.rows, legacy.summary?.skipped ?? [], versions,rules);
  } finally { fs.closeSync(fd); }
}

function sourceChanged(path) {
  return {
    code: 'CODE_MAP_SOURCE_CHANGED',
    message: '현행 소스 내용이 검색 색인과 다릅니다. 수정 전에 map find로 색인을 갱신하세요.',
    path
  };
}

const sourceOpenFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);

function checkHandle(fd, source, buffer) {
  // A source can be replaced between discovery and opening it. Check the
  // actual handle before reading any bytes, including after an async open.
  const stat = fs.fstatSync(fd, {bigint: true});
  if (!stat.isFile() || stat.dev !== source.dev || stat.ino !== source.ino) throw Error('CODE_MAP_SOURCE_REPLACED');
  if (source.skipped) {
    let bytes;
    while ((bytes=fs.readSync(fd,buffer))>0) if(buffer.subarray(0,bytes).includes(0))return;
    return {code:'CODE_MAP_SOURCE_NOT_INDEXED',path:source.name,
      message:'이전에 제외한 바이너리가 텍스트로 바뀌었습니다. map find로 색인을 갱신하세요.'};
  }
  if (digestHandle(fd, buffer) !== source.hash) return sourceChanged(source.name);
}

async function checkBatches(root, pending, buffer, fallback, unavailable) {
  const batchSize = 16;
  for (let start = 0; start < pending.length; start += batchSize) {
    const batch = pending.slice(start, start + batchSize);
    const results = await Promise.allSettled(batch.map(async source => {
      const file = await fs.promises.open(existingSource(root, source.name), sourceOpenFlags);
      // Only opens and closes overlap. Synchronous hashing reuses one buffer.
      try { return checkHandle(file.fd, source, buffer); }
      finally { await file.close(); }
    }));
    // Report in traversal order, after all descriptors in this batch are closed.
    for (const result of results) {
      if (result.status === 'rejected') return unavailable;
      if (result.value) return result.value;
    }
  }
  return fallback;
}

function sameObservation(stat, observed) {
  return observed && stat.dev === observed.dev && stat.ino === observed.ino &&
    stat.size === observed.size && stat.mtimeNs === observed.mtimeNs && stat.ctimeNs === observed.ctimeNs;
}

// Overlap only the metadata reads for large resumes. Directory discovery and
// warning priority remain ordered. Keep memory bounded and fail closed if any
// file changed type or disappeared after the fresh Todo content check.
async function checkResumeBatches(root,paths,inspect,finish,unavailable) {
  const batch=[];
  async function check() {
    const results=await Promise.allSettled(batch.map(name=>
      fs.promises.lstat(path.join(root,name),{bigint:true})));
    for (const [i,result] of results.entries()) {
      if (result.status==='rejected') return unavailable;
      const warning=inspect(batch[i],result.value);
      if (warning) return warning;
    }
    batch.length=0;
  }
  try {
    for (const name of paths) {
      batch.push(name);
      if (batch.length<32) continue;
      const warning=await check();
      if (warning) return warning;
    }
    return (batch.length && await check()) || await finish();
  } catch { return unavailable; }
}

function inspectSources(root, concurrent, resumeFiles, scan, metadataOnly=false) {
  const unavailable = {
    code: 'CODE_MAP_INDEX_UNCHECKED',
    message: '저장된 검색 색인을 확인할 수 없습니다. 수정 전에 map find로 현행 소스를 확인하세요.'
  };
  try {
    const file = contained(root, cachePath);
    const stat = fs.lstatSync(file, {throwIfNoEntry: false});
    if (!stat) return;
    if (!stat.isFile()) return unavailable;
    const rules=readinessSettings(root);
    const summary = readSessionSummary(file, stat.size,rules);
    if (!summary) return unavailable;
    if (scan) scan.files = summary.sources.length;
    const indexed = new Set(summary.sources);
    const skipped = new Set(summary.skipped);
    const pending = [];
    const buffer = Buffer.allocUnsafe(128 * 1024);
    let unchecked = Boolean(summary.needsRebuild);
    let deferredChange;
    function* candidates() {
      for (const name of sourcePathSample(root,rules)) if (isSourceCandidate(name,rules)) yield name;
    }
    function inspect(candidate,stat) {
      const key = pathKey(candidate);
      if (skipped.has(key)) {
        const info=fs.lstatSync(existingSource(root,candidate),{bigint:true});
        pending.push({name:candidate,skipped:true,dev:info.dev,ino:info.ino});
        return;
      }
      if (!indexed.delete(key)) return {
        code: 'CODE_MAP_SOURCE_NOT_INDEXED',
        message: '현행 소스 후보가 검색 색인에 없습니다. 수정 전에 map find로 색인을 갱신하고 경로를 확인하세요.',
        path: candidate
      };
      const saved = summary.versions?.[key];
      if (!/^[a-f0-9]{64}$/.test(saved?.hash)) {
        unchecked = true;
        return;
      }
      const filename = path.join(root, candidate);
      const info = stat ?? fs.lstatSync(filename, {bigint: true});
      if (!info.isFile()) return unavailable;
      if (saved.size !== undefined && Number(info.size) !== saved.size) return sourceChanged(candidate);
      // Only reuse bytes hashed by this resume, never the saved Todo baseline.
      // A missing file observation or a change since that read requires a fresh check.
      const observed = resumeFiles?.get(filename);
      if (sameObservation(info, observed?.stat)) {
        if (scan) scan.reused++;
        if (observed.hash === saved.hash) return;
        if (sourceVersion(info).stamp !== saved.stamp) return sourceChanged(candidate);
        // Keep the same priority as the deferred reads on badge, including
        // any missing path or likely edit found later in the directory walk.
        deferredChange ??= sourceChanged(candidate);
        return;
      }
      // Check likely edits first. Equal timestamps and file identity cannot prove equal bytes.
      if (sourceVersion(info).stamp === saved.stamp) {
        if (metadataOnly) {
          if (scan) scan.uncheckedContent=(scan.uncheckedContent??0)+1;
        } else if (!deferredChange) pending.push({name: candidate, hash: saved.hash, dev: info.dev, ino: info.ino});
      } else if (fileDigest(contained(root, candidate), buffer) !== saved.hash) return sourceChanged(candidate);
    }
    if (concurrent && resumeFiles?.size>=1000)
      return checkResumeBatches(root,candidates(),inspect,finish,unavailable);
    for (const name of candidates()) {
      const warning=inspect(name);
      if (warning) return warning;
    }
    return finish();
    function finish() {
      const removed = [...indexed].some(key=>summary.versions?.[key]);
      const fallback = deferredChange ?? (removed ? {
        code:'CODE_MAP_SOURCE_REMOVED',message:'색인에 있던 현행 파일이 삭제·이동됐거나 검색 범위가 바뀌었습니다. map find로 갱신하세요.'
      } : unchecked ? unavailable : summary.archiveOnly ? {
        code: 'CODE_MAP_ARCHIVE_ONLY',
        message: '저장된 검색 색인에 보관본만 있습니다. 수정 전에 map find로 현행 소스를 확인하세요.'
      } : undefined);
      if (concurrent && pending.length > 1) return checkBatches(root, pending, buffer, fallback, unavailable);
      for (const source of pending) {
        const fd = fs.openSync(existingSource(root, source.name), sourceOpenFlags);
        try {
          const warning = checkHandle(fd, source, buffer);
          if (warning) return warning;
        } finally { fs.closeSync(fd); }
      }
      return fallback;
    }
  } catch { return unavailable; }
}

export function codeMapWarning(root) {
  return inspectSources(root, false);
}

export async function codeMapWarningAsync(root, resumeFiles, scan, {metadataOnly=false}={}) {
  return inspectSources(root, true, resumeFiles, scan, metadataOnly);
}

function score(file,row,terms,requestedPath,query,overflow,literal,rules) {
  const {needle, phrase, keyPattern} = query;
  const normalized = file.toLowerCase().normalize('NFKC');
  const matches = new Map(row.words);
  let total = 0, contentLine, declarationLine, hitSymbol, matchedWords = 0;
  for (const term of terms) {
    // A literal key identifies its own line, even if a class name contains one fragment.
    const declaration = keyPattern && literal ? undefined :
      row.symbols.find(item=>item.name?.toLowerCase().includes(term)) ?? overflow?.symbols.get(term);
    if (normalized.includes(term)) total += 7;
    if (declaration) {
      total += 10;
      hitSymbol = declaration.name;
      declarationLine = declaration.line;
    } else {
      const line = matches.get(wordKey(term)) ?? overflow?.words.get(term);
      if (!line) continue;
      total += 3;
      matchedWords++;
      contentLine ??= line;
    }
  }
  const exactPath = normalized === requestedPath || normalized.endsWith('/' + requestedPath);
  const supplement = literal && !exactPath && !hitSymbol && matchedWords < terms.length;
  if (supplement) total = Math.max(total, 3 * terms.length);
  if (!total) return null;
  const hit = {path:file,score:total,line:declarationLine??literal??contentLine??1,...(hitSymbol?{symbol:hitSymbol}:{})};
  if (supplement) hit.match = 'SOURCE_TEXT';
  const archived = archivedPath(normalized,rules);
  const priority = sourcePriority(normalized, archived,rules);
  // An exact declaration or a literal phrase in current source is stronger
  // than keyword hits from paths. A single word in a comment is weaker.
  const confirmed = priority===1 && (hitSymbol?.toLowerCase().normalize('NFKC')===needle || phrase && Boolean(literal));
  return {hit, exactPath, archived, literal, priority, confirmed};
}

function compareMatches(a, b) {
  if (a.exactPath !== b.exactPath) return a.exactPath ? -1 : 1;
  const bySource = b.priority - a.priority;
  // An exact filename should not lose to a copy that also mentions the name in its code.
  if (a.exactPath && bySource) return bySource;
  if (!a.exactPath && Boolean(a.confirmed)!==Boolean(b.confirmed)) return a.confirmed ? -1 : 1;
  if (a.hit.score !== b.hit.score) return b.hit.score - a.hit.score;
  if (Boolean(a.hit.symbol) !== Boolean(b.hit.symbol)) return a.hit.symbol ? -1 : 1;
  return bySource || a.hit.path.localeCompare(b.hit.path);
}

function sourceGuidance(matches, files, skipped, archivesOnly,rules) {
  if (archivesOnly) return {code:'ARCHIVE_LOOKUP',message:'보관 이력만 검색했습니다. 수정 전에 현행 구현을 따로 확인하세요.'};
  const sources = matches.filter(match => match.priority === 1);
  const related=sources.filter(match=>match.hit.match==='RELATED_TERMS');
  if (related.length) return {code:'CURRENT_SOURCE_CANDIDATES',
    message:'같은 줄에 나온 관련 표현으로 찾은 후보입니다. 수정 전에 해당 줄과 테스트를 확인하세요.',
    total:related.length,candidates:related.slice(0,8).map(({hit})=>({
      path:hit.path,line:hit.line,reason:hit.match,terms:hit.terms}))};
  const paths = sources.filter(match => match.exactPath);
  const exact = paths.length ? paths : sources.filter(match => match.hit.symbol);
  const direct = sources.filter(match => match.literal);
  const confirmed = sources.filter(match => match.confirmed);
  const choices = paths.length ? paths : confirmed.length ? confirmed : exact.length ? exact : direct.length ? direct : sources;
  if (!choices.length) {
    const names = new Set(matches.filter(m => m.archived).map(m => path.posix.basename(m.hit.path).toLowerCase()));
    const candidates = files.filter(file => isSourceCandidate(file,rules) && names.has(path.posix.basename(file).toLowerCase()));
    return {code:'CURRENT_SOURCE_NOT_FOUND', skippedBinarySources:skipped,
      next:'수정하기 전에 현행 소스 폴더를 찾으세요. 비표준 경로는 .ai/harness-readiness.json의 sources에 등록하고 다시 검색하세요.',
      message: candidates.length ? '보관본과 파일명이 같은 현행 후보입니다. 검색어 일치는 확인되지 않았습니다.' :
        '기본 및 등록된 소스 경로에서 일치하는 파일을 찾지 못했습니다. 검색어와 현행 경로 설정을 확인하세요. 민감 파일, 링크, 생성물은 제외합니다.',
      candidates:candidates.slice(0,8).map(path => ({path,reason:'SAME_FILENAME'}))};
  }
  const candidates = choices.slice(0,8).map(({hit,exactPath,literal}) => ({
    path:hit.path,line:hit.line,reason:exactPath?'PATH':hit.symbol?'DECLARATION':literal?'SOURCE_TEXT':'KEYWORD'
  }));
  const archivedDeclaration = !confirmed.length && !exact.length && direct.length && !choices[0].hit.match &&
    matches.some(match => match.archived && match.hit.symbol);
  if (choices.length > 1 || archivedDeclaration || (!exact.length && !direct.length)) return {
    code:'CURRENT_SOURCE_CANDIDATES',message:archivedDeclaration
      ? '현행 본문에 검색어가 있지만 선언은 보관본에서만 찾았습니다. 주석이나 호출부인지 확인하세요.'
      : '현행 구현을 하나로 확정할 수 없습니다. 후보 경로와 일치 근거를 확인하세요.',
    ...(!exact.length && !direct.length ? {next:'비표준 현행 경로는 .ai/harness-readiness.json의 sources에 등록하고 본문 또는 실제 선언을 다시 확인하세요.'} : {}),
    total:choices.length,candidates
  };
  const best = choices[0].hit;
  return {code:best.match === 'SOURCE_TEXT'?'CURRENT_SOURCE_RECOVERED':'CURRENT_SOURCE_MATCH',
    ...(best.match === 'SOURCE_TEXT'?{message:'색인에서 빠진 검색어를 현행 파일 본문에서 찾았습니다.'}:{}),
    candidates};
}

export function findCode(root,query,limit=5,{archivesOnly=false}={}) {
  if (typeof query!=='string' || !query.trim() || query.length>240 || !Number.isInteger(limit) || limit<1 || limit>8) {
    throw Error('USAGE: map find <query> [--archives] [--limit 1..8]');
  }
  const terms = tokenize(query).slice(0,maxTerms);
  if (!terms.length) throw Error('MAP_QUERY_NEEDS_SEARCH_TERMS');
  const needle = query.trim().toLowerCase().normalize('NFKC');
  const rules=readinessSettings(root);
  const keyPattern = compoundKey.test(needle) ? new RegExp('(?<![\\p{L}\\p{N}_-])' + needle + '(?![\\p{L}\\p{N}_-])','u') : undefined;
  const phrase = Boolean(keyPattern) || /\s/u.test(needle);
  const queryMatch = {needle,keyPattern,phrase,related:archivesOnly?undefined:relatedTerms(needle,rules.searchAliases)};
  const {rows,rebuilt,removed,overflow,literals,candidates,skipped,largeFiles,repair,archivesDeferred} = refresh(root,terms,queryMatch,archivesOnly,rules);
  const requestedPath = needle.replaceAll('\\','/');
  let matches = Object.entries(rows)
    .map(([file,row]) => score(file,row,terms,requestedPath,queryMatch,overflow.get(file),literals.get(file),rules))
    .filter(Boolean).sort(compareMatches);
  if (candidates.size && !matches.some(row=>row.exactPath || row.priority===1 && (row.literal || row.hit.symbol))) {
    const related=[...candidates].map(([file,hit])=>({
      hit:{path:file,...hit,score:hit.terms.length,match:'RELATED_TERMS'},priority:1,archived:false,exactPath:false
    })).sort(compareMatches);
    matches=[...related,...matches.filter(row=>!candidates.has(row.hit.path))];
  }
  const files=Object.keys(rows);
  const guidance = sourceGuidance(matches, files, skipped, archivesOnly,rules);
  if ((guidance.code === 'CURRENT_SOURCE_RECOVERED' ||
      (guidance.code==='CURRENT_SOURCE_MATCH' && matches[0].archived)) && !matches[0].exactPath) {
    const at = matches.findIndex(match => match.hit.path === guidance.candidates[0].path);
    matches.unshift(...matches.splice(at, 1));
  }
  const hits = matches.slice(0,limit).map(match => match.hit);
  const owner=file=>rules.sources.find(row=>inTree(file,row.path)||(row.tests&&inTree(file,row.tests)));
  const tests=files.filter(file=>!archivedPath(file,rules)&&(isCurrentTest(file)||configuredTest(file,rules)));
  for (const hit of hits) {
    if(largeFiles.has(hit.path))hit.large=true;
    if(rows[hit.path].partial)hit.partial=true;
    if (archivedPath(hit.path,rules)) {hit.archived=true;continue;}
    if (configuredTest(hit.path,rules)) {hit.configuredTest=true;continue;}
    if (isTestPath(hit.path)) continue;
    const parsed=path.posix.parse(hit.path);
    const withoutExtension=path.posix.join(parsed.dir,parsed.name);
    const references=[wordKey(hit.path)];
    if(files.filter(file=>file.slice(0,file.length-path.posix.extname(file).length)===withoutExtension).length===1){
      references.push(wordKey(withoutExtension));
    }
    const sourceRoot=owner(hit.path);
    const scoped=tests.filter(file=>sourceRoot?.tests ? inTree(file,sourceRoot.tests) :
      !owner(file)?.tests && appScope(file)===appScope(hit.path));
    const imported=scoped.filter(file=>rows[file].imports?.some(value=>references.includes(value)));
    const named=scoped.filter(file=>signature(path.posix.parse(file).name)===signature(parsed.name));
    const mirrored=named.filter(file=>{
      // An explicit relative dependency can contradict a conventional test path.
      // Leave unresolved imports unclassified rather than claiming a relationship.
      if(rows[file].imports?.length) return false;
      const directory=path.posix.dirname(file);
      if(sourceRoot?.tests)return directory===sourceRoot.tests+parsed.dir.slice(sourceRoot.path.length);
      return directory===parsed.dir || directory===parsed.dir.replace(/(^|\/)src(?=\/|$)/,'$1tests');
    });
    const candidates=imported.length?imported:mirrored;
    if(candidates.length===1 && !hits.some(other=>other.path===candidates[0])) hit.test=candidates[0];
    if(candidates.length>1) hit.testCandidates=candidates.slice(0,8);
    if (isSourceCandidate(hit.path,rules)) {
      hit.testReason = candidates.length > 1 ? 'MULTIPLE_MATCHES' : imported.length ? 'RELATIVE_IMPORT' :
        mirrored.length ? 'MIRRORED_PATH' : 'NO_IMPORT_OR_MIRRORED_PATH';
    }
  }
  const current = hits.find(hit => isSourceCandidate(hit.path,rules));
  if (current?.testReason === 'NO_IMPORT_OR_MIRRORED_PATH') {
    guidance.testMessage = '같은 앱에서 이 파일을 직접 가져오거나 경로와 이름이 대응하는 테스트를 찾지 못했습니다.';
  } else if (current?.testCandidates) {
    guidance.testMessage = '연결 가능한 테스트가 여러 개입니다. testCandidates에서 검사 대상을 확인하세요.';
  }
  const result = {status:hits.length?'MATCHES':'NO_MATCH',indexed:files.length,rebuilt,removed,hits,guidance,
    ...(archivesDeferred?{coverage:{mode:'CURRENT_SOURCE_FIRST',configuredArchives:'NOT_SEARCHED',next:'보관본은 map find --archives로 검색하세요.'}}:{})};
  if (repair) result.repair={code:'INDEX_REBUILT',message:'이전 형식이거나 읽을 수 없는 검색 색인을 허용된 파일로 다시 만들었습니다. 원본은 유지했습니다.'};
  if(skipped)result.skippedBinarySources=skipped;
  // A non-archive match may fall outside the requested result limit.
  if (matches.length && matches.every(match => match.archived)) {
    result.warning = {
      code: 'ARCHIVE_ONLY_MATCHES',
      message: archivesOnly ? '보관 이력 검색 결과입니다. 현행 파일은 일반 검색에서 확인하세요.' :
        '보관본에서만 검색어가 일치했습니다. 수정 전에 현행 소스 경로를 확인하세요.'
    };
  }
  return result;
}
