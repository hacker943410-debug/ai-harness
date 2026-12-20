import {randomUUID} from 'node:crypto';
import {approvedWorkerHost} from './orchestration-host-config.mjs';
import {workerProcess} from './orchestration-host-process.mjs';

const id=value=>typeof value==='string'&&/^[A-Za-z0-9._:/-]{1,128}$/.test(value);
const forbidden=()=>{throw Error('ORCHESTRATION_HOST_TOOL_ACTIVITY_FORBIDDEN');};
const invalid=()=>{throw Error('ORCHESTRATION_HOST_PROTOCOL_INVALID');};
const nonnegative=value=>Number.isSafeInteger(value)&&value>=0;

function recordModel(call,eventModel,pick){
 if(pick.model&&eventModel!==pick.model)throw Error('ORCHESTRATION_HOST_REQUESTED_MODEL_NOT_ACCEPTED');
 call.hostAcceptedModel=id(eventModel)?eventModel:null;
}

async function turnRpc(config,options,session,turn,prompt,schema,pick,call){
 let result;
 const expected={sessionId:session,turnId:turn};
 await workerProcess(config,['--jh-worker'],{...options,
  initial(send){send({type:'turn',...expected,prompt,schema,model:pick.model,effort:pick.effort});},
  onCancel(send){send({type:'cancel',...expected});},
  onEvent(event,_send,end){
   if(event.sessionId!==session||event.turnId!==turn)invalid();
   if(event.type==='started'&&!call.started){recordModel(call,event.model,pick);call.started=true;return;}
   if(event.type!=='result'||!call.started||result||!id(event.id)||event.output===undefined)invalid();
   result=event;
   end();
  },
 });
 if(!result)invalid();
 call.usage=nonnegative(result.tokens)?{totalTokens:result.tokens,source:'WORKER_CALL_TOTAL'}:null;
 return {session,output:result.output,id:result.id};
}

async function turnClaude(config,options,session,turn,prompt,schema,pick,call){
 let result;
 const structuredCalls=new Set();
 const args=['--print','--input-format','stream-json','--output-format','stream-json','--verbose',
  '--session-id',session,'--no-session-persistence','--safe-mode','--restricted','--tools','',
  '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--max-turns','1',
  ...(pick.model?['--model',pick.model]:[]),...(pick.effort?['--effort',pick.effort]:[]),...(schema?['--json-schema',JSON.stringify(schema)]:[])];
 await workerProcess(config,['--jh-claude',...args],{...options,
  initial(send,end){send({type:'user',message:{role:'user',content:[{type:'text',text:prompt}]},parent_tool_use_id:null});end();},
  onEvent(event){
   if(event.session_id!==session)invalid();
   if(event.type==='system'&&event.subtype==='init'&&!call.started){
    if(!Array.isArray(event.tools)||event.tools.some(tool=>tool!=='StructuredOutput')||
       !Array.isArray(event.mcp_servers)||event.mcp_servers.length||!Array.isArray(event.plugins)||event.plugins.length)forbidden();
    recordModel(call,event.model,pick);
    call.started=true;
    return;
   }
   if(!call.started||result)invalid();
   if(event.type==='assistant'||event.type==='user'){
    if(!Array.isArray(event.message?.content))invalid();
    for(const item of event.message.content){
     if(['text','thinking','redacted_thinking'].includes(item.type))continue;
     if(event.type==='assistant'&&schema&&item.type==='tool_use'&&item.name==='StructuredOutput'&&id(item.id)&&!structuredCalls.has(item.id)){
      structuredCalls.add(item.id);continue;
     }
     if(event.type==='user'&&item.type==='tool_result'&&structuredCalls.delete(item.tool_use_id))continue;
     forbidden();
    }
    return;
   }
   if(event.type!=='result'||event.subtype!=='success'||event.is_error!==false||!id(event.uuid))invalid();
   result=event;
  },
 });
 if(!result||schema&&result.structured_output===undefined)invalid();
 const counts=['input_tokens','output_tokens','cache_creation_input_tokens','cache_read_input_tokens'].map(key=>result.usage?.[key]);
 const total=counts.reduce((sum,value)=>sum+value,0);
 call.usage=counts.every(nonnegative)&&nonnegative(total)?{totalTokens:total,source:'CLAUDE_RESULT_USAGE'}:null;
 const reported=Object.keys(result.modelUsage??{});
 call.executionModelReported=reported.length===1&&id(reported[0])?reported[0]:null;
 const perModel=call.executionModelReported&&result.modelUsage[call.executionModelReported];
 // A single model name is attribution only when its reported counters also
 // account for this response's complete usage.
 if(call.usage&&perModel&&['inputTokens','outputTokens','cacheCreationInputTokens','cacheReadInputTokens']
  .every((key,index)=>perModel[key]===counts[index]))call.providerEffectiveModel=call.executionModelReported;
 return {session,output:schema?result.structured_output:result.result,id:result.uuid};
}

