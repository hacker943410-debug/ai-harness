import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {linuxProcessGroupState} from '../lib/linux-process-group.mjs';
import {linuxProcessGroupStopped,ownedProcessOptions,stopOwnedProcessTree,terminationUnconfirmed} from '../lib/owned-process-tree.mjs';
import {recoverManagedDevelopmentLock,withManagedDevelopmentLock} from '../lib/workflow-lock.mjs';
import {runVerification} from '../lib/verification-process.mjs';
import {workerProcess} from '../lib/orchestration-host-process.mjs';

function procSnapshot({members=[],error,hide='off',forkCounts=['4','4'],namespace=process.pid,wrongMount=false,activeMount=1}={}){
 const records=new Map(members.map(([pid,state,group,session,threads=1])=>[String(pid),
  `${pid} (a ) tricky name) ${state} 1 ${group} ${session} ${Array(13).fill('0').join(' ')} ${threads} 0 1`]));
 let count=0;
 return {
  statfsSync:()=>({type:0x9fa0}),readlinkSync:()=>String(namespace),readdirSync:()=>['self',...records.keys()],
  openSync:()=>4,closeSync(){},
  readFileSync(file){
   if(file==='/proc/stat')return `ctxt 3\nprocesses ${forkCounts[Math.min(count++,forkCounts.length-1)]}\n`;
   if(file==='/proc/self/fdinfo/4')return `mnt_id:\t${activeMount}\n`;
   if(file==='/proc/self/mountinfo')return '2 0 0:7 / /proc rw - proc proc rw,hidepid=invisible\n'+
    `1 2 0:8 ${wrongMount?'/masked':'/'} /proc rw - proc proc rw,hidepid=${hide}\n`;
   if(error)throw Object.assign(Error(error),{code:error});
   return records.get(file.split('/')[2]);
  },
 };
}

test('Linux procfs proof requires a visible zombie-only owned group and a stable view',()=>{
 const group=10, zombie=[11,'Z',group,group], unrelated=[30,'S',30,30];
 assert.equal(linuxProcessGroupState(group,procSnapshot({members:[zombie,unrelated]})),'ZOMBIES_ONLY');
 for(const live of [[12,'S',group,group],[12,'T',group,group],[12,'Z',group,group,2],[12,'R',12,group]]){
  assert.equal(linuxProcessGroupState(group,procSnapshot({members:[zombie,live]})),'LIVE');
 }
 for(const options of [{members:[]},{error:'EACCES'},{error:'EPERM'},{hide:'invisible'},{wrongMount:true},
  {namespace:process.pid+1},{forkCounts:['4','5']},{members:[[11,'Z',group,40]]},{activeMount:2}]){
  assert.equal(linuxProcessGroupState(group,procSnapshot({members:[zombie],...options})),'UNKNOWN');
 }
 assert.equal(linuxProcessGroupState(group,procSnapshot({members:[zombie],error:'ENOENT'})),'UNKNOWN');
});

async function until(predicate){
 const deadline=Date.now()+4000;
 while(Date.now()<deadline){
  if(predicate())return;
  await delay(20);
 }
 assert.fail('Timed out waiting for the isolated process fixture');
}

