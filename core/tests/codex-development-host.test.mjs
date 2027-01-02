import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import {test} from 'node:test';
import timers from 'node:timers/promises';
import {createCodexDevelopmentHost, openCodexRole, openCodexReviewer, reviewerModelPolicy, selectCodexModels} from '../lib/codex-development-host.mjs';
import {chooseRoleModel, openOrchestrationRole} from '../lib/orchestration-models.mjs';

const mock=String.raw`
const fs=require('node:fs');
const rl=require('node:readline').createInterface({input:process.stdin});
const line=payload=>process.stdout.write(JSON.stringify(payload)+'\n');
let thread=0,turn=0,dynamic;
const toolReplies={};
const tokenTotals={};
const modelArguments={};
rl.on('line', row=>{
 const req=JSON.parse(row);
 const response=result=>line({id:req.id,result});
 if(!req.method && [90,91,92].includes(req.id)){
  toolReplies[req.id]=req.result;
  if(Object.keys(toolReplies).length===3){
   line({method:'item/completed',params:{...dynamic,item:{type:'agentMessage',phase:'final_answer',id:'chat-result',text:JSON.stringify(toolReplies)}}});
   line({method:'turn/completed',params:{threadId:dynamic.threadId,turn:{id:dynamic.turnId,status:'completed'}}});
  }
  return;
 }
 if(req.method==='initialize')return response({userAgent:'fixture/0'});
 if(req.method==='account/read')return response({account:{type:'chatgpt'}});
 if(req.method==='config/read')return response({config:{model:'fixture'}});
 if(req.method==='model/list'){
  const mode=fs.existsSync('fixture-catalog-mode')?fs.readFileSync('fixture-catalog-mode','utf8'):null;
  if(mode==='temporary'||mode==='partial'&&req.params.cursor)return line({id:req.id,error:{code:-32001,message:'Server overloaded; retry later.'}});
  if(mode==='denied')return line({id:req.id,error:{code:-32600,message:'Model provider not permitted'}});
  if(mode==='structured-denial')return line({id:req.id,error:{code:-32001,message:'Model provider not permitted',data:{reason:'denied'}}});
  return response({data:mode==='empty'?[]:[{id:'fixture',supportedReasoningEfforts:[{reasoningEffort:'medium'}]}],
   nextCursor:mode==='partial'?'next':null});
 }
 if(req.method==='thread/start'){
  const id='thread-'+ ++thread;
  modelArguments[id]=req.params.model??null;
  return response({thread:{id},model:'fixture',sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never',modelProvider:'openai'});
 }
 if(req.method!=='turn/start')return;
 const name=req.params.input[0].text, current='turn-'+ ++turn, threadId=req.params.threadId;
 const note=(method,p)=>line({method,params:{threadId,...p}});
 const done=(id,status)=>note('turn/completed',{turn:{id,status}});
 const message=(id,text)=>note('item/completed',{turnId:id,item:{type:'agentMessage',phase:'final_answer',id:'msg-'+id,text}});
 if(name==='chat'){
  dynamic={threadId,turnId:current,callId:'tool-call',tool:'j_harness_develop',arguments:{}};
  line({id:90,method:'item/tool/call',params:{...dynamic,threadId:'foreign-thread'}});
  line({id:91,method:'item/tool/call',params:dynamic});
  line({id:92,method:'item/tool/call',params:dynamic});
  note('turn/started',{turn:{id:current}});
  return response({turn:{id:current}});
 }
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
 message(current,name==='catalog-fallback'?JSON.stringify({modelArg:modelArguments[threadId],effortArg:req.params.effort??null}):'{"answer":"current"}');
 if(name==='conflict')message(current,'{"answer":"different"}');
 const total=tokenTotals[threadId]=tokenTotals[threadId]===undefined?100:tokenTotals[threadId]+40;
 note('thread/tokenUsage/updated',{turnId:current,tokenUsage:{total:{totalTokens:total}}});
 if(total===140)note('thread/tokenUsage/updated',{turnId:current,tokenUsage:{total:{totalTokens:100}}});
 done(current,'completed');
 response({turn:{id:current}});
});
`;

function protocolFixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-codex-protocol-'));
 const original=process.env.PATH;
 t.after(async()=>{process.env.PATH=original;await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:30});});
 const file=path.join(root,'node_modules/@openai/codex/bin/codex.js');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,mock);
 process.env.PATH=root;
 return root;
}

test('stdlib Codex client correlates RPC, start, result and completion and ignores foreign or late events',async t=>{
 const root=protocolFixture(t);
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
   assert.equal(evidence.usage.totalTokens,expected==='turn-1'?100:40);
   assert.equal(evidence.threadCumulativeUsage.totalTokens,expected==='turn-1'?100:140);
  }
  let invoked=0;
  const chat=await host.open(pick,{instructions:'Project chat',tool:{type:'function',name:'j_harness_develop',
   description:'Test project action',inputSchema:{type:'object'}}});
  const replies=JSON.parse(await host.turn(chat,'chat',null,pick,{},async params=>{
   invoked++;
   assert.equal(params.callId,'tool-call');
   return {success:true,text:'Applied'};
  }));
  assert.equal(invoked,1);
  assert.equal(replies[90].success,false);
  assert.equal(replies[91].success,true);
  assert.equal(replies[92].success,false);
  await t.test('only a temporary catalog failure delegates to the verified host default',async()=>{
   const modeFile=path.join(root,'fixture-catalog-mode');
   const policy={mode:'auto'};
   try{
    fs.writeFileSync(modeFile,'temporary');
    const rows=[];
    const opened=await openOrchestrationRole(host,'reviewer',policy,{onSelection:row=>rows.push(row)});
    assert.deepEqual(opened.picked,{model:null,effort:null,reason:'CATALOG_TEMPORARILY_UNAVAILABLE_USE_HOST_DEFAULT'});
    assert.equal(rows[0].status,'UNAVAILABLE');
    assert.equal(rows[0].hostAcceptedModel,'fixture');
    assert.deepEqual(await host.turn(opened.thread,'catalog-fallback',schema,opened.picked,{}),{modelArg:null,effortArg:null});
    for(const [mode,reason] of [['denied','ORCHESTRATION_AUTO_ROLE_CATALOG_REQUEST_REJECTED'],
     ['structured-denial','ORCHESTRATION_AUTO_ROLE_CATALOG_REQUEST_REJECTED'],['empty','ORCHESTRATION_AUTO_ROLE_NO_AVAILABLE_MODELS'],
     ['partial','ORCHESTRATION_AUTO_ROLE_CATALOG_UNAVAILABLE']]){
     fs.writeFileSync(modeFile,mode);
     const refused={discover:host.discover,open(){assert.fail('blocked catalog reached session startup');}};
     await assert.rejects(openOrchestrationRole(refused,'reviewer',policy),{message:reason});
    }
   }finally{fs.unlinkSync(modeFile);}
  });
  await assert.rejects(host.turn(thread,'missing-start',schema,pick,{}),/RESULT_UNVERIFIED/);
  await assert.rejects(host.turn(thread,'conflict',schema,pick,{}),/CONFLICTING_RESULT/);
  await assert.rejects(host.turn(thread,'denied',schema,pick,{}),/REQUEST_REJECTED/);
  await assert.rejects(host.turn(thread,'approval',schema,pick,{}),/UNAPPROVED_ACTION/);
 }finally{host.close();}
});