async function turnAcp(config,options,_session,turn,prompt,schema,pick,call){
 let session, earlySession, result, text='', pending=1;
 const query=(id,method,params)=>({jsonrpc:'2.0',id,method,params});
 const promptRequest=send=>{
  pending=4;
  send(query(4,'session/prompt',{sessionId:session,prompt:[{type:'text',text:schema?
   prompt+'\nReturn only JSON satisfying this schema: '+JSON.stringify(schema):prompt}]}));
 };
 const args=(config.dialect??config.provider)==='agy'?
  ['--jh-acp','acp','--process-per-session','--include-default-customizations=false','--disable-telemetry','--sandbox']:
  ['--jh-acp','--acp','--approval-mode','default'];
 await workerProcess(config,args,{...options,
  initial(send){send(query(1,'initialize',{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'j-harness',version:'1'}}));},
  onCancel(send){if(session)send({jsonrpc:'2.0',method:'session/cancel',params:{sessionId:session}});},
  onEvent(event,send,end,cwd){
   if(event.jsonrpc!=='2.0'||result)invalid();
   if(event.method==='session/request_permission'&&event.id!==undefined){
    send({jsonrpc:'2.0',id:event.id,result:{outcome:{outcome:'cancelled'}}});
    forbidden();
   }
   if(event.method==='session/update'&&event.id===undefined){
    const u=event.params.update;
    const sessionId=event.params?.sessionId;
    const metadata=['usage_update','available_commands_update','config_option_update','current_mode_update'];
    if(!session&&pending===2&&metadata.includes(u?.sessionUpdate)&&id(sessionId)&&(!earlySession||earlySession===sessionId)){
     earlySession=sessionId;
     return;
    }
    if(sessionId!==session||!session)invalid();
    if(u?.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text'&&typeof u.content.text==='string'){
     if(pending!==4)invalid();
     text+=u.content.text;call.started=true;return;
    }
    if([...metadata,'agent_thought_chunk','plan','user_message_chunk'].includes(u?.sessionUpdate))return;
    forbidden();
   }
   if(event.method)forbidden();
   if(event.id!==pending||event.error||!event.result)invalid();
   if(event.id===1&&event.result.protocolVersion===1&&!session){
    pending=2;
    send(query(2,'session/new',{cwd,mcpServers:[]}));return;
   }
   if(event.id===2&&!session&&id(event.result.sessionId)&&(!earlySession||earlySession===event.result.sessionId)){
    session=event.result.sessionId;
    if(pick.model){pending=3;send(query(3,'session/set_config_option',{sessionId:session,configId:'model',value:pick.model}));}
    else promptRequest(send);
    return;
   }
   if(event.id===3&&session&&pick.model){
    recordModel(call,event.result.configOptions?.find(row=>row.id==='model')?.currentValue,pick);
    if(pick.effort){pending=5;send(query(5,'session/set_config_option',{sessionId:session,configId:'reasoning_effort',value:pick.effort}));}
    else promptRequest(send);
    return;
   }
   if(event.id===5&&session&&pick.effort){
    if(event.result.configOptions?.find(row=>row.id==='reasoning_effort')?.currentValue!==pick.effort)
     throw Error('ORCHESTRATION_HOST_REQUESTED_EFFORT_NOT_ACCEPTED');
    promptRequest(send);
    return;
   }
   if(event.id!==4||!call.started||event.result.stopReason!=='end_turn'||!text.trim())invalid();
   result={session,output:schema?JSON.parse(text):text,id:'acp-prompt-response-4'};
   end();
  },
 });
 if(!result)invalid();
 // ACP usage_update may describe context occupancy instead of billed tokens.
 call.usage=null;
 return result;
}

export function createProcessDevelopmentHost(project,approval,{signal,onUnconfirmedTermination}={}){
 const verified=()=>approvedWorkerHost(project,approval.id,approval.sha256);
 const options={signal,onUnconfirmedTermination};
 const threads=new Set(), sessions=new Set();
 let launcher, profile;
 async function discover(){
  launcher=verified();
  let probe;
  await workerProcess(launcher,['--jh-probe',launcher.protocol],{...options,timeout:5000,
   initial(_send,end){end();},onEvent(event){if(probe)invalid();probe=event;}});
  if(probe?.schema!==1||probe.protocol!==launcher.protocol||probe.provider!==launcher.provider||probe.account!==launcher.account||
     probe.fileAccess!=='PACKET_ONLY'||probe.tools!=='DISABLED'||probe.network!==(launcher.account==='offline'?'DENIED':'APPROVED_PROVIDER_ONLY')||
     typeof probe.independentSessions!=='boolean'||typeof probe.modelSelection!=='boolean'||
     !Array.isArray(probe.models)||probe.models.length>64)throw Error('ORCHESTRATION_HOST_BOUNDARY_UNCONFIRMED');
  profile={independentSessions:probe.independentSessions,modelSelection:probe.modelSelection,version:id(probe.version)?probe.version:null,
   modelList:probe.models.length?'AVAILABLE':'UNEXPOSED',boundary:'APPROVED_PINNED_LAUNCHER',protocol:launcher.protocol};
  return {host:launcher.id,config:null,models:probe.modelSelection?probe.models:[],
   catalogStatus:probe.modelSelection&&probe.models.length?'AVAILABLE':'UNAVAILABLE',catalogSource:'PINNED_HOST_PROBE',capabilities:profile};
 }
 return {discover,async open(pick){
  if(!profile||pick.model&&!profile.modelSelection)throw Error('ORCHESTRATION_HOST_MODEL_SELECTION_UNAVAILABLE');
  if(!profile.independentSessions&&threads.size)throw Error('ORCHESTRATION_HOST_SINGLE_SESSION');
  const thread={id:randomUUID(),deferred:true,acceptedModel:null};
  threads.add(thread.id);
  return thread;
 },async turn(thread,prompt,schema,pick,call){
  if(!threads.has(thread.id))invalid();
  const config=verified();
  call.requested=true;
  const turnId=randomUUID();
  const session=profile.independentSessions?randomUUID():thread.id;
  const invoke={acp:turnAcp,'worker-rpc':turnRpc,'claude-stream':turnClaude}[config.protocol];
  const result=await invoke(config,options,session,turnId,prompt,schema,pick,call);
  if(!call.started||!id(result.session)||!id(result.id)||result.output===undefined||
     profile.independentSessions&&sessions.has(result.session))invalid();
  sessions.add(result.session);
  Object.assign(call,{completion:'completed',turnId,resultItemId:result.id,executionSession:result.session});
  return result.output;
 },close(){}};
}
