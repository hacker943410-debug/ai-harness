import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import http from 'node:http';
import {openLocalSessionSocket} from '../lib/local-session-websocket.mjs';
import {answerFromHost,fixedVerifiedCommand,fixedVerifiedCommandItem,matchReviewSubmission,observedCommandReceipt} from '../lib/native-review-evidence.mjs';
import {runCodexReviewTurn} from '../lib/codex-review-turn.mjs';
import {takeNativeReviewProof} from '../lib/verified-codex-tui.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');

function sample(verdict='accept'){
 const parent='parent-1',turn='turn-1',workerId='worker-1',workerTurn='worker-turn';
 const requestSha256=sha('request'),exchangeId=randomUUID(),packetHash=sha('packet');
 const files={'src/list.mjs':'export const list = 2000;\n','src/detail.mjs':'export const detail = 2000;\n'};
 const editedFiles=Object.keys(files);
 const fileSha256=Object.fromEntries(editedFiles.map(file=>[file,sha(files[file])]));
 const check={id:randomUUID(),commandSha256:sha('test'),result:'PASS',exit:0};
 const packet={exchangeId,packetHash,payload:{acceptance:'Both outputs 2000',editedFiles,files,fileSha256,check}};
 const text=JSON.stringify({verdict,reason:'Reviewed',reviewKey:exchangeId+':'+packetHash,
  witnesses:editedFiles.map(file=>({file,evidence:files[file]}))});
 const answer=answerFromHost(text,packet);
 const requestId=randomUUID(),todoId='T1';
 const commandReceipt={requestId,todoId,checks:[check],result:'VERIFIED_AWAITING_HANDOFF',
  reason:'NATIVE_REVIEW_ATTESTATION_UNAVAILABLE'};
 const receipt={...structuredClone(commandReceipt),schema:1,runId:randomUUID(),requestSha256,review:'PENDING',
  nativeChat:{threadSha256:sha(parent),reviewTransport:'SAME_APP_SERVER_TOOL'},
  calls:[{role:'reviewer',exchangeId,packetHash,claimedReviewerSha256:sha(workerId)}],
  reviewSubmission:{...structuredClone(answer),reviewerSha256:sha(workerId),checkId:check.id,
   files:editedFiles.map(file=>({file,sha256:fileSha256[file]}))}};
 return {receipt,text,evidence:{parent,turn,workerId,workerTurn,requestSha256,packet,answer,
  commandReceipt,callId:'call-1',commandId:'command-1',resultId:'result-1'}};
}

test('review certificate joins worker, parent, request, authenticated command result and current checks',()=>{
 const {receipt,evidence}=sample();
 const proof=matchReviewSubmission(receipt,evidence);
 assert.equal(proof.verdict,'accept');
 assert.equal(proof.checkId,receipt.checks[0].id);
 assert.equal(proof.files.length,2);
 assert.notEqual(proof.workerSha256,receipt.nativeChat.threadSha256);
 assert.equal(takeNativeReviewProof(proof),undefined);
});

test('review rejection is preserved as rejection',()=>{
 const {receipt,evidence}=sample('reject');
 assert.equal(matchReviewSubmission(receipt,evidence).verdict,'reject');
});

test('review proof counts distinct investigator sessions and preserves one assignment per role',()=>{
 const {receipt,evidence}=sample();
 const roles=['investigator','investigator','developer'].map((role,index)=>({role,requestId:receipt.requestId,
  resultSha256:sha('result-'+index),evidenceKey:sha('call-'+index),threadSha256:sha('thread-'+index)}));
 receipt.orchestration={roles};
 evidence.commandReceipt.orchestrationResultSha256=sha(JSON.stringify(roles));
 const proof=matchReviewSubmission(receipt,evidence);
 assert.deepEqual(proof.assignments,['investigator','developer','reviewer']);
 assert.equal(proof.workerCount,4);
 roles[1].threadSha256=roles[0].threadSha256;
 evidence.commandReceipt.orchestrationResultSha256=sha(JSON.stringify(roles));
 assert.equal(matchReviewSubmission(receipt,evidence),null);
});

test('an answer with a different or absent challenge, witness, or missing edited file cannot be accepted',()=>{
 const {text,evidence}=sample();
 const {packet}=evidence;
 for(const alter of [
  r=>delete r.reviewKey,
  r=>r.reviewKey=randomUUID()+':'+packet.packetHash,
  r=>r.witnesses[0].evidence='fabricated source',
  r=>r.witnesses.pop(),
 ]){
  const changed=JSON.parse(text);
  alter(changed);
  assert.equal(answerFromHost(JSON.stringify(changed),packet),null);
 }
});

for(const [name,change] of [
 ['different root session',r=>r.nativeChat.threadSha256=sha('another session')],
 ['different request',r=>r.requestSha256=sha('another request')],
 ['different worker',r=>r.reviewSubmission.reviewerSha256=sha('self-asserted worker')],
 ['plain stock session',r=>delete r.nativeChat.reviewTransport],
 ['replayed exchange',r=>r.calls.at(-1).exchangeId=randomUUID()],
 ['changed command',r=>r.checks[0].commandSha256=sha('changed check')],
 ['failed test',r=>r.checks[0].exit=1],
 ['changed file',r=>r.reviewSubmission.files[0].sha256=sha('changed file')],
 ['invented witness',r=>r.reviewSubmission.witnesses[0].sha256=sha('fake output')],
]){
 test('review receipt refuses '+name,()=>{
  const {receipt,evidence}=sample();
  change(receipt);
  // The captured command receipt is from the server event, independent of the file.
  assert.equal(matchReviewSubmission(receipt,evidence),null);
 });
}