test('model/list retries only an unstructured first-page overload once',async t=>{
 const root=protocolFixture(t);
 // Script the wire responses in memory without changing the offline runner's pinned CLI fixture.
 const stdin=new PassThrough(),stdout=new PassThrough();
 const child=Object.assign(new EventEmitter(),{stdin,stdout,kill(){stdout.destroy();}});
 const spawn=t.mock.method(childProcess,'spawn',()=>child);
 syncBuiltinESMExports();
 let host;
 try{host=createCodexDevelopmentHost(root);}
 finally{spawn.mock.restore();syncBuiltinESMExports();}
 t.after(()=>host.close());
 const setup={initialize:{},'account/read':{account:{type:'chatgpt'}},'config/read':{config:{model:'main'}}};
 const calls=[];
 let replies;
 stdin.on('data',line=>{
  const {id,method,params}=JSON.parse(line);
  if(id===undefined)return;
  if(Object.hasOwn(setup,method))return stdout.write(JSON.stringify({id,result:setup[method]})+'\n');
  calls.push({method,params});
  if(replies[0]===null){replies.shift();stdout.write('null\n');}
  stdout.write(JSON.stringify({id,...(replies.shift()??{error:{code:-32600}})})+'\n');
 });
 const overloaded={error:{code:-32001}};
 const denied={error:{code:-32600}};
 const structured={error:{code:-32001,data:{reason:'denied'}}};
 const contradictory={result:null,error:{code:-32001,data:null,message:'busy'}};
 const invalidMessage={error:{code:-32001,message:42}};
 const model=(id,isDefault=false)=>({model:id,isDefault,supportedReasoningEfforts:[{reasoningEffort:'medium'}]});
 const first={result:{data:[model('main'),model('alternate')],nextCursor:'next'}};
 const last={result:{data:[model('preferred',true)],nextCursor:null}};
 const page=nextCursor=>({result:{data:last.result.data,nextCursor}});
 await t.test('recovery collects all pages and selects the capable default without a tier',async()=>{
  replies=[{error:{code:-32001,data:null}},first,last];
  const info=await host.discover();
  assert.deepEqual(calls.map(call=>call.params.cursor),[null,null,'next']);
  assert.deepEqual(calls[0].params,calls[1].params);
  assert.equal(info.catalogStatus,'AVAILABLE');
  assert.equal(info.catalogIssue,undefined);
  assert.deepEqual(info.models,[...first.result.data,...last.result.data]);
  const picked=chooseRoleModel(info,'reviewer',{mode:'auto'});
  assert.notEqual(picked.model,info.config.model);
  assert.deepEqual([picked.model,picked.effort,picked.reason],['preferred','medium','CATALOG_ROLE_EFFORT_WITHOUT_TIER']);
  assert.deepEqual(picked.evidence,{kind:'CATALOG_ROLE_EFFORT',tier:null,metrics:[],afterRejection:false});
 });
 for(const [name,responses,cursors,issue] of [
  ['repeated overload',[overloaded,overloaded],[null,null],'TEMPORARILY_UNAVAILABLE'],
  ['denied on retry',[overloaded,denied],[null,null],'REQUEST_REJECTED'],
  ['denied',[denied],[null],'REQUEST_REJECTED'],
  ['structured error',[structured],[null],'REQUEST_REJECTED'],
  ['falsy error data',[{error:{code:-32001,data:false}}],[null],'REQUEST_REJECTED'],
  ['result and error',[contradictory,overloaded],[null],'REQUEST_REJECTED'],
  ['result and error on retry',[overloaded,contradictory],[null,null],'REQUEST_REJECTED'],
  ['non-string message',[invalidMessage,overloaded],[null],'REQUEST_REJECTED'],
  ['non-string message on retry',[overloaded,invalidMessage],[null,null],'REQUEST_REJECTED'],
  ['second page overload',[first,overloaded],[null,'next'],undefined],
  ['false cursor',[page(false),last],[null],undefined],
  ['object cursor',[page({}),last],[null],undefined],
  ['numeric cursor on retry',[overloaded,page(0),last],[null,null],undefined],
  ['array cursor on second page',[first,page([]),last],[null,'next'],undefined],
 ])await t.test(name,async()=>{
  calls.length=0;
  replies=responses;
  const info=await host.discover();
  assert.deepEqual(calls.map(({method,params})=>[method,params.cursor]),cursors.map(cursor=>['model/list',cursor]));
  assert.deepEqual([info.catalogStatus,info.catalogIssue,info.models],['UNAVAILABLE',issue,[]]);
  if(issue!=='TEMPORARILY_UNAVAILABLE')assert.equal(chooseRoleModel(info,'reviewer',{mode:'auto'}).blocked,true);
 });
 await t.test('uncorrelated null lines preserve requests and opaque cursors until an omitted cursor',async()=>{
  calls.length=0;
  const opaque=' +/=% token\t ';
  replies=[null,overloaded,null,{result:{...first.result,nextCursor:opaque}},null,page(undefined)];
  const info=await host.discover();
  assert.deepEqual(calls.map(call=>call.params.cursor),[null,null,opaque]);
  assert.equal(info.catalogStatus,'AVAILABLE');
  assert.deepEqual(info.models,[...first.result.data,...last.result.data]);
 });
 calls.length=0;
 replies=[overloaded];
 await assert.rejects(host.open({model:'main'}),{message:'CODEX_REQUEST_REJECTED:thread/start'});
 assert.deepEqual(calls.map(call=>call.method),['thread/start']);
 await t.test('close during backoff prevents a retry before the child exit event',async t=>{
  let writes,timeouts;
  const wait=t.mock.method(timers,'setTimeout',async()=>{
   host.close();
   writes=t.mock.method(stdin,'write');
   timeouts=t.mock.method(globalThis,'setTimeout');
   setImmediate(()=>child.emit('exit'));
  });
  syncBuiltinESMExports();
  try{
   replies=[overloaded,last];
   await assert.rejects(host.discover(),{message:'CODEX_HOST_EXITED'});
   assert.deepEqual(wait.mock.calls.map(call=>call.arguments[0]),[100]);
   assert.equal(writes.mock.callCount(),0);
   assert.equal(timeouts.mock.callCount(),0);
  }finally{wait.mock.restore();syncBuiltinESMExports();}
 });
});


