param(
  [Parameter(Mandatory=$true)][string]$PackageRoot,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{64}$')][string]$ManifestSha256,
  [Parameter(Mandatory=$true)][string]$EvidenceDirectory,
  [Parameter(Mandatory=$true)][ValidateSet('orca-default','orca-optin','codex','managed-codex','agy')][string]$Mode,
  [ValidateSet('ordinary','precise','simple','complex','held')][string]$Case='ordinary',
  [ValidateRange(1,5)][int]$Attempt=1,
  [switch]$AllowSavedWorkspaceDetails
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'stability-cleanup.ps1')
. (Join-Path $PSScriptRoot 'stability-cli-evidence.ps1')
$utf8=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=$utf8
$orcaCli=if($env:ORCA_CLI_COMMAND){$env:ORCA_CLI_COMMAND}else{'orca.exe'}
$evidence=[IO.Path]::GetFullPath($EvidenceDirectory)
$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
$project=Join-Path $temp ('jh862-'+[guid]::NewGuid().ToString('N').Substring(0,12))
if($evidence.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase)){throw 'EVIDENCE_MUST_BE_OUTSIDE_TEMP'}
$label="$Mode-$Case-$Attempt"
$manifest=Join-Path $PackageRoot '.agents/j-harness/manifest.json'
if((Get-FileHash -LiteralPath $manifest).Hash.ToLowerInvariant() -cne $ManifestSha256){throw 'MANIFEST_HASH_MISMATCH'}
New-Item -ItemType Directory -Force -Path $evidence | Out-Null
$local=Join-Path $evidence ($label+'-local-registration.json')
$reportFile=Join-Path $evidence ($label+'.json')
$archivedReport=Join-Path $evidence ($label+'-pre-cleanup.json')
if((Test-Path -LiteralPath $reportFile) -or (Test-Path -LiteralPath $local) -or (Test-Path -LiteralPath $archivedReport)){throw 'EVIDENCE_ALREADY_EXISTS'}
New-Item -ItemType Directory -Path $project | Out-Null
$model='gpt-6.2-sol'
$effort='xhigh'
$report=[ordered]@{case=$Case;attempt=$Attempt;mode=$Mode;model=if($Mode -eq 'agy'){$null}else{$model};
 effort=if($Mode -eq 'agy'){$null}else{$effort};manifestSha256=$ManifestSha256;session='NOT_STARTED';cleanup='NOT_RUN'}
$setup=$null; $selector=$null; $session=$null; $settled=$false; $baseline=@(); $baselineKnown=$false; $fixture=$null

