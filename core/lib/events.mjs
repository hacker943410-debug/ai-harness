import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {withWorkflowLock} from './workflow-lock.mjs';
import {portableContext,projectSlot,legacyProjectSlot,atomic,json,readJson,noLinks} from './io.mjs';
function makeEvent(runId, kind, data) {
 return {...data, runId, eventId: randomUUID(), utc: new Date().toISOString(), kind};
}

function readLedger(slot, pending = []) {
 const file = path.join(slot, 'events.jsonl');
 noLinks(file);
 const bytes = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
 const end = bytes.lastIndexOf(10) + 1;
 const complete = bytes.subarray(0, end);
 const rows = complete.toString('utf8').split('\n').filter(line => line.trim()).map(line => JSON.parse(line.trim()));
 if (end === bytes.length) return {file, bytes, rows};
 const tail = bytes.subarray(end);
 const next = unlogged(rows, pending)[0];
 // A matching prefix can only be repaired from the saved pending event.
 if (next) {
  const expected = Buffer.from(JSON.stringify(next) + '\n');
  if (tail.length < expected.length && expected.subarray(0, tail.length).equals(tail))
   return {file, bytes: complete, rows};
 }
 const finalLine = tail.toString('utf8').trim();
 if (finalLine) rows.push(JSON.parse(finalLine));
 return {file, bytes, rows};
}

function appendRows(ledger, rows) {
 if (!rows.length) return;
 const newline = ledger.bytes.length && ledger.bytes.at(-1) !== 10 ? '\n' : '';
 const appended = Buffer.from(newline + rows.map(row => JSON.stringify(row) + '\n').join(''));
 atomic(ledger.file, Buffer.concat([ledger.bytes, appended]));
}

function unlogged(rows, pending) {
 const logged = new Set(rows.map(row => row.eventId));
 return pending.filter(row => !logged.has(row.eventId));
}

// A state write carries its events until the next write. If the process
// exits after saving state, readers can still show the committed events.
export function commitWorkflow(h, project, state, changes) {
 const slot = projectSlot(h, project);
 const previous = projectState(h, project)?.pendingEvents ?? [];
 const ledger = readLedger(slot, previous);
 state.pendingEvents = changes.map(([kind, data]) => makeEvent(state.runId, kind, data));
 // Keep already committed previous events in both durable stores until the
 // new snapshot (which carries its own events) has replaced the old one.
 const missing = unlogged(ledger.rows, previous);
 appendRows(ledger, missing);
 saveProject(h, project, state);
 appendRows(missing.length ? readLedger(slot) : ledger, state.pendingEvents);
 return state;
}

export function event(h, project, kind, data = {}) {
 return withWorkflowLock(h, project, () => {
  const state = projectState(h, project);
  const pending = state?.pendingEvents ?? [];
  const row = makeEvent(data.runId ?? state?.runId ?? null, kind, data);
  const ledger = readLedger(projectSlot(h, project), pending);
  appendRows(ledger, [...unlogged(ledger.rows, pending), row]);
  return row;
 });
}

export function events(h, project) {
 const pending = projectState(h, project)?.pendingEvents ?? [];
 const rows = [...(!portableContext() ? readLedger(legacyProjectSlot(h, project)).rows : []),
  ...readLedger(projectSlot(h, project), pending).rows];
 return [...rows, ...unlogged(rows, pending)];
}
export function runEvents(h,project,runId,history=events(h,project)){
 const start=history.findLastIndex(row=>row.kind==='workflow_begin'&&row.runId===runId);
 // Older events can lack runId. The enclosing workflow_begin identifies their run.
 return start<0?[]:history.slice(start).filter(row=>!row.runId||row.runId===runId);
}
export function projectState(h,project){const state=readJson(path.join(projectSlot(h,project),'workflow.json'))??(!portableContext()?readJson(path.join(legacyProjectSlot(h,project),'workflow.json')):null);return state&&portableContext()?{...state,project:fs.realpathSync(project)}:state;}
export function saveProject(h,project,value){atomic(path.join(projectSlot(h,project),'workflow.json'),json(value));}
