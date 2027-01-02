#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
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
 else if(command==='--help'||command==='completion'){
  console.log('J Harness Core '+context.version+' · PROJECT_PORTABLE\n'+
   'Start with: node .agents/j-harness/portable.mjs --project . quickstart\n'+
   'Windows: .\\JHarness.cmd quickstart\n'+
   'Dynamic orchestration: orchestration --help\n'+
   'Other commands: select codex|claude|agy, status, badge, doctor, connect claude, environment, supervisor status [--required], structure, map find, templates list, templates show, route, begin, resume, advance, todo, distribution, verify, finish, policy, skills, progress, quality, chat, codex-chat, orca-chat, orchestration, develop, learn, lessons');
 }
 else if(!command){console.log(JSON.stringify(portableStatus(),null,2));}
 else if((['begin','resume','advance','verify','finish','develop','chat','codex-chat'].includes(command)||command==='quality'&&['record','reconcile'].includes(head[1])||command==='todo'&&!['list','log','recover'].includes(head[1])||command==='distribution'&&head[1]!=='status')&&head[1]!=='--help'&&
   context.projectBinding==='BOUND_VERIFIED'&&interruptedLayout(context.project)){
  throw Error('LAYOUT_RECOVERY_REQUIRED');
 }
 else if(context.projectBinding==='BOUND_VERIFIED'&&head[1]!=='--help'&&
   (['begin','resume','advance','verify','finish'].includes(command)||
    command==='todo'&&!['list','log','recover'].includes(head[1]))&&
   fs.existsSync(path.join(context.project,'.jh-artifacts/j-harness-core/managed-edit-journal.json'))){
  throw Error('MANAGED_DEVELOPMENT_RECOVERY_REQUIRED');
 }
 else if(command==='finish'&&head[1]!=='--help'&&context.projectBinding==='BOUND_VERIFIED'&&(
   runStructure(context.project,'check').status!=='CONFORMING')){
  throw Error('PROJECT_STRUCTURE_REQUIRES_REVIEW: run JHarness.cmd structure plan');
 }
 else if(command==='orchestration'){
  if(separator>=0)throw Error('ORCHESTRATION_COMMAND_INVALID');
  if(head[1]==='run'&&interruptedLayout(context.project))throw Error('LAYOUT_RECOVERY_REQUIRED');
  const {orchestrationEntry}=await import('./lib/orchestration-entry.mjs');
  const {code,body}=await orchestrationEntry(context,head.slice(1),{checkStructure:()=>runStructure(context.project,'check').status==='CONFORMING'});
  console.log(JSON.stringify(body,null,2));
  process.exitCode=code;
 }
 else if(command==='orca-chat'){
  const action=head[1], approval=head[2];
  const fromSetup=action==='enable'&&head.length===3&&/^[0-9a-f]{64}$/.test(approval);
  const reviewer=action==='reviewer';
  if(context.projectBinding!=='BOUND_VERIFIED'||separator>=0||!['plan','enable','disable','status','reviewer'].includes(action)||
     (head.length!==2&&!fromSetup&&!reviewer))throw Error('USAGE: orca-chat plan|enable|disable|status|reviewer');
  const {orcaProjectSettings,configureOrcaReviewer}=await import('./lib/orca-project.mjs');
  if(reviewer&&head.length===2)console.log(JSON.stringify(configureOrcaReviewer(context.project,[]),null,2));
  else if(reviewer||['enable','disable'].includes(action)){
   if(interruptedLayout(context.project))throw Error('LAYOUT_RECOVERY_REQUIRED');
   if(fs.existsSync(path.join(context.project,'.jh-artifacts/j-harness-core/managed-edit-journal.json')))
    throw Error('MANAGED_DEVELOPMENT_RECOVERY_REQUIRED');
   const {withManagedDevelopmentLock}=await import('./runtime/core/lib/workflow-lock.mjs');
   const result=withManagedDevelopmentLock(context.project,()=>reviewer?
    configureOrcaReviewer(context.project,head.slice(2)):orcaProjectSettings(context,action,approval));
   console.log(JSON.stringify(result,null,2));
  }else console.log(JSON.stringify(orcaProjectSettings(context,action),null,2));
 }
 else if(command==='codex-chat'){
  if(head[1]==='--help'&&head.length===2&&separator<0){
   console.log('JHarness.cmd codex-chat enable|disable|status|verified|result · stock Codex CLI project integration');
  } else {
   const hasFirstRequest=head[1]==='verified'&&separator===2&&args.length===4;
   if(context.projectBinding!=='BOUND_VERIFIED'||head.length!==2||(separator>=0&&!hasFirstRequest))
    throw Error('USAGE: codex-chat enable|disable|status|verified|result');
   if(head[1]==='verified'){
    const {openVerifiedCodexTui}=await import('./runtime/core/lib/verified-codex-tui.mjs');
    const outcome=await openVerifiedCodexTui(context,{firstRequest:hasFirstRequest?args[3]:undefined,checkStructure:()=>runStructure(context.project,'check').status==='CONFORMING'});
    console.log(JSON.stringify(outcome,null,2));
    if(outcome.result!=='COMPLETE_LOCAL_VERIFIED')process.exitCode=3;
   }else if(head[1]==='result'){
    const {readNativeEvidence}=await import('./runtime/core/lib/native-review-evidence.mjs');
    const {inspectWorkflow}=await import('./runtime/core/lib/workflow.mjs');
    const {hash,projectSlot}=await import('./runtime/core/lib/io.mjs');
    const {todoSnapshot}=await import('./runtime/core/lib/project-fingerprint.mjs');
    const receipt=readNativeEvidence(path.join(projectSlot(context.project,context.project),'managed-development.json'));
    const state=inspectWorkflow(context.project,context.project);
    if(!receipt?.nativeChat)throw Error('NATIVE_CODEX_RESULT_UNAVAILABLE');
    const check=receipt.checks?.at(-1);
    const verification=state?.verification;
    const reviewed=state?.nativeReview&&state.nativeReview.requestId===receipt.requestId&&state.nativeReview.checkId===check?.id&&
     state.nativeReview.requestSha256===receipt.requestSha256&&state.nativeReview.verdict==='accept';
    const committed=Boolean(state?.finished&&state.runId===receipt.runId&&hash(state.goal)===receipt.requestSha256&&
     state.todo?.items.some(item=>item.id===receipt.todoId&&item.status==='DONE')&&check?.result==='PASS'&&
     verification?.id===check.id&&verification.exitCode===0&&verification.commandSha256===check.commandSha256&&
     verification.todoSnapshotSha256===todoSnapshot(context.project).sha256&&receipt.edits?.length&&
     (reviewed||receipt.decision==='DIRECT'&&receipt.review==='NOT_REQUIRED'));
    const stale=receipt.result==='COMPLETE_LOCAL_VERIFIED'&&!committed;
    console.log(JSON.stringify({requestId:receipt.requestId,todoId:receipt.todoId,
     result:committed?'COMPLETE_LOCAL_VERIFIED':stale?'VERIFIED_AWAITING_HANDOFF':receipt.result,
     review:committed&&reviewed?'ACCEPTED':stale?'STALE':receipt.review,
     reason:committed?null:stale?'MANAGED_COMPLETION_EVIDENCE_CHANGED':receipt.reason,
     stop:committed?undefined:receipt.stop,sourceDisposition:receipt.sourceDisposition,
     files:[...new Set((receipt.edits??[]).map(row=>row.file))],checks:receipt.checks},null,2));
   }else if(['run','run-verified'].includes(head[1])){
    const {developFromStockCodex}=await import('./runtime/core/lib/managed-development.mjs');
    const {orcaChatEnabled}=await import('./lib/orca-project.mjs');
    const {isOrcaStructuredChatHint}=await import('./runtime/core/lib/orca-native-development.mjs');
    const orcaNative=head[1]==='run'&&isOrcaStructuredChatHint()&&orcaChatEnabled(context.project);
    const outcome=await developFromStockCodex(context.project,{orcaNative,verifiedReview:head[1]==='run-verified',checkStructure:()=>runStructure(context.project,'check').status==='CONFORMING'});
    const {result,reason,stop,sourceDisposition,requestId,decision,review,workerCount,runId,todoId,checks,edits,nativeChat,reviewSubmission,usage,orchestration}=outcome;
    const {hash}=await import('./runtime/core/lib/io.mjs');
    const orchestrationResultSha256=orchestration?hash(JSON.stringify(orchestration.roles)):undefined;
    console.log(JSON.stringify({result,reason,stop,sourceDisposition,requestId,decision,review,workerCount,runId,todoId,nativeChat,reviewSubmission,usage,orchestrationResultSha256,
     files:[...new Set((edits??[]).map(edit=>edit.file))],checks:checks??[]},null,2));
    if(!['COMPLETE_LOCAL_VERIFIED','NO_MANAGED_CHANGE'].includes(result))process.exitCode=3;
   }else if(['enable','disable','status'].includes(head[1])){
    const {configureNativeCodex}=await import('./runtime/core/lib/native-codex-mailbox.mjs');
    if(head[1]==='enable'){
     const {managedDevelopmentSettings}=await import('./runtime/core/lib/managed-development.mjs');
     managedDevelopmentSettings(context.project);
    }
    console.log(JSON.stringify(configureNativeCodex(context,head[1]),null,2));
   }else throw Error('USAGE: codex-chat enable|disable|status|verified|result');
  }
 }
 else if(command==='chat'){
  if(head[1]==='--help'&&head.length===2&&separator<0){
   console.log('JHarness.cmd chat enable|disable|status · JHarness.cmd chat opens a project Codex conversation');
  } else {
   if(context.projectBinding!=='BOUND_VERIFIED'||separator>=0||head.length>2)throw Error('VERIFIED_PROJECT_BINDING_REQUIRED');
   const {configureChat,runChat}=await import('./runtime/core/lib/managed-chat.mjs');
   if(head.length===1)await runChat(context.project,{checkStructure:()=>runStructure(context.project,'check').status==='CONFORMING'});
   else if(['enable','disable','status'].includes(head[1]))console.log(JSON.stringify(configureChat(context.project,head[1]),null,2));
   else throw Error('USAGE: chat [enable|disable|status]');
  }
 }
 else if(command==='develop'){
  if(head[1]==='--help'&&head.length===2&&separator<0){
   console.log('JHarness.cmd develop "<ordinary task>" · Configured project Codex development with local verification. Use develop recover after an interrupted batch.');
  }else{
   const keepCurrent=head[1]==='recover'&&head.length===3&&head[2]==='--keep-current';
   if(context.projectBinding!=='BOUND_VERIFIED'||separator>=0||(!keepCurrent&&head.length!==2)||head[1].startsWith('--'))
    throw Error('USAGE: develop "<ordinary task>"');
   const {develop,recoverDevelopment}=await import('./runtime/core/lib/managed-development.mjs');
   if(head[1]==='recover'){
    const recovered=recoverDevelopment(context.project,{keepCurrent});
    console.log(JSON.stringify(recovered,null,2));
    if(recovered.conflicts?.length)process.exitCode=3;
   }else{
    const outcome=await develop(context.project,head[1],{
     checkStructure:()=>runStructure(context.project,'check').status==='CONFORMING'});
    console.log(JSON.stringify(outcome,null,2));
    if(outcome.result!=='COMPLETE_LOCAL_VERIFIED')process.exitCode=3;
   }
  }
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
   result.recording=recordCodeMap(context.project,result,result.hits.some(hit=>!hit.archived&&(hit.configuredTest||isCurrentTest(hit.path))));
  }
  console.log(JSON.stringify(result,null,2));
 }
 else{if(!['status','badge','doctor','environment','quickstart','select','connect','supervisor','route','begin','resume','advance','todo','distribution','verify','finish','policy','skills','progress','quality','learn','lessons'].includes(command))throw Error('COMMAND_UNAVAILABLE_IN_PROJECT_PORTABLE: '+command);process.argv=[process.execPath,path.join(root,'runtime/core/cli.mjs'),'--project',context.project,...head,...(separator<0?[]:['--',...args.slice(separator+1)])];await import('./runtime/core/cli.mjs');}
}catch(error){console.error(JSON.stringify({product:'J Harness Core',mode:'PROJECT_PORTABLE',result:'BLOCKED',reason:error.message}));process.exitCode=1;}
