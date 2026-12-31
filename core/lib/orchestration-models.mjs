const efforts = ['minimal','low','medium','high','xhigh','max'];
const tiers = ['economy','balanced','frontier'];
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
  if(!entry)continue;
  const id=entry.model??entry.id;
  if(entry.hidden||typeof id!=='string'||!modelId.test(id))continue;
  if(rows.has(id)){ambiguous.add(id);continue;}
  const supported=Array.isArray(entry.supportedReasoningEfforts)?entry.supportedReasoningEfforts.map(row=>row?.reasoningEffort):[];
  rows.set(id,{id,default:entry.isDefault===true,efforts:efforts.filter(effort=>supported.includes(effort)),
   ...(tiers.includes(entry.tier)?{tier:entry.tier}:{}),observed:entry.observed});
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
 const rows=orchestrationCatalog(info.catalogStatus==='AVAILABLE'&&info.capabilities?.modelSelection!==false?info.models:[]);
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
 const eligible=candidates.filter(candidate=>candidate.measured||role==='primary'&&rejected!==undefined);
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
 if(role==='primary'){
  if(rejected!==undefined)throw Error('ORCHESTRATION_NO_SAFE_MODEL_AFTER_REJECTION');
  return pick(null,null,'INSUFFICIENT_ROLE_EVIDENCE_USE_HOST_DEFAULT');
 }
 // A pinned host can explicitly declare that it manages its own model.
 if(info.capabilities?.modelSelection===false&&rejected===undefined)
  return pick(null,null,'HOST_MANAGED_MODEL_SELECTION_UNSUPPORTED');
 if(info.catalogStatus==='UNAVAILABLE'&&info.catalogIssue==='TEMPORARILY_UNAVAILABLE'&&rejected===undefined)
  return pick(null,null,'CATALOG_TEMPORARILY_UNAVAILABLE_USE_HOST_DEFAULT');

 // Effort support qualifies a candidate independently of its cost tier.
 let capable=candidates.filter(candidate=>candidate.effort===roles[role].effort);
 if(!capable.length&&rejected!==undefined){
  // The host refused a session. Retry once at the nearest supported ordinary effort.
  const ordinary=candidates.filter(candidate=>efforts.indexOf(candidate.effort)<=efforts.indexOf('high'));
  const distance=candidate=>Math.abs(efforts.indexOf(candidate.effort)-preferred);
  const nearest=Math.min(...ordinary.map(distance));
  capable=ordinary.filter(candidate=>distance(candidate)===nearest)
   .sort((a,b)=>efforts.indexOf(a.effort)-efforts.indexOf(b.effort));
 }
 const primaryModel=main?.model??info.config?.model??rows.find(row=>row.default)?.id;
 const alternative=candidate=>candidate.row.id!==primaryModel;
 const ranked=tiers.map(tier=>{
  const first=capable.find(candidate=>candidate.row.tier===tier);
  if(!first)return;
  return capable.find(candidate=>candidate.row.tier===tier&&candidate.effort===first.effort&&alternative(candidate))??first;
 }).find(Boolean);
 const available=ranked??capable.find(candidate=>alternative(candidate)&&candidate.row.default)??capable.find(alternative)??capable[0];
 if(available){
  const afterRejection=rejected!==undefined;
  const tier=available.row.tier??null;
  const kind=afterRejection?'CATALOG_AVAILABILITY':tier===null?'CATALOG_ROLE_EFFORT':'CATALOG_TIER';
  const reason={CATALOG_ROLE_EFFORT:'CATALOG_ROLE_EFFORT_WITHOUT_TIER',CATALOG_AVAILABILITY:'HOST_CATALOG_AFTER_REJECTION',
   CATALOG_TIER:'LOWEST_CAPABLE_CATALOG_TIER'}[kind];
  return {...pick(available.row.id,available.effort,reason),recommendedModel:available.row.id,
   evidence:{kind,tier,metrics:[],afterRejection}};
 }
 const reason=rejected!==undefined?'ORCHESTRATION_NO_SAFE_MODEL_AFTER_REJECTION':
  info.catalogIssue==='REQUEST_REJECTED'?'ORCHESTRATION_AUTO_ROLE_CATALOG_REQUEST_REJECTED':
  !['AVAILABLE','EMPTY'].includes(info.catalogStatus)?'ORCHESTRATION_AUTO_ROLE_CATALOG_UNAVAILABLE':
  !rows.length?'ORCHESTRATION_AUTO_ROLE_NO_AVAILABLE_MODELS':'ORCHESTRATION_AUTO_ROLE_EFFORT_UNSUPPORTED';
 return {...pick(null,null,reason),blocked:true};
}

export async function openOrchestrationRole(host,role,policy,{main,onSelection=()=>{}}={}) {
 let rejected;
 for(let attempt=1;attempt<=2;attempt++){
  const info=await host.discover();
  const row={attempt,role,policy:policy.mode,observedAt:new Date().toISOString(),source:info.catalogSource??'HOST_METADATA',status:info.catalogStatus};
  let picked;
  try{picked=chooseRoleModel(info,role,policy,{main,rejected});}
  catch(error){
   row.start='NOT_STARTED';
   onSelection(row);
   throw error;
  }
  row.selection=picked;
  if(picked.blocked)row.start='NOT_STARTED';
  onSelection(row);
  if(picked.blocked)throw Error(picked.reason);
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
