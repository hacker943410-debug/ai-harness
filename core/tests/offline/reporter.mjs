import path from 'node:path';

function safeFailure(error){
 const cause=error?.cause??error;
 const code=cause?.code;
 const frame=/(?:[/\\])([a-z0-9.-]+\.test\.mjs:\d+:\d+)/i.exec(cause?.stack??'')?.[1];
 return {code:typeof code==='string'&&/^[A-Z_]{3,60}$/.test(code)?code:null,frame:frame??null};
}

export default async function* report(source){
 for await(const {type,data} of source){
  if(type==='test:pass'&&data.skip){
   const reason=typeof data.skip==='string'&&/^[\p{L}\d .:_-]{1,160}$/u.test(data.skip)?data.skip:'REASON_NOT_RECORDED';
   yield JSON.stringify({kind:'excluded',file:data.file&&path.basename(data.file),name:data.name,nesting:data.nesting,reason})+'\n';
  }
  if((type==='test:pass'||type==='test:fail')&&data.nesting===0){
   yield JSON.stringify({kind:'case',file:data.file&&path.basename(data.file),name:data.name,
    status:type==='test:fail'?'fail':data.skip?'skip':data.todo?'todo':'pass',
    ...(type==='test:fail'?{failure:safeFailure(data.details?.error)}:{})})+'\n';
  }
  if(type==='test:fail'&&data.nesting>0)yield JSON.stringify({kind:'subtestFailure',
   file:data.file&&path.basename(data.file),name:data.name,failure:safeFailure(data.details?.error)})+'\n';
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
   if(typeof row.shutdown==='string')yield JSON.stringify({kind:'shutdown',...row})+'\n';
   if(typeof row.reworkCase==='string')yield JSON.stringify({kind:'reworkEvidence',...row})+'\n';
   if(row.kind==='OFFLINE_MOCK_RESPONSES')yield JSON.stringify({...row,kind:'inputComparison'})+'\n';
  }
 }
}
