import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {currentTodoList,todoLog} from '../lib/todo-history.mjs';

function history(size=8){
 const runId=randomUUID(),now=Date.UTC(2026,11,14),rows=[];
 for(let n=1;n<=size;n++){
  const utc=new Date(now-(size-n)*60000).toISOString();
  const item={id:'T'+n,title:'작업 '+n,status:'DONE',updatedUtc:utc,after:[],acceptance:'기준 '+n,
   scope:['docs/'+n+'.md'],evidence:{kind:'FILE',path:'docs/'+n+'.md',sha256:'a'.repeat(64)}};
  rows.push({kind:'todo_updated',action:'done',item,runId,utc,eventId:randomUUID()});
 }
 const report={items:structuredClone(rows.map(r=>r.item)),stale:[],counts:{DONE:size}};
 const state={runId,requiredChecks:[]};
 return {report,rows,state,now,view:()=>currentTodoList(report,state,()=>rows,now)};
}

test('T55: hide only recorded completions by count or age, without changing state',()=>{
 const {report,view,rows}=history(200);
 const before=JSON.stringify({report,rows});
 const small=view();
 assert.deepEqual(small.items.map(i=>i.id),['T196','T197','T198','T199','T200']);
 assert.equal(small.history.omitted,195);
 assert.equal(small.counts.DONE,200);
 assert.ok(JSON.stringify(small).length<JSON.stringify(report).length/20);
 assert.equal(JSON.stringify({report,rows}),before);
 const tiny=history(1);
 const noRead=()=>assert.fail('unnecessary history read');
 assert.equal(currentTodoList(tiny.report,tiny.state,noRead,tiny.now+30*86400000),tiny.report);
 tiny.report.acceptance={id:'T1',criterion:'A long past plan'};
 const archived=currentTodoList(tiny.report,tiny.state,()=>tiny.rows,tiny.now+30*86400000+1);
 assert.equal(archived.items.length,0);
 assert.equal(archived.acceptance,null);
 assert.equal(tiny.view(),tiny.report);
});

test('T55: stale, unfinished, referenced and unrecoverable records stay visible',()=>{
 const {report,rows,state,view}=history(16);
 report.items.push(...['TODO','BLOCKED','IN_PROGRESS','DEFERRED'].map((status,i)=>({id:'T'+(17+i),status,after:['T1']})));
 state.requiredChecks.push({todoId:'T2',status:'FAIL'},{todoId:'T3',status:'INCOMPLETE'});
 report.stale.push({id:'T4'});
 rows[4].runId=randomUUID();
 rows[5].item.title='conflict';
 rows[6].item.updatedUtc=report.items[6].updatedUtc='invalid';
 rows[7].eventId=undefined;
 rows[8].action='reopen';
 rows.splice(9,1);
 const visible=view();
 assert.equal(visible.history.omitted,1);
 assert.deepEqual(visible.items,report.items.filter(i=>i.id!=='T11'));
});

test('T55: journal paging survives appends, reopening and work across runs without leaking other events',()=>{
 const {rows}=history();
 const past=structuredClone(rows[1]);
 past.runId=randomUUID();past.eventId=randomUUID();
 rows.unshift(past);
 rows.push({kind:'verification',stderr:'private output',item:rows[0].item,action:'done'});
 const top=todoLog(rows,{limit:'2'});
 const reopen={...rows.at(-2),eventId:randomUUID(),action:'reopen',reason:'changed',
  item:{...rows.at(-2).item,status:'TODO',evidence:null}};
 rows.push(reopen);
 assert.equal(todoLog(rows).entries[0].latestStatus,'TODO');
 const page=todoLog(rows,{limit:'20',before:top.nextBefore});
 assert.equal(page.entries.length,7);
 assert.ok(!JSON.stringify(page).includes('private output'));
 assert.equal(page.nextBefore,undefined);
 assert.equal(new Set([...top.entries,...page.entries].map(row=>row.eventId)).size,9);
 assert.deepEqual(todoLog(rows,{id:'T8'}).entries.map(r=>r.action),['reopen','done']);
 assert.equal(todoLog(rows,{id:'T8'}).entries[0].reason,'changed');
 assert.equal(todoLog(rows,{id:'T8'}).entries[1].evidence.path,'docs/8.md');
 assert.throws(()=>todoLog(rows,{id:'T8',before:top.nextBefore}),/CURSOR_NOT_FOUND/);
 for(const opt of [{limit:'0'},{limit:'21'},{limit:'2x'},{id:'t0'},{before:'..'}])
  assert.throws(()=>todoLog(rows,opt),/USAGE/);
});
