import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {chooseOrcaParent,isOrcaStructuredChatHint,takeOrcaReviewProof} from '../lib/orca-native-development.mjs';

const session='26b6ea5c-882c-4ef1-970f-6dbb3a7304a8';

test('Orca only confirms one active local Codex native chat in the exact project',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jh-orca-parent-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const project=fs.mkdirSync(path.join(root,'project'),{recursive:true});
 const workspace=fs.realpathSync.native(project);
 const place={kind:'chat',agent:'codex',hostId:'local',state:'working',paneKey:'pane',worktreeId:'repo::'+workspace};
 const view={kind:'chat',orcaSessionId:session,places:[place]};
 assert.equal(chooseOrcaParent(workspace,session,view),place);
 for(const candidate of [
  {...view,orcaSessionId:'another-chat'},
  {...view,places:[place,place]},
  {...view,places:[{...place,kind:'terminal'}]},
  {...view,places:[{...place,agent:'claude'}]},
  {...view,places:[{...place,hostId:'remote'}]},
  {...view,places:[{...place,state:'done'}]},
  {...view,places:[{...place,worktreeId:'repo::'+root}]},
  {...view,places:[{...place,paneKey:null}]},
 ]){
  assert.throws(()=>chooseOrcaParent(workspace,session,candidate),/^Error: ORCA_NATIVE_CHAT_/);
 }
});

test('Orca environment identifies a routing hint but provides no review proof',()=>{
 const env={ORCA_STRUCTURED_SESSION:'1',ORCA_AGENT_SESSION_ID:'orca_session_id:'+session};
 assert.equal(isOrcaStructuredChatHint(env),true);
 assert.equal(isOrcaStructuredChatHint({...env,ORCA_TERMINAL_HANDLE:'term'}),false);
 assert.equal(isOrcaStructuredChatHint({...env,ORCA_AGENT_SESSION_ID:'shell-claim'}),false);
 const claimed={source:'ORCA_NATIVE_SCOPED_CODEX_APP_SERVER_RPC',verdict:'accept',requestId:session};
 assert.equal(takeOrcaReviewProof(claimed),undefined);
 assert.equal(takeOrcaReviewProof(JSON.parse(JSON.stringify(claimed))),undefined);
});