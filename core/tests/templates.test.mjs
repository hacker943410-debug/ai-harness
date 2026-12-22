import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runTemplates} from '../portable/lib/templates.mjs';
import {projectBridge} from '../portable/lib/project-bridge.mjs';
import {sha256} from '../portable/lib/portable-context.mjs';

test('finds approved local files in different projects and prefers the project profile', t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-templates-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const home=path.join(root,'user'), project=path.join(root,'project'), other=path.join(root,'other project');
 const bundle=path.join(root,'bundle');
 const shared=path.join(home,'.agents/j-harness/templates','project-review');
 const local=path.join(project,'.ai/templates','project-review');
 function writeProfile(folder,title){
  fs.mkdirSync(folder,{recursive:true});
  const doc='fixture bytes', guide='Use a separate working copy.';
  fs.writeFileSync(path.join(folder,'review.docx'),doc);
  fs.writeFileSync(path.join(folder,'instructions.md'),guide);
  const data={schema:1,title,aliases:['review'],assets:[{file:'review.docx',sha256:sha256(doc)}],
              instructions:{file:'instructions.md',sha256:sha256(guide)}};
  fs.writeFileSync(path.join(folder,'profile.json'),JSON.stringify(data));
  return data;
 }
 const builtin=path.join(bundle,'project-review');
 writeProfile(builtin,'Bundled Review');
 assert.deepEqual(runTemplates(other,['list'],home,bundle).profiles,[{id:'project-review',scope:'bundle',title:'Bundled Review',aliases:['review']}]);
 assert.equal(runTemplates(other,['show','project-review'],home,bundle).assets[0].path,path.join(builtin,'review.docx'));
 writeProfile(shared,'Shared Review');
 const profile=writeProfile(local,'Project Review');
 const fetch=(where,args)=>runTemplates(where,args,home,bundle);
 assert.deepEqual(fetch(other,['list']).profiles,[{id:'project-review',scope:'user',title:'Shared Review',aliases:['review']}]);
 assert.equal(fetch(other,['show','project-review']).assets[0].path,path.join(shared,'review.docx'));
 assert.equal(fetch(project,['show','project-review']).instructions.path,path.join(local,'instructions.md'));
 assert.equal(fetch(project,['list']).profiles[0].scope,'project');
 assert.throws(()=>fetch(project,['show','../project-review']),/USAGE/);

 fs.writeFileSync(path.join(local,'review.docx'),'changed bytes');
 assert.throws(()=>fetch(project,['show','project-review']),/TEMPLATE_FILE_CONTENT_CHANGED/);
 profile.assets[0].file='../outside.docx';
 fs.writeFileSync(path.join(local,'profile.json'),JSON.stringify(profile));
 assert.throws(()=>fetch(project,['show','project-review']),/INVALID_TEMPLATE_FILE_DESCRIPTOR/);
 fs.writeFileSync(path.join(local,'profile.json'),'{');
 assert.deepEqual(fetch(project,['list']).profiles,[{id:'project-review',scope:'project',status:'INVALID_TEMPLATE_PROFILE'}]);
 assert.throws(()=>fetch(project,['show','unregistered']),/TEMPLATE_PROFILE_NOT_FOUND/);
});

test('portable template guidance starts in the new version', ()=>{
 assert.doesNotMatch(projectBridge('.agents/j-harness','8.3.8',true),/templates list/);
 assert.match(projectBridge('.agents/j-harness','8.3.9',true),/templates list.*templates show/);
 assert.match(projectBridge('.agents/j-harness','8.6.1',true,{compactWorkflow:true}),/templates list.*templates show <profile-id>/);
});