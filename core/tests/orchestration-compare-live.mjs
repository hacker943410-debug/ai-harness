import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {fileHash,hash,noLinks} from '../lib/io.mjs';

const request='Fix the discount calculation mismatch between the cart and order quotes. Find the cause, apply the same 10 percent rate, and run the registered tests.';
const scripts=path.dirname(fileURLToPath(import.meta.url));
const evidence=path.resolve(process.argv[2]??'.jh-artifacts/jh86-evidence/followup');
noLinks(evidence);
const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-compare-'));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^(?:ORCA_|SPEC_STEER_)/i.test(key)));
const pathKey=Object.keys(env).find(key=>key.toUpperCase()==='PATH');
if(pathKey)env[pathKey]=env[pathKey].split(path.delimiter).filter(dir=>!/[\\/]orca(?:[\\/]|$)/i.test(dir)).join(path.delimiter);

function invoke(args,cwd,timeout=360000){
 const result=spawnSync(process.execPath,args,{cwd,env,encoding:'utf8',timeout,windowsHide:true,maxBuffer:1024*1024});
 let value;
 try{value=JSON.parse(result.stdout);}catch{throw Error(`COMPARISON_COMMAND_FAILED_${result.status}`);}
 return {status:result.status,value};
}
const samples=[];
for(const strategy of ['coordinator-with-review','adaptive-with-review']){
 const project=path.join(root,strategy);
 const fixture=spawnSync(process.execPath,[path.join(scripts,'orchestration-live-fixture.mjs'),project],{
  env,encoding:'utf8',windowsHide:true,timeout:30000,
 });
 if(fixture.status!==0)throw Error('COMPARISON_FIXTURE_FAILED');
 const entry=path.join(project,'.agents/j-harness/portable.mjs');
 const args=[entry,'--project',project];
 const adaptive=strategy==='adaptive-with-review';
 const contract=JSON.parse(fs.readFileSync(path.join(project,'.ai/harness-develop.json'),'utf8'));
 assert.equal(contract.review,'required');
 const initial=Object.fromEntries([...contract.editable,contract.check].map(file=>[file,fileHash(path.join(project,file))]));
 if(adaptive)assert.equal(invoke([...args,'orchestration','enable','codex','--allow-codex'],project).status,0);
 const outcome=invoke([...args,...(adaptive?['orchestration','run']:['develop']),request],project);
 const source=path.join(project,'.jh-artifacts/j-harness-core/managed-development.json');
 const receipt=JSON.parse(fs.readFileSync(source,'utf8'));
 const calls=receipt.calls.map(row=>({role:row.role,configuredModel:row.configuredModel,hostAcceptedModel:row.hostAcceptedModel,
  providerEffectiveModel:row.providerEffectiveModel??'UNKNOWN',tokens:row.usage?.totalTokens??null,started:row.started??false,
  completion:row.completion??null,threadSha256:adaptive?row.threadId:hash(row.threadId)}));
 const verifiedChecks=receipt.checks.map(row=>({phase:row.phase,result:row.result,exit:row.exit,id:row.id,commandSha256:row.commandSha256}));
 const verified=outcome.status===0&&receipt.result==='COMPLETE_LOCAL_VERIFIED'&&receipt.review==='ACCEPTED'&&
  receipt.workerCount===(adaptive?3:1)&&verifiedChecks[0]?.exit===1&&verifiedChecks.at(-1)?.exit===0&&
  new Set(verifiedChecks.map(row=>row.commandSha256)).size===1&&fileHash(path.join(project,contract.check))===initial[contract.check]&&
  calls.some(row=>row.role==='reviewer'&&row.started&&row.completion==='completed'&&row.threadSha256!==calls.find(row=>row.role==='primary')?.threadSha256);
 const totalTokens=calls.every(row=>Number.isSafeInteger(row.tokens))?calls.reduce((sum,row)=>sum+row.tokens,0):null;
 const totalsByAcceptedModel={};
 for(const row of calls)if(row.hostAcceptedModel&&Number.isSafeInteger(row.tokens))
  totalsByAcceptedModel[row.hostAcceptedModel]=(totalsByAcceptedModel[row.hostAcceptedModel]??0)+row.tokens;
 samples.push({strategy,verified,requestId:receipt.requestId,requestSha256:receipt.requestSha256,project,
  acceptanceSha256:hash(contract.acceptance),initial,verifiedChecks,files:receipt.edits,calls,totalTokens,
  totalsByAcceptedModel,providerEffectiveTopModelTokens:null,actualCost:null,subscriptionLimit:null,
  review:receipt.review,result:receipt.result,reason:receipt.reason??null,repairs:receipt.repairs,elapsedMs:receipt.elapsedMs});
 const out=path.join(evidence,strategy);
 fs.mkdirSync(out,{recursive:true});
 fs.writeFileSync(path.join(out,'receipt-summary.json'),JSON.stringify(samples.at(-1),null,2)+'\n');
 for(const file of verifiedChecks.flatMap(row=>['stdout','stderr'].map(stream=>
  path.join(path.dirname(source),'logs',`${row.id}.${stream}.txt`)))){
  const destination=path.join(out,path.basename(file));
  fs.copyFileSync(file,destination);
  assert.equal(fileHash(destination),fileHash(file));
 }
}
assert.deepEqual(samples[0].initial,samples[1].initial);
assert.equal(samples[0].acceptanceSha256,samples[1].acceptanceSha256);
assert.equal(samples[0].requestSha256,samples[1].requestSha256);
fs.writeFileSync(path.join(evidence,'comparison.json'),JSON.stringify(samples,null,2)+'\n');
console.log(JSON.stringify(samples));
if(samples.some(row=>!row.verified))process.exitCode=3;
