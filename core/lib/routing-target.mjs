import fs from 'node:fs';
import path from 'node:path';
import {noLinks,portableContext,readJson} from './io.mjs';

import {harnessIntent} from './harness-engine.mjs';

const key=value=>value.normalize('NFKC').toLowerCase();
const escape=value=>value.replace(/[.*+?^$()|[\]\\{}]/g,'\\$&');

export function isHarnessManagementRequest(goal) {
 return harnessIntent(goal.normalize('NFKC')) !== null;
}

function scopeCandidates(root) {
 const file=path.join(root,'.ai','harness-layout.json');
 noLinks(file);
 const config=readJson(file);
 if(config?.profile!=='workspace')return [];
 // Resolve targets only after validating registration against exclusions.
 if(config.excludeFromChanges!==undefined)portableContext()?.changeExclusions();
 if(config.version!==1||config.projects!==undefined&&!Array.isArray(config.projects))throw Error('INVALID_ROUTING_WORKSPACE_PROJECTS');
 const candidates=[];
 for(const name of config.projects??[]){
  if(typeof name!=='string'||!name||name.startsWith('.')||/[\\/:]/.test(name))throw Error('INVALID_ROUTING_TARGET_NAME');
  const directory=path.join(root,name);
  noLinks(directory);
  if(!fs.statSync(directory,{throwIfNoEntry:false})?.isDirectory())throw Error('ROUTING_TARGET_DIRECTORY_MISSING: '+name);
  if(candidates.some(row=>key(row.name)===key(name)))throw Error('DUPLICATE_ROUTING_TARGET');
  candidates.push({name,project:directory});
 }
 return candidates;
}

export function routingScope(root,goal,target) {
 const candidates=scopeCandidates(root);
 if(target==='.' || target===undefined&&!candidates.length)return {status:'RESOLVED',project:root,selectedBy:'PROJECT_ROOT'};
 if(target!==undefined){
  const entry=candidates.find(row=>key(row.name)===key(target));
  if(!entry)throw Error('TARGET_NOT_REGISTERED: '+target);
  return {status:'RESOLVED',...entry,selectedBy:'EXPLICIT_TARGET'};
 }
 const request=key(goal);
 const named=candidates.filter(({name})=>{
  const term=key(name);
  return /[^\x00-\x7F]/.test(term)?request.includes(term):new RegExp('(?:^|[^a-z0-9_-])'+escape(term)+'(?:$|[^a-z0-9_-])','i').test(request);
 });
 if(named.length===1)return {status:'RESOLVED',...named[0],selectedBy:'REQUEST_NAME'};
 if(!named.length&&isHarnessManagementRequest(goal)){
  return {status:'RESOLVED',project:root,selectedBy:'WORKSPACE_HARNESS_REQUEST'};
 }
 if(!named.length&&candidates.length===1)return {status:'RESOLVED',...candidates[0],selectedBy:'ONLY_WORKSPACE_APP'};
 return {status:'TARGET_REQUIRED',candidates:named.length?named:candidates,
  next:'앱을 지정하려면 route --target <앱 이름>을 사용하세요. 작업 공간 자체는 --target .을 사용하세요.'};
}