function Orca($Arguments) {
 $result=(& $orcaCli @Arguments --environment local --json | ConvertFrom-Json)
 if(!$result.ok){
  $code=$result.error.code
  if($code -cnotmatch '^[a-zA-Z_0-9-]+$'){$code='UNKNOWN'}
  if($result.error.message -match '^This project has saved details'){$code='SAVED_WORKSPACE_DETAILS'}
  throw ('ORCA_COMMAND_REFUSED_'+$code.ToUpperInvariant().Replace('-','_'))
 }
 return $result.result
}
function Setups {
 $result=Orca @('project','setups','--host','local')
 if($result.setups -isnot [array] -or @($result.setups|Where-Object {!$_.id -or !$_.path}).Count){throw 'REGISTRATION_LIST_UNVERIFIABLE'}
 $result.setups
}
function Digests($Names) {
 $out=[ordered]@{}
 foreach($name in $Names){$out[$name]=(Get-FileHash -LiteralPath (Join-Path $project $name)).Hash.ToLowerInvariant()}
 return $out
}
function LocalHarness($Arguments) {
 $out=& $runner @Arguments
 if($LASTEXITCODE -ne 0){throw 'PROJECT_SETUP_COMMAND_FAILED'}
 return $out
}
function Code($Value) {
 if($Value -cmatch '^[A-Z][A-Z_0-9]{1,100}(?::[a-z/]+)?$'){return $Value}
 if($Value){return 'UNCLASSIFIED'}
 return $null
}
try {
 if($Mode.StartsWith('orca-')){
  $baseline=@(Setups)
  $baselineKnown=$true
  $report.initialRegistrationCount=$baseline.Count
  if($baseline | Where-Object path -CEQ $project){throw 'TEMP_PATH_ALREADY_REGISTERED'}
 }
 $fixture=(& node (Join-Path $PSScriptRoot 'stability-live-fixture.mjs') $project $Case | ConvertFrom-Json)
 if($LASTEXITCODE -ne 0 -or !$fixture){throw 'FIXTURE_INIT_FAILED'}
 $runner=Join-Path $project 'JHarness.cmd'
 & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PackageRoot 'Install-JHarnessLocal.ps1') -Action Install -ApproveInstall -ProjectPath $project -ExpectedManifestSha256 $ManifestSha256 | Out-Null
 if($LASTEXITCODE -ne 0){throw 'PROJECT_INSTALL_FAILED'}
 if($Mode -in 'orca-optin','managed-codex'){ LocalHarness @('orchestration','enable','codex','--allow-codex') | Out-Null }
 if($Mode -eq 'agy'){
  $provider=(Get-Command agy.exe -ErrorAction Stop).Source
  $control=Join-Path $project '.ai/harness-worker-hosts.json'
  $pin=Save-StabilityPrivateEvidence $control @{schema=1;hosts=@(@{id='local-agy';protocol='acp';provider='agy';dialect='agy';
   launcher=$provider;sha256=(Get-FileHash -LiteralPath $provider).Hash.ToLowerInvariant();account='existing_subscription'})}
  LocalHarness @('orchestration','enable','agy','--allow-host','local-agy',$pin) | Out-Null
 }
 if($Mode.StartsWith('orca-')) { LocalHarness @('orca-chat','enable') | Out-Null }
 if($Mode -eq 'codex') { LocalHarness @('codex-chat','enable') | Out-Null }
 $names=@($fixture.editable)+@($fixture.check,'.ai/harness-develop.json')
 $report.before=Digests $names
 $report.requestSha256=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($fixture.request))).Replace('-','').ToLowerInvariant()
 if($Mode.StartsWith('orca-')){
  $setup=(Orca @('repo','add','--path',$project,'--kind','folder')).repo.id
  $selector=$setup+'::'+$project
  $matches=@(Setups | Where-Object {$_.id -ceq $setup -or $_.path -ceq $project})
  if(!$setup -or $setup -in @($baseline.id) -or $matches.Count -ne 1 -or $matches[0].id -cne $setup -or $matches[0].path -cne $project){throw 'REGISTRATION_NOT_CONFIRMED'}
  Save-StabilityPrivateEvidence $local @{project=$project;setup=$setup;workspace=$selector;baselineKnown=$baselineKnown;
   baselineCount=$baseline.Count;baselineIds=@($baseline|ForEach-Object id)} | Out-Null
  $launch=Orca @('agent','launch','--agent','codex','--worktree',('id:'+$selector),'--surface','chat','--model',$model,'--effort',$effort)
  if($launch.outcome.kind -ne 'structured'){throw 'STRUCTURED_CHAT_NOT_STARTED'}
  $session='orca_session_id:'+$launch.outcome.sessionId
  $send=Orca @('agent','send',$session,$fixture.request)
  $wait=Orca @('agent','wait',$send.receipt.requestId,'--timeout','300')
  $settled=$wait.status -eq 'done'
  if($wait.status -in 'done','timed_out','shared','unproven','fenced','refused'){$report.session=$wait.status}
  if($wait.outcome -in 'success','error','cancelled','failure','interrupted'){$report.chatOutcome=$wait.outcome}
 }else{
  $scopedEnvironment=@{}
  $unrelated=@(Get-ChildItem Env: | Where-Object Name -Like 'ORCA_*' | Select-Object -ExpandProperty Name)+
   @('CODEX_THREAD_ID','CODEX_SESSION_ID','CODEX_TOOL_CALL_ID')
  foreach($name in $unrelated){
   $scopedEnvironment[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
   [Environment]::SetEnvironmentVariable($name,$null,'Process')
  }
  Push-Location -LiteralPath $project
  try {
   if($Mode -eq 'codex'){
    $oldPreference=$ErrorActionPreference
    try {
     $ErrorActionPreference='Continue'
     $report.requestTransport='argv'
     $messages=@(& codex exec --skip-git-repo-check --json -m $model -c ('model_reasoning_effort='+$effort) $fixture.request 2>&1)
     $report.cliExit=$LASTEXITCODE
     $settled=$true
     $report.session='process_exited'
    } finally { $ErrorActionPreference=$oldPreference }
    $observed=Get-StabilityCliResult $messages $report.cliExit
    $report.cliIssue=$observed.issue
    $report.cliEventTypes=$observed.eventTypes
    $report.cliItemTypes=$observed.itemTypes
    $report.cliActionEvents=$observed.actions
    $report.cliUsage=$observed.usage
    $report.cliAssistantClaim=$observed.assistantClaim
   }else{
    $target=@(& $runner orchestration run $fixture.request 2>$null)
    $report.cliExit=$LASTEXITCODE
    try {
     $summary=($target -join "`n")|ConvertFrom-Json
     $report.commandResult=Code $summary.result
     $report.commandStop=Code $summary.stop.code
    } catch {}
   }
   $settled=$true
   $report.session='process_exited'
  } finally {
   Pop-Location
   foreach($name in $unrelated){[Environment]::SetEnvironmentVariable($name,$scopedEnvironment[$name],'Process')}
  }
 }
} catch {
 $report.runIssue=Code $_.Exception.Message
} finally {
 try {
  if($report.before){$report.after=Digests $names}
  $slot=Join-Path $project '.jh-artifacts/j-harness-core'
  if($Mode -eq 'codex'){
   $requestFile=Join-Path $slot 'native-codex/request.json'
   $report.nativeMailbox=@{requestPending=(Test-Path -LiteralPath $requestFile -PathType Leaf);
    exchangePending=(Test-Path -LiteralPath (Join-Path $slot 'native-codex/exchange.json') -PathType Leaf)}
   if($report.nativeMailbox.requestPending){
    try { $report.nativeMailbox.requestExact=(Get-Content -LiteralPath $requestFile -Encoding UTF8 -Raw | ConvertFrom-Json).request -ceq $fixture.request } catch {}
   }
   $consumeFile=Join-Path $slot 'native-codex/consumed.json'
   if(Test-Path -LiteralPath $consumeFile -PathType Leaf){
    $history=@(Get-Content -LiteralPath $consumeFile -Raw -Encoding UTF8|ConvertFrom-Json)
    $report.nativeMailbox.consumptionRecorded=$history.Count -gt 0 -and @($history|Where-Object {$_ -cnotmatch '^[a-f0-9]{64}$'}).Count -eq 0
   }
  }
  $receiptPath=Join-Path $slot 'managed-development.json'
  if(Test-Path -LiteralPath $receiptPath -PathType Leaf){
   $receipt=Get-Content -LiteralPath $receiptPath -Raw -Encoding UTF8 | ConvertFrom-Json
   if($Mode -eq 'codex'){
    $report.nativeMailbox.harnessRequestExact=$receipt.requestSha256 -ceq $report.requestSha256
    $report.nativeMailbox.harnessResult=Code $receipt.result
    if($receipt.runId -match '^[a-f0-9-]{32,36}$'){
     $report.nativeMailbox.runFingerprint=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($receipt.runId))).Replace('-','').ToLowerInvariant()
    }
   }
   $report.receiptSha256=(Get-FileHash -LiteralPath $receiptPath).Hash.ToLowerInvariant()
   $report.product=[ordered]@{result=(Code $receipt.result);reason=(Code $receipt.reason);review=(Code $receipt.review);sourceDisposition=(Code $receipt.sourceDisposition);requestExact=($receipt.requestSha256 -ceq $report.requestSha256);
    stop=$receipt.stop | Select-Object role,stage,code,nextAction;edits=@($receipt.edits | Select-Object file,sha256);
    calls=@($receipt.calls | Select-Object role,configuredModel,hostAcceptedModel,providerEffectiveModel,started,completion,usage,promptBytes,responseBytes);
    checks=@($receipt.checks | Select-Object phase,result,exit);usage=$receipt.usage;workers=$receipt.workerCount;
    stages=@($receipt.timeline | Select-Object stage,role,result);integration=$receipt.orchestration.integration.action}
   $ledger=Join-Path $slot 'events.jsonl'
   if($receipt.runId -and (Test-Path -LiteralPath $ledger -PathType Leaf)){
    $events=@(Get-Content -LiteralPath $ledger -Encoding UTF8 | ForEach-Object {$_ | ConvertFrom-Json} | Where-Object runId -CEQ $receipt.runId)
    $report.product.completedTodos=@($events | Where-Object {$_.kind -eq 'todo_updated' -and $_.action -eq 'done'}).Count
    $report.product.handoffs=@($events | Where-Object {$_.kind -eq 'handoff' -and $_.result -eq 'COMPLETE_LOCAL_VERIFIED'}).Count
   }
   if($settled -and $receipt.nativeChat){
    $queried=(LocalHarness @('codex-chat','result') | ConvertFrom-Json)
    $report.product.resultQuery=Code $queried.result
    $report.product.resultQueryReason=Code $queried.reason
   }
  }
  if($settled -and $fixture){
   $testNode=Join-Path $PackageRoot '.agents/j-harness/vendor/win-x64/node.exe'
   Push-Location -LiteralPath $project
   $oldPreference=$ErrorActionPreference
   try { $ErrorActionPreference='Continue'; & $testNode $fixture.check 2>&1 | Out-Null; $report.externalCheckExit=$LASTEXITCODE }
   finally { $ErrorActionPreference=$oldPreference; Pop-Location }
  }
  $report.cleanup='EVIDENCE_ARCHIVED'
  $archived=Save-StabilityPrivateEvidence $archivedReport $report
  $removeProject=$settled -and !$Mode.StartsWith('orca-') -and
   $report.product.reason -cne 'OWNED_PROCESS_TREE_TERMINATION_UNCONFIRMED'
  if($Mode.StartsWith('orca-') -and $baselineKnown){
   if($setup -and $settled -and $session){
    $trial=[pscustomobject]@{createdHere=$true;id=$setup;absoluteProjectPath=$project;workspace=$selector;
     baselineCount=$baseline.Count;baselineIds=@($baseline|ForEach-Object id);turn=$report.session}
    $retirement=Invoke-StabilityFixtureRetirement $trial ($session -replace '^orca_session_id:','') $archivedReport $archived `
     (Join-Path $evidence ($label+'-cleanup-private')) -AllowSavedDetails:$AllowSavedWorkspaceDetails
    $removeProject=$retirement.registrationRemoved
    $report.registrationRetirement=$retirement
   }
   $report.ownRegistrationsRemaining=@(Setups | Where-Object {$_.id -ceq $setup -or $_.path -ceq $project}).Count
   $removeProject=$removeProject -and !$report.ownRegistrationsRemaining
  }elseif($Mode.StartsWith('orca-')){$report.cleanupIssue='BASELINE_REGISTRATIONS_UNVERIFIED'}
  if($removeProject){
   $removed=Remove-StabilityFixtureFiles $project
   $report.cleanup=if($removed.filesRemoved){'REMOVED_AND_VERIFIED'}else{'PRESERVED'}
   $report.cleanupIssue=$removed.fileIssue
  }else{$report.cleanup='PRESERVED_UNCONFIRMED_OR_REFUSED'}
 } catch { $report.cleanup='PRESERVED';$report.cleanupIssue=Code $_.Exception.Message }
 if(Test-Path -LiteralPath $project){
  $report.remainingBytes=[long]((Get-ChildItem -LiteralPath $project -Force -File -Recurse | Measure-Object -Property Length -Sum).Sum)
  if(!(Test-Path -LiteralPath $local)){
   Save-StabilityPrivateEvidence $local @{project=$project;setup=$setup;workspace=$selector;baselineKnown=$baselineKnown;
    baselineCount=if($baselineKnown){$baseline.Count};baselineIds=@($baseline|ForEach-Object id)} | Out-Null
  }
 }
 $sum=Save-StabilityPrivateEvidence $reportFile $report
 Write-Output "$label $sum"
}
