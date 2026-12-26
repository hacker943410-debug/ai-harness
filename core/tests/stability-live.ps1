param(
  [Parameter(Mandatory=$true)][string]$PackageRoot,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{64}$')][string]$ManifestSha256,
  [Parameter(Mandatory=$true)][string]$EvidenceDirectory,
  [Parameter(Mandatory=$true)][ValidateSet('orca-default','orca-optin','codex','managed-codex','agy')][string]$Mode,
  [ValidateSet('ordinary','precise','simple','complex')][string]$Case='ordinary',
  [ValidateRange(1,5)][int]$Attempt=1
)
$ErrorActionPreference='Stop'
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
if((Test-Path -LiteralPath $reportFile) -or (Test-Path -LiteralPath $local)){throw 'EVIDENCE_ALREADY_EXISTS'}
New-Item -ItemType Directory -Path $project | Out-Null
$model='gpt-6.2-sol'
$effort='xhigh'
$report=[ordered]@{case=$Case;attempt=$Attempt;mode=$Mode;model=if($Mode -eq 'agy'){$null}else{$model};
 effort=if($Mode -eq 'agy'){$null}else{$effort};manifestSha256=$ManifestSha256;session='NOT_STARTED';cleanup='NOT_RUN'}
$setup=$null; $selector=$null; $session=$null; $settled=$false; $baseline=$null; $fixture=$null

function Save-Checked($File,$Data) {
 $serialized=($Data | ConvertTo-Json -Depth 22)+"`n"
 [IO.File]::WriteAllText($File,$serialized,$utf8)
 if([IO.File]::ReadAllText($File,$utf8) -cne $serialized){throw 'EVIDENCE_READBACK_MISMATCH'}
 return (Get-FileHash -LiteralPath $File).Hash.ToLowerInvariant()
}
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
function Setups { @((Orca @('project','setups','--host','local')).setups) }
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
  $pin=Save-Checked $control @{schema=1;hosts=@(@{id='local-agy';protocol='acp';provider='agy';dialect='agy';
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
  Save-Checked $local @{project=$project;setup=$setup;workspace=$selector;baselineCount=$baseline.Count;baselineIds=@($baseline.id)} | Out-Null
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
     $messages=@(& codex exec --skip-git-repo-check --json -m $model -c ('model_reasoning_effort='+$effort) $fixture.request 2>&1)
     $report.cliExit=$LASTEXITCODE
    } finally { $ErrorActionPreference=$oldPreference }
    $combined=$messages -join "`n"
    if($combined -match 'not logged in|authentication|invalid_grant|401 Unauthorized'){$report.cliIssue='AUTHENTICATION_UNAVAILABLE'}
    elseif($combined -match 'rate limit|usage limit|quota|429 Too Many'){$report.cliIssue='PROVIDER_LIMIT'}
    elseif($combined -match 'Access is denied|denied by|sandbox.+failed'){$report.cliIssue='EXECUTION_BOUNDARY'}
    elseif($report.cliExit){$report.cliIssue='CLI_FAILED'}
    $events=@($messages | ForEach-Object {try {$_ | ConvertFrom-Json -ErrorAction Stop} catch {}})
    $report.cliEventTypes=@($events.type | Where-Object {$_ -cmatch '^[a-z_.]+$'} | Group-Object | ForEach-Object { @{name=$_.Name;count=$_.Count} })
    $report.cliItemTypes=@($events.item.type | Where-Object {$_ -cmatch '^[a-z_]+$'} | Group-Object | ForEach-Object { @{name=$_.Name;count=$_.Count} })
    $turn=@($events | Where-Object type -eq 'turn.completed' | Select-Object -Last 1)
    if($turn.Count){$report.cliUsage=$turn[0].usage | Select-Object input_tokens,cached_input_tokens,output_tokens}
   }else{
    $target=@(& $runner orchestration run $fixture.request 2>$null)
    $report.cliExit=$LASTEXITCODE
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
  $receiptPath=Join-Path $slot 'managed-development.json'
  if(Test-Path -LiteralPath $receiptPath -PathType Leaf){
   $receipt=Get-Content -LiteralPath $receiptPath -Raw -Encoding UTF8 | ConvertFrom-Json
   $report.receiptSha256=(Get-FileHash -LiteralPath $receiptPath).Hash.ToLowerInvariant()
   $report.product=[ordered]@{result=(Code $receipt.result);reason=(Code $receipt.reason);review=(Code $receipt.review);sourceDisposition=(Code $receipt.sourceDisposition);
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
  $archived=Save-Checked $reportFile $report
  if((Get-FileHash -LiteralPath $reportFile).Hash.ToLowerInvariant() -cne $archived){throw 'EVIDENCE_HASH_MISMATCH'}
  $removeProject=$settled -and !$Mode.StartsWith('orca-')
  if($Mode.StartsWith('orca-') -and $baseline){
   $owned=@(Setups | Where-Object {$_.id -ceq $setup -or $_.path -ceq $project})
   if($setup -and $settled -and $session -and $owned.Count -eq 1 -and $owned[0].id -ceq $setup -and
      $owned[0].path -ceq $project -and $setup -notin @($baseline.id)){
    $agents=Orca @('agent','list','--worktree',('id:'+$selector))
    $terminals=@((Orca @('terminal','list','--worktree',('id:'+$selector))).terminals | Where-Object {$_})
    if(!$agents.truncated -and @($agents.agents).Count -eq 1 -and $agents.agents[0].state -eq 'done' -and
       $agents.agents[0].orcaSessionId -ceq ($session -replace '^orca_session_id:','') -and
       $agents.agents[0].worktreeId -ceq $selector -and !$terminals.Count){
     try { Orca @('project','setup-delete','--setup',$setup) | Out-Null; $removeProject=$true }
     catch { $report.cleanupIssue=Code $_.Exception.Message }
    }
   }
   $report.ownRegistrationsRemaining=@(Setups | Where-Object {$_.id -ceq $setup -or $_.path -ceq $project}).Count
   $removeProject=$removeProject -and !$report.ownRegistrationsRemaining
  }
  if($removeProject){
   if([IO.Path]::GetDirectoryName($project)+'\' -cne $temp -or [IO.Path]::GetFileName($project) -cnotmatch '^jh862-[a-f0-9]{12}$' -or
      ((Get-Item -LiteralPath $project -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      @(Get-ChildItem -LiteralPath $project -Force -Recurse -Attributes ReparsePoint).Count){throw 'TEMP_CLEANUP_UNSAFE'}
   Remove-Item -LiteralPath $project -Force -Recurse
   $report.cleanup='REMOVED_AND_VERIFIED'
  }else{$report.cleanup='PRESERVED_UNCONFIRMED_OR_REFUSED'}
 } catch { $report.cleanup='PRESERVED';$report.cleanupIssue=Code $_.Exception.Message }
 if(Test-Path -LiteralPath $project){
  $report.remainingBytes=(Get-ChildItem -LiteralPath $project -Force -File -Recurse | Measure-Object -Property Length -Sum).Sum
  Save-Checked $local @{project=$project;setup=$setup;workspace=$selector;baselineCount=@($baseline).Count;baselineIds=@($baseline.id)} | Out-Null
 }
 $sum=Save-Checked $reportFile $report
 Write-Output "$label $sum"
}
