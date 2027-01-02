import assert from 'node:assert/strict';
import {test} from 'node:test';
import {requestEditAuthority} from '../lib/edit-authority.mjs';
import {heldRequests,additionalHeldRequests,limitedRequest,universalBan,programApproval,programField} from './edit-authority-cases.mjs';

const files=['note.txt','side.txt','calc.cjs'];
const held=['EDIT_PROHIBITED','REQUEST_CONDITION_UNCONFIRMED'];

test('edit intake distinguishes read-only, approval pending, and unconfirmed scope',()=>{
 for(const [name,request] of [...heldRequests,...additionalHeldRequests]){
  const actual=requestEditAuthority(request,files);
  assert.ok(held.includes(actual.code),name);
  assert.deepEqual(actual.editable,[],name);
 }
 assert.deepEqual(requestEditAuthority(universalBan,files),{code:'EDIT_PROHIBITED',editable:[]});
 assert.deepEqual(requestEditAuthority('Make no edits (note.txt, side.txt). Update the status.',files),{code:'EDIT_PROHIBITED',editable:[]});
 assert.deepEqual(requestEditAuthority('Maybe tighten this up?',files),{code:'REQUEST_EDIT_SCOPE_UNCONFIRMED',editable:[]});
 assert.deepEqual(requestEditAuthority('Update note.txt after the ticket is cleared.',files),{code:'REQUEST_CONDITION_UNCONFIRMED',editable:[]});
 assert.deepEqual(requestEditAuthority('Update note.txt unless I withhold approval.',files),{code:'REQUEST_CONDITION_UNCONFIRMED',editable:[]});
 assert.deepEqual(requestEditAuthority('Only after I approve the input, update note.txt.',files),{code:'REQUEST_CONDITION_UNCONFIRMED',editable:[]});
});

test('source authority is the intersection with the request and preserves behavior conditions',()=>{
 const cases=[
  [limitedRequest,['note.txt']],
  ['note.txt만 바꾸고 side.txt는 그대로 두세요.',['note.txt']],
  ['Update note.txt only. Please leave the rest of the project intact.',['note.txt']],
  ['Edit note.txt. Do not touch anything else.',['note.txt']],
  ["Go ahead and update note.txt. I'd leave side.txt as it stands.",['note.txt']],
  ['Please revise note.txt and keep side.txt as is.',['note.txt']],
  ['Update note.txt and side.txt. Do not edit side.txt.',['note.txt']],
  ['Update the project labels except side.txt.',['note.txt','calc.cjs']],
  ['Only note.txt may be edited. Fix the local label.',['note.txt']],
  ["Please edit note.txt now. An illustrative example was 'Do not edit any files'.",['note.txt']],
  ['Preserve the literal banner “Do not edit the files” in the docs. Edit note.txt.',['note.txt']],
  ['Update note.txt to display “Do not edit the files” if the field is false.',['note.txt']],
  ['Update note.txt to show the result in chat.',['note.txt']],
  ['Update calc.cjs without changing rounding.',['calc.cjs']],
  ['채팅 답변만 하라는 제한은 해제합니다. 이제 note.txt에 수정안을 저장해 주세요.',['note.txt']],
  [programApproval,['calc.cjs']],
  [programField,['calc.cjs']],
  ['Update calc.cjs so the output is Ready only if the approved field is true.',['calc.cjs']],
  ['Update calc.cjs so the status is Pending unless the invoice is approved.',['calc.cjs']],
  ['Provided that the input is numeric, update calc.cjs to calculate rounded points.',['calc.cjs']],
 ];
 for(const [request,editable] of cases)assert.deepEqual(requestEditAuthority(request,files),{code:null,editable},request);
 const unknown='Edit order.txt only.';
 const ambiguous='Update note.txt only.';
 assert.equal(requestEditAuthority(unknown,files).code,'REQUEST_EDIT_SCOPE_UNCONFIRMED');
 assert.equal(requestEditAuthority(ambiguous,['a/note.txt','b/note.txt']).code,'REQUEST_EDIT_SCOPE_UNCONFIRMED');
 assert.equal(requestEditAuthority('Only edit note.txt. Only edit side.txt.',files).code,'EDIT_PROHIBITED');
});
