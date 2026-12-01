import fs from 'node:fs';
import path from 'node:path';
import {contained} from './portable-context.mjs';

function* importsIn(text) {
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0]===fence[0] && marker[1].length>=fence.length && !marker[2].trim()) fence=null;
    } else if (marker) {
      fence=marker[1];
    } else {
      const visible=line.replace(/(\x60+)(?!\x60).*?\1(?!\x60)/g,' ');
      for (const match of visible.matchAll(/(?:^|[\s(=])@((?:\\ |[^\s"'\x60<>()[\]])+)/g)) {
        yield match[1].replaceAll('\\ ',' ');
      }
    }
  }
}

// Find import targets without looking in user profiles or following links.
// A queue processes the shortest route first when instructions import each other.
export function localClaudeImports(root,roots,privateFile) {
  const guides=[];
  const excluded=new Set(['.git','.hg','.svn','.agents','.ai','.jh-artifacts','node_modules','.venv',
    '.ssh','.aws','.azure','.gnupg','.kube','.config','.codex','.gemini']);
  function collectRules(relative) {
    const dir=contained(root,relative);
    if (!fs.lstatSync(dir,{throwIfNoEntry:false})?.isDirectory()) return;
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if (entry.name.startsWith('.')) continue;
      const name=relative+'/'+entry.name;
      if (entry.isDirectory()) collectRules(name);
      else if (/\.md$/i.test(entry.name)) guides.push(name);
    }
  }
  for (const entry of roots) {
    if (entry.endsWith('/')) {
      guides.push(entry+'CLAUDE.md');
      collectRules(entry+'rules');
    } else guides.push(entry);
  }
  const targets=new Set(), visited=new Set();
  const pending=guides.map(name=>({name,depth:0}));
  for (let i=0;i<pending.length;i++) {
    const {name,depth}=pending[i];
    if (visited.has(name)) continue;
    visited.add(name);
    const file=contained(root,name);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if (!stat?.isFile()) continue;
    if (stat.size>4*1024*1024) throw Error('LAYOUT_CLAUDE_GUIDE_REQUIRES_REVIEW: '+name);
    for (const value of importsIn(fs.readFileSync(file,'utf8'))) {
      if (/^(?:~|[/\\]{2}|[a-z][a-z\d+.-]*:\/\/)/i.test(value)) continue;
      const target=path.relative(root,path.resolve(path.dirname(file),value));
      if (!target || target==='..' || target.startsWith('..'+path.sep) || path.isAbsolute(target)) continue;
      const relative=target.split(path.sep).join('/');
      for (const candidate of new Set([relative,relative.replace(/[.,;:!?]+$/,'')])) {
        if (!candidate || targets.has(candidate)) continue;
        targets.add(candidate);
        const parts=candidate.split('/');
        if (depth<3 && (!path.extname(candidate) || /\.(?:md|markdown|mdx|txt|rst|adoc|org|ya?ml|json|toml)$/i.test(candidate)) &&
            !parts.some(part=>privateFile(part) || excluded.has(part.toLowerCase()) ||
              /^(?:settings(?:\.local)?\.json|auth\.json|tokens?\.json|oauth_|client_secret|service-account)/i.test(part))) {
          pending.push({name:candidate,depth:depth+1});
        }
      }
    }
  }
  return targets;
}
