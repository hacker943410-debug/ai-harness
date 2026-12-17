import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {localClaudeImports} from './claude-imports.mjs';
import {checkVerificationScope, contained, noLinks, sha256, workspaceExclusionMatcher} from './portable-context.mjs';

const version = 1;
const settingsPath = '.ai/harness-layout.json';
const reserved = new Set(['.ai','.agents','.claude','.git','.github','.jh-artifacts','.vscode','node_modules','__pycache__','.venv']);
const commonFolders = ['src','tests','docs','scripts','assets','dist'];
const extraFolders = ['archives','tools'];
const profiles = new Set(['generic','workspace','windows','python','next']);
const rootDocuments = /^(?:(?:agents\.override|claude\.local)\.md|(?:readme|agents|claude|gemini|jharness-readme|license|notice|changelog|contributing|security)(?:\.[a-z0-9]+)?)$/i;
const installerNames = ['Install-JHarness.cmd','Install-JHarnessLocal.ps1'];
const rootLaunchers = /^(?:(?:jharness|run|start)\.(?:cmd|bat|ps1|sh|vbs)|orca-setup\.exe)$/i;
const rootConfig = /^(?:package(?:-lock)?\.json|pyproject\.toml|requirements(?:[-.][-\w]+)?\.txt|cmakelists\.txt|go\.(?:mod|sum)|(?:next|vite|eslint|postcss|tailwind)\.config\.[\w.]+|next-env\.d\.ts|tsconfig(?:\.[\w-]+)?\.json|.+\.(?:slnx?|csproj)|directory\.build\.(?:props|targets)|dockerfile(?:\..+)?|(?:docker-)?compose\.ya?ml|makefile|procfile|pnpm-lock\.yaml|yarn\.lock)$/i;
const indexes = new Set([...reserved, 'dist','archives','bin','obj','.next','build','coverage','.pytest_cache','out','vendor','generated','data','logs']);
const textExtensions = /\.(?:md|txt|rst|mjs|cjs|js|jsx|ts|tsx|py|cs|c|cc|cpp|cxx|h|hh|hpp|hxx|cts|mts|ps1|psm1|psd1|cmd|bat|vbs|go|rs|java|dart|json|xml|yml|yaml|toml|sh|css|html|luau?|slnx?|props|targets|csproj|ini|manifest)$/i;
const privateFile = name => /^(?:\.env(?:\.|$)|credentials?(?:\.|$)|secrets?(?:\.|$)|id_(?:rsa|ed25519)(?:\.|$))/i.test(name) || /\.(?:rdp|pfx|pem|key|p12)$/i.test(name);
const readJson = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const fileInfo = file => fs.lstatSync(file,{throwIfNoEntry:false});
const key = name => name.toLowerCase().normalize('NFC');

