import fs from 'node:fs';
import path from 'node:path';
import {findExecutable} from '../environment/doctor.mjs';
import {atomic,noLinks} from './io.mjs';

const start = '<!-- J-HARNESS-CLAUDE:START -->';
const end = '<!-- J-HARNESS-CLAUDE:END -->';
const importLine = '@AGENTS.md';
const agentsStart = '<!-- J-HARNESS-PORTABLE:START -->';
const agentsEnd = '<!-- J-HARNESS-PORTABLE:END -->';
const maxBytes = 1024 * 1024;

function guidanceFile(project,name) {
 const file = path.join(project,name);
 try {
  const stat = fs.lstatSync(file);
  noLinks(file);
  if (!stat.isFile() || stat.size > maxBytes) return {state:'REVIEW_REQUIRED'};
  const bytes = fs.readFileSync(file);
  if (bytes.length > maxBytes) return {state:'REVIEW_REQUIRED'};
  const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  return {state:'PRESENT',bytes,text};
 } catch (error) {
  return {state:error.code === 'ENOENT' ? 'MISSING' : 'REVIEW_REQUIRED'};
 }
}

function hasMarkdownImport(text, nested = false) {
 const visible = text.replace(/<!--[^]*?(?:-->|$)/g,'');
 let fence = null;
 for (const line of visible.split(/\r?\n/)) {
  const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (fence) {
   if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
  } else if (marker) {
   fence = marker[1];
  } else if ((nested ? /^ {0,3}@\.\.\/AGENTS\.md[ \t]*$/ : /^ {0,3}@(?:\.\/)?AGENTS\.md[ \t]*$/).test(line)) {
   return true;
  }
 }
 return false;
}

function claudeState(file) {
 if (file.state !== 'PRESENT') return file.state === 'MISSING' ? 'CONNECT_AVAILABLE' : 'REVIEW_REQUIRED';
 const {text} = file;
 const begin = text.indexOf(start), finish = text.indexOf(end);
 if (begin !== -1 || finish !== -1) {
  const managed = text.slice(begin,finish+end.length).replaceAll('\r\n','\n');
  if (begin === -1 || finish < begin || text.lastIndexOf(start) !== begin || text.lastIndexOf(end) !== finish ||
      managed !== [start,importLine,end].join('\n')) return 'REVIEW_REQUIRED';
 }
 if (hasMarkdownImport(text.replace(/^\uFEFF/,''))) return 'IMPORT_PRESENT';
 return begin === -1 ? 'CONNECT_AVAILABLE' : 'REVIEW_REQUIRED';
}

// Return original offsets so upgrade can replace just the managed bytes.
export function projectBridgeRange(text,expectedProjectBridge) {
 const first = text.indexOf(agentsStart), last = text.indexOf(agentsEnd);
 if (first < 0 || last <= first || text.lastIndexOf(agentsStart) !== first || text.lastIndexOf(agentsEnd) !== last) return null;
 const after = last+agentsEnd.length;
 const block = text.slice(first,after);
 if (block.replaceAll('\r\n','\n') !== expectedProjectBridge) return null;
 return {first,after,eol:block.startsWith(agentsStart+'\r\n') ? '\r\n' : '\n'};
}

export function projectGuidance(project,{projectBinding,expectedProjectBridge}) {
 if (projectBinding !== 'BOUND_VERIFIED') return {state:'SETUP_REQUIRED',modelApplication:'NOT_OBSERVED'};
 const {state,text=''} = guidanceFile(project,'AGENTS.md');
 const agents = state === 'PRESENT' ? (projectBridgeRange(text,expectedProjectBridge) ? 'MANAGED_BLOCK_PRESENT' : 'REVIEW_REQUIRED') : state;
 const override = guidanceFile(project,'AGENTS.override.md');
 const agy = guidanceFile(project,'GEMINI.md');
 const rootClaude = claudeState(guidanceFile(project,'CLAUDE.md'));
 const local = guidanceFile(project,'CLAUDE.local.md');
 const nested = guidanceFile(project,'.claude/CLAUDE.md');
 let importFile = null;
 if (rootClaude === 'IMPORT_PRESENT') importFile = 'CLAUDE.md';
 else if (local.text && hasMarkdownImport(local.text.replace(/^\uFEFF/,''))) importFile = 'CLAUDE.local.md';
 else if (nested.text && hasMarkdownImport(nested.text.replace(/^\uFEFF/,''),true)) importFile = '.claude/CLAUDE.md';
 return {
  agents,modelApplication:'NOT_OBSERVED',
  codex:{override:override.text?.trim() ? 'OVERRIDE_PRESENT' : override.state === 'REVIEW_REQUIRED' ? 'REVIEW_REQUIRED' : 'NONE',
   overrideUsesBridge:!!override.text && !!projectBridgeRange(override.text,expectedProjectBridge),
   exceedsDefaultGuidanceBudget:Buffer.byteLength(override.text?.trim() ? override.text : text)>32768},
  claude:{state:rootClaude,localInstructions:local.state,importFile,nestedInstructions:nested.state},
  agy:{additionalGeminiGuidance:agy.state,
   bridgeExceedsRuleBudget:Buffer.byteLength(text.slice(0,text.indexOf(agentsEnd)+agentsEnd.length))>24000},
 };
}

// Used by both the badge command and the offline check, after runtime validation.
export function projectBadge(version,guidance) {
 return guidance.agents === 'MANAGED_BLOCK_PRESENT' ? '[J Harness v'+version+']' : null;
}

