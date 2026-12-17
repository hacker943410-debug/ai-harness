import fs from 'node:fs';
import path from 'node:path';
import {nativeCodexEnabled,configureNativeCodex,checkNativeCodexEnable} from '../runtime/core/lib/native-codex-mailbox.mjs';
import {managedDevelopmentSettings} from '../runtime/core/lib/managed-development.mjs';
import {atomic,fileHash,hash,noLinks,readJson} from '../runtime/core/lib/io.mjs';
import {managedSourcePath} from '../runtime/core/lib/managed-edit-batch.mjs';

import {projectPathSha256} from '../runtime/core/lib/orca-native-development.mjs';

const setting='.ai/harness-orca-chat.json';
const contract='.ai/harness-develop.json';

function checkedFile(project,relative,max){
 const file=path.join(project,relative);
 noLinks(file);
 const info=fs.lstatSync(file,{throwIfNoEntry:false});
 if(info&&(!info.isFile()||info.nlink!==1||info.size>max))throw Error('ORCA_PROJECT_SETTINGS_REQUIRE_REVIEW');
 return {file,exists:Boolean(info)};
}

export function orcaChatEnabled(project) {
 const {file,exists}=checkedFile(project,setting,2048);
 if(!exists)return false;
 const config=readJson(file);
 if(config?.schema!==1||typeof config.enabled!=='boolean'||typeof config.stockWasEnabled!=='boolean'||
    Object.keys(config).some(key=>!['schema','enabled','stockWasEnabled'].includes(key)))
  throw Error('ORCA_PROJECT_SETTINGS_REQUIRE_REVIEW');
 return config.enabled;
}

function inferContract(project) {
 const checks=[];
 for(const directory of ['tests','test']){
  const folder=path.join(project,directory);
  noLinks(folder);
  if(!fs.lstatSync(folder,{throwIfNoEntry:false})?.isDirectory())continue;
  const entries=fs.readdirSync(folder,{withFileTypes:true});
  if(entries.length>32)throw Error('ORCA_PROJECT_CHECK_CHOICE_REQUIRED');
  for(const row of entries)if(row.isFile()&&!row.isSymbolicLink()&&/\.(?:[cm]?js)$/i.test(row.name))
   checks.push(directory+'/'+row.name);
 }
 if(checks.length!==1)throw Error('ORCA_PROJECT_CHECK_CHOICE_REQUIRED');
 const check=checks[0], resolved=managedSourcePath(project,check);
 if(fs.statSync(resolved).size>16384)throw Error('ORCA_PROJECT_CHECK_CHOICE_REQUIRED');
 const text=fs.readFileSync(resolved,'utf8');
 const imports=[...text.matchAll(/\bfrom\s+['"](\.\.\/src\/[\w./-]+\.(?:[cm]?js))['"]/g)]
  .map(match=>path.posix.normalize(path.posix.join(path.posix.dirname(check),match[1])));
 const editable=[...new Set(imports)];
 if(!editable.length||editable.length>8||editable.some(file=>!file.startsWith('src/')))
  throw Error('ORCA_PROJECT_EDIT_SCOPE_REQUIRED');
 editable.forEach(file=>managedSourcePath(project,file));
 return {client:'codex',editable,check,
  acceptance:'Satisfy the current user request and the existing registered check without altering the check.'};
}

export function orcaProjectSettings(context,action,approval) {
 const {project}=context;
 const {file,exists}=checkedFile(project,setting,2048);
 const enabled=orcaChatEnabled(project);
 const incoming=exists?readJson(file):null;
 if(action==='status')return {enabled,projectChatOnly:true,
  reason:!enabled?'PROJECT_OPT_IN_REQUIRED':nativeCodexEnabled(project)?'READY_FOR_NATIVE_CODEX_CHAT':'PROJECT_INSTRUCTIONS_REQUIRE_REVIEW',
  message:enabled?'Orca의 이 프로젝트에서 새 Codex 채팅을 열고 평소대로 요청하세요.':'이 프로젝트에서 Orca 연동을 한 번 켜야 합니다.'};
 if(action==='disable'){
  if(enabled){
   if(!incoming.stockWasEnabled)configureNativeCodex(context,'disable');
   atomic(file,JSON.stringify({...incoming,enabled:false},null,2)+'\n');
  }
  return orcaProjectSettings(context,'status');
 }
 const registered=checkedFile(project,contract,16384);
 const proposed=registered.exists?managedDevelopmentSettings(project):inferContract(project);
 const projectSha256=projectPathSha256(project);
 const checked=fileHash(managedSourcePath(project,proposed.check));
 const proposalHash=hash(JSON.stringify([projectSha256,enabled,proposed,checked]));
 if(action==='plan'){
  checkNativeCodexEnable(context);
  return {enabled,projectChatOnly:true,projectSha256,scope:proposed.editable,check:proposed.check,
   acceptance:proposed.acceptance,source:registered.exists?'EXISTING_PROJECT_CONTRACT':'LOCAL_TEST_IMPORTS',
   approval:proposalHash,message:'표시된 파일과 검사를 확인한 뒤 Orca-Setup에서 연동 켜기를 선택하세요.'};
 }
 if(action!=='enable')throw Error('USAGE: orca-chat plan|enable|disable|status');
 if(approval!==undefined&&approval!==proposalHash)throw Error('ORCA_PROJECT_PLAN_CHANGED');
 checkNativeCodexEnable(context);
 const stockWasEnabled=enabled?incoming.stockWasEnabled:nativeCodexEnabled(project);
 if(!registered.exists){
  atomic(registered.file,JSON.stringify(proposed,null,2)+'\n',{beforeReplace:()=>{
   if(fs.existsSync(registered.file))throw Error('ORCA_PROJECT_SETTINGS_CHANGED');
  }});
 }
 managedDevelopmentSettings(project);
 configureNativeCodex(context,'enable');
 atomic(file,JSON.stringify({schema:1,enabled:true,stockWasEnabled},null,2)+'\n');
 return {...orcaProjectSettings(context,'status'),projectSha256,scope:proposed.editable,check:proposed.check};
}