function projectPath(root, relative, destination = false, reference = false) {
  if (typeof relative !== 'string' || relative.includes('\\') ||
      relative.split('/').some(part => /[<>:"|?*\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw Error('LAYOUT_INVALID_PATH: '+relative);
  }
  const parts = relative.split('/');
  const checkedParts = reference && relative.startsWith('.github/workflows/') ? parts.slice(1) : parts;
  if (checkedParts.some(part => reserved.has(key(part)) || part.startsWith('.')) ||
      rootDocuments.test(relative) && destination || rootLaunchers.test(relative) && destination ||
      /^(?:(?:AGENTS|CLAUDE|GEMINI)(?:\.override)?\.md|CLAUDE\.local\.md|JHarness(?:\.|-README\.))/i.test(relative)) {
    throw Error('LAYOUT_PROTECTED_PATH: '+relative);
  }
  let parent = root;
  for (const part of parts.slice(0,-1)) {
    parent = contained(parent,part);
    const stat = fileInfo(parent);
    if (stat && !stat.isDirectory()) throw Error('LAYOUT_PARENT_NOT_DIRECTORY: '+relative);
  }
  return contained(root,relative);
}

export function digestHandle(handle, buffer) {
  const hash = createHash('sha256');
  let size;
  while ((size=fs.readSync(handle,buffer)) > 0) hash.update(buffer.subarray(0,size));
  return hash.digest('hex');
}

export function digest(file, buffer = Buffer.allocUnsafe(128 * 1024)) {
  const handle = fs.openSync(file, 'r');
  try { return digestHandle(handle, buffer); }
  finally { fs.closeSync(handle); }
}

export const archiveFolder = /(?:^|\/)(?:backups?|archives?|snapshots?)\//i;
const sensitiveName = name => privateFile(name) ||
  /^(?:_netrc$|auth\.json$|tokens\.json$|oauth_(?:creds|tokens)\.json$|credentials|client_secret|service-account|id_(?:dsa|ecdsa)(?:\.|$))|\.credentials\.json$/i.test(name);
const excludedFromIndex = name => indexes.has(key(name)) || name.startsWith('.') || sensitiveName(name);
const nestedProject = full => fs.existsSync(path.join(full,'.git')) || fs.existsSync(path.join(full,'.ai/harness-project.json'));

// A project may name existing source/test trees. Names never override index
// exclusions, project boundaries or workspace registration.
export function readinessSettings(root) {
  const file=contained(root,'.ai/harness-readiness.json');
  const stat=fileInfo(file);
  const invalid=()=>{throw Error('READINESS_SETTINGS_INVALID');};
  if (!stat) return {sources:[],archives:[],approvedFiles:[],tools:[]};
  if (!stat.isFile() || stat.size>64*1024) invalid();
  let data;
  try { data=readJson(file); } catch { invalid(); }
  const layout=settings(root,256*1024);
  if (data?.version!==1) invalid();
  const list=name=>{
    const rows=data[name]??[];
    if(!Array.isArray(rows)||rows.length>32) invalid();
    return rows;
  };
  const checked=relative=>{
    if(typeof relative!=='string'||relative.length>300||/[\\:*?"<>|\u0000-\u001f]/.test(relative))invalid();
    const parts=relative.split('/');
    if(parts.some(part=>!part||excludedFromIndex(part)||/[. ]$/.test(part)))invalid();
    try{projectPath(root,relative);}catch{invalid();}
    const registered=layout.profile==='workspace'&&layout.projects.includes(parts[0]);
    if(layout.profile==='workspace'&&!registered&&!commonFolders.includes(parts[0]))invalid();
    let parent=root;
    for(const [i,part] of parts.entries()){
      parent=contained(parent,part);
      if((i!==0||!registered)&&fileInfo(parent)?.isDirectory()&&nestedProject(parent))invalid();
    }
    return relative;
  };
  const sources=list('sources').map(row=>({path:checked(row?.path),...(row.tests!==undefined?{tests:checked(row.tests)}:{})}));
  if(layout.profile==='workspace'){
    const owner=file=>layout.projects.find(project=>file===project || inTree(file,project));
    if(sources.some(row=>row.tests&&owner(row.path)!==owner(row.tests)))invalid();
  }
  const archives=list('archives').map(checked);
  const roots=[...archives,...sources.flatMap(row=>[row.path,row.tests].filter(Boolean))].map(key);
  if(roots.some((a,i)=>roots.some((b,j)=>i!==j&&(a===b||a.startsWith(b+'/')))))invalid();
  const approvedFiles=list('approvedFiles').map(row=>{
    if(typeof row?.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(row.sha256))invalid();
    return {path:checked(row.path),sha256:row.sha256.toLowerCase()};
  });
  const tools=list('tools');
  if(tools.some(tool=>!['node','python','git','pandoc'].includes(tool)))invalid();
  const searchAliases=list('searchAliases').map(group=>{
    if(!Array.isArray(group)||group.length<2||group.length>8||
      group.some(word=>typeof word!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N}_ -]{1,31}$/u.test(word)))invalid();
    return group;
  });
  if(data.expectedBranch!==undefined&&(typeof data.expectedBranch!=='string'||!/^[\p{L}\p{N}._/-]{1,200}$/u.test(data.expectedBranch)))invalid();
  if(data.approvedCommit!==undefined){
    if(typeof data.approvedCommit!=='string'||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(data.approvedCommit))invalid();
  }
  return {sources,archives,approvedFiles,tools,searchAliases,expectedBranch:data.expectedBranch,approvedCommit:data.approvedCommit};
}

export const inTree=(file,folder)=>key(file).startsWith(key(folder)+'/');
export const archivedPath=(file,rules)=>archiveFolder.test(file)||rules.archives.some(folder=>inTree(file,folder));

// Batch directory entries, not the total number of paths. The caller stops at the first gap.
export function* sourcePathSample(root,rules=readinessSettings(root)) {
  function* visit(directory, prefix) {
    const dir = fs.opendirSync(directory, {bufferSize: 128});
    try {
      for (;;) {
        const item = dir.readSync();
        if (!item) return;
        if (excludedFromIndex(item.name)) continue;
        const relative = prefix + item.name;
        if (item.isFile() && textExtensions.test(item.name)) yield relative;
        if (item.isDirectory()) {
          if (archivedPath(relative+'/',rules)||/^(scratch|temp|tmp)$/i.test(item.name)) continue;
          const full = path.join(directory, item.name);
          if (!nestedProject(full)) yield* visit(full, relative + '/');
        }
      }
    } finally { dir.closeSync(); }
  }
  const layout = settings(root, 256 * 1024);
  function* sourceDirectories(parent,prefix) {
    const dirs=fs.readdirSync(parent,{withFileTypes:true}).filter(d=>d.isDirectory()&&!excludedFromIndex(d.name));
    // Keep the historical src-before-scripts order, and also find nested app roots.
    const rank=name=>key(name)==='src'?0:key(name)==='scripts'?1:2;
    for (const item of dirs.sort((a,b)=>rank(a.name)-rank(b.name))) {
      const relative=prefix+item.name;
      const registered=!prefix&&layout.profile==='workspace'&&layout.projects.includes(item.name);
      if(!prefix&&layout.profile==='workspace'&&!registered&&!commonFolders.includes(item.name))continue;
      if(archivedPath(relative+'/',rules)||/^(scratch|temp|tmp)$/i.test(item.name))continue;
      const directory=path.join(parent,item.name);
      if(!registered&&nestedProject(directory))continue;
      if(rank(item.name)<2||rules.sources.some(row=>key(row.path)===key(relative)))yield* visit(directory,relative+'/');
      else yield* sourceDirectories(directory,relative+'/');
    }
  }
  yield* sourceDirectories(root,'');
}

export function projectTextFiles(root,{includeProjects=false,includeBuildReferences=false,archivesOnly=false,rules,claudeRoots,largeFiles,onFileStat,onUncheckedReference,deferredArchives}={}) {
  const files = [];
  const config = settings(root);
  const children = new Set(config.profile==='workspace'&&includeProjects?config.projects:[]);
  const independent = new Set(config.excludeFromChanges??[]);
  function walk(directory, prefix, found) {
    for (const item of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      if (!prefix && item.isDirectory() && independent.has(item.name)) continue;
      const relative = prefix+item.name;
      const ci = includeBuildReferences&&relative==='.github';
      if (claudeRoots) {
        if (item.isSymbolicLink() && /^(?:\.claude|CLAUDE(?:\.local)?\.md)$/i.test(item.name))
          throw Error('LAYOUT_CLAUDE_GUIDE_REQUIRES_REVIEW: '+relative);
        if (item.isDirectory() && item.name==='.claude') claudeRoots.push(relative+'/');
        if (item.isFile() && /^CLAUDE(?:\.local)?\.md$/i.test(item.name)) claudeRoots.push(relative);
      }
      const archive = archivesOnly && item.isDirectory() && archiveFolder.test(item.name+'/');
      if (!ci && !archive && excludedFromIndex(item.name)) {
        // Never open sensitive files. A newly excluded reference must not
        // silently turn a manual layout decision into an automatic move.
        if (onUncheckedReference && sensitiveName(item.name) &&
            (item.isDirectory() || item.isFile() && textExtensions.test(item.name))) onUncheckedReference();
        continue;
      }
      const full = path.join(directory,item.name);
      if (item.isDirectory()) {
        if (!ci&&!archive&&prefix===''&&config.profile==='workspace'&&!children.has(item.name)&&!commonFolders.includes(item.name)) continue;
        if (!children.has(relative) && nestedProject(full)) continue;
        if (deferredArchives && rules.archives.some(folder=>key(folder)===key(relative))) {
          deferredArchives.push(()=>{
            noLinks(full);
            const archived=[];
            walk(full,relative+'/',archived);
            return archived;
          });
          continue;
        }
        walk(full,relative+'/',found);
      } else if (item.isFile() && (textExtensions.test(item.name) || includeBuildReferences&&rootConfig.test(item.name))) {
        if (archivesOnly && !archivedPath(relative,rules??{archives:[]})) continue;
        const stat = fs.statSync(full, {bigint: Boolean(onFileStat)});
        if (stat.size > 512*1024) {
          // Only callers with a bounded reader opt in to oversized files.
          if (!largeFiles) { onUncheckedReference?.(); continue; }
          largeFiles.add(relative);
        }
        onFileStat?.(relative, stat);
        found.push(relative);
      }
    }
  }
  if (fs.existsSync(root)) { noLinks(root); walk(root,'',files); }
  return files;
}

function settings(root, maxBytes = Infinity) {
  const file = contained(root,settingsPath);
  const info = fileInfo(file);
  if (!info) return {assign:{},references:[],keep:[],projects:[]};
  if (!info.isFile() || info.size > maxBytes) throw Error('LAYOUT_SETTINGS_INVALID: '+settingsPath);
  const data = readJson(file);
  if (!data || data.version !== version || !profiles.has(data.profile) ||
      (data.assign !== undefined && (!data.assign || Array.isArray(data.assign) || typeof data.assign !== 'object')) ||
      (data.references !== undefined && !Array.isArray(data.references)) ||
      (data.projects !== undefined && (!Array.isArray(data.projects) || data.projects.some(name=>
        typeof name!=='string' || !name || name.startsWith('.') || /[\\/:]/.test(name)))) ||
      (data.keep !== undefined && (!Array.isArray(data.keep) || data.keep.some(value => typeof value !== 'string')))) {
    throw Error('LAYOUT_SETTINGS_INVALID: '+settingsPath);
  }
  if (data.excludeFromChanges !== undefined) {
    const invalid = () => {throw Error('INVALID_WORKSPACE_CHANGE_EXCLUSION');};
    const names = data.excludeFromChanges;
    if (data.profile !== 'workspace' || !Array.isArray(names)) invalid();
    const resolved = [];
    const owned = new Set([...reserved,...commonFolders,...extraFolders,...(data.projects??[]).map(key)]);
    for (const name of names) {
      if (typeof name !== 'string' || !name || /[\\/]/.test(name) || owned.has(key(name))) invalid();
      // Reject links and files. A missing independent directory may return later.
      const dir = projectPath(root,name);
      const info = fileInfo(dir);
      if (info && !info.isDirectory()) invalid();
      // Walkers use the directory entry name. Do not allow a short alias to
      // bypass protected folders or silently fail to exclude the intended app.
      const actual = info && process.platform==='win32' ? path.basename(fs.realpathSync.native(dir)) : name;
      if (actual.toLowerCase() !== name.toLowerCase()) invalid();
      resolved.push(actual);
      owned.add(key(name));
    }
    data.excludeFromChanges = resolved;
    const outside = workspaceExclusionMatcher(root,resolved);
    const managed = [...(data.projects??[]),...Object.keys(data.assign??{}),
      ...Object.values(data.assign??{}),...(data.references??[]).map(item=>item?.file)];
    if (managed.some(name=>typeof name==='string' && outside(name))) invalid();
  }
  return {assign:{},references:[],keep:[],projects:[],...data};
}

export function workspaceChangeExclusions(root) {
  return settings(root).excludeFromChanges ?? [];
}

function profileOf(entries,root) {
  const src = contained(root,'src');
  const sourceNames = fileInfo(src)?.isDirectory()?fs.readdirSync(src):[];
  const names = [...entries.map(row=>row.name),...sourceNames].map(name=>name.toLowerCase());
  if (names.some(name=>name.startsWith('next.config.'))) return 'next';
  if (names.some(name=>name === 'pyproject.toml' || name.endsWith('.py'))) return 'python';
  if (names.some(name=>/\.(?:csproj|slnx?|cs|vbs|ps1|bat|cmd|rdp|exe)$/.test(name) && !rootLaunchers.test(name))) return 'windows';
  return 'generic';
}

function destination(name, profile) {
  if (/\.(?:md|rst|pdf)$/i.test(name)) return 'docs/'+name;
  if (/^(?:build|clean|publish|setup)[-.]/i.test(name) && /\.(?:ps1|cmd|bat|sh)$/i.test(name)) return 'scripts/'+name;
  if (/^(?:test[_-]|.+[._-]test\.)/i.test(name) && textExtensions.test(name)) return 'tests/'+name;
  if (profile !== 'workspace' && /\.(?:py|cs|js|mjs|ts|ps1)$/i.test(name)) return 'src/'+name;
  if (profile !== 'workspace' && /\.(?:ico|svg|png|jpg)$/i.test(name)) return 'assets/'+name;
  return null;
}

function editableReferences(root, configured, assignments) {
  const files = new Map();
  for (const item of configured) {
    if (!item || typeof item.file !== 'string' || typeof item.before !== 'string' || typeof item.after !== 'string' ||
        !item.before || !item.after || item.before === item.after || !textExtensions.test(item.file) || item.file.split('/').some(sensitiveName)) {
      throw Error('LAYOUT_REFERENCE_INVALID');
    }
    let relative = item.file, file = projectPath(root,relative,false,true);
    if (!fileInfo(file) && Object.hasOwn(assignments,relative)) {
      relative=assignments[relative];
      file=projectPath(root,relative,true);
    }
    if (!fileInfo(file)?.isFile() || fs.statSync(file).size > 512*1024) throw Error('LAYOUT_REFERENCE_FILE_REQUIRED: '+relative);
    if (!files.has(relative)) {
      const before = fs.readFileSync(file);
      const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(before);
      files.set(relative,{file:relative,before,text});
    }
    const row = files.get(relative);
    const at = row.text.indexOf(item.before);
    if (row.text.includes(item.after) && !row.text.split(item.after).some(part=>part.includes(item.before))) continue;
    if (at === -1 || row.text.indexOf(item.before,at+item.before.length) !== -1) throw Error('LAYOUT_REFERENCE_MUST_MATCH_ONCE: '+item.file);
    row.text = row.text.slice(0,at)+item.after+row.text.slice(at+item.before.length);
  }
  return [...files.values()].flatMap(row=>{
    const after = Buffer.from(row.text,'utf8');
    return row.before.equals(after) ? [] : [{file:row.file,before:row.before,after}];
  });
}

// Keep a moved guide's links to the same project files. The layout journal
// applies and rolls back these byte edits together with the move.
function markdownMoveEdit(root,from,to,proposals,source) {
  const before=fs.readFileSync(source);
  let text;
  try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(before); } catch { return {review:true}; }
  const local=value=>value && !/^(?:[#/?]|[a-z][a-z\d+.-]*:)/i.test(value);
  if (!/\]\(|\[[^\]\r\n]+\]:|<(?:img|a|source|video)\b/im.test(text)) return {edit:null};
  // Rich markup and nested/delimited destinations need an explicit review.
  if (/(?:\x60|^ {4}|\]\(\s*\n|\\[\[\]()])|<(?:img|a|source|video)\b|\]\(\s*<|\]\([^\s)]*\(|^\s*\[[^\]]+\]:\s*</im.test(text)) return {review:true};
  if (/^[ \t]*(?:>|~{3,})/m.test(text) || /\[[^\]\r\n]+\]:[ \t]*(?:\r?\n|$)/m.test(text)) return {review:true};
  if (text.split(/\r?\n/).some(line=>/\[[^\]]+\]:/.test(line) && !/^ {0,3}\[[^\]]+\]:/.test(line))) return {review:true};
  let review=false;
  const rewrite=(whole,opening,destination)=>{
    if (!local(destination)) return whole;
    const [,name,suffix]=/^([^?#]*)(.*)$/.exec(destination);
    let decoded;
    try { decoded=decodeURIComponent(name); } catch { review=true; return whole; }
    if (!decoded || /[\\%]/.test(decoded)) { review=true; return whole; }
    const original=path.posix.resolve('/',path.posix.dirname(from),decoded).slice(1).replace(/\/$/,'');
    const relative=path.posix.normalize(path.posix.join(path.posix.dirname(from),decoded)).replace(/\/$/,'');
    if(relative.startsWith('../')||relative==='..'||decoded.startsWith('/')||/^[A-Za-z]:/.test(decoded)) {
      review=true; return whole;
    }
    if(original && !fs.existsSync(contained(root,original))) {
      review=true; return whole;
    }
    const newTarget=proposals.get(original)??original;
    const rebased=path.posix.relative(path.posix.dirname(to),newTarget)||'.';
    const encoded=rebased.split('/').map(part=>encodeURIComponent(part).replace(/[()]/g,char=>char==='('?'%28':'%29')).join('/');
    return opening+encoded+suffix;
  };
  text=text.replace(/(\]\([ \t]*)([^\s)<>]+)/g,rewrite)
    .replace(/^([ \t]{0,3}\[[^\]]+\]:[ \t]*)([^\s<>]+)/gm,rewrite);
  const after=Buffer.from(text);
  return {review,edit:before.equals(after)?null:{file:from,before,after}};
}

