import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createCodexDevelopmentHost, selectCodexModels} from '../lib/codex-development-host.mjs';

const mock=String.raw`
const rl=require('node:readline').createInterface({input:process.stdin});
const line=payload=>process.stdout.write(JSON.stringify(payload)+'\n');
let thread=0,turn=0;
rl.on('line', row=>{
 const req=JSON.parse(row);
 const response=result=>line({id:req.id,result});
 if(req.method==='initialize')return response({userAgent:'fixture/0'});
 if(req.method==='account/read')return response({account:{type:'chatgpt'}});
 if(req.method==='config/read')return response({config:{model:'fixture'}});
 if(req.method==='model/list')return response({data:[{id:'fixture',supportedReasoningEfforts:[{reasoningEffort:'medium'}]}]});
 if(req.method==='thread/start')return response({thread:{id:'thread-'+ ++thread},model:'fixture',sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never',modelProvider:'openai'});
 if(req.method!=='turn/start')return;
 const name=req.params.input[0].text, current='turn-'+ ++turn, threadId=req.params.threadId;
 const note=(method,p)=>line({method,params:{threadId,...p}});
 const done=(id,status)=>note('turn/completed',{turn:{id,status}});
 const message=(id,text)=>note('item/completed',{turnId:id,item:{type:'agentMessage',phase:'final_answer',id:'msg-'+id,text}});
 if(name==='denied')return line({id:req.id,error:{code:11,message:'rejected'}});
 if(name==='approval'){
  response({turn:{id:current}});
  return line({id:99,method:'item/commandExecution/requestApproval',params:{threadId}});
 }
 if(turn>1){
  message('turn-'+(turn-1),'{"answer":"delayed"}');
  done('turn-'+(turn-1),'interrupted');
 }
 line({method:'turn/completed',params:{threadId:'other-thread',turn:{id:current,status:'completed'}}});
 if(name!=='missing-start')note('turn/started',{turn:{id:current}});
 message(current,'{"answer":"current"}');
 if(name==='conflict')message(current,'{"answer":"different"}');
 note('thread/tokenUsage/updated',{turnId:current,tokenUsage:{total:{totalTokens:8,inputTokens:5,outputTokens:3}}});
 done(current,'completed');
 response({turn:{id:current}});
});
`;

test('stdlib Codex client correlates RPC, start, result and completion and ignores foreign or late events',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-codex-protocol-'));
 const original=process.env.PATH;
 t.after(()=>{process.env.PATH=original;fs.rmSync(root,{recursive:true,force:true});});
 const file=path.join(root,'node_modules/@openai/codex/bin/codex.js');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,mock);
 process.env.PATH=root;
 const host=createCodexDevelopmentHost(root);
 try{
  const discovery=await host.discover();
  const pick=selectCodexModels(discovery.models,discovery.config,false).primary;
  const thread=await host.open(pick);
  const schema={type:'object'};
  for(const expected of ['turn-1','turn-2']){
   const evidence={};
   assert.deepEqual(await host.turn(thread,'ordinary',schema,pick,evidence),{answer:'current'});
   assert.deepEqual([evidence.turnId,evidence.started,evidence.completion,evidence.resultItemId],
    [expected,true,'completed','msg-'+expected]);
   assert.equal(evidence.usage.totalTokens,8);
  }
  await assert.rejects(host.turn(thread,'missing-start',schema,pick,{}),/RESULT_UNVERIFIED/);
  await assert.rejects(host.turn(thread,'conflict',schema,pick,{}),/CONFLICTING_RESULT/);
  await assert.rejects(host.turn(thread,'denied',schema,pick,{}),/REQUEST_REJECTED/);
  await assert.rejects(host.turn(thread,'approval',schema,pick,{}),/UNAPPROVED_ACTION/);
 }finally{host.close();}
});
