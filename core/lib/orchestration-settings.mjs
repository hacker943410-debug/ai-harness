import fs from 'node:fs';
import path from 'node:path';
import {atomic,hash,noLinks,readJson} from './io.mjs';
import {approvedWorkerHost,validHostId} from './orchestration-host-config.mjs';

export const orchestrationSettingsFile='.ai/harness-orchestration.json';
const clients=['codex','claude','agy','gemini','terminal','ci','chat'];
const defaults={calls:10,sessionStarts:10,timeoutSeconds:300,tokens:null,concurrency:1};

function projectIdentity(project){
 const real=fs.realpathSync.native(project);
 return hash(process.platform==='win32'?real.toLowerCase():real);
}

export function validateOrchestrationClient(client,approval){
 if(!clients.includes(client)||approval===true&&!['codex','terminal','ci'].includes(client)||
    approval&&approval!==true&&(!validHostId(approval.id)||!['claude','agy','gemini','terminal','ci'].includes(client)))
  throw Error('ORCHESTRATION_CLIENT_INVALID');
}

export function orchestrationSettings(project) {
 const file=path.join(project,orchestrationSettingsFile);
 noLinks(file);
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat)return {enabled:false,provider:null,client:'terminal',budget:defaults};
 if(!stat.isFile()||stat.nlink!==1||stat.size>4096)throw Error('ORCHESTRATION_SETTINGS_REQUIRE_REVIEW');
 const data=readJson(file);
 if(data?.schema!==1||typeof data.enabled!=='boolean'||!clients.includes(data.client)||
    !(data.provider===null||data.provider==='codex'&&['codex','terminal','ci'].includes(data.client)||
     validHostId(data.provider)&&data.host?.id===data.provider&&/^[a-f0-9]{64}$/.test(data.host.sha256??'')&&
     Object.keys(data.host).every(key=>['id','sha256'].includes(key))&&['claude','agy','gemini','terminal','ci'].includes(data.client))||
    (data.provider===null||data.provider==='codex')&&data.host!==undefined||
    data.projectSha256!==projectIdentity(project)||
    Object.keys(data).some(key=>!['schema','enabled','client','provider','host','budget','projectSha256'].includes(key)))
  throw Error('ORCHESTRATION_SETTINGS_REQUIRE_REVIEW');
 const budget={...defaults,...data.budget};
 if(Object.keys(budget).some(key=>!Object.hasOwn(defaults,key))||
    !Number.isSafeInteger(budget.calls)||budget.calls<1||budget.calls>12||
    !Number.isSafeInteger(budget.sessionStarts)||budget.sessionStarts<1||budget.sessionStarts>24||
    !Number.isSafeInteger(budget.timeoutSeconds)||budget.timeoutSeconds<5||budget.timeoutSeconds>600||
    !Number.isSafeInteger(budget.concurrency)||budget.concurrency<1||budget.concurrency>3||
    budget.tokens!==null&&(!Number.isSafeInteger(budget.tokens)||budget.tokens<1||budget.tokens>250000))
  throw Error('ORCHESTRATION_BUDGET_INVALID');
 return {...data,budget};
}

export function configureOrchestration(project,action,client,approval=false) {
 const current=orchestrationSettings(project);
 if(action==='status')return current.budget.tokens===null?{...current,
  tokenBudgetNotice:`토큰 상한이 설정되어 있지 않습니다. 오케스트레이션을 활성화한 프로젝트의 ${orchestrationSettingsFile}에서 budget.tokens를 1~250000 사이의 정수로 설정하세요.`}:
  current;
 if(action==='enable')validateOrchestrationClient(client,approval);
 if(!['enable','disable'].includes(action))throw Error('ORCHESTRATION_COMMAND_INVALID');
 if(action==='disable'&&!current.enabled)return current;
 const file=path.join(project,orchestrationSettingsFile);
 const before=fs.existsSync(file)?fs.readFileSync(file):null;
 const host=action==='enable'&&approval&&approval!==true?approval:null;
 if(host){
  const launcher=approvedWorkerHost(project,host.id,host.sha256);
  if(launcher.provider!==client&&launcher.provider!=='offline'&&!['terminal','ci'].includes(client))throw Error('ORCHESTRATION_CLIENT_PROVIDER_MISMATCH');
 }
 const next={schema:1,enabled:action==='enable',client:client??current.client,projectSha256:projectIdentity(project),
  provider:action==='enable'&&approval===true?'codex':host?.id??null,...(host?{host}:{}),budget:current.budget};
 atomic(file,JSON.stringify(next,null,2)+'\n',{durable:true,beforeReplace:()=>{
  noLinks(file);
  const existing=fs.existsSync(file)?fs.readFileSync(file):null;
  if(before?!existing?.equals(before):existing!==null)throw Error('ORCHESTRATION_SETTINGS_CHANGED');
 }});
 return next;
}