export function hasPackageInstallers(root) {
  return installerNames.every(name=>fileInfo(contained(root,name))?.isFile()) &&
    fileInfo(contained(root,'.agents/j-harness/manifest.json'))?.isFile() &&
    digest(contained(root,installerNames[0]))==='f80df1bdb5148ae0e16f595105efe6a22304c03d3556e2a12a998a1eff3f28d1';
}

export function planStructure(root) {
  noLinks(root);
  const entries = fs.existsSync(root) ? fs.readdirSync(root,{withFileTypes:true}) : [];
  const config = settings(root);
  if (config.excludeFromChanges?.length) checkVerificationScope(root,config.excludeFromChanges);
  const packageRoot = hasPackageInstallers(root);
  const packaged = new Set(packageRoot ? installerNames.map(key) : []);
  const profile = config.profile ?? profileOf(entries.filter(item=>!packaged.has(key(item.name))),root);
  const folders = [...commonFolders,...(profile==='workspace'?extraFolders:[]),...(profile==='next'?['public']:[])];
  const keep = new Set(config.keep.map(key));
  const proposals = new Map(Object.entries(config.assign));
  const issues = [];
  const protectedNames = new Set([...reserved,...folders,...packaged]);
  for (const item of entries) {
    if (protectedNames.has(key(item.name)) || item.name.startsWith('.') || keep.has(key(item.name)) || proposals.has(item.name)) continue;
    if (item.isDirectory()) {
      if (profile==='next' && ['app','pages'].includes(item.name)) {
        const suggested='src/'+item.name;
        issues.push({path:item.name,reason:fs.existsSync(contained(root,suggested))?
          'DUPLICATE_NEXT_ROUTE_ROOT':'MOVE_NEXT_APP_WITH_FRAMEWORK_REFERENCES',suggested});
      }
      continue;
    }
    if (rootDocuments.test(item.name) || rootLaunchers.test(item.name) || rootConfig.test(item.name)) continue;
    const to = destination(item.name,profile);
    if (to && item.isFile() && !sensitiveName(item.name)) proposals.set(item.name,to);
    else if (item.isSymbolicLink() || /\.(?:zip|7z|rar|exe|dll|rdp|vbs|cmd|bat|py|cs)$/i.test(item.name)) {
      issues.push({path:item.name,reason:'ASSIGN_OWNER_AND_DESTINATION'});
    }
  }
  let referenceFiles=[], uncheckedReferences=false;
  if (proposals.size || issues.length) {
    const claudeRoots=[];
    referenceFiles=projectTextFiles(root,{includeBuildReferences:true,claudeRoots,
      onUncheckedReference:()=>{uncheckedReferences=true;}});
    const imported = new Set([...localClaudeImports(root,claudeRoots,sensitiveName)].map(key));
    for (const from of proposals.keys()) {
      const normalized=key(from);
      if (!imported.has(normalized) && !packaged.has(normalized)) continue;
      proposals.delete(from);
      if (Object.hasOwn(config.assign,from)) {
        issues.push({path:from,reason:packaged.has(normalized)?'PACKAGE_INSTALLER_REQUIRES_ORIGINAL_PATH':'CLAUDE_IMPORT_REQUIRES_ORIGINAL_PATH'});
      }
    }
    for (let i=issues.length-1;i>=0;i--) {
      if (issues[i].reason==='ASSIGN_OWNER_AND_DESTINATION' && imported.has(key(issues[i].path))) issues.splice(i,1);
    }
  }
  const edits = editableReferences(root,config.references,config.assign);
  const moves = [];
  const occupied = new Set();
  const references = new Map();
  for (const [from,to] of proposals) {
    const [source,target] = movedPaths(root,{from,to});
    const parts = to.split('/');
    const projectFolder = profile==='workspace'&&config.projects.includes(parts[0]);
    const placement = projectFolder?parts.slice(1):parts;
    if (placement.length===1 ? !projectFolder||!rootLaunchers.test(placement[0]) : !folders.includes(placement[0])) {
      issues.push({path:from,suggested:to,reason:'DESTINATION_OUTSIDE_LAYOUT'});
      continue;
    }
    if (key(from) === key(to) || occupied.has(key(to))) throw Error('LAYOUT_MOVE_PATH_COLLISION: '+to);
    occupied.add(key(to));
    const original = fileInfo(source), existing = fileInfo(target);
    if (!original && existing?.isFile() && Object.hasOwn(config.assign,from)) continue;
    if (!original?.isFile() || existing) {
      issues.push({path:from,suggested:to,reason:existing?'DESTINATION_EXISTS':'SOURCE_NOT_A_FILE'});
      continue;
    }
    if (!Object.hasOwn(config.assign,from)) {
      if (uncheckedReferences) {
        issues.push({path:from,suggested:to,reason:'REVIEW_UNCHECKED_REFERENCES_BEFORE_MOVING'});
        continue;
      }
      const fileName = path.basename(from).toLowerCase();
      if (!references.size) {
        for (const ref of referenceFiles) references.set(ref,fs.readFileSync(contained(root,ref),'utf8').toLowerCase());
      }
      const stem=path.parse(fileName).name;
      const pattern=new RegExp('(?:from|import)\\s+[\'"]?\\.?'+stem.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:[\'"]|\\b)','i');
      const callers = [...references].filter(([ref,content])=>ref!==from &&
        (content.includes(fileName) || /\.(?:js|mjs|ts|py)$/i.test(from) && pattern.test(content))).map(([ref])=>ref);
      const locationSensitive = textExtensions.test(from) && /\.(?:py|ps1|cs|js|mjs|cmd|bat|vbs)$/i.test(from) &&
        /__file__|\$PSScriptRoot|%~dp0|ScriptFullName|import\.meta\.url|require\s*\(\s*['"]\.|^\s*import\s.+from\s*['"]\.|from\s+\./m.test(fs.readFileSync(source,'utf8'));
      if (callers.length || locationSensitive) {
        issues.push({path:from,suggested:to,reason:'REVIEW_REFERENCES_BEFORE_MOVING',callers:callers.slice(0,8)});
        continue;
      }
      if (!/\.(?:md|txt|rst|pdf)$/i.test(from)) {
        issues.push({path:from,suggested:to,reason:'CONFIRM_PATH_CHANGE_IN_ASSIGNMENTS'});
        continue;
      }
    }
    if (/\.md$/i.test(from)) {
      const outgoing=markdownMoveEdit(root,from,to,proposals,source);
      const configured=edits.find(row=>row.file===from);
      if (outgoing.review || (configured && outgoing.edit && !configured.after.equals(outgoing.edit.after))) {
        issues.push({path:from,suggested:to,reason:'REVIEW_DOCUMENT_LINKS_BEFORE_MOVING'});
        continue;
      }
      if (outgoing.edit && !configured) edits.push(outgoing.edit);
    }
    const edit = edits.find(row=>row.file===from);
    moves.push({from,to,sha256:digest(source),...(edit?{afterSha:sha256(edit.after)}:{})});
  }
  const names = new Set(moves.flatMap(row=>[key(row.from),key(row.to)]));
  if (names.size !== moves.length*2 || edits.some(row=>occupied.has(key(row.file)))) throw Error('LAYOUT_OVERLAPPING_CHANGES');
  return {version,profile,folders,moves,edits,issues};
}

export function summarizeLayout(plan) {
  const {edits,...data} = plan;
  return {...data,edits:edits.map(row=>row.file),
    status:plan.issues.length?'REVIEW_REQUIRED':plan.moves.length||edits.length?'CHANGES_REQUIRED':'CONFORMING'};
}

function writeNew(file, bytes) {
  const handle = fs.openSync(file,'wx',0o600);
  try { fs.writeFileSync(handle,bytes); fs.fsyncSync(handle); }
  finally { fs.closeSync(handle); }
}

const journalFile = directory => contained(directory,'layout.json');
const checked = (file, hash) => fileInfo(file)?.isFile() && digest(file) === hash;
const sameFile = (left,right) => {
  const a = fs.statSync(left,{bigint:true}), b = fs.statSync(right,{bigint:true});
  return a.dev===b.dev && a.ino===b.ino;
};

function movedPaths(root,row) {
  if (rootDocuments.test(row.from) || rootConfig.test(row.from)) throw Error('LAYOUT_ROOT_DOCUMENT_PROTECTED: '+row.from);
  return [projectPath(root,row.from),projectPath(root,row.to,true)];
}

export function prepareLayout(root,plan,directory) {
  if (plan.issues.length) throw Error('LAYOUT_REVIEW_REQUIRED: '+plan.issues.map(row=>row.path).join(', '));
  if (!plan.moves.length && !plan.edits.length) return;
  const edits = plan.edits.map((row,index)=>{
    const before = 'layout-'+index+'.before', after = 'layout-'+index+'.after';
    writeNew(contained(directory,before),row.before);
    writeNew(contained(directory,after),row.after);
    return {file:row.file,beforeSha:sha256(row.before),afterSha:sha256(row.after)};
  });
  writeNew(journalFile(directory),JSON.stringify({version,profile:plan.profile,project:root,moves:plan.moves,edits})+'\n');
}

function journal(root,directory) {
  const file = journalFile(directory);
  if (!fs.existsSync(file)) return null;
  const data = readJson(file);
  if (data.version !== version || data.project !== root || !Array.isArray(data.moves) || !Array.isArray(data.edits) ||
      data.moves.some(row=>!row||!/^[0-9a-f]{64}$/.test(row.sha256)||(row.afterSha&&!/^[0-9a-f]{64}$/.test(row.afterSha))) ||
      data.edits.some(row=>!row||!/^[0-9a-f]{64}$/.test(row.beforeSha)||!/^[0-9a-f]{64}$/.test(row.afterSha))) throw Error('LAYOUT_JOURNAL_INVALID');
  return data;
}

function replaceFile(directory,index,file,side,expected) {
  const replacement = contained(directory,'layout-'+index+'.'+side);
  if (!checked(replacement,expected)) throw Error('LAYOUT_BACKUP_DRIFT');
  const stage = contained(directory,'layout-'+randomUUID()+'.tmp');
  writeNew(stage,fs.readFileSync(replacement));
  fs.chmodSync(stage,fs.statSync(file).mode&0o777);
  fs.renameSync(stage,file);
}

export function applyLayout(root,directory) {
  const data = journal(root,directory);
  if (!data) return;
  data.edits.forEach((row,index)=>{
    const file = projectPath(root,row.file,false,true);
    if (!checked(file,row.beforeSha)) throw Error('LAYOUT_REFERENCE_DRIFT: '+row.file);
    replaceFile(directory,index,file,'after',row.afterSha);
  });
  for (const row of data.moves) {
    const [source,target] = movedPaths(root,row);
    if (!checked(source,row.afterSha??row.sha256) || fileInfo(target)) throw Error('LAYOUT_PLAN_DRIFT: '+row.from);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.linkSync(source,target);
    fs.unlinkSync(source);
  }
  verifyAppliedLayout(root,directory);
}

export function verifyAppliedLayout(root,directory) {
  const data = journal(root,directory);
  if (!data) return;
  for (const row of data.moves) {
    const [source,target] = movedPaths(root,row);
    if (fileInfo(source) || !checked(target,row.afterSha??row.sha256)) throw Error('LAYOUT_MOVE_NOT_VERIFIED: '+row.from);
  }
  for (const row of data.edits) {
    const moved = data.moves.find(move=>move.from===row.file);
    if (!checked(projectPath(root,moved?.to??row.file,false,true),row.afterSha)) throw Error('LAYOUT_REFERENCE_NOT_VERIFIED: '+row.file);
  }
}

export function rollbackLayout(root,directory) {
  const data = journal(root,directory);
  if (!data) return;
  const moves = data.moves.map(row=>{
    const [source,target] = movedPaths(root,row);
    const hasSource = Boolean(fileInfo(source)), hasTarget = Boolean(fileInfo(target));
    if (!hasSource && !hasTarget || hasSource && !checked(source,row.sha256) && !checked(source,row.afterSha) ||
        hasTarget && !checked(target,row.afterSha??row.sha256) || hasSource && hasTarget && !sameFile(source,target)) {
      throw Error('LAYOUT_RECOVERY_DRIFT: '+row.from);
    }
    return {source,target,hasSource,hasTarget};
  });
  const edits = data.edits.map((row,index)=>{
    const file = projectPath(root,row.file,false,true), indexOfMove = data.moves.findIndex(move=>move.from===row.file);
    const current = indexOfMove>=0 && !moves[indexOfMove].hasSource ? moves[indexOfMove].target : file;
    if (checked(current,row.beforeSha)) return null;
    if (!checked(current,row.afterSha) || !checked(contained(directory,'layout-'+index+'.before'),row.beforeSha)) {
      throw Error('LAYOUT_RECOVERY_REFERENCE_DRIFT: '+row.file);
    }
    return {file,index,hash:row.beforeSha};
  });
  for (const row of moves.reverse()) {
    if (!row.hasTarget) continue;
    if (!row.hasSource) fs.linkSync(row.target,row.source);
    fs.unlinkSync(row.target);
  }
  for (const row of edits.reverse()) if (row) replaceFile(directory,row.index,row.file,'before',row.hash);
}

const layoutRuns = '.jh-artifacts/j-harness-core/layout';

function transactionPath(root,run) {
  if (typeof run!=='string'||! /^[0-9a-f-]{36}$/.test(run)) throw Error('LAYOUT_TRANSACTION_ID_INVALID');
  return contained(root,layoutRuns+'/'+run);
}

function requireIdle(root) {
  for (const entry of ['upgrades/upgrade.lock','upgrades/recover.lock']) {
    if (fs.existsSync(contained(root,'.jh-artifacts/j-harness-core/'+entry))) throw Error('HARNESS_UPGRADE_IN_PROGRESS');
  }
  const file = contained(root,'.jh-artifacts/j-harness-core/workflow.json');
  if (fs.existsSync(file)) {
    const state = readJson(file);
    if (state.runId && state.finished!==true && state.stage!=='implement') throw Error('LAYOUT_REQUIRES_IMPLEMENT_STAGE_OR_IDLE');
  }
}

function requireStopped(pid) {
  if (!Number.isInteger(pid) || pid<1 || pid>2147483647) throw Error('LAYOUT_PROCESS_ID_INVALID');
  try { process.kill(pid,0); }
  catch (error) {
    if (error.code==='ESRCH') return;
    throw error;
  }
  throw Error('LAYOUT_PROCESS_STILL_RUNNING');
}

export function interruptedLayout(root) {
  return fs.existsSync(contained(root,layoutRuns+'/apply.lock'));
}

export function runStructure(root,action) {
  if (action==='plan'||action==='check') return {...summarizeLayout(planStructure(root)),interrupted:interruptedLayout(root)};
  if (!['apply','recover'].includes(action)) throw Error('USAGE: structure plan|check|apply --approve|recover --approve');
  requireIdle(root);
  const lock = contained(root,layoutRuns+'/apply.lock');
  const recovery = contained(root,layoutRuns+'/recover.lock');
  if (fs.existsSync(recovery)) throw Error('LAYOUT_RECOVERY_IN_PROGRESS');
  if (action==='recover') {
    if (!fs.existsSync(lock)) throw Error('NO_INTERRUPTED_LAYOUT');
    const claim=fs.readFileSync(lock);
    const {run,pid}=JSON.parse(claim);
    requireStopped(pid);
    writeNew(recovery,'');
    try {
      if (!fs.readFileSync(lock).equals(claim)) throw Error('LAYOUT_RECOVERY_LOCK_CHANGED');
      const directory = transactionPath(root,run);
      if (fs.existsSync(contained(directory,'receipt.json'))) verifyAppliedLayout(root,directory);
      else if (fs.existsSync(directory)) rollbackLayout(root,directory);
      fs.unlinkSync(lock);
      // Inspection of the next plan happens after recovery has committed.
      // Keep conflicts visible without suggesting another rollback.
      let structure;
      try { structure=summarizeLayout(planStructure(root)); }
      catch (error) {
        const reason = error.message.split(':')[0];
        const file = reason.includes('VERIFICATION_SCOPE') ? '.ai/harness-project.json' : settingsPath;
        structure={status:'REVIEW_REQUIRED',issues:[{path:file,reason}],diagnostic:error.message};
      }
      return {status:'RECOVERED',run,structure};
    } finally { fs.unlinkSync(recovery); }
  }
  if (fs.existsSync(lock)) throw Error('LAYOUT_RECOVERY_REQUIRED');
  const plan = planStructure(root), preview = summarizeLayout(plan);
  if (preview.status==='REVIEW_REQUIRED') throw Error('LAYOUT_REVIEW_REQUIRED: '+plan.issues.map(row=>row.path).join(', '));
  if (preview.status==='CONFORMING') return preview;
  const run = randomUUID();
  const directory = transactionPath(root,run);
  fs.mkdirSync(path.dirname(lock),{recursive:true});
  writeNew(lock,JSON.stringify({run,pid:process.pid}));
  let release = true;
  try {
    requireIdle(root);
    fs.mkdirSync(directory);
    prepareLayout(root,plan,directory);
    if (JSON.stringify(planStructure(root))!==JSON.stringify(plan)) throw Error('LAYOUT_PLAN_DRIFT');
    applyLayout(root,directory);
    const verified = summarizeLayout(planStructure(root));
    if (verified.status!=='CONFORMING') throw Error('PROJECT_STRUCTURE_NOT_CONFORMING');
    writeNew(contained(directory,'receipt.json'),JSON.stringify(verified));
    return {...verified,run};
  } catch (error) {
    try { if (fs.existsSync(directory)) rollbackLayout(root,directory); }
    catch (recoveryError) { release=false; throw Error(error.message+'; LAYOUT_RECOVERY_REQUIRED: '+recoveryError.message); }
    throw error;
  } finally { if (release) fs.unlinkSync(lock); }
}

export function undoInstalledLayout(root,run) {
  if (interruptedLayout(root)) throw Error('LAYOUT_RECOVERY_REQUIRED');
  rollbackLayout(root,transactionPath(root,run));
}