test('role selection refreshes a refused advertised model and never overrides a user pin',async()=>{
 const info=(id,config={})=>({
  catalogStatus:'AVAILABLE',config,
  models:[{model:id,isDefault:true,supportedReasoningEfforts:[
   {reasoningEffort:'medium'},{reasoningEffort:'xhigh'},{reasoningEffort:'bogus'},
  ]},{model:'hidden',hidden:true},{model:id,supportedReasoningEfforts:[]}],
 });
 for(const mode of ['automatic','pinned','timeout','same','new-pin']){
  const records=[],opened=[];
  let discovery=0;
  const host={
   async discover(){
    discovery++;
    if(discovery===1)return info('first',mode==='pinned'?{model:'first',model_reasoning_effort:'xhigh'}:{});
    return mode==='pinned'||mode==='same'?info('first',mode==='pinned'?{model:'first',model_reasoning_effort:'xhigh'}:{}):
     info('second',mode==='new-pin'?{model:'second'}:{});
   },
   async open(pick){
    opened.push(pick);
    if(opened.length===1)throw Error(mode==='timeout'?'CODEX_RESPONSE_TIMEOUT':'CODEX_REQUEST_REJECTED:thread/start');
    return {id:'mock-thread',acceptedModel:pick.model};
   },
  };
  const call=openCodexRole(host,'reviewer',true,{onSelection:row=>records.push(row)});
  if(mode==='automatic'){
   const openedRole=await call;
   assert.deepEqual(openedRole.picked,{model:'second',effort:'medium',reason:'CATALOG_REVIEW_EFFORT'});
   assert.deepEqual(records.map(row=>row.start),['HOST_REJECTED','HOST_ACCEPTED']);
   assert.equal(opened.length,2);
  }else{
   await assert.rejects(call,mode==='timeout'?/RESPONSE_TIMEOUT/:/NO_SAFE_ALTERNATIVE/);
   assert.equal(opened.length,1);
   assert.equal(discovery,mode==='timeout'?1:2);
   if(mode==='pinned')assert.deepEqual(opened[0],{model:'first',effort:'xhigh',reason:'USER_CONFIGURATION'});
  }
  assert.deepEqual(records[0].candidates,[{id:'first',default:true,efforts:['medium','xhigh']}]);
 }
 assert.deepEqual(selectCodexModels([],{},true).primary,
  {model:null,effort:null,reason:'CATALOG_UNAVAILABLE_USE_HOST_DEFAULT'});
});


