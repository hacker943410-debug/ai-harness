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
 '{"type":"item.completed","item":{"type":"file_change","status":"completed","changes":[{"path":"private-DUMMY_VALUE/native-codex/request.json","kind":"add"}]}}',
 '{"type":"item.completed","item":{"type":"command_execution","command":"JHarness.cmd codex-chat run","status":"completed","aggregated_output":"{\"result\":\"COMPLETE_LOCAL_VERIFIED\",\"runId\":\"7035c51f-fd5b-49ce-83c1-021a6314cea8\"}","exit_code":0}}',
 '{"type":"item.completed","item":{"type":"agent_message","text":"Windows sandbox: setup refresh failed. DUMMY_VALUE"}}',
 '{"type":"turn.completed","usage":{"input_tokens":12,"cached_input_tokens":2,"output_tokens":7}}')
$cli=Get-StabilityCliResult $events 0
if($cli.actions[0].action -cne 'REQUEST_FILE_WRITE_COMMAND' -or $cli.actions[0].observed -cne 'SANDBOX_START_FAILURE' -or
   $cli.assistantClaim -cne 'SANDBOX_START_FAILURE' -or $cli.usage.input_tokens -ne 12 -or
   $cli.actions[1].change -cne 'add' -or $cli.actions[2].harness.result -cne 'COMPLETE_LOCAL_VERIFIED' -or
   $cli.actions[2].harness.runFingerprint -cnotmatch '^[a-f0-9]{64}$' -or
   ($cli|ConvertTo-Json -Depth 10) -match 'DUMMY_VALUE|7035c51f') {throw 'CLI_EVIDENCE_REGRESSION_FAILED'}
$checks.Add([pscustomobject]@{name='cli-events-sanitized';status='PASS'})
$audited=Join-Path $output 'normal-evidence.json'
$preserved=(Get-FileHash -LiteralPath $audited).Hash
$overwriteBlocked=$false
try { Save-StabilityPrivateEvidence $audited @{replacement=$true} | Out-Null }
catch { $overwriteBlocked=$true }
if(!$overwriteBlocked -or (Get-FileHash -LiteralPath $audited).Hash -cne $preserved){throw 'CLEANUP_EVIDENCE_OVERWRITE_REGRESSION_FAILED'}
$checks.Add([pscustomobject]@{name='evidence-never-overwritten';status='PASS'})