// The portable Linux job also runs this file normally. This block additionally
// requires an actual non-reaping PID 1 provided by orchestration-linux-init.mjs.
if(process.env.JH_TEST_NON_REAPING_INIT==='1'){
 test('isolated Linux distinguishes a live descendant, zombies, and a disappeared group',async t=>{
  const project=fs.mkdtempSync(path.join(os.tmpdir(),'jh-linux-group-'));
  const mark=path.join(project,'zombie');
  const markWhenOrphaned="const fs=require('node:fs'); const timer=setInterval(()=>{if(process.ppid!==1)return; "+
   "clearInterval(timer); fs.writeFileSync(process.argv[1],String(process.pid));},10);";
  const orphan="const {spawn}=require('node:child_process'); spawn(process.execPath,['-e',...process.argv.slice(1)],{stdio:'ignore'}).unref();";
  const leader="const {spawn}=require('node:child_process'); process.on('SIGTERM',()=>{}); "+
   "spawn(process.execPath,['-e',...process.argv.slice(1)],{stdio:'ignore'}); setInterval(()=>{},200);";
  const live=spawn(process.execPath,['-e',leader,orphan,markWhenOrphaned,mark],{...ownedProcessOptions,stdio:'ignore'});
  const other=spawn(process.execPath,['-e','setInterval(()=>{},200)'],{...ownedProcessOptions,stdio:'ignore'});
  const liveExit=once(live,'close'),otherExit=once(other,'close');
  t.after(async()=>{
   await Promise.allSettled([stopOwnedProcessTree(live),stopOwnedProcessTree(other)]);
   await Promise.allSettled([liveExit,otherExit]);
   fs.rmSync(project,{recursive:true,force:true});
  });
  const zombieStat=()=>{
   if(!fs.existsSync(mark))return [];
   const pid=Number(fs.readFileSync(mark,'utf8'));
   if(!pid)return [];
   const content=fs.readFileSync(`/proc/${pid}/stat`,'utf8');
   return content.slice(content.lastIndexOf(')')+2).split(' ');
  };
  await until(()=>zombieStat()[0]==='Z');
  assert.deepEqual(zombieStat().slice(0,4),['Z','1',String(live.pid),String(live.pid)]);
  assert.equal(linuxProcessGroupStopped(live.pid),false);
  await stopOwnedProcessTree(live);
  await liveExit;
  assert.equal(zombieStat()[0],'Z');
  assert.doesNotThrow(()=>process.kill(-live.pid,0));
  await until(()=>linuxProcessGroupStopped(live.pid));
  await assert.rejects(stopOwnedProcessTree({pid:other.pid,exitCode:0,signalCode:null}),{message:terminationUnconfirmed});
  assert.doesNotThrow(()=>process.kill(other.pid,0));
  assert.equal(other.exitCode,null);
  await stopOwnedProcessTree(other);
  await otherExit;
  assert.throws(()=>process.kill(-other.pid,0),{code:'ESRCH'});
  assert.equal(linuxProcessGroupStopped(other.pid),true);
  t.diagnostic('Mixed group stayed pending, zombie-only group was confirmed, and the unrelated group remained live until explicitly stopped.');
 });

 test('isolated Linux recovery keeps the managed lock until the recorded group stops',async t=>{
  const project=fs.mkdtempSync(path.join(os.tmpdir(),'jh-linux-lock-'));
  const live=spawn(process.execPath,['-e','setInterval(()=>{},200)'],{...ownedProcessOptions,stdio:'ignore'});
  const liveExit=once(live,'close');
  t.after(async()=>{
   await stopOwnedProcessTree(live);
   await liveExit;
   fs.rmSync(project,{recursive:true,force:true});
  });
  const lockModule=new URL('../lib/workflow-lock.mjs',import.meta.url).href;
  const holder=`import {withManagedDevelopmentLock} from ${JSON.stringify(lockModule)};
   const [project,pid]=process.argv.slice(1);
   await withManagedDevelopmentLock(project,async retain=>{retain(Number(pid));});`;
  const owner=spawn(process.execPath,['--input-type=module','-e',holder,project,String(live.pid)],{stdio:'inherit'});
  assert.deepEqual(await once(owner,'close'),[0,null]);
  assert.throws(()=>withManagedDevelopmentLock(project,()=>assert.fail('A second operation must not start')),
   /MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED/);
  assert.throws(()=>recoverManagedDevelopmentLock(project),{message:terminationUnconfirmed});
  assert.doesNotThrow(()=>process.kill(live.pid,0));
  await stopOwnedProcessTree(live);
  await liveExit;
  assert.equal(recoverManagedDevelopmentLock(project).result,'WORKFLOW_LOCK_RECOVERED');
  assert.equal(withManagedDevelopmentLock(project,()=>42),42);
 });

 test('isolated Linux stores unconfirmed termination before an inherited pipe can close',async t=>{
  for(const kind of ['check','worker'])await t.test(kind,async t=>{
   const project=fs.mkdtempSync(path.join(os.tmpdir(),'jh-linux-pipe-'));
   const ready=path.join(project,'ready'),finish=path.join(project,'finish'),launcher=path.join(project,'launch.mjs');
   const writer=`import fs from 'node:fs'; const [ready,finish,parent]=process.argv.slice(1);
    fs.writeFileSync(ready+'.tmp',JSON.stringify({parent:Number(parent),pid:process.pid}));
    fs.renameSync(ready+'.tmp',ready);
    const timer=setInterval(()=>{if(fs.existsSync(finish))clearInterval(timer);},20);
    setTimeout(()=>clearInterval(timer),8000).unref();`;
   fs.writeFileSync(launcher,`import {spawn} from 'node:child_process';
    spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(writer)},...process.argv.slice(2),String(process.pid)],
     {stdio:'inherit'}).unref();`);
   const controller=new AbortController();
   const running=withManagedDevelopmentLock(project,onUnconfirmedTermination=>kind==='check'?
    runVerification(process.execPath,[launcher,ready,finish],{project,env:process.env,signal:controller.signal,onUnconfirmedTermination}):
    workerProcess({launcher},[ready,finish],{signal:controller.signal,onUnconfirmedTermination}).catch(error=>({error:{code:error.message}})));
   t.after(async()=>{
    controller.abort();
    fs.writeFileSync(finish,'');
    if(fs.existsSync(ready)){
     const {pid}=JSON.parse(fs.readFileSync(ready,'utf8'));
     await until(()=>{
      const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8');
      return stat.slice(stat.lastIndexOf(')')+2).startsWith('Z ');
     });
    }
    await running;
    fs.rmSync(project,{recursive:true,force:true});
   });
   await until(()=>fs.existsSync(ready));
   const {parent,pid}=JSON.parse(fs.readFileSync(ready,'utf8'));
   await until(()=>{
    try{process.kill(parent,0);return false;}
    catch(error){if(error.code==='ESRCH')return true;throw error;}
   });
   const readlink=fs.readlinkSync;
   t.mock.method(fs,'readlinkSync',function(file,...args){
    if(file==='/proc/self')throw Object.assign(Error('restricted procfs'),{code:'EACCES'});
    return readlink.call(this,file,...args);
   });
   const lock=path.join(project,'.jh-artifacts','j-harness-core','managed-development.lock');
   controller.abort();
   await until(()=>fs.readFileSync(lock,'utf8').includes(`linux-process-group ${parent}\n`));
   const result=await running;
   assert.equal(result.error?.code,terminationUnconfirmed);
   const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8');
   assert.notEqual(stat.slice(stat.lastIndexOf(')')+2)[0],'Z');
   assert.equal(fs.existsSync(finish),false);
   assert.throws(()=>withManagedDevelopmentLock(project,()=>assert.fail('A second operation must not start')),
    /MANAGED_DEVELOPMENT_BUSY_OR_RECOVERY_REQUIRED/);
   t.diagnostic('Stored the hold and returned an unconfirmed result while the descendant still held its pipe.');
  });
 });
}
