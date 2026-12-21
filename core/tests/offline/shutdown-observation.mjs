import fs from 'node:fs';

export const shutdownTrials=Number(process.env.JH_OFFLINE_SHUTDOWN_TRIALS??1);

export function processState(pid){
 if(!Number.isSafeInteger(pid)||pid<=1)return 'UNOBSERVED';
 if(process.platform==='linux'){
  try{
   const stat=fs.readFileSync('/proc/'+pid+'/stat','utf8');
   if(stat[stat.lastIndexOf(')')+2]==='Z')return 'ZOMBIE';
  }catch(error){if(error.code==='ENOENT')return 'GONE';}
 }
 try{process.kill(pid,0);return 'LIVE';}
 catch(error){return error.code==='ESRCH'?'GONE':'UNOBSERVED';}
}