# Run the actual outer script and finally block with an in-process Orca stub,
# harmless installer/launcher and an external check that performs no writes.
$outerMock=[pscustomobject]@{initialCount=0;mockProject=$null;mockRemoved=$false;protected=@()}
function Invoke-OuterOrca {
 $argsList=@($args)
 $key=$argsList[0]+' '+$argsList[1]
 $ok=$true; $err=$null; $result=$null
 $own=if($outerMock.mockProject){@{id='outer-own';repoId='outer-own';hostId='local';kind='folder';path=$outerMock.mockProject}}
 $workspace=if($own){'outer-own::'+$outerMock.mockProject}
 switch($key){
  'project setups' {
   if($outerMock.initialCount -lt 0){$ok=$false;$err=@{code='fixture_inventory_failed'}}
   else{$result=@{setups=@($outerMock.protected)+@($own|Where-Object {$_ -and !$outerMock.mockRemoved})}}
  }
  'repo add' {
   $outerMock.mockProject=$argsList[3]
   $result=@{repo=@{id='outer-own'}}
  }
  'agent launch' {$result=@{outcome=@{kind='structured';sessionId='outer-agent'}}}
  'agent send' {$result=@{receipt=@{requestId='fake-turn'}}}
  'agent wait' {$result=@{status='done';outcome='success'}}
  'worktree show' {
   $result=@{worktree=if($argsList[3] -eq ('id:'+$workspace)){
    @{id=$workspace;projectHostSetupId='outer-own';hostId='local';path=$outerMock.mockProject;isMainWorktree=$true}
   }else{@{id='protected-external'}}}
  }
  'worktree ps' {
   $result=@{truncated=$false;hostScope=@{hostIds=@('local')};worktrees=@(@{worktreeId=$workspace;path=$outerMock.mockProject;
    hostId='local';repoId='outer-own';status='inactive';isActive=$false;liveTerminalCount=0;unverifiableTerminalCount=0;
    hasAttachedPty=$false;agents=@(@{state='done';orcaSessionId='outer-agent'})})}
  }
  'agent list' {$result=@{truncated=$false;agents=@(@{orcaSessionId='outer-agent';kind='chat';agent='codex';hostId='local';
   worktreeId=$workspace;state='done';mainAgentState='done'})}}
  'agent show' {$result=@{places=@(@{state='done';mainAgentState='done';worktreeId=$workspace;hostId='local'})}}
  'terminal list' {$result=@{truncated=$false;totalCount=0;terminals=@()}}
  'project setup-delete' {
   if($argsList[5] -cne 'outer-own' -or $argsList -ccontains '--force'){throw 'OUTER_MOCK_WRONG_MUTATION'}
   $outerMock.mockRemoved=$true
   $result=@{removed=$true}
  }
  default {throw 'OUTER_MOCK_UNEXPECTED_COMMAND'}
 }
 @{ok=$ok;result=$result;error=$err}|ConvertTo-Json -Depth 15 -Compress
}
function Invoke-OuterNode {
 [IO.Directory]::CreateDirectory((Join-Path $args[1] '.ai'))|Out-Null
 [IO.File]::WriteAllText((Join-Path $args[1] '.ai/harness-develop.json'),'{}')
 [IO.File]::WriteAllText((Join-Path $args[1] 'check.mjs'),'')
 $global:LASTEXITCODE=0
 '{"editable":[],"check":"check.mjs","request":"Synthetic request"}'
}
function Invoke-OuterInstall {
 $project=$args[[array]::IndexOf($args,'-ProjectPath')+1]
 [IO.File]::WriteAllText((Join-Path $project 'JHarness.cmd'),"@exit /b 0`r`n")
 $global:LASTEXITCODE=0
}
function Invoke-OuterCheck {$global:LASTEXITCODE=0}
$mockPackage=Join-Path $output 'outer-package'
$mockManifest=Join-Path $mockPackage '.agents/j-harness/manifest.json'
New-Item -ItemType Directory -Path (Split-Path -Parent $mockManifest) -Force|Out-Null
[IO.File]::WriteAllText($mockManifest,'{}')
$pin=(Get-FileHash -LiteralPath $mockManifest).Hash.ToLowerInvariant()
$commandBefore=$env:ORCA_CLI_COMMAND
try {
 $env:ORCA_CLI_COMMAND='Invoke-OuterOrca'
 Set-Alias -Name node -Value Invoke-OuterNode
 Set-Alias -Name powershell.exe -Value Invoke-OuterInstall
 Set-Alias -Name (Join-Path $mockPackage '.agents/j-harness/vendor/win-x64/node.exe') -Value Invoke-OuterCheck
 foreach($count in 0,1,3,-1){
  $outerMock.initialCount=$count; $outerMock.mockProject=$null; $outerMock.mockRemoved=$false
  $outerMock.protected=@(for($i=0;$i -lt $count;$i++){@{id='protected-'+$i;path='C:\Protected'+$i}})
  $evidenceDir=Join-Path $output ('outer-'+$count)
  & (Join-Path $PSScriptRoot 'stability-live.ps1') -PackageRoot $mockPackage -ManifestSha256 $pin -EvidenceDirectory $evidenceDir -Mode orca-default|Out-Null
  $result=Get-Content -LiteralPath (Join-Path $evidenceDir 'orca-default-ordinary-1.json') -Raw -Encoding UTF8|ConvertFrom-Json
  if($count -lt 0){
   if($outerMock.mockProject -or $result.cleanupIssue -cne 'BASELINE_REGISTRATIONS_UNVERIFIED' -or $result.initialRegistrationCount -ne $null){throw 'OUTER_BASELINE_FAILURE_NOT_PRESERVED'}
  }elseif(!$outerMock.mockRemoved -or $result.initialRegistrationCount -ne $count -or
     $result.registrationRetirement.setupsAfter -ne $count -or $result.ownRegistrationsRemaining -ne 0){
   throw ('OUTER_BASELINE_CLEANUP_FAILED_'+$count+'_'+$result.cleanupIssue+'_'+$result.runIssue)
  }
  $checks.Add([pscustomobject]@{name='outer-baseline-'+$count;removed=$outerMock.mockRemoved;status='PASS'})
 }
}finally{$env:ORCA_CLI_COMMAND=$commandBefore}
$summary=@{status='PASS';total=$checks.Count;checks=$checks;providerCalls=0;orcaCalls=0}
Save-StabilityPrivateEvidence (Join-Path $output 'summary.json') $summary | Out-Null
$summary | ConvertTo-Json -Depth 5
