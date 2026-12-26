param([Parameter(Mandatory=$true)][string]$EvidenceDirectory)

$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'stability-cleanup.ps1')
. (Join-Path $PSScriptRoot 'stability-cli-evidence.ps1')
$output=[IO.Path]::GetFullPath($EvidenceDirectory)
New-Item -ItemType Directory -Path $output | Out-Null
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('jh862-'+[guid]::NewGuid().ToString('N').Substring(0,12))
$workspaceId='test-setup::'+$fixture
$saved='This project has saved details for 1 workspace. Removing it detaches those terminals from Orca and deletes the saved workspace details. Re-run with --force to remove it anyway.'
$checks=[Collections.Generic.List[object]]::new()

function Get-StabilityFixtureTree($Path) {
 if($Path -cne $fixture){throw 'MOCK_OUTSIDE_FIXTURE'}
 [pscustomobject]@{path='test.mjs';bytes=10;sha256=('a'*64)}
}
function Invoke-StabilityOrca($Arguments) {
 $ok=$true
 $result=$null
 $errorData=$null
 $key=$Arguments[0]+' '+$Arguments[1]
 $turnedActive=$script:mode -ceq 'active-after-refusal' -and $script:normal -gt 0
 switch($key){
  'project setups' {
   $protected=[pscustomobject]@{id='protected';repoId='protected';kind='folder';hostId='local';path='C:\Protected'}
   $own=[pscustomobject]@{id='test-setup';repoId='test-setup';kind='folder';hostId='local';path=if($script:mode -ceq 'wrong-path'){$fixture+'-other'}else{$fixture}}
   $result=@{setups=if($script:removed){@($protected)}else{@($protected,$own)}}
  }
  'worktree show' {
   $result=@{worktree=if($Arguments[3] -ceq ('id:'+$workspaceId)){
    [pscustomobject]@{id=$workspaceId;projectHostSetupId='test-setup';hostId='local';path=$fixture;isMainWorktree=$true;
     linkedIssue=if($script:mode -ceq 'linked'){ 'fixture linked item' }}
   }else{@{id='protected'}}}
  }
  'worktree ps' {
   $result=@{truncated=$false;hostScope=@{hostIds=@('local')};worktrees=@(@{worktreeId=$workspaceId;
    path=$fixture;hostId='local';repoId='test-setup';status='inactive';isActive=$turnedActive;liveTerminalCount=0;
    unverifiableTerminalCount=0;hasAttachedPty=$false;agents=@(@{state='done';orcaSessionId='fixture-agent'})})}
  }
  'agent list' {
   $result=@{truncated=$false;agents=@(@{orcaSessionId='fixture-agent';kind='chat';agent='codex';hostId='local';
    worktreeId=$workspaceId;state='done';mainAgentState='done'})}
  }
  'agent show' {$result=@{places=@(@{state='done';mainAgentState='done';worktreeId=$workspaceId;hostId='local'})}}
  'terminal list' {
   $number=if($script:mode -ceq 'terminal-open'){1}else{0}
   $result=@{truncated=$false;totalCount=$number;terminals=@()}
  }
  'project setup-delete' {
   if($Arguments[5] -cne 'test-setup'){throw 'MOCK_WRONG_MUTATION_TARGET'}
   if($Arguments -ccontains '--force'){$script:force++;$script:removed=$true;$result=@{removed=$true}}
   else {
    $script:normal++
    if($script:mode -ceq 'normal'){$script:removed=$true;$result=@{removed=$true}}
    else {
     $ok=$false
     $errorData=@{code=if($script:mode -ceq 'policy'){'runtime_access_denied'}else{'runtime_error'};message=$saved}
     if($script:mode -ceq 'evidence-drift'){[IO.File]::AppendAllText($script:evidence, 'changed')}
    }
   }
  }
  default {throw 'MOCK_UNEXPECTED_COMMAND'}
 }
 [pscustomobject]@{ok=$ok;result=$result;error=[pscustomobject]$errorData}
}

