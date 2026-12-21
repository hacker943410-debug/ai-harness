const byteLength=Buffer.byteLength;

function sharedLineEnding(a,b){
 let i=a.length,j=b.length;
 while(i&&j&&a[i-1]===b[j-1]){i--;j--;}
 while(i<a.length&&((i&&a[i-1]!=='\n')||(j&&b[j-1]!=='\n'))){i++;j++;}
 return a.slice(i);
}

// Share identical complete lines within one packet. Every file can be
// reconstructed in that turn without another session's context or tool access.
export function proposalPrompt(instructions,packet){
 const original=instructions+'\n'+JSON.stringify(packet);
 const entries=Object.entries(packet.files??{});
 const available=new Map(entries);
 const files=Object.fromEntries(entries),sharedEndings=[];
 while(available.size>1){
  const sources=[...available];
  let common='';
  for(let i=0;i<sources.length;i++)for(let j=i+1;j<sources.length;j++){
   const ending=sharedLineEnding(sources[i][1],sources[j][1]);
   if(ending.length>common.length)common=ending;
  }
  if(!common)break;
  const paths=sources.filter(([,text])=>text.endsWith(common)&&
   (text.length===common.length||text[text.length-common.length-1]==='\n')).map(([file])=>file);
  for(const file of paths){files[file]=available.get(file).slice(0,-common.length);available.delete(file);}
  sharedEndings.push({paths,text:common});
 }
 if(!sharedEndings.length)return original;
 const packed=instructions+' For each path in sharedEndings, append its text verbatim to the entry in files. The joined text is the complete source.\n'+
  JSON.stringify({...packet,files,sharedEndings});
 return byteLength(packed)<byteLength(original)?packed:original;
}
