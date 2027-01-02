import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {resolveCodex} from './codex.mjs';
import {verificationEnvironment} from './execution-boundary.mjs';
import {newTurnUsage} from './orchestration-usage.mjs';

const hostId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const efforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const safeModel = value => typeof value === 'string' && /^[a-zA-Z0-9._:/-]{1,128}$/.test(value);

function catalogRows(catalog) {
 const seen = new Set();
 const rows = [];
 for(const row of catalog){
  const id=row?.model??row?.id;
  if(row?.hidden||!safeModel(id)||seen.has(id))continue;
  seen.add(id);
  const reported=Array.isArray(row.supportedReasoningEfforts)?row.supportedReasoningEfforts:[];
  rows.push({id,default:row.isDefault===true,efforts:[...new Set(reported
   .map(item=>item?.reasoningEffort).filter(effort=>efforts.includes(effort)))]});
 }
 return rows;
}

export function selectCodexModels(catalog, config, automatic) {
 const rows=catalogRows(catalog);
 if(config?.model!=null&&!safeModel(config.model))throw Error('CONFIGURED_CODEX_MODEL_OR_EFFORT_UNAVAILABLE');
 const pinned=config?.model??null;
 const effort = efforts.includes(config?.model_reasoning_effort) ? config.model_reasoning_effort : null;
 if (pinned) {
  const available = rows.find(row => row.id === pinned);
  if (rows.length && (!available || effort && !available.efforts.includes(effort))) {
   throw Error('CONFIGURED_CODEX_MODEL_OR_EFFORT_UNAVAILABLE');
  }
  const pick = {model:pinned, effort, reason:'USER_CONFIGURATION'};
  return {primary:pick, reviewer:pick, candidates:rows};
 }
 function highest(list) {
  return [...list].sort((a,b) => efforts.indexOf(b) - efforts.indexOf(a))[0] ?? null;
 }
 function byEffort(a,b) {
  return efforts.indexOf(highest(b.efforts)) - efforts.indexOf(highest(a.efforts)) || Number(b.default)-Number(a.default);
 }
 if (automatic && rows.some(row => row.efforts.length)) {
  const primary = [...rows].sort(byEffort)[0];
  // Higher assurance for integration, enough visible reasoning for read-only review.
  const reviewer = rows.find(row => row.default && row.efforts.includes('medium')) ??
   rows.find(row => row.efforts.includes('medium')) ?? primary;
  return {primary:{model:primary.id, effort:highest(primary.efforts), reason:'CATALOG_MAX_SUPPORTED_EFFORT'},
   reviewer:{model:reviewer.id, effort:reviewer.efforts.includes('medium')?'medium':highest(reviewer.efforts),
    reason:'CATALOG_REVIEW_EFFORT'}, candidates:rows};
 }
 const pick = {model:null,effort,reason:automatic?'CATALOG_UNAVAILABLE_USE_HOST_DEFAULT':'HOST_DEFAULT'};
 return {primary:pick,reviewer:pick,candidates:rows};
}

export function reviewerModelPolicy(value) {
 if(value===undefined)return {mode:'auto'};
 if(!value||typeof value!=='object'||Array.isArray(value)||
    !['auto','inherit','explicit'].includes(value.mode)||
    Object.keys(value).some(key=>!['mode','model','effort'].includes(key))||
    (value.mode==='explicit'?(!safeModel(value.model)||!efforts.includes(value.effort)):
     (Object.hasOwn(value,'model')||Object.hasOwn(value,'effort'))))
  throw Error('CODEX_REVIEWER_MODEL_POLICY_INVALID');
 return value.mode==='explicit'?{mode:value.mode,model:value.model,effort:value.effort}:{mode:value.mode};
}

function chooseReviewer(info,policy,rejected) {
 const candidates=catalogRows(info.models);
 if(policy.mode==='inherit'){
  const {reviewer}=selectCodexModels(info.models,info.config,false);
  return {candidates,pick:{...reviewer,reason:reviewer.model?'REVIEWER_FOLLOWS_MAIN_CONFIG':'REVIEWER_FOLLOWS_HOST_DEFAULT'}};
 }
 const available=info.catalogStatus==='AVAILABLE'?candidates:[];
 if(policy.mode==='explicit'){
  if(!available.some(row=>row.id===policy.model&&row.efforts.includes(policy.effort)))
   return {candidates,blocked:'CODEX_REVIEWER_EXPLICIT_MODEL_UNAVAILABLE'};
  return {candidates,pick:{model:policy.model,effort:policy.effort,reason:'REVIEWER_USER_CONFIGURATION'}};
 }
 // Prefer the host's recommended medium-capability model. Do not
 // automatically escalate effort or silently fall back to the user's pin.
 const capable=available.filter(row=>row.id!==rejected&&row.efforts.includes('medium')).sort((a,b)=>a.id<b.id?-1:1);
 const model=capable.find(row=>row.default)??capable[0];
 return model?{candidates,pick:{model:model.id,effort:'medium',reason:'CATALOG_REVIEW_EFFORT'}}:
  {candidates,blocked:rejected?'CODEX_MODEL_SELECTION_REFRESH_NO_SAFE_ALTERNATIVE':'CODEX_REVIEWER_CATALOG_INSUFFICIENT'};
}

export async function openCodexReviewer(host,policy,{onSelection=()=>{}}={}) {
 policy=reviewerModelPolicy(policy);
 let rejected;
 for(let attempt=1;attempt<=2;attempt++){
  const info=await host.discover();
  const mainConfiguration={model:safeModel(info.config?.model)?info.config.model:null,
   effort:efforts.includes(info.config?.model_reasoning_effort)?info.config.model_reasoning_effort:null,
   observation:'CODEX_CONFIG_READ_NOT_PARENT_THREAD_MODEL'};
  const row={attempt,policy,catalogStatus:info.catalogStatus,mainConfiguration};
  onSelection(row);
  try{
   const {candidates,pick,blocked}=chooseReviewer(info,policy,rejected);
   Object.assign(row,{candidates,selection:pick??null});
   if(blocked)throw Error(blocked);
   const thread=await host.open(pick);
   Object.assign(row,{start:'HOST_ACCEPTED',hostAcceptedModel:thread.acceptedModel});
   return {thread,picked:pick};
  }catch(error){
   if(!row.selection){row.start='NOT_REQUESTED';row.reason=error.message;throw error;}
   const refused=error.message==='CODEX_REQUEST_REJECTED:thread/start';
   row.start=refused?'HOST_REJECTED':'UNCONFIRMED';
   if(!refused||policy.mode!=='auto'||attempt===2)throw error;
   rejected=row.selection.model;
  }
 }
}

// Retry only an explicit thread/start rejection. A timeout or a boundary
// mismatch can leave a live thread and must never start a second worker.
export async function openCodexRole(host,role,automatic,{before,chat,onSelection=()=>{}}={}){
 let info=before??await host.discover();
 let picked,initial,request,initialPin;
 for(let attempt=0;attempt<2;attempt++){
  const selection=selectCodexModels(info.models,info.config,automatic);
  picked=selection[role];
  const record={attempt:attempt+1,catalogStatus:info.catalogStatus,candidates:selection.candidates,selection:picked};
  onSelection(record);
  request=JSON.stringify(picked);
  if(attempt&&(info.catalogStatus!=='AVAILABLE'||!picked.model||request===initial||
    picked.reason==='USER_CONFIGURATION'||initialPin)){
   record.start='NOT_RETRIED';
   throw Error('CODEX_MODEL_SELECTION_REFRESH_NO_SAFE_ALTERNATIVE');
  }
  if(!attempt){initial=request;initialPin=picked.reason==='USER_CONFIGURATION';}
  try{
   const thread=await host.open(picked,chat);
   record.start='HOST_ACCEPTED';
   record.hostAcceptedModel=thread.acceptedModel;
   return {thread,picked,info,selection};
  }catch(error){
   record.start=error.message==='CODEX_REQUEST_REJECTED:thread/start'?'HOST_REJECTED':'UNCONFIRMED';
   if(attempt||record.start!=='HOST_REJECTED')throw error;
   info=await host.discover();
  }
 }
}