function projectLink(client,context,guidance,badge) {
 const root = 'AGENTS.md';
 if (context.projectBinding !== 'BOUND_VERIFIED')
  return {state:'SETUP_REQUIRED',file:root,reason:context.projectBinding,
   next:context.projectBinding === 'UNBOUND' ? '.\\JHarness.cmd setup' : '기존 프로젝트 바인딩을 확인하세요.'};
 if (!badge) return {state:'REVIEW_REQUIRED',file:root,reason:guidance.agents,next:'AGENTS.md의 J Harness 관리 지침을 확인하세요.'};
 if (client === 'codex') {
  const {override,overrideUsesBridge,exceedsDefaultGuidanceBudget} = guidance.codex;
  const file = override === 'NONE' ? root : 'AGENTS.override.md';
  if (override !== 'NONE' && !overrideUsesBridge)
   return {state:'REVIEW_REQUIRED',file,reason:override,next:'우선 적용되는 AGENTS.override.md의 하네스 지침을 확인하세요.'};
  if (exceedsDefaultGuidanceBudget)
   return {state:'REVIEW_REQUIRED',file,reason:'DEFAULT_GUIDANCE_BUDGET_EXCEEDED',next:'Codex의 프로젝트 지침 용량과 관리 지침 위치를 확인하세요.'};
  return {state:'LINKED',file,reason:'MANAGED_BLOCK_PRESENT'};
 }
 if (client === 'claude') {
  const {state,importFile,localInstructions,nestedInstructions} = guidance.claude;
  if (state === 'REVIEW_REQUIRED') return {state,file:'CLAUDE.md',reason:'CLAUDE_GUIDANCE_REQUIRES_REVIEW',next:'CLAUDE.md의 관리 블록과 import를 확인하세요.'};
  if (importFile) return {state:'LINKED',file:importFile,reason:'IMPORTS_AGENTS_MD'};
  if ([localInstructions,nestedInstructions].includes('REVIEW_REQUIRED'))
   return {state:'REVIEW_REQUIRED',file:localInstructions === 'REVIEW_REQUIRED' ? 'CLAUDE.local.md' : '.claude/CLAUDE.md',
    reason:'INSTRUCTIONS_UNREADABLE',next:'표시된 프로젝트 지침 파일을 확인하세요.'};
  return {state:'EXPLICIT_LINK_AVAILABLE',file:'CLAUDE.md',reason:'NO_VERIFIED_IMPORT',next:'.\\JHarness.cmd connect claude'};
 }
 if (guidance.agy.bridgeExceedsRuleBudget)
  return {state:'REVIEW_REQUIRED',file:root,reason:'AGY_RULE_BUDGET_EXCEEDED',next:'AGY의 24,000바이트 지침 한도 안에 관리 블록 전체가 들어가는지 확인하세요.'};
 if (guidance.agy.additionalGeminiGuidance !== 'MISSING')
  return {state:'REVIEW_REQUIRED',file:'GEMINI.md',reason:'ADDITIONAL_AGY_GUIDANCE',next:'GEMINI.md와 AGENTS.md의 프로젝트 지침을 함께 확인하세요.'};
 return {state:'LINKED',file:root,reason:'MANAGED_BLOCK_PRESENT'};
}

export function clientChecks(context,guidance) {
 const badge = projectBadge(context.version,guidance);
 const clients = ['codex','claude','agy'].map(client=>{
  const launcher = findExecutable(client);
  const link = projectLink(client,context,guidance,badge);
  const state = !launcher ? 'CLI_NOT_FOUND' : link.state === 'LINKED' ? 'LOCAL_READY' : link.state;
  return {client,state,launcher,link,...(!launcher ? {next:'.\\JHarness.cmd environment plan --client '+client} : {})};
 });
 return {scope:'PROJECT_ROOT_DEFAULT_INSTRUCTIONS',projectBinding:context.projectBinding,badge,modelApplication:'NOT_OBSERVED',clients};
}

export function connectClaude(project,context) {
 const guidance = projectGuidance(project,context);
 if (guidance.agents !== 'MANAGED_BLOCK_PRESENT') throw Error('PROJECT_AGENTS_GUIDANCE_REQUIRES_REVIEW');
 const name = 'CLAUDE.md';
 const file = path.join(project,name);
 const current = guidanceFile(project,name);
 const state = claudeState(current);
 if (state === 'REVIEW_REQUIRED') throw Error('CLAUDE_GUIDANCE_REQUIRES_REVIEW');
 if (guidance.claude.importFile) return {result:'CLAUDE_IMPORT_PRESENT',file:guidance.claude.importFile,changed:false,modelApplication:'NOT_OBSERVED'};
 const eol = current.text?.includes('\r\n') ? '\r\n' : '\n';
 const suffix = (current.bytes?.length ? eol+eol : '')+[start,importLine,end,''].join(eol);
 const bytes = Buffer.concat([current.bytes??Buffer.alloc(0),Buffer.from(suffix)]);
 if (bytes.length > maxBytes || !hasMarkdownImport((current.text??'')+suffix)) throw Error('CLAUDE_GUIDANCE_REQUIRES_REVIEW');
 noLinks(file);
 if (current.state === 'MISSING') {
  fs.writeFileSync(file,bytes,{flag:'wx'});
 } else {
  if (!fs.readFileSync(file).equals(current.bytes)) throw Error('CLAUDE_GUIDANCE_CHANGED_RETRY');
  atomic(file,bytes);
 }
 return {result:'CLAUDE_IMPORT_PRESENT',file:name,changed:true,modelApplication:'NOT_OBSERVED'};
}
