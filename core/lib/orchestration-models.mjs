const efforts = ['minimal','low','medium','high','xhigh','max'];
const modelId = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export const roles = Object.freeze({
 primary:{name:'Orchestrator',workClass:'IMPLEMENTATION',effort:'medium'},
 investigator:{name:'Explorer',workClass:'ANALYSIS',effort:'low'},
 developer:{name:'Builder',workClass:'IMPLEMENTATION',effort:'medium'},
 reviewer:{name:'Reviewer',workClass:'REVIEW',effort:'medium'},
});

export function roleModelPolicy(value = {mode:'auto'}) {
 if(!value||!['auto','inherit','explicit'].includes(value.mode)||
    Object.keys(value).some(key=>!['mode','model','effort'].includes(key))||
    (value.mode==='explicit'?typeof value.model!=='string'||!modelId.test(value.model)||!efforts.includes(value.effort):
     Object.hasOwn(value,'model')||Object.hasOwn(value,'effort')))throw Error('ORCHESTRATION_MODEL_POLICY_INVALID');
 return value;
}

export function orchestrationCatalog(models) {
 const rows=new Map(), ambiguous=new Set();
 for(const entry of models??[]){
  const id=entry.model??entry.id;
  if(entry.hidden||typeof id!=='string'||!modelId.test(id))continue;
  if(rows.has(id)){ambiguous.add(id);continue;}
  const supported=entry.supportedReasoningEfforts?.map(row=>row.reasoningEffort)??[];
  rows.set(id,{id,default:entry.isDefault===true,efforts:efforts.filter(effort=>supported.includes(effort)),
   observed:entry.observed});
 }
 return [...rows.values()].filter(row=>!ambiguous.has(row.id)).sort((a,b)=>a.id<b.id?-1:1);
}

function roleMeasurement(model,role){
 const observed=model.observed;
 const specific=observed?.byRole?.[role];
 if(specific&&typeof specific==='object'&&!Array.isArray(specific))return specific;
 return Array.isArray(observed?.roles)&&observed.roles.length===1&&observed.roles[0]===role?observed:null;
}

const metrics=['successRate','cost','latencyMs'];
const measured=(value,key)=>Number.isFinite(value)&&value>=0&&(key!=='successRate'||value<=1);

function compareMetric(a,b,key,direction=1){
 const x=a?.[key],y=b?.[key];
 if(measured(x,key)&&measured(y,key))return direction*(x-y);
 return Number(measured(y,key))-Number(measured(x,key));
}

export function chooseRoleModel(info,role,policy,{main,rejected}={}) {
 const rows=orchestrationCatalog(info.catalogStatus==='AVAILABLE'?info.models:[]);
 const pick=(model,effort,reason)=>({model,effort,reason});
 const requireAvailable=(model,effort)=>{
  if(!modelId.test(model)||(!rows.length?policy.mode==='explicit':
    !rows.some(row=>row.id===model&&(!effort||row.efforts.includes(effort)))))throw Error('ORCHESTRATION_REQUESTED_MODEL_UNAVAILABLE');
 };
 if(role==='primary'&&info.config?.model){
  requireAvailable(info.config.model,info.config.model_reasoning_effort);
  return pick(info.config.model,info.config.model_reasoning_effort??null,'USER_CONFIGURATION');
 }
 if(policy.mode==='inherit'){
  if(role!=='primary'&&main?.model)requireAvailable(main.model,main.effort);
  return pick(main?.model??null,main?.effort??null,'INHERIT_MAIN_OR_HOST_DEFAULT');
 }
 if(policy.mode==='explicit'){
  requireAvailable(policy.model,policy.effort);
  return pick(policy.model,policy.effort,'USER_ROLE_CONFIGURATION');
 }
 const preferred=efforts.indexOf(roles[role].effort);
 const candidates=rows.filter(row=>row.id!==rejected).flatMap(row=>{
  const roleEvidence=roleMeasurement(row,role);
  return row.efforts.map(effort=>{
   const specific=roleEvidence?.byEffort?.[effort];
   const evidence=Object.fromEntries(metrics.flatMap(key=>{
    const value=measured(specific?.[key],key)?specific[key]:roleEvidence?.[key];
    return measured(value,key)?[[key,value]]:[];
   }));
   return {row,effort,evidence,measured:Object.keys(evidence).length>0};
  });
 });
 // Capability metadata alone cannot establish which model is the best orchestrator.
 const eligible=candidates.filter(candidate=>candidate.measured||rejected!==undefined);
 eligible.sort((a,b)=>compareMetric(a.evidence,b.evidence,'successRate',-1)||compareMetric(a.evidence,b.evidence,'cost')||
  compareMetric(a.evidence,b.evidence,'latencyMs')||Number(b.row.default)-Number(a.row.default)||
  Math.abs(efforts.indexOf(a.effort)-preferred)-Math.abs(efforts.indexOf(b.effort)-preferred)||
  (a.row.id<b.row.id?-1:a.row.id>b.row.id?1:efforts.indexOf(a.effort)-efforts.indexOf(b.effort)));
 const best=eligible[0];
 if(best){
  const evidence=Object.keys(best.evidence);
  const kind=evidence.includes('successRate')?'ROLE_SUCCESS':evidence.length?'ROLE_OPERATING_METRICS':'CATALOG_AVAILABILITY';
  const reason={ROLE_SUCCESS:'ROLE_SUCCESS_MEASUREMENTS',ROLE_OPERATING_METRICS:'ROLE_COST_OR_LATENCY_MEASUREMENTS',
   CATALOG_AVAILABILITY:'HOST_CATALOG_AFTER_REJECTION'}[kind];
  return {...pick(best.row.id,best.effort,reason),recommendedModel:best.row.id,
   evidence:{kind,metrics:evidence,afterRejection:rejected!==undefined}};
 }
 if(rejected!==undefined)throw Error('ORCHESTRATION_NO_SAFE_MODEL_AFTER_REJECTION');
 return pick(null,null,'INSUFFICIENT_ROLE_EVIDENCE_USE_HOST_DEFAULT');
}

export async function openOrchestrationRole(host,role,policy,{main,onSelection=()=>{}}={}) {
 let rejected;
 for(let attempt=1;attempt<=2;attempt++){
  const info=await host.discover();
  const row={attempt,role,policy:policy.mode,observedAt:new Date().toISOString(),source:info.catalogSource??'HOST_METADATA',status:info.catalogStatus};
  onSelection(row);
  const picked=chooseRoleModel(info,role,policy,{main,rejected});
  row.selection=picked;
  try{
   const thread=await host.open(picked);
   Object.assign(row,{start:thread.deferred?'LOCAL_SESSION_RESERVED':'HOST_ACCEPTED',hostAcceptedModel:thread.acceptedModel??'UNKNOWN'});
   return {thread,picked,info,candidates:orchestrationCatalog(info.models)};
  }catch(error){
   const refused=host.startRejected?.(error)??error.message==='CODEX_REQUEST_REJECTED:thread/start';
   row.start=refused?'HOST_REJECTED':'UNCONFIRMED';
   if(!refused||policy.mode!=='auto'||picked.reason==='USER_CONFIGURATION'||attempt===2)throw error;
   rejected=picked.model;
  }
 }
}
