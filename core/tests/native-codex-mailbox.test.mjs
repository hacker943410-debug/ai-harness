import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {configureNativeCodex,nativeCodexEnabled,nativeRequestFile,readNativeRequest} from '../lib/native-codex-mailbox.mjs';
import {chatReadOnly} from '../lib/managed-development.mjs';
import {projectBridge} from '../portable/lib/project-bridge.mjs';

function fixture(t){
 const project=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'jh-native-codex-')));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const expectedProjectBridge=projectBridge('.agents/j-harness','8.5.0-review.3',true,{compactWorkflow:true});
 const agents=path.join(project,'AGENTS.md');
 const original=Buffer.from('\uFEFF# User-owned instructions\r\nKeep the approval boundary.\r\n\r\n'+expectedProjectBridge.replaceAll('\n','\r\n')+'\r\n');
 fs.writeFileSync(agents,original);
 const context={project,projectBinding:'BOUND_VERIFIED',expectedProjectBridge};
 const mailbox=path.join(project,nativeRequestFile);
 return {project,context,agents,original,mailbox};
}
test('stock chat opt-in preserves prior instructions and opt-out keeps a newly appended user rule',t=>{
 const {context,agents,original,project}=fixture(t);
 assert.equal(configureNativeCodex(context,'status').enabled,false);
 assert.equal(configureNativeCodex(context,'enable').enabled,true);
 assert.ok(fs.readFileSync(agents).subarray(0,original.length).equals(original));
 const enabled=fs.readFileSync(agents);
 assert.equal(configureNativeCodex(context,'enable').enabled,true);
 assert.ok(fs.readFileSync(agents).equals(enabled));
 const later=Buffer.from('\r\nA separate user-owned requirement.\r\n');
 fs.appendFileSync(agents,later);
 assert.equal(configureNativeCodex(context,'disable').enabled,false);
 assert.ok(fs.readFileSync(agents).equals(Buffer.concat([original,later])));
 assert.equal(nativeCodexEnabled(project),false);
});
test('activation respects a user-owned AGENTS override',t=>{
 const {context,agents,original,project}=fixture(t);
 fs.writeFileSync(path.join(project,'AGENTS.override.md'),'# A separate owner instruction\n');
 assert.throws(()=>configureNativeCodex(context,'enable'),/NATIVE_CODEX_PROJECT_INSTRUCTIONS_REQUIRE_REVIEW/);
 assert.ok(fs.readFileSync(agents).equals(original));
 assert.equal(nativeCodexEnabled(project),false);
});
test('only bounded fresh JSON is consumed, and the same thread cannot replay the same request',t=>{
 const {context,project,mailbox}=fixture(t);
 assert.throws(()=>readNativeRequest(project,{threadId:'abc'}),/NATIVE_CODEX_ENABLE_REQUIRED/);
 configureNativeCodex(context,'enable');
 const raw='Replace one literal $(untouched) without treating it as shell code.';
 const put=(request=raw)=>fs.writeFileSync(mailbox,JSON.stringify({request}));
 put();
 assert.throws(()=>readNativeRequest(project,{threadId:'../unsafe'}),/NATIVE_CODEX_THREAD_UNAVAILABLE/);
 assert.throws(()=>readNativeRequest(project,{threadId:'thread-a',now:Date.now()+600000}),/INVALID_OR_EXPIRED/);
 assert.ok(fs.existsSync(mailbox));
 const accepted=readNativeRequest(project,{threadId:'thread-a'});
 assert.equal(accepted.request,raw);
 assert.equal(fs.existsSync(mailbox),false);
 put();
 assert.throws(()=>readNativeRequest(project,{threadId:'thread-a'}),/ALREADY_CONSUMED/);
 put();
 assert.equal(readNativeRequest(project,{threadId:'thread-b'}).request,raw);
 assert.ok(chatReadOnly('파일을 수정하지 말고 원인을 설명만 해 줘.'));
});
