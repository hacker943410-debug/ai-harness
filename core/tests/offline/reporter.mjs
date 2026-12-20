import path from 'node:path';

export default async function* report(source){
 for await(const {type,data} of source){
  if((type==='test:pass'||type==='test:fail')&&data.nesting===0){
   yield JSON.stringify({kind:'case',file:data.file&&path.basename(data.file),name:data.name,
    status:type==='test:fail'?'fail':data.skip?'skip':data.todo?'todo':'pass'})+'\n';
  }
  if(type==='test:summary'&&!data.file){
   const {tests,passed,failed,cancelled,skipped,todo}=data.counts;
   yield JSON.stringify({kind:'summary',success:data.success,tests,passed,failed,cancelled,skipped,todo})+'\n';
  }
  if(type==='test:diagnostic'&&data.message.startsWith('{')){
   let row;
   try{row=JSON.parse(data.message);}catch{continue;}
   if(Number.isSafeInteger(row.groups)&&('invalidPairs' in row||row.valid===true)||Number.isSafeInteger(row.negativeCases))
    yield JSON.stringify({kind:'isolation',...row})+'\n';
   if(typeof row.exactReplacement==='string')yield JSON.stringify({kind:'replacement',...row})+'\n';
   if(row.mockEntry===true)yield JSON.stringify({kind:'mock-entry',...row})+'\n';
  }
 }
}