test('review role selects independently of the main pin and respects explicit or inherited choices',async()=>{
 const model=(id,isDefault=false,level='medium')=>({id,isDefault,supportedReasoningEfforts:[{reasoningEffort:level}]});
 const config={model:'main',model_reasoning_effort:'xhigh'};
 const catalog=[model('main',false,'xhigh'),model('review-default',true),model('review-other')];
 for(const [policy,expected] of [
  [undefined,['review-default','medium','CATALOG_REVIEW_EFFORT']],
  [{mode:'inherit'},['main','xhigh','REVIEWER_FOLLOWS_MAIN_CONFIG']],
  [{mode:'explicit',model:'review-other',effort:'medium'},['review-other','medium','REVIEWER_USER_CONFIGURATION']],
 ]){
  const trace=[];
  const host={discover:async()=>({models:catalog,config,catalogStatus:'AVAILABLE'}),open:async pick=>({acceptedModel:pick.model})};
  const result=await openCodexReviewer(host,policy,{onSelection:row=>trace.push(row)});
  assert.deepEqual([result.picked.model,result.picked.effort,result.picked.reason],expected);
  assert.deepEqual(trace[0].mainConfiguration,{model:'main',effort:'xhigh',observation:'CODEX_CONFIG_READ_NOT_PARENT_THREAD_MODEL'});
  assert.equal(trace[0].start,'HOST_ACCEPTED');
  assert.deepEqual(config,{model:'main',model_reasoning_effort:'xhigh'});
 }
 assert.throws(()=>reviewerModelPolicy({mode:'inherit',model:'ignored'}),/POLICY_INVALID/);
});

test('review auto refreshes once after definite rejection and holds on ambiguous start or missing approval',async()=>{
 const candidate=(id,isDefault=false)=>({id,isDefault,supportedReasoningEfforts:[{reasoningEffort:'medium'}]});
 const rows=[candidate('old',true),candidate('next')];
 for(const [mode,policy,firstError,list,expected] of [
  ['retired',undefined,'CODEX_REQUEST_REJECTED:thread/start',rows,['old','next']],
  ['timeout',undefined,'CODEX_RPC_TIMEOUT:thread/start',rows,['old']],
  ['mismatch',undefined,'CODEX_REQUESTED_MODEL_NOT_ACCEPTED',rows,['old']],
  ['unavailable',undefined,null,[],[]],
  ['explicit missing',{mode:'explicit',model:'missing',effort:'medium'},null,rows,[]],
  ['explicit refused',{mode:'explicit',model:'old',effort:'medium'},'CODEX_REQUEST_REJECTED:thread/start',rows,['old']],
 ]){
  const calls=[],trace=[];
  let discovered=0;
  const host={
   async discover(){discovered++;return {models:list,config:{model:'main'},catalogStatus:list.length?'AVAILABLE':'UNAVAILABLE'};},
   async open(pick){calls.push(pick.model);if(calls.length===1&&firstError)throw Error(firstError);return {acceptedModel:pick.model};},
  };
  const result=openCodexReviewer(host,policy,{onSelection:row=>trace.push(row)});
  if(mode==='retired')assert.equal((await result).picked.model,'next');
  else await assert.rejects(result,mode==='unavailable'?/CATALOG_INSUFFICIENT/:
   mode==='explicit missing'?/EXPLICIT_MODEL_UNAVAILABLE/:new RegExp(firstError));
  assert.deepEqual(calls,expected);
  assert.equal(discovered,mode==='retired'?2:1);
  if(expected.length===0)assert.equal(trace[0].start,'NOT_REQUESTED');
 }
});
