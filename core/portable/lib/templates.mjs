import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {contained,noLinks,sha256} from './portable-context.mjs';

const validId=/^[a-z0-9](?:[a-z0-9-]{0,62})$/;
const allowedAssets=new Set(['.docx','.pptx','.xlsx']);
const validDigest=/^[a-f0-9]{64}$/;
const cleanString=value=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=120&&!/[\u0000-\u001f\u007f]/.test(value);

function readDescriptor(folder, fileSpec, extensions){
 const file=fileSpec?.file;
 if(typeof file!=='string'||file.length>255||/[\\/:*?"<>|\u0000-\u001f]/.test(file)||
    !extensions.has(path.extname(file).toLowerCase())||!validDigest.test(fileSpec.sha256)){
  throw Error('INVALID_TEMPLATE_FILE_DESCRIPTOR');
 }
 return {path:contained(folder,file),sha256:fileSpec.sha256};
}

function profile(folder){
 const manifest=contained(folder,'profile.json');
 const stat=fs.lstatSync(manifest);
 if(!stat.isFile()||stat.size>32*1024)throw Error('INVALID_TEMPLATE_PROFILE_FILE');
 const data=JSON.parse(fs.readFileSync(manifest,'utf8').replace(/^\uFEFF/,''));
 if(data?.schema!==1||!cleanString(data.title)||!Array.isArray(data.aliases)||
    !data.aliases.every(cleanString)||!Array.isArray(data.assets)||!data.assets.length){
  throw Error('INVALID_TEMPLATE_PROFILE_SCHEMA');
 }
 return data;
}

function verifyDescriptor(file){
 if(!fs.lstatSync(file.path).isFile()||sha256(fs.readFileSync(file.path))!==file.sha256){
  throw Error('TEMPLATE_FILE_CONTENT_CHANGED: '+path.basename(file.path));
 }
 return file;
}

const bundledTemplates=fileURLToPath(new URL('../templates',import.meta.url));

export function runTemplates(project,args,home=os.homedir(),bundled=bundledTemplates){
 const roots=[
  {scope:'project',folder:path.join(project,'.ai','templates')},
  {scope:'user',folder:path.join(home,'.agents','j-harness','templates')},
  {scope:'bundle',folder:bundled},
 ];
 const [action,id]=args;
 if(action==='list'&&args.length===1){
  const profiles=new Map();
  for(const {scope,folder} of roots){
   noLinks(folder);
   if(!fs.existsSync(folder))continue;
   for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
    if(!validId.test(entry.name)||profiles.has(entry.name)||(!entry.isDirectory()&&!entry.isSymbolicLink()))continue;
    try{
     const data=profile(contained(folder,entry.name));
     profiles.set(entry.name,{id:entry.name,scope,title:data.title,aliases:data.aliases});
    }catch{
     profiles.set(entry.name,{id:entry.name,scope,status:'INVALID_TEMPLATE_PROFILE'});
    }
   }
  }
  return {profiles:[...profiles.values()].sort((a,b)=>a.id.localeCompare(b.id))};
 }
 if(action==='show'&&args.length===2&&validId.test(id)){
  for(const {scope,folder} of roots){
   const dir=contained(folder,id);
   if(!fs.lstatSync(dir,{throwIfNoEntry:false}))continue;
   const data=profile(dir);
   const assets=data.assets.map(entry=>verifyDescriptor(readDescriptor(dir,entry,allowedAssets)));
   const instructions=data.instructions===undefined?null:verifyDescriptor(readDescriptor(dir,data.instructions,new Set(['.md'])));
   return {id,scope,title:data.title,aliases:data.aliases,assets,instructions};
  }
  throw Error('TEMPLATE_PROFILE_NOT_FOUND: '+id);
 }
 throw Error('USAGE: templates list | templates show <profile-id>');
}