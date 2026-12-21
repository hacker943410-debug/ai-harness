import fs from 'node:fs';
import path from 'node:path';
import {fileHash,noLinks,readJson} from './io.mjs';

const hostId=/^[a-z][a-z0-9-]{0,39}$/;
const digest=/^[a-f0-9]{64}$/;
export const hostFile='.ai/harness-worker-hosts.json';
export const validHostId=id=>typeof id==='string'&&hostId.test(id)&&id!=='codex';

export function approvedWorkerHost(project,id,pin){
 const file=path.join(project,hostFile);
 noLinks(file);
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!validHostId(id)||!digest.test(pin??'')||!stat?.isFile()||stat.nlink!==1||stat.size>16384||fileHash(file)!==pin)
  throw Error('ORCHESTRATION_HOST_APPROVAL_CHANGED');
 const catalog=readJson(file);
 if(catalog?.schema!==1||!Array.isArray(catalog.hosts)||catalog.hosts.length>12||
    new Set(catalog.hosts.map(row=>row?.id)).size!==catalog.hosts.length)throw Error('ORCHESTRATION_HOST_MANIFEST_INVALID');
 const host=catalog.hosts.find(row=>row?.id===id);
 if(!host||Object.keys(host).some(key=>!['id','protocol','launcher','sha256','provider','account','dialect'].includes(key))||
    !['worker-rpc','claude-stream','acp'].includes(host.protocol)||!path.isAbsolute(host.launcher??'')||
    !digest.test(host.sha256??'')||!['offline','existing_subscription'].includes(host.account)||
    !['offline','claude','agy','gemini'].includes(host.provider)||
    (host.account==='offline')!==(host.provider==='offline')||
    host.protocol==='claude-stream'&&!['claude','offline'].includes(host.provider)||
    host.protocol==='acp'&&!['agy','gemini','offline'].includes(host.provider)||
    host.dialect!==undefined&&(host.protocol!=='acp'||!['agy','gemini'].includes(host.dialect)||
     host.provider!=='offline'&&host.dialect!==host.provider))
  throw Error('ORCHESTRATION_HOST_MANIFEST_INVALID');
 const launcher=path.resolve(host.launcher);
 noLinks(launcher);
 const relative=path.relative(project,launcher);
 const info=fs.lstatSync(launcher,{throwIfNoEntry:false});
 if(!info?.isFile()||info.nlink!==1||(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative))||
    (process.platform==='win32'&&!/\.(?:exe|mjs)$/i.test(launcher))||fileHash(launcher)!==host.sha256)
  throw Error('ORCHESTRATION_HOST_LAUNCHER_UNTRUSTED');
 return {...host,launcher};
}
