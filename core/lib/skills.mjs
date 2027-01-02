import {portableContext,mutableRoot,portableStatus,scopedFingerprint} from './io.mjs';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {rootFor,readJson,atomic,json,fileHash,hash,noLinks,treeFiles,copyTree,safeText} from './io.mjs';
import {requireOn} from './install.mjs';import {event} from './events.mjs';
import {skillHeader} from './skill-metadata.mjs';
// Official v8.6.2 native copy. Leave it in place and use the updated portable builtin.
const publishedCompanyWord862 = 'ef33d502d2ad73b78f5b3fda4769942f4c97e4b20079c23fd87e35ce309a7eec';
export function metadata(file){noLinks(file);const{name,description}=skillHeader(fs.readFileSync(file,'utf8'));safeText(description);return{name,description,file:path.resolve(file),sha256:fileHash(file),supported:true,status:'SUPPORTED',metadataFormat:'SKILL_SCALAR_SUBSET'};}
function discoverAt(directory,kind){const rows=[];if(!fs.existsSync(directory))return rows;for(const item of fs.readdirSync(directory,{withFileTypes:true})){if(!item.isDirectory()&&!item.isSymbolicLink())continue;const folder=path.join(directory,item.name),file=path.join(folder,'SKILL.md');if(!fs.existsSync(file))continue;try{noLinks(file);rows.push({...metadata(file),kind,source:directory,execution:'INSTRUCTIONS_ONLY_NO_AUTO_SCRIPT_EXECUTION'});}catch(error){rows.push({name:item.name,description:null,kind,supported:false,status:error.message.includes('METADATA')||error.message.includes('DESCRIPTION')||error.message.includes('FRONTMATTER')?'UNSUPPORTED_OR_INVALID_METADATA':'UNREADABLE_OR_LINK_REQUIRES_REVIEW',reason:error.message,file:path.resolve(file),execution:'NOT_SUPPORTED_NO_EXECUTION'});}}return rows;}
export function list(h,project,{includeUser=!portableContext()}={}){const root=rootFor(h),runtime=path.join(root,'runtime');const rows=[...discoverAt(path.join(runtime,'core/skills'),'BUILTIN'),...discoverAt(path.join(runtime,'skills'),'REUSED_V7'),...discoverAt(path.join(portableContext()?mutableRoot():root,'registered'),'APPROVED_EXTERNAL')];
 const locations=[path.join(project,'.agents/skills'),...(!portableContext()?[path.join(h,'skills')]:[])];let cursor=path.resolve(project),repository=null;while(true){if(fs.existsSync(path.join(cursor,'.git'))){repository=cursor;break;}const parent=path.dirname(cursor);if(parent===cursor)break;cursor=parent;}if(repository&&!portableContext()){for(cursor=path.resolve(project);cursor!==repository;cursor=path.dirname(cursor))locations.push(path.join(path.dirname(cursor),'.agents/skills'));}if(includeUser)locations.push(path.join(os.homedir(),'.agents/skills'));
 for(const location of [...new Set(locations)])rows.push(...discoverAt(location,'INSTALLED_DISCOVERED_NOT_AUTO_APPROVED'));
 const seen=new Set();return rows.filter(r=>{if(seen.has(r.file))return false;seen.add(r.file);return true;});
}
export function search(h,project,query,options){safeText(query);const q=query.toLowerCase(),terms=[...new Set([...q.split(/[^\p{L}\p{N}-]+/u),...['웹','고객','crm','개발','테스트','dashboard','대시보드','검증','web','bug','오류'].filter(t=>q.includes(t))])].filter(t=>t.length>1);return list(h,project,options).filter(r=>r.supported!==false).map(r=>{const text=(r.name+' '+r.description).toLowerCase();let score=terms.reduce((n,t)=>n+(text.includes(t)?1:0),0);if(r.name==='jh-web-quality'&&/웹|고객|web|crm/i.test(q))score+=3;if(r.name==='jh-guided-development'&&/개발|만들|앱|build|app/i.test(q))score+=2;return{...r,score};}).filter(r=>r.score>0).sort((a,b)=>b.score-a.score);}
export function readSkill(h,project,id,options){
 requireOn(h);const matches=list(h,project,options).filter(r=>r.name===id&&r.sha256);
 let row=matches.length===1?matches[0]:null;
 if(matches.length>1){
  const canonical=matches.filter(r=>r.kind==='BUILTIN');
  if(canonical.length===1&&matches.every(r=>r===canonical[0]||r.kind==='INSTALLED_DISCOVERED_NOT_AUTO_APPROVED')){
   const fingerprint=inspect(path.dirname(canonical[0].file)).treeSha256;
   const discovered=matches.filter(r=>r!==canonical[0]).map(r=>inspect(path.dirname(r.file)).treeSha256);
   const compatibleKnownCopy=portableContext()&&id==='jh-company-word';
   if(discovered.every(sha=>sha===fingerprint||compatibleKnownCopy&&sha===publishedCompanyWord862)){
    const equivalentDiscoveredCopies=discovered.filter(sha=>sha===fingerprint).length;
    row={...canonical[0],equivalentDiscoveredCopies};
    if(equivalentDiscoveredCopies!==discovered.length)row.previousPublishedDiscoveredCopies=discovered.length-equivalentDiscoveredCopies;
   }
  }
 }
 if(!row)throw Error('SKILL_MISSING_OR_DUPLICATE_USE_UNIQUE_REGISTERED_NAME');
 if(row.kind==='INSTALLED_DISCOVERED_NOT_AUTO_APPROVED')throw Error('DISCOVERED_SKILL_REQUIRES_LOCAL_REVIEW_AND_REGISTRATION');
 if(row.kind==='APPROVED_EXTERNAL'){const registered=readJson(path.join(portableContext()?mutableRoot():rootFor(h),'skills-registry.json'),[]).find(x=>x.name===id);if(!registered||inspect(path.dirname(row.file)).treeSha256!==registered.treeSha256)throw Error('REGISTERED_SKILL_CHANGED_REVIEW_REQUIRED');}
 const content=fs.readFileSync(row.file,'utf8');return{...row,content,queryOnly:true,claim:'CONTENT_RETURNED_NOT_PROOF_OF_MODEL_BEHAVIOR'};
}
export function inspect(directory){noLinks(directory);const rows=treeFiles(directory),manifest=path.join(directory,'SKILL.md'),meta=metadata(manifest),risks=[];for(const row of rows){if(/\.(?:ps1|cmd|bat|sh|py|mjs|js|exe|dll)$/i.test(row.path))risks.push({file:row.path,risk:'EXECUTABLE_OR_SCRIPT_REQUIRES_REVIEW'});}return{...meta,files:rows,treeSha256:hash(JSON.stringify(rows)),risk:risks.length?'SCRIPT_REVIEW_REQUIRED':'INSTRUCTIONS_REVIEW_REQUIRED',risks,remoteDownload:false,executed:false};}
export function register(h,directory,source,reviewHash,approved){requireOn(h);if(!approved)throw Error('EXPLICIT_REVIEW_APPROVAL_REQUIRED');if(!/^https:\/\//.test(source??''))throw Error('HTTPS_SOURCE_REFERENCE_REQUIRED_NO_DOWNLOAD');const url=new URL(source);if(url.username||url.password)throw Error('SOURCE_MUST_NOT_CONTAIN_CREDENTIALS');const observed=inspect(directory);if(observed.treeSha256!==reviewHash)throw Error('REVIEW_HASH_MISMATCH');const folder=path.join(portableContext()?mutableRoot():rootFor(h),'registered',observed.name);if(fs.existsSync(folder))throw Error('REGISTERED_SKILL_ALREADY_EXISTS');copyTree(directory,folder);const registry=path.join(portableContext()?mutableRoot():rootFor(h),'skills-registry.json'),rows=readJson(registry,[]);rows.push({name:observed.name,source,treeSha256:observed.treeSha256,risk:observed.risk,approvedVia:'EXPLICIT_CLI_REVIEW_FLAG_NOT_OS_ATTESTATION',utc:new Date().toISOString()});atomic(registry,json(rows));return rows.at(-1);}
export function record(h,project,id,result,note){requireOn(h);if(!['APPLIED','FAILED','NOT_RUN'].includes(result))throw Error('SKILL_RESULT_REQUIRED');safeText(note);const skill=readSkill(h,project,id);
 return event(h,project,'skill_result',{name:id,sha256:skill.sha256,result,note,source:'AGENT_REPORTED_NOT_INDEPENDENT_PROOF',readEvidence:'CONTENT_RESOLVED_AT_EXPLICIT_RECORD_NOT_PROOF_OF_PRIOR_READ'});
}