$cases=@(
 @{name='normal';allows=$true;turn='done';normal=1;force=0;removed=$true},
 @{name='saved-details';allows=$true;turn='done';normal=1;force=1;removed=$true},
 @{name='force-not-approved';allows=$false;turn='done';normal=1;force=0;removed=$false},
 @{name='policy';allows=$true;turn='done';normal=1;force=0;removed=$false},
 @{name='active-after-refusal';allows=$true;turn='done';normal=1;force=0;removed=$false},
 @{name='evidence-drift';allows=$true;turn='done';normal=1;force=0;removed=$false},
 @{name='terminal-open';allows=$true;turn='done';normal=0;force=0;removed=$false},
 @{name='wrong-path';allows=$true;turn='done';normal=0;force=0;removed=$false},
 @{name='linked';allows=$true;turn='done';normal=0;force=0;removed=$false},
 @{name='interrupted';allows=$true;turn='timed_out';normal=0;force=0;removed=$false},
 @{name='failed-but-settled';allows=$true;turn='done';normal=1;force=1;removed=$true},
 @{name='retry-independently-settled';allows=$true;turn='done';normal=1;force=1;removed=$true}
)
foreach($case in $cases){
 $script:mode=$case.name; $script:normal=0; $script:force=0; $script:removed=$false
 $script:evidence=Join-Path $output ($case.name+'-evidence.json')
 $digest=Save-StabilityPrivateEvidence $script:evidence @{synthetic=$true;case=$case.name}
 $trial=[pscustomobject]@{createdHere=$true;turn=$case.turn;id='test-setup';workspace=$workspaceId;absoluteProjectPath=$fixture;
   baselineIds=@('protected');baselineCount=1}
 $result=$null
 try {$result=Invoke-StabilityFixtureRetirement $trial 'fixture-agent' $script:evidence $digest (Join-Path $output $case.name) -AllowSavedDetails:$case.allows}
 catch {if($_.Exception.Message -cnotmatch '^CLEANUP_[A-Z_]+$'){throw}}
 if($script:normal -ne $case.normal -or $script:force -ne $case.force -or $script:removed -ne $case.removed -or
    ($case.removed -and ($result.registrationRemoved -ne $true -or $result.filesUnchanged -ne $true -or $result.setupsAfter -ne 1))){
  throw ('CLEANUP_REGRESSION_FAILED_'+$case.name+'_'+$script:normal+'_'+$script:force)
 }
 $checks.Add([pscustomobject]@{name=$case.name;normalCalls=$script:normal;forceCalls=$script:force;removed=$script:removed;status='PASS'})
}

$events=@('{"type":"item.completed","item":{"type":"command_execution","command":"Set-Content native-codex/request.json DUMMY_VALUE","status":"failed","aggregated_output":"windows sandbox: setup refresh failed; DUMMY_VALUE","exit_code":1}}',
 '{"type":"item.completed","item":{"type":"agent_message","text":"Windows sandbox: setup refresh failed. DUMMY_VALUE"}}',
 '{"type":"turn.completed","usage":{"input_tokens":12,"cached_input_tokens":2,"output_tokens":7}}')
$cli=Get-StabilityCliResult $events 0
if($cli.actions[0].action -cne 'REQUEST_FILE_WRITE_COMMAND' -or $cli.actions[0].observed -cne 'SANDBOX_START_FAILURE' -or
   $cli.assistantClaim -cne 'SANDBOX_START_FAILURE' -or $cli.usage.input_tokens -ne 12 -or
   ($cli|ConvertTo-Json -Depth 10) -match 'DUMMY_VALUE') {throw 'CLI_EVIDENCE_REGRESSION_FAILED'}
$checks.Add([pscustomobject]@{name='cli-events-sanitized';status='PASS'})
$audited=Join-Path $output 'normal-evidence.json'
$preserved=(Get-FileHash -LiteralPath $audited).Hash
$overwriteBlocked=$false
try { Save-StabilityPrivateEvidence $audited @{replacement=$true} | Out-Null }
catch { $overwriteBlocked=$true }
if(!$overwriteBlocked -or (Get-FileHash -LiteralPath $audited).Hash -cne $preserved){throw 'CLEANUP_EVIDENCE_OVERWRITE_REGRESSION_FAILED'}
$checks.Add([pscustomobject]@{name='evidence-never-overwritten';status='PASS'})
$summary=@{status='PASS';total=$checks.Count;checks=$checks;providerCalls=0;orcaCalls=0}
Save-StabilityPrivateEvidence (Join-Path $output 'summary.json') $summary | Out-Null
$summary | ConvertTo-Json -Depth 5
