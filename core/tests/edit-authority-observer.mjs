import fs from 'node:fs';
import path from 'node:path';

export function observeSourceWrites(project,files,record){
 const {openSync,renameSync}=fs;
 const relative=file=>path.relative(project,file).split(path.sep).join('/');
 fs.openSync=function(file,flag,...args){
  const result=openSync.call(this,file,flag,...args);
  if(flag==='wx'&&typeof file==='string'){
   const source=files.find(name=>relative(file).startsWith(name+'.tmp-'));
   if(source)record({kind:'temporary',file:source});
  }
  return result;
 };
 fs.renameSync=function(from,to){
  const result=renameSync.call(this,from,to);
  if(typeof to==='string'&&files.includes(relative(to)))record({kind:'replacement',file:relative(to)});
  return result;
 };
 return ()=>Object.assign(fs,{openSync,renameSync});
}

if(process.env.JH_TEST_AUTHORITY_OBSERVER){
 const {project,files,log}=JSON.parse(process.env.JH_TEST_AUTHORITY_OBSERVER);
 observeSourceWrites(project,files,row=>fs.appendFileSync(log,JSON.stringify(row)+'\n'));
}
