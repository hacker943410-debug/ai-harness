import {isDeepStrictEqual} from 'node:util';

// Project state remains the authority for dependencies, reopen and handoff.
// Never move or delete an item to shorten a response. Only omit a completion
// which the same project's committed event stream can actually reproduce.
const recentCount=5, days=30;
const todoId=/^T[1-9]\d*$/;
const cursor=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const update=row=>row.kind==='todo_updated'&&todoId.test(row.item?.id);
const completed=row=>row.action==='done'&&row.item.status==='DONE';

export function currentTodoList(report,state,readHistory,now=Date.now()){
 const done=report.items.filter(item=>item.status==='DONE');
 if(!done.length)return report;
 const cutoff=now-days*86400000;
 if(done.length<=recentCount&&!done.some(item=>Date.parse(item.updatedUtc)<cutoff))return report;
 const keep=new Set(report.stale.map(item=>item.id));
 for(const item of report.items){
  if(item.status!=='DONE')for(const id of item.after??[])keep.add(id);
 }
 for(const check of state.requiredChecks??[])if(check.status!=='PASS')keep.add(check.todoId);
 const latest=new Map();
 for(const row of readHistory()){
  if(update(row)&&row.runId===state.runId){
   latest.delete(row.item.id);
   latest.set(row.item.id,row);
  }
 }
 const logged=new Set();
 let seen=0;
 for(const row of [...latest.values()].reverse()){
  if(!completed(row))continue;
  const time=Date.parse(row.item.updatedUtc);
  if(++seen<=recentCount&&time>=cutoff)continue;
  if(!keep.has(row.item.id)&&Number.isFinite(time)&&time<=now&&
     cursor.test(row.eventId)&&row.item.evidence)logged.add(row.item.id);
 }
 const items=report.items.filter(item=>!logged.has(item.id)||!isDeepStrictEqual(item,latest.get(item.id).item));
 if(items.length===report.items.length)return report;
 const acceptance=items.some(item=>item.id===report.acceptance?.id)?report.acceptance:null;
 return {...report,items,acceptance,history:{omitted:report.items.length-items.length,recentCount,days,
  log:'todo log',all:'todo list --all'}};
}

// Use an event cursor, not the Todo number. The same ID can be completed
// again after reopening, and later appends must not shift the next page.
export function todoLog(rows,{id,before,limit='5'}={}){
 if(id!==undefined&&!todoId.test(id)||!/^([1-9]|1\d|20)$/.test(limit)||
    before!==undefined&&!cursor.test(before))throw Error('USAGE: todo log [T1] [--limit 1..20] [--before <eventId>]');
 const entries=[],latest=new Map();
 let waiting=before!==undefined,nextBefore;
 for(let i=rows.length-1;i>=0;i--){
  const row=rows[i];
  if(!update(row))continue;
  const item=row.item;
  if(!latest.has(item.id))latest.set(item.id,item.status);
  if(id?item.id!==id:!completed(row))continue;
  if(waiting){
   if(row.eventId===before)waiting=false;
   continue;
  }
  if(entries.length===Number(limit)){
   nextBefore=entries.at(-1).eventId;
   if(!cursor.test(nextBefore))throw Error('TODO_LOG_CURSOR_UNAVAILABLE');
   break;
  }
  const {eventId,utc,action,runId}=row;
  const {kind,id:verificationId,path,sha256}=item.evidence??{};
  entries.push({eventId,utc,action,id:item.id,title:item.title,status:item.status,
   ...(latest.get(item.id)!==item.status?{latestStatus:latest.get(item.id)}:{}),
   ...(id?{runId,acceptance:item.acceptance,scope:item.scope,after:item.after,reason:row.reason??item.reason}:{}),
   evidence:kind?{kind,verificationId,path,sha256}:undefined});
 }
 if(waiting)throw Error('TODO_LOG_CURSOR_NOT_FOUND');
 return {view:id?'TODO_CHANGES':'COMPLETIONS',entries,nextBefore};
}
