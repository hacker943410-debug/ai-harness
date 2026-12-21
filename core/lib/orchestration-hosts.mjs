// Built-in Codex and manifest-registered process hosts share discover/open/turn/close.
export async function createOrchestrationHost(project,settings,options){
 if(settings.provider==='codex'){
  const {createCodexDevelopmentHost}=await import('./codex-development-host.mjs');
  return createCodexDevelopmentHost(project,options);
 }
 if(settings.provider===settings.host?.id){
  const {createProcessDevelopmentHost}=await import('./orchestration-process-host.mjs');
  return createProcessDevelopmentHost(project,settings.host,options);
 }
 throw Error('ORCHESTRATION_APPROVED_EXECUTION_HOST_REQUIRED');
}
