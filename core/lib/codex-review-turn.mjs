import {nativeReviewPrompt} from './native-review-evidence.mjs';

export const nativeReviewToolName='j_harness_review_current';
export const nativeReviewTool={
 type:'function',name:nativeReviewToolName,
 description:'Request one independent read-only review of the active J Harness review exchange. Call only when the current exchange role is reviewer. Use no arguments.',
 inputSchema:{type:'object',properties:{},additionalProperties:false},
};
const hostId=value=>typeof value==='string'&&/^[\w-]{1,128}$/.test(value);
const reviewSchema={
 type:'object',additionalProperties:false,required:['reviewKey','verdict','reason','witnesses'],
 properties:{reviewKey:{type:'string'},verdict:{type:'string',enum:['accept','reject']},reason:{type:'string'},
  witnesses:{type:'array',items:{type:'object',additionalProperties:false,required:['file','evidence'],
   properties:{file:{type:'string'},evidence:{type:'string'}}}}},
};

// The caller owns the original App Server transport. This function opens an
// independent conversation on that same server, without persistent history.
export async function runCodexReviewTurn({project, parent, model, effort, packet, rpc, subscribe}) {
 const opened=await rpc('thread/start',{cwd:project,model,sandbox:'read-only',approvalPolicy:'never',
  ephemeral:true,allowProviderModelFallback:false,useSearchMcp:false});
 const worker=opened?.thread?.id;
 if(!hostId(worker)||worker===parent||opened.thread.ephemeral!==true||opened.model!==model||
    opened.modelProvider!=='openai'||String(opened.cwd??opened.thread.cwd).toLowerCase()!==project.toLowerCase()||opened.sandbox?.type!=='readOnly'||opened.sandbox.networkAccess!==false||opened.approvalPolicy!=='never')
  throw Error('VERIFIED_CODEX_REVIEW_BOUNDARY_UNCONFIRMED');
 let turn, callId, completed, started=false, answer, reason;
 const early=[];
 let signal;
 const terminal=new Promise(resolve=>{signal=resolve;});
 function receive(event) {
  const p=event.params;
  if(p?.threadId!==worker)return;
  if(!turn){
   if(early.length<48)early.push(event);
   else{reason='VERIFIED_CODEX_REVIEW_EVENTS_LIMIT';signal();}
   return;
  }
  if((p.turnId??p.turn?.id)!==turn)return;
  if(event.method==='turn/started')started=true;
  if(event.method==='item/started'&&!['userMessage','reasoning','plan','agentMessage'].includes(p.item?.type)){
   reason='VERIFIED_CODEX_REVIEW_TOOL_ACTIVITY';
   signal();
  }
  if(event.method==='model/rerouted'||event.method==='item/tool/call'){
   reason='VERIFIED_CODEX_REVIEW_BOUNDARY_UNCONFIRMED';
   signal();
  }
  if(event.method==='item/completed'&&p.item?.type==='agentMessage'&&p.item.phase!=='commentary'){
   if(answer)reason='VERIFIED_CODEX_REVIEW_DUPLICATE_RESPONSE';
   else answer=p.item;
  }
  if(event.method==='turn/completed'){
   completed=p.turn.status;
   signal();
  }
 }
 const unsubscribe=subscribe(receive);
 const timeout=setTimeout(()=>{reason='VERIFIED_CODEX_REVIEW_TIME_LIMIT';signal();},100000);
 try{
  const result=await rpc('turn/start',{threadId:worker,input:[{type:'text',text:nativeReviewPrompt(packet),text_elements:[]}],
   outputSchema:reviewSchema,...(effort?{effort}:{})},id=>{callId=id;});
  turn=result?.turn?.id;
  if(!hostId(turn))throw Error('VERIFIED_CODEX_REVIEW_TURN_MISSING');
  for(const event of early)receive(event);
  await terminal;
  if(reason||!started||completed!=='completed'||!hostId(answer?.id)||typeof answer.text!=='string')
   throw Error(reason??'VERIFIED_CODEX_REVIEW_RESULT_MISSING');
  return {worker,turn,callId,id:answer.id,text:answer.text};
 }finally{
  clearTimeout(timeout);
  unsubscribe();
  if(turn&&completed!=='completed')await rpc('turn/interrupt',{threadId:worker,turnId:turn}).catch(()=>{});
 }
}