test('a successful shell result or incorrect command cannot pose as the fixed product invocation',()=>{
 const {evidence}=sample();
 const command='C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -Command ".\\JHarness.cmd codex-chat run-verified"';
 assert.equal(fixedVerifiedCommand(command),true);
 assert.equal(fixedVerifiedCommand('fake && '+command),false);
 assert.equal(fixedVerifiedCommand("& '.\\JHarness.cmd' codex-chat run-verified"),true);
 assert.equal(fixedVerifiedCommandItem({command:'host renderer',commandActions:[{command}]}),true);
 assert.equal(fixedVerifiedCommandItem({command:'host renderer',commandActions:[{command},{command:'echo extra'}]}),false);
 assert.equal(fixedVerifiedCommand('.\\JHarness.cmd codex-chat run-verified ; Write-Host "PASS"'),false);
 assert.equal(fixedVerifiedCommand('.\\JHarness.cmd codex-chat run'),false);
 const item={command,exitCode:3,aggregatedOutput:JSON.stringify(evidence.commandReceipt)};
 assert.deepEqual(observedCommandReceipt(item),evidence.commandReceipt);
 assert.deepEqual(observedCommandReceipt({...item,exitCode:1}),evidence.commandReceipt);
 assert.equal(observedCommandReceipt({...item,exitCode:0}),null);
 assert.equal(observedCommandReceipt({...item,aggregatedOutput:'{}'}),null);
});

function fakeWorker({sandbox='readOnly',simulate='valid'}={}){
 const {text,evidence}=sample();
 const project='C:\\isolated\\project',calls=[];
 let onEvent;
 const complete=(event,params={})=>onEvent?.({method:event,params:{threadId:'worker-thread',turnId:'worker-turn',...params}});
 return {calls,run:()=>runCodexReviewTurn({project,parent:'root-thread',model:'gpt-6.2',
  effort:'medium',packet:evidence.packet,subscribe(callback){onEvent=callback;return ()=>{onEvent=null;};},
  async rpc(method,params){
   calls.push({method,params});
   if(method==='thread/start')return {thread:{id:'worker-thread',cwd:project,ephemeral:true},cwd:project,model:'gpt-6.2',modelProvider:'openai',
    sandbox:{type:sandbox,networkAccess:false},approvalPolicy:'never'};
   if(method==='turn/start'){
    complete('turn/started',{turn:{id:'worker-turn'}});
    if(simulate==='tool')complete('item/started',{item:{type:'commandExecution',id:'command'}});
    if(simulate==='unrelated')complete('item/completed',{threadId:'other-worker',item:{type:'agentMessage',id:'other-result',text}});
    else complete('item/completed',{item:{type:'agentMessage',id:'result-id',phase:'final_answer',text}});
    if(simulate==='duplicate')complete('item/completed',{item:{type:'agentMessage',id:'second-result',phase:'final_answer',text}});
    complete('turn/completed',{turn:{id:'worker-turn',status:'completed'}});
    return {turn:{id:'worker-turn'}};
   }
   if(method==='turn/interrupt')return {};
   assert.fail(method);
  },
 })};
}

test('official-protocol fixture requires a distinct temporary read-only worker and observes its own completed turn',async()=>{
 const {run,calls}=fakeWorker();
 assert.equal((await run()).id,'result-id');
 assert.equal(calls[0].params.sandbox,'read-only');
 assert.equal(calls[0].params.approvalPolicy,'never');
 assert.equal(calls[0].params.ephemeral,true);
 assert.equal(calls[1].params.threadId,'worker-thread');
 assert.equal(calls[1].params.effort,'medium');
});

test('official-protocol fixture rejects tool activity, changed sandbox, duplicates and another thread',async()=>{
 for(const [options,message] of [
  [{simulate:'tool'},'VERIFIED_CODEX_REVIEW_TOOL_ACTIVITY'],
  [{sandbox:'workspaceWrite'},'VERIFIED_CODEX_REVIEW_BOUNDARY_UNCONFIRMED'],
  [{simulate:'duplicate'},'VERIFIED_CODEX_REVIEW_DUPLICATE_RESPONSE'],
  [{simulate:'unrelated'},'VERIFIED_CODEX_REVIEW_RESULT_MISSING'],
 ]){
  await assert.rejects(fakeWorker(options).run(),{message});
 }
});

function connect(url,authorization){
 const endpoint=new URL(url);
 return new Promise((resolve,reject)=>{
  const request=http.get({hostname:endpoint.hostname,port:endpoint.port,path:'/',headers:{
   Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Key':'dGhlIHNhbXBsZSBub25jZQ==','Sec-WebSocket-Version':'13',
   ...(authorization?{Authorization:authorization}:{}),
  }});
  request.on('response',response=>{response.resume();resolve({status:response.statusCode});});
  request.on('upgrade',(response,socket)=>resolve({status:response.statusCode,socket}));
  request.on('error',reject);
 });
}

test('private transport rejects empty and wrong credentials, binds loopback and admits one TUI',async()=>{
 const link=await openLocalSessionSocket('fixture-only-key',{onMessage:()=>assert.fail('unexpected message'),onClose:()=>{}});
 try{
  assert.equal(new URL(link.url).hostname,'127.0.0.1');
  assert.equal((await connect(link.url)).status,403);
  assert.equal((await connect(link.url,'Bearer wrong')).status,403);
  const valid=await connect(link.url,'Bearer fixture-only-key');
  assert.equal(valid.status,101);
  assert.equal((await connect(link.url,'Bearer fixture-only-key')).status,403);
  valid.socket.destroy();
 }finally{link.close();}
 await assert.rejects(connect(link.url,'Bearer fixture-only-key'),{code:'ECONNREFUSED'});
});
