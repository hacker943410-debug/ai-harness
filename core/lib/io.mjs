const portableApi=()=>globalThis[Symbol.for('j-harness.portable.v1')];
export const portableContext=()=>portableApi()?.context??null;
export const mutableRoot=()=>portableApi().mutableRoot();
export const portableStatus=()=>portableApi().portableStatus();
export const scopedFingerprint=(project,digestFile=fileHash)=>portableApi().scopedFingerprint(project,credentialPathName,digestFile);
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';
import {redactSecrets} from './secrets.mjs';
export const version=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
export const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
export function fileHash(file){
 return fileHashWithStat(file).hash;
}
const fileStatFields=['dev','ino','size','mtimeNs','ctimeNs'];
export const fileStamp=stat=>fileStatFields.map(field=>stat[field]).join('/');
export function sameFileStat(a,b){
 return fileStatFields.every(field=>a[field]===b[field]);
}
export function fileHashWithStat(file){
 const fd=fs.openSync(file,'r');
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  if(!before.isFile())throw Error('FINGERPRINT_REQUIRES_REGULAR_FILE');
  const chunkLimit=256n*1024n;
  const buffer=Buffer.allocUnsafe(Number(before.size<chunkLimit?before.size:chunkLimit));
  const digest=before.size>chunkLimit?crypto.createHash('sha256'):null;
  let remaining=before.size;
  while(remaining>0n){
   const offset=digest?0:buffer.length-Number(remaining);
   const count=fs.readSync(fd,buffer,offset,Number(remaining<chunkLimit?remaining:chunkLimit),null);
   if(count===0)throw Error('FILE_CHANGED_DURING_HASH');
   digest?.update(buffer.subarray(0,count));
   remaining-=BigInt(count);
  }
  const after=fs.fstatSync(fd,{bigint:true});
  const current=fs.statSync(file,{bigint:true});
  if(!sameFileStat(before,after)||!sameFileStat(after,current))
   throw Error('FILE_CHANGED_DURING_HASH');
  return {hash:digest?digest.digest('hex'):crypto.hash('sha256',buffer),stat:current};
 }finally{fs.closeSync(fd);}
}
export const json=value=>JSON.stringify(value,null,2)+'\n';
export function credentialPathName(name){
 return /^(?:\.env(?:\.|$)|\.npmrc$|\.netrc$|_netrc$|auth\.json$|tokens\.json$|oauth_(?:creds|tokens)\.json$|credentials|client_secret|service-account|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$))/i.test(name)
  || /\.(?:pem|key|p12|pfx|credentials\.json)$/i.test(name);
}
export const home=explicit=>portableContext()?.project??path.resolve(explicit??process.env.CODEX_HOME??path.join(os.homedir(),'.codex'));
export const rootFor=h=>portableContext()?.root??path.join(h,'j-harness-core');
export function noLinks(target){let cursor=path.resolve(target);while(true){if(fs.existsSync(cursor)&&fs.lstatSync(cursor).isSymbolicLink())throw Error('LINK_PATH_REFUSED: '+cursor);const p=path.dirname(cursor);if(p===cursor)break;cursor=p;}}
const sharingRetryMs=[20,50,100];
const sharingWait=new Int32Array(new SharedArrayBuffer(4));
export function atomic(file,bytes,{retrySharing=false,durable=false,beforeReplace}={}){
 noLinks(file);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const tmp=file+'.tmp-'+crypto.randomUUID();
 let created=false;
 try{
  const fd=fs.openSync(tmp,'wx',0o600);
  created=true;
  try{fs.writeFileSync(fd,bytes);if(durable)fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  for(let attempt=0;;attempt++){
   try{beforeReplace?.();fs.renameSync(tmp,file);created=false;return;}
   catch(error){
    // Windows sharing violations can surface as EPERM or EBUSY.
    // Leave the destination intact and retry only this atomic replacement.
    if(!retrySharing||process.platform!=='win32'||!['EPERM','EBUSY'].includes(error.code)||attempt>=sharingRetryMs.length)throw error;
    Atomics.wait(sharingWait,0,0,sharingRetryMs[attempt]);
    noLinks(file);
    const target=fs.lstatSync(file,{throwIfNoEntry:false});
    if(target&&!target.isFile())throw error;
   }
  }
 }finally{if(created&&fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
export function readJson(file,fallback=null){if(!fs.existsSync(file))return fallback;noLinks(file);return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
export const safeTextLimit=12000;
export function safeText(text){if(typeof text!=='string'||!text.trim()||text.length>safeTextLimit)throw Error('BOUNDED_TEXT_REQUIRED');if(redactSecrets(text)!==text)throw Error('SECRET_LIKE_TEXT_REFUSED');return text;}
export function copyTree(source,dest){noLinks(source);noLinks(dest);if(!fs.statSync(source).isDirectory())throw Error('DIRECTORY_REQUIRED');fs.mkdirSync(dest,{recursive:true});for(const item of fs.readdirSync(source,{withFileTypes:true})){if(item.name==='__pycache__'||/\.py[co]$/.test(item.name))continue;const a=path.join(source,item.name),b=path.join(dest,item.name);if(item.isSymbolicLink())throw Error('SKILL_OR_RUNTIME_LINK_REFUSED');if(item.isDirectory())copyTree(a,b);else if(item.isFile())fs.copyFileSync(a,b);}}
export function treeFiles(root,exclude=new Set()){const rows=[];function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){if(exclude.has(item.name))continue;const file=path.join(dir,item.name);if(item.isSymbolicLink())throw Error('LINK_IN_RUNTIME');if(item.isDirectory())walk(file);else if(item.isFile())rows.push({path:path.relative(root,file).replaceAll('\\','/'),sha256:fileHash(file)});}}walk(root);return rows.sort((a,b)=>a.path.localeCompare(b.path,'en'));}
export const stateFile=h=>path.join(rootFor(h),'install.json');
export function load(h){const s=readJson(stateFile(h));if(!s||s.product!=='J Harness Core'||s.schema!==1||s.home!==h)throw Error('CORE_NOT_INSTALLED_FOR_THIS_CODEX_HOME');return s;}
export function projectSlot(h,project){noLinks(project);const real=fs.realpathSync(path.resolve(project));const slot=path.join(real,'.jh-artifacts','j-harness-core');noLinks(slot);return slot;}
// Historical records are read-only compatibility input; never migrate/delete implicitly.
export function legacyProjectSlot(h,project){const real=fs.realpathSync(path.resolve(project));const slot=path.join(rootFor(h),'projects',hash(real).slice(0,24));noLinks(slot);return slot;}
