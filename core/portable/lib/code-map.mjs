import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {contained, sha256} from './portable-context.mjs';
import {projectTextFiles} from './structure.mjs';

const schema = 3;
const cachePath = '.jh-artifacts/j-harness-core/code-map/index.json';
const maxTerms = 8;
const tokenize = text => [...new Set(text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}_]{2,}/gu)??[])];
const wordKey = word => sha256(word).slice(0,24);
const symbol = /^\s*(?:export\s+)?(?:async\s+)?(?:(?:def|function|class|struct|interface|func)\s+([\p{L}\p{N}_-]+)|(?:const|let|var)\s+([\p{L}\p{N}_-]+)\s*=\s*(?:async\s*)?\()/u;
const signature = name => name.replace(/[._-](?:test|spec)$/i,'').replace(/^test[_-]/i,'').toLowerCase();
export const isTestPath = file => /(?:^|\/)tests\//.test(file) || /(?:^|\/)test[_-]|[._-](?:test|spec)\.[^/]+$/.test(file);
const appScope = file => {
  const boundary=file.search(/(?:^|\/)(?:src|tests|docs|scripts)\//);
  return boundary<0?'':file.slice(0,boundary);
};

function testImports(file,text) {
  if (!isTestPath(file)) return [];
  const targets=new Set();
  // Only store hashes of literal relative module references.
  const imports=/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\(\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/g;
  for (const match of text.matchAll(imports)) {
    targets.add(wordKey(path.posix.join(path.posix.dirname(file),match[1])));
  }
  return [...targets];
}

function summarize(file,text) {
  const words = new Map(), symbols = [];
  for (const [index,line] of text.split(/\r?\n/).entries()) {
    const match = symbol.exec(line);
    const name = match?.[1]??match?.[2];
    if (name && symbols.length < 120) symbols.push({name,line:index+1});
    for (const word of tokenize(line)) {
      if (words.size >= 2000) break;
      const key = wordKey(word);
      if (!words.has(key)) words.set(key,index+1);
    }
  }
  return {words:[...words],symbols,imports:testImports(file,text)};
}

function readCache(file) {
  if (!fs.existsSync(file)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(file,'utf8'));
    return data.schema===schema && data.rows && typeof data.rows==='object'?data.rows:{};
  } catch { return {}; }
}

function save(file, rows) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp = contained(path.dirname(file),'index-'+randomUUID()+'.tmp');
  try {
    fs.writeFileSync(temp,JSON.stringify({schema,rows}),{flag:'wx',mode:0o600});
    fs.renameSync(temp,file);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function refresh(root) {
  const cache = contained(root,cachePath);
  const old = readCache(cache), rows = Object.create(null);
  let rebuilt = 0;
  for (const file of projectTextFiles(root,{includeProjects:true})) {
    if (/^(?:AGENTS|CLAUDE|GEMINI|JHarness-README)\.md$/i.test(file) || /^(.+\/)?(?:run|build)\.log$/i.test(file)) continue;
    const bytes = fs.readFileSync(contained(root,file));
    const hash = sha256(bytes), cached = Object.hasOwn(old,file)?old[file]:null;
    if (cached?.hash===hash && Array.isArray(cached.words) && Array.isArray(cached.symbols)) {
      rows[file] = cached;
    } else if (!bytes.includes(0)) {
      rows[file] = {hash,...summarize(file,bytes.toString('utf8'))};
      rebuilt++;
    }
  }
  const removed = Object.keys(old).filter(file=>!Object.hasOwn(rows,file)).length;
  if (rebuilt || removed || !fs.existsSync(cache)) save(cache,rows);
  return {rows,rebuilt,removed};
}

function score(file,row,terms) {
  const normalized = file.toLowerCase().normalize('NFKC');
  const matches = new Map(row.words);
  let total = 0, contentLine, declarationLine, hitSymbol;
  for (const term of terms) {
    const declaration = row.symbols.find(item=>item.name?.toLowerCase().includes(term));
    if (normalized.includes(term)) total += 7;
    if (declaration) {
      total += 10;
      hitSymbol = declaration.name;
      declarationLine = declaration.line;
    } else if (matches.has(wordKey(term))) {
      total += 3;
      contentLine ??= matches.get(wordKey(term));
    }
  }
  return {path:file,score:total,line:declarationLine??contentLine??1,...(hitSymbol?{symbol:hitSymbol}:{})};
}

export function findCode(root,query,limit=5) {
  if (typeof query!=='string' || !query.trim() || query.length>240 || !Number.isInteger(limit) || limit<1 || limit>8) {
    throw Error('USAGE: map find <query> [--limit 1..8]');
  }
  const terms = tokenize(query).slice(0,maxTerms);
  if (!terms.length) throw Error('MAP_QUERY_NEEDS_SEARCH_TERMS');
  const {rows,rebuilt,removed} = refresh(root);
  const hits = Object.entries(rows).map(([file,row])=>score(file,row,terms))
    .filter(hit=>hit.score>0).sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path)).slice(0,limit);
  const files=Object.keys(rows);
  const tests=files.filter(isTestPath);
  for (const hit of hits) {
    if (isTestPath(hit.path)) continue;
    const parsed=path.posix.parse(hit.path);
    const withoutExtension=path.posix.join(parsed.dir,parsed.name);
    const references=[wordKey(hit.path)];
    if(files.filter(file=>file.slice(0,file.length-path.posix.extname(file).length)===withoutExtension).length===1){
      references.push(wordKey(withoutExtension));
    }
    const scoped=tests.filter(file=>appScope(file)===appScope(hit.path));
    const imported=scoped.filter(file=>rows[file].imports?.some(value=>references.includes(value)));
    const named=scoped.filter(file=>signature(path.posix.parse(file).name)===signature(parsed.name));
    const mirrored=named.filter(file=>{
      // An explicit relative dependency can contradict a conventional test path.
      // Leave unresolved imports unclassified rather than claiming a relationship.
      if(rows[file].imports?.length) return false;
      const directory=path.posix.dirname(file);
      return directory===parsed.dir || directory===parsed.dir.replace(/(^|\/)src(?=\/|$)/,'$1tests');
    });
    const candidates=imported.length?imported:mirrored;
    if(candidates.length===1 && !hits.some(other=>other.path===candidates[0])) hit.test=candidates[0];
    if(candidates.length>1) hit.testCandidates=candidates.slice(0,8);
  }
  return {status:hits.length?'MATCHES':'NO_MATCH',indexed:Object.keys(rows).length,rebuilt,removed,hits};
}