export function createCodexDevelopmentHost(project,{windowsSandbox='unelevated',requireEphemeral=false,signal}={}) {
 const cli = resolveCodex();
 if (!cli) throw Error('CODEX_UNAVAILABLE');
 if(requireEphemeral){
  const root=fs.realpathSync.native(project);
  // A candidate found in the editable project cannot provide independent host evidence.
  for(const executable of cli.prefix.length?cli.prefix:[cli.file]){
   const relative=path.relative(root,fs.realpathSync.native(executable));
   if(!path.isAbsolute(relative)&&!relative.startsWith('..'+path.sep))
    throw Error('CODEX_REVIEW_HOST_IN_PROJECT');
  }
 }
 // Keep the user's selected profile and avoid API-key/provider overrides inherited from the shell.
 const env = verificationEnvironment();
 for(const key of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA','CODEX_HOME','HOMEDRIVE','HOMEPATH','ProgramData',
  'ProgramFiles','ProgramFiles(x86)','PSModulePath','LANG','CODEX_MANAGED_BY_NPM','CODEX_MANAGED_PACKAGE_ROOT']) {
  if(process.env[key]!==undefined) env[key]=process.env[key];
 }
 let child;
 try{child=spawn(cli.file,[...cli.prefix,'app-server','--stdio','--disable','shell_tool','--disable','hooks',
  '--disable','multi_agent','--disable','multi_agent_v2','--disable','plugins','-c','mcp_servers={}',
  ...(process.platform==='win32'?['-c','windows.sandbox="'+windowsSandbox+'"']:[]),
  '-c','web_search="disabled"'],{cwd:project,env,stdio:['pipe','pipe','ignore'],windowsHide:true});}
 catch(error){
  if(['EPERM','EACCES'].includes(error.code))throw Error('CODEX_HOST_PROCESS_DENIED',{cause:error});
  throw error;
 }
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
 let next=0, failure, listener, toolListener, received=0;
 let initialized;
 const pending=new Map();
 const usedThreads=new Set();
 const usageDelta=newTurnUsage();
 function fail(reason) {
  if (failure) return;
  failure=Error(reason);
  for(const row of pending.values())row.reject(failure);
  pending.clear();
  listener?.(null,failure);
  child.kill();
 }
 child.once('error',()=>fail('CODEX_HOST_UNAVAILABLE'));
 child.stdin.on('error',()=>fail('CODEX_HOST_WRITE_FAILED'));
 child.once('exit',()=>fail('CODEX_HOST_EXITED'));
 const cancel=()=>fail('ORCHESTRATION_CANCELLED_OR_DEADLINE');
 if(signal?.aborted)cancel();
 else signal?.addEventListener('abort',cancel,{once:true});
 function send(event) {
  if(failure)throw failure;
  child.stdin.write(JSON.stringify(event)+'\n');
 }
 lines.on('line',line=>{
  received+=Buffer.byteLength(line);
  if(received>8*1024*1024){fail('CODEX_HOST_OUTPUT_LIMIT');return;}
  let msg;
  try {msg=JSON.parse(line);} catch {fail('CODEX_INVALID_PROTOCOL');return;}
  if(msg===null)return; // No id or notification. Leave pending requests and their deadlines intact.
  if(msg.id!==undefined){
   if(msg.method) {
    if(msg.method==='item/tool/call' && toolListener){toolListener(msg);return;}
    // Approvals and arbitrary server-side tool requests are denied by the managed client.
    send({id:msg.id,error:{code:-32601,message:'Request unavailable in J Harness managed development'}});
    fail('CODEX_HOST_REQUESTED_UNAPPROVED_ACTION');
    return;
   }
   const row=pending.get(msg.id);
   if(!row)return;
   pending.delete(msg.id);
   if(msg.error){
    // The local transport uses -32001 without data for temporary overload.
    const overloadedCatalog=row.method==='model/list'&&msg.error.code===-32001&&msg.error.data==null&&
     !Object.hasOwn(msg,'result')&&(!Object.hasOwn(msg.error,'message')||typeof msg.error.message==='string');
    row.reject(Error(overloadedCatalog?'CODEX_CATALOG_TEMPORARILY_UNAVAILABLE':'CODEX_REQUEST_REJECTED:'+row.method));
   }
   else row.resolve(msg.result);
  } else listener?.(msg);
 });
 function request(method,params,ms=12000) {
  const id=++next;
  let timer;
  const result=new Promise((resolve,reject)=>{
   timer=setTimeout(()=>{reject(Error('CODEX_HOST_TIMEOUT:'+method));fail('CODEX_HOST_TIMEOUT');},ms);
   pending.set(id,{resolve,reject,method});
   try {send({id,method,params});} catch(error){pending.delete(id);reject(error);}
  });
  return result.finally(()=>clearTimeout(timer));
 }
 async function discover() {
  initialized??=request('initialize',{clientInfo:{name:'j_harness_develop',version:'1'},capabilities:{experimentalApi:true}})
   .then(init=>{send({method:'initialized'});return init;});
  const init=await initialized;
  const account=await request('account/read',{refreshToken:false});
  const method=account?.account?.type;
  if(method!=='chatgpt') throw Error(method?'CODEX_ACCOUNT_MODE_REQUIRES_REVIEW':'CODEX_CHATGPT_AUTH_NOT_AVAILABLE');
  const config=await request('config/read',{cwd:project,includeLayers:false});
  if(config?.config?.openai_base_url||config?.config?.chatgpt_base_url&&
     !/^https:\/\/chatgpt\.com\/backend-api\/?$/.test(config.config.chatgpt_base_url)||
     config?.config?.model_providers?.openai?.base_url)throw Error('CODEX_PROVIDER_ENDPOINT_REQUIRES_REVIEW');
  let models=[],catalogStatus='AVAILABLE',catalogIssue,cursor=null;
  try{
   const seen=new Set();
   do {
    const params={limit:64,includeHidden:false,cursor};
    const page=await request('model/list',params).catch(async error=>{
     if(failure||cursor!==null||error.message!=='CODEX_CATALOG_TEMPORARILY_UNAVAILABLE')throw error;
     await delay(100,undefined,{signal}).catch(reason=>{throw failure??reason;});
     // close() destroys stdin before the child emits exit.
     if(child.stdin.destroyed)fail('CODEX_HOST_EXITED');
     if(failure)throw failure;
     return request('model/list',params);
    });
    if(!Array.isArray(page?.data))throw Error('CODEX_CATALOG_INVALID');
    cursor=page.nextCursor??null;
    if(cursor!==null&&typeof cursor!=='string')throw Error('CODEX_CATALOG_INVALID');
    models.push(...page.data);
    if(cursor && (seen.has(cursor)||models.length>=192))throw Error('CODEX_CATALOG_INCOMPLETE');
    seen.add(cursor);
   }while(cursor);
  }catch(error){
   if(failure)throw error;
   if(error.message==='CODEX_CATALOG_TEMPORARILY_UNAVAILABLE'&&cursor===null)catalogIssue='TEMPORARILY_UNAVAILABLE';
   else if(error.message==='CODEX_REQUEST_REJECTED:model/list')catalogIssue='REQUEST_REJECTED';
   models=[];catalogStatus='UNAVAILABLE';
  }
  if(catalogStatus==='AVAILABLE'&&!models.length)catalogStatus='EMPTY';
  return {models,config:config?.config,accountMode:method,catalogStatus,catalogSource:'CODEX_MODEL_LIST',
   ...(catalogIssue?{catalogIssue}:{}),
   host:typeof init?.userAgent==='string'?init.userAgent.split(' ')[0]:null};
 }
 async function open(selection,chat) {
  const result=await request('thread/start',{cwd:project,sandbox:'read-only',approvalPolicy:'never',
   ephemeral:true,allowProviderModelFallback:false,useSearchMcp:false,
   ...(chat?{developerInstructions:chat.instructions,dynamicTools:[chat.tool]}:{}),
   ...(selection.model?{model:selection.model}:{})});
  const id=result?.thread?.id;
  if(!hostId(id)||usedThreads.has(id)||requireEphemeral&&result.thread?.ephemeral!==true||result.sandbox?.type!=='readOnly'||
     result.sandbox.networkAccess!==false||result.approvalPolicy!=='never'){
   throw Error('CODEX_THREAD_BOUNDARY_UNCONFIRMED');
  }
  if(result.modelProvider!=='openai')throw Error('CODEX_PROVIDER_NOT_APPROVED');
  if(selection.model && selection.model!==result.model)throw Error('CODEX_REQUESTED_MODEL_NOT_ACCEPTED');
  usedThreads.add(id);
  return {id,acceptedModel:safeModel(result.model)?result.model:null,
   boundary:{filesystem:'READ_ONLY',approval:'NEVER',toolRequests:'DENIED_UNLESS_EXPLICITLY_BOUND',
    nestedDelegation:'DISABLED',ephemeral:result.thread?.ephemeral===true}};
 }
 async function turn(thread,prompt,schema,selection,receipt,handleTool) {
  let timer, signal, reject, started=false, completed, message, usage, refused=false;
  const buffered=[], toolRequests=[];
  let action;
  let turnId;
  const done=new Promise((resolve,failTurn)=>{signal=resolve;reject=failTurn;});
  // Responses and events may race. Buffer only notifications for the current thread.
  function accept(event,error) {
   if(error){reject(error);return;}
   const p=event?.params;
   if(p?.threadId!==thread.id)return;
   const relevant=p.turnId??p.turn?.id;
   if(!hostId(relevant))return;
   if(!turnId){if(buffered.length>=256){reject(Error('CODEX_EVENT_BUFFER_LIMIT'));return;}buffered.push(event);return;}
   if(relevant!==turnId)return;
   switch(event.method){
    case 'turn/started': started=true;receipt.started=true;break;
    case 'item/started':
     if(!['agentMessage','userMessage','reasoning','plan'].includes(p.item?.type) && !(handleTool && p.item?.type==='dynamicToolCall')){
      refused=true;reject(Error('CODEX_TOOL_ACTIVITY_OUTSIDE_CONTRACT'));fail('CODEX_TOOL_ACTIVITY_OUTSIDE_CONTRACT');
     }
     break;
    case 'item/completed':
     if(p.item?.type==='agentMessage'&&['final_answer',null,undefined].includes(p.item.phase)){
      if(message && message.id===p.item.id && message.text!==p.item.text){reject(Error('CODEX_CONFLICTING_RESULT'));return;}
      message=p.item;
     }
     break;
    case 'thread/tokenUsage/updated': {
     const last=p.tokenUsage?.total;
     if(last && Number.isSafeInteger(last.totalTokens)&&last.totalTokens>=0&&
        (!usage||last.totalTokens>=usage.totalTokens))usage=Object.fromEntries(
      ['inputTokens','cachedInputTokens','outputTokens','reasoningOutputTokens','totalTokens']
       .filter(k=>Number.isSafeInteger(last[k])&&last[k]>=0).map(k=>[k,last[k]]));
     break;
    }
    case 'model/rerouted':
     receipt.rerouted=true;
     if(selection.model){refused=true;reject(Error('CODEX_PINNED_MODEL_REROUTED'));fail('CODEX_PINNED_MODEL_REROUTED');}
     break;
    case 'turn/completed':
     if(completed && completed!==p.turn.status){reject(Error('CODEX_CONFLICTING_COMPLETION'));return;}
     completed=p.turn.status;receipt.completion=completed;
     signal();
   }
  }
  function toolRequest(message) {
   const params=message.params;
   const reply=(output)=>send({id:message.id,result:{success:output.success,
    contentItems:[{type:'inputText',text:output.text}]}});
   if(params?.threadId!==thread.id || !hostId(params.turnId) || !hostId(params.callId)){
    reply({success:false,text:'Request outside the current conversation'});return;
   }
   if(!turnId){
    if(toolRequests.length>=8){reject(Error('CODEX_EVENT_BUFFER_LIMIT'));return;}
    toolRequests.push(message);return;
   }
   if(params.turnId!==turnId){reply({success:false,text:'Request outside the current conversation'});return;}
   if(action){reply({success:false,text:'A project action was already requested for this turn'});return;}
   action=Promise.resolve().then(()=>handleTool(params)).then(reply).catch(error=>reject(error));
  }
  listener=accept;
  toolListener=handleTool?toolRequest:null;
  done.catch(()=>{});
  try{
   receipt.requested=true;
   const reply=await request('turn/start',{threadId:thread.id,input:[{type:'text',text:prompt,text_elements:[]}],
    ...(schema?{outputSchema:schema}:{}),...(selection.effort?{effort:selection.effort}:{})},45000);
   turnId=reply?.turn?.id;
   if(!hostId(turnId))throw Error('CODEX_TURN_RESPONSE_UNVERIFIED');
   receipt.turnId=turnId;
   for(const event of buffered)accept(event);
   for(const message of toolRequests)toolRequest(message);
   timer=setTimeout(()=>{reject(Error('CODEX_TURN_TIMEOUT'));fail('CODEX_TURN_TIMEOUT');},handleTool?320000:100000);
   await done;
   if(refused||!started||completed!=='completed'||!hostId(message?.id)||
      typeof message.text!=='string'||Buffer.byteLength(message.text)>64000)throw Error('CODEX_RESULT_UNVERIFIED');
   receipt.resultItemId=message.id;
   receipt.threadCumulativeUsage=usage??null;
   return schema?JSON.parse(message.text):message.text;
  }finally{
   receipt.usage=usageDelta(thread.id,turnId,receipt.threadCumulativeUsage,{fresh:true});
   clearTimeout(timer);listener=null;toolListener=null;if(action)await action;
  }
 }
 return {discover,open,turn,retainsTurnContext:true,close(){signal?.removeEventListener('abort',cancel);lines.close();child.stdin.destroy();child.kill();}};
}
