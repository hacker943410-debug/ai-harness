#!/usr/bin/env node
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {configurePortable,portableStatus} from './lib/portable-context.mjs';
import {findCode,isCurrentTest} from './lib/code-map.mjs';
import {interruptedLayout,runStructure,workspaceChangeExclusions} from './lib/structure.mjs';
import {runTemplates} from './lib/templates.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
try{
 const args=process.argv.slice(2),separator=args.indexOf('--'),head=separator<0?args:args.slice(0,separator);
 if(head.includes('--codex-home'))throw Error('PROJECT_PORTABLE_DOES_NOT_USE_CODEX_HOME');
 if(head.filter(x=>x==='--project').length>1)throw Error('DUPLICATE_PROJECT_OPTION');
 const at=head.indexOf('--project');let project=process.cwd();if(at>=0){project=head[at+1];if(!project||project.startsWith('--'))throw Error('PROJECT_VALUE_REQUIRED');head.splice(at,2);}
 const context=configurePortable(root,path.resolve(project),workspaceChangeExclusions);
 const command=head[0];
 if(command==='--version'){console.log(context.version);}
 else if(command==='--help'||command==='completion'){console.log('J Harness Core '+context.version+' · PROJECT_PORTABLE\nStart with: .\\JHarness.cmd quickstart\nOther commands: select codex|claude|agy, status, badge, doctor, connect claude, environment, supervisor status [--required], structure, map find, templates list, templates show, route, begin, resume, advance, todo, distribution, verify, finish, policy, skills, progress, quality, learn, lessons');}
 else if(!command){console.log(JSON.stringify(portableStatus(),null,2));}
 else if((['begin','resume','advance','verify','finish'].includes(command)||command==='quality'&&['record','reconcile'].includes(head[1])||command==='todo'&&!['list','log','recover'].includes(head[1])||command==='distribution'&&head[1]!=='status')&&head[1]!=='--help'&&
   context.projectBinding==='BOUND_VERIFIED'&&interruptedLayout(context.project)){
  throw Error('LAYOUT_RECOVERY_REQUIRED');
 }
 else if(command==='finish'&&head[1]!=='--help'&&context.projectBinding==='BOUND_VERIFIED'&&(
   runStructure(context.project,'check').status!=='CONFORMING')){
  throw Error('PROJECT_STRUCTURE_REQUIRES_REVIEW: run JHarness.cmd structure plan');
 }
 else if(command==='templates'){
  if(context.projectBinding!=='BOUND_VERIFIED'||separator>=0)throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
  console.log(JSON.stringify(runTemplates(context.project,head.slice(1)),null,2));
 }
 else if(command==='structure'||command==='map'){
  if(context.projectBinding!=='BOUND_VERIFIED'||separator>=0)throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
  let result;
  if(command==='structure'){
   const [,action,approval]=head;
   if((['plan','check'].includes(action)&&head.length!==2) ||
      (['apply','recover'].includes(action)&&(head.length!==3||approval!=='--approve'))){
    throw Error('USAGE: structure plan|check|apply --approve|recover --approve');
   }
   result=runStructure(context.project,action);
   if(action==='check'&&(result.status!=='CONFORMING'||result.interrupted))process.exitCode=3;
  }else{
   if(head[1]!=='find')throw Error('USAGE: map find <query> [--archives] [--limit 1..8]');
   const args=head.slice(2);
   const archiveOption=args.indexOf('--archives');
   if(archiveOption>=0)args.splice(archiveOption,1);
   let limit=5;
   if(args.length>1&&args.at(-2)==='--limit')limit=Number(args.splice(-2,2)[1]);
   if(args.some(arg=>arg.startsWith('--')))throw Error('UNRECOGNIZED_MAP_OPTION');
   const start=performance.now();
   result=findCode(context.project,args.join(' '),limit,{archivesOnly:archiveOption>=0});
   const ms=Math.round(performance.now()-start);
   const {checkNotice}=await import('./runtime/core/lib/check-diagnostics.mjs');
   const notice=checkNotice([{kind:'map',files:result.indexed,ms}]);
   if(notice)result.checkNotice=notice;
   const {recordCodeMap}=await import('./runtime/core/lib/workflow.mjs');
   try {
    recordCodeMap(context.project,result,result.hits.some(hit=>!hit.archived&&(hit.configuredTest||isCurrentTest(hit.path))));
   } catch (error) {
    if(!error.message.startsWith('WORKFLOW_BUSY:'))throw error;
    result.recording={code:'WORKFLOW_BUSY',message:'검색은 완료했습니다. 작업이 잠겨 있어 검색 기록을 모두 저장하지 못했습니다.'};
   }
  }
  console.log(JSON.stringify(result,null,2));
 }
 else{if(!['status','badge','doctor','environment','quickstart','select','connect','supervisor','route','begin','resume','advance','todo','distribution','verify','finish','policy','skills','progress','quality','learn','lessons'].includes(command))throw Error('COMMAND_UNAVAILABLE_IN_PROJECT_PORTABLE: '+command);process.argv=[process.execPath,path.join(root,'runtime/core/cli.mjs'),'--project',context.project,...head,...(separator<0?[]:['--',...args.slice(separator+1)])];await import('./runtime/core/cli.mjs');}
}catch(error){console.error(JSON.stringify({product:'J Harness Core',mode:'PROJECT_PORTABLE',result:'BLOCKED',reason:error.message}));process.exitCode=1;}
