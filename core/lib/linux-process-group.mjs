import fs from 'node:fs';

const procMagic=0x9fa0;

function processMount(read,mountId){
 const entries=read('/proc/self/mountinfo').split('\n').map(line=>line.split(' - '));
 const mounts=entries.filter(([entry])=>entry.split(' ')[0]===mountId&&entry.split(' ')[4]==='/proc');
 if(mounts.length!==1)return;
 const [entry,superblock]=mounts[0];
 const [type,,options]=superblock?.split(' ')??[];
 if(entry.split(' ')[3]!=='/'||type!=='proc'||!options||
    options.split(',').some(option=>option.startsWith('hidepid=')&&!['hidepid=0','hidepid=off'].includes(option))||
    entries.some(([other])=>/^\/proc\/(?:[0-9]+|stat|self)(?:\/|$)/.test(other.split(' ')[4])))return;
 return entry+' - '+superblock;
}

export function visibleLinuxProc(filesystem=fs){
 const read=file=>filesystem.readFileSync(file,'utf8');
 try{
  if(filesystem.statfsSync('/proc').type!==procMagic||filesystem.readlinkSync('/proc/self')!==String(process.pid))return;
  // unshare --mount-proc can stack the current mount over a host procfs
  // entry with the same path. Identify the mount that is actually open.
  const directory=filesystem.openSync('/proc','r');
  try{
   const mountId=/^mnt_id:\s*(\d+)$/m.exec(read(`/proc/self/fdinfo/${directory}`))?.[1];
   if(mountId)return processMount(read,mountId);
  }finally{filesystem.closeSync(directory);}
 }catch{return undefined;}
}

// Treat procfs as evidence only when it covers our PID namespace. A read of
// a dead leader also needs the thread count: a zombie main thread alone does
// not imply that the other threads have stopped.
export function linuxProcessGroupState(pid,filesystem=fs){
 const read=file=>filesystem.readFileSync(file,'utf8');
 const forks=()=>/^processes (\d+)$/m.exec(read('/proc/stat'))?.[1];
 try{
  const mount=visibleLinuxProc(filesystem);
  if(!mount)return 'UNKNOWN';
  const before=forks();
  if(before===undefined)return 'UNKNOWN';
  let foundZombie=false;
  for(const entry of filesystem.readdirSync('/proc')){
   if(!/^[1-9]\d*$/.test(entry))continue;
   let stat;
   try{stat=read(`/proc/${entry}/stat`);}catch(error){
    // An exiting process can disappear mid-scan. New or recycled PIDs are
    // handled by the fork counter before accepting the result.
    if(error.code==='ENOENT'||error.code==='ESRCH')continue;
    return 'UNKNOWN';
   }
   const end=stat.lastIndexOf(')');
   if(!stat.startsWith(`${entry} (`)||end<entry.length+2)return 'UNKNOWN';
   const [state,,group,session,...rest]=stat.slice(end+2).trim().split(' ');
   if(!/^[A-Za-z]$/.test(state)||!/^\d+$/.test(group)||!/^\d+$/.test(session))return 'UNKNOWN';
   if(Number(group)!==pid&&Number(session)!==pid)continue;
   if(Number(session)!==pid)return 'UNKNOWN';
   const threads=rest[13]; // /proc/<pid>/stat field 20, num_threads.
   if(!/^[1-9]\d*$/.test(threads))return 'UNKNOWN';
   if(state!=='Z'||threads!=='1')return 'LIVE';
   foundZombie||=Number(group)===pid;
  }
  // A process could fork after readdir but before its stat reads as a zombie.
  // Retry when the view changed. An empty scan never proves disappearance.
  return foundZombie&&visibleLinuxProc(filesystem)===mount&&forks()===before?'ZOMBIES_ONLY':'UNKNOWN';
 }catch{return 'UNKNOWN';}
}
