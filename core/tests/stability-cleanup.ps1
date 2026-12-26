# Shared by the live trial and by the inventory cleanup. These helpers act
# only on the exact local folder registration owned by a settled trial.

function Save-StabilityPrivateEvidence($Path,$Data) {
 $encoding=[Text.UTF8Encoding]::new($false)
 $bytes=$encoding.GetBytes(($Data | ConvertTo-Json -Depth 35 -WarningAction Stop)+"`n")
 $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew)
 try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
 $hasher=[Security.Cryptography.SHA256]::Create()
 try { $expected=[BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-','') } finally { $hasher.Dispose() }
 if((Get-FileHash -LiteralPath $Path).Hash -cne $expected){throw 'CLEANUP_PRIVATE_EVIDENCE_HASH_MISMATCH'}
 return $expected.ToLowerInvariant()
}

function Invoke-StabilityOrca($Arguments) {
 $cli=if($env:ORCA_CLI_COMMAND){$env:ORCA_CLI_COMMAND}else{'orca.exe'}
 & $cli @Arguments --environment local --json | ConvertFrom-Json
}

function Get-StabilityOrcaResult($Arguments) {
 $response=Invoke-StabilityOrca $Arguments
 if($response.ok -ne $true -or $null -eq $response.result){throw 'CLEANUP_ORCA_OBSERVATION_UNAVAILABLE'}
 return $response.result
}

function Get-StabilitySetupList {
 @((Get-StabilityOrcaResult @('project','setups','--host','local')).setups)
}

function Get-StabilityFixtureTree([string]$Project) {
 $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
 if([IO.Path]::GetFullPath($Project) -cne $Project -or [IO.Path]::GetDirectoryName($Project) -cne $temp -or
    [IO.Path]::GetFileName($Project) -cnotmatch '^jh862-[a-f0-9]{12}$') {throw 'CLEANUP_FIXTURE_PATH_UNVERIFIED'}
 $root=Get-Item -LiteralPath $Project -Force
 if(!$root.PSIsContainer -or $root.FullName -cne $Project -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    (Test-Path -LiteralPath (Join-Path $Project '.git'))){throw 'CLEANUP_FIXTURE_PATH_UNVERIFIED'}
 $pending=[Collections.Generic.Stack[string]]::new()
 $pending.Push($Project)
 $rows=[Collections.Generic.List[object]]::new()
 while($pending.Count){
  $folder=$pending.Pop()
  foreach($entry in Get-ChildItem -LiteralPath $folder -Force){
   if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'CLEANUP_REPARSE_POINT'}
   if($entry.PSIsContainer){$pending.Push($entry.FullName)}
   else{$rows.Add([pscustomobject]@{path=$entry.FullName.Substring($Project.Length+1);bytes=$entry.Length;sha256=(Get-FileHash -LiteralPath $entry.FullName).Hash})}
  }
 }
 @($rows | Sort-Object path)
}

function Get-StabilityRetirementObservation($Trial,[string]$SessionId) {
 if($Trial.createdHere -ne $true -or $Trial.turn -cne 'done' -or !$Trial.id -or $Trial.id -cin @($Trial.baselineIds) -or
    $Trial.baselineCount -ne @($Trial.baselineIds).Count -or $Trial.workspace -cne ($Trial.id+'::'+$Trial.absoluteProjectPath)){
  throw 'CLEANUP_OWNERSHIP_OR_END_UNVERIFIED'
 }
 $setups=@(Get-StabilitySetupList)
 $setup=@($setups | Where-Object {$_.id -ieq $Trial.id -or $_.path -ieq $Trial.absoluteProjectPath})
 if($setup.Count -ne 1 -or $setup[0].id -cne $Trial.id -or $setup[0].repoId -cne $Trial.id -or
    $setup[0].path -cne $Trial.absoluteProjectPath -or $setup[0].hostId -cne 'local' -or $setup[0].kind -cne 'folder'){
  throw 'CLEANUP_REGISTRATION_IDENTITY_UNVERIFIED'
 }
 $selector='id:'+$Trial.workspace
 $workspace=(Get-StabilityOrcaResult @('worktree','show','--worktree',$selector)).worktree
 $active=(Get-StabilityOrcaResult @('worktree','show','--worktree','active')).worktree
 $current=(Get-StabilityOrcaResult @('worktree','show','--worktree','current')).worktree
 $list=Get-StabilityOrcaResult @('worktree','ps','--limit','100')
 $index=@($list.worktrees | Where-Object worktreeId -CEQ $Trial.workspace)
 if($workspace.id -cne $Trial.workspace -or $workspace.projectHostSetupId -cne $Trial.id -or $workspace.hostId -cne 'local' -or
    $workspace.path -cne $Trial.absoluteProjectPath -or !$workspace.isMainWorktree -or $workspace.branch -or $workspace.head -or
    $workspace.isPinned -or $workspace.comment -or $workspace.parentWorktreeId -or @($workspace.childWorktreeIds | Where-Object {$_}).Count -or
    @($workspace.PSObject.Properties | Where-Object {$_.Name -like 'linked*' -and ($_.Value | Where-Object {$_})}).Count -or
    !$active.id -or !$current.id -or $Trial.workspace -cin @($active.id,$current.id) -or
    $list.truncated -ne $false -or 'local' -cnotin @($list.hostScope.hostIds) -or $index.Count -ne 1 -or
    $index[0].isActive -ne $false -or $index[0].status -cne 'inactive' -or $index[0].bot -or $index[0].botHome -or
    $index[0].path -cne $Trial.absoluteProjectPath -or $index[0].hostId -cne 'local' -or
    $index[0].liveTerminalCount -ne 0 -or $index[0].unverifiableTerminalCount -ne 0 -or $index[0].hasAttachedPty -ne $false -or
    @($list.worktrees | Where-Object {$_.worktreeId -cne $Trial.workspace -and
      ($_.repoId -ieq $Trial.id -or $_.path -ieq $Trial.absoluteProjectPath -or $_.parentWorktreeId -ceq $Trial.workspace -or
       $Trial.workspace -cin @($_.childWorktreeIds))}).Count){throw 'CLEANUP_WORKSPACE_ACTIVE_REFERENCED_OR_UNKNOWN'}
 $agents=Get-StabilityOrcaResult @('agent','list','--worktree',$selector)
 $terminals=Get-StabilityOrcaResult @('terminal','list','--worktree',$selector)
 $sessionRows=@($agents.agents)
 $agent=$sessionRows[0]
 $indexed=@($index[0].agents | Where-Object {$_})
 if($agents.truncated -ne $false -or $sessionRows.Count -ne 1 -or !$agent.orcaSessionId -or $agent.kind -cne 'chat' -or
    $agent.agent -cne 'codex' -or $agent.hostId -cne 'local' -or $agent.worktreeId -cne $Trial.workspace -or
    $agent.state -cne 'done' -or $agent.mainAgentState -cne 'done' -or ($SessionId -and $agent.orcaSessionId -cne $SessionId) -or
    $indexed.Count -ne 1 -or $indexed[0].orcaSessionId -cne $agent.orcaSessionId -or $indexed[0].state -cne 'done' -or
    @($indexed[0].children | Where-Object {$_}).Count -or $terminals.truncated -ne $false -or $terminals.totalCount -ne 0 -or
    @($terminals.terminals | Where-Object {$_}).Count){throw 'CLEANUP_AGENT_OR_TERMINAL_NOT_SETTLED'}
 $detail=Get-StabilityOrcaResult @('agent','show',('orca_session_id:'+$agent.orcaSessionId))
 $place=@($detail.places)
 if($place.Count -ne 1 -or $place[0].state -cne 'done' -or $place[0].mainAgentState -cne 'done' -or
    $place[0].worktreeId -cne $Trial.workspace -or $place[0].hostId -cne 'local'){
  throw 'CLEANUP_AGENT_HAS_OTHER_OR_UNKNOWN_LOCATION'
 }
 # Retain identifying metadata locally, without copying conversation text.
 [pscustomobject]@{setup=$setup[0];workspace=$workspace;agents=@($agent | Select-Object orcaSessionId,kind,agent,state,mainAgentState,worktreeId,hostId,paneKey);
  terminalCount=$terminals.totalCount;setupIds=@($setups.id|Sort-Object);sessionId=$agent.orcaSessionId}
}

function Test-StabilitySavedDetailsRefusal($Response) {
 return $Response.ok -eq $false -and $Response.error.code -ceq 'runtime_error' -and
  $Response.error.message -cmatch '^This project has saved details for [1-9][0-9]* workspace(?:s)?\. Removing it detaches those terminals from Orca and deletes the saved workspace details\. Re-run with --force to remove it anyway\.$'
}

function Assert-StabilityFixtureIdle([string]$Project) {
 $slot=Join-Path $Project '.jh-artifacts/j-harness-core'
 if(@('managed-development.lock','workflow.lock','managed-edit-journal.json','upgrades/upgrade.lock' | Where-Object {
   Test-Path -LiteralPath (Join-Path $slot $_)
 }).Count){throw 'CLEANUP_FIXTURE_HAS_ACTIVE_OR_UNRECONCILED_WORK'}
}

function Invoke-StabilityFixtureRetirement($Trial,[string]$SessionId,[string]$EvidencePath,[string]$EvidenceSha256,
 [string]$PrivateDirectory,[switch]$AllowSavedDetails) {
 $archivedPath=[IO.Path]::GetFullPath($EvidencePath)
 $private=[IO.Path]::GetFullPath($PrivateDirectory)
 $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
 if($archivedPath.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or $private.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or
    $EvidenceSha256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-FileHash -LiteralPath $archivedPath).Hash.ToLowerInvariant() -cne $EvidenceSha256){
  throw 'CLEANUP_EXTERNAL_EVIDENCE_UNVERIFIED'
 }
 New-Item -ItemType Directory -Path $private | Out-Null
 $observation=Get-StabilityRetirementObservation $Trial $SessionId
 $files=@(Get-StabilityFixtureTree $Trial.absoluteProjectPath)
 Assert-StabilityFixtureIdle $Trial.absoluteProjectPath
 $fileJson=ConvertTo-Json -InputObject $files -Depth 4 -Compress
 Save-StabilityPrivateEvidence (Join-Path $private 'before.json') @{trial=$Trial;observation=$observation;files=$files;evidenceSha256=$EvidenceSha256} | Out-Null
 $before=Get-StabilityRetirementObservation $Trial $observation.sessionId
 if(($observation.setupIds -join "`n") -cne ($before.setupIds -join "`n")){throw 'CLEANUP_REGISTRATION_LIST_CHANGED'}
 Assert-StabilityFixtureIdle $Trial.absoluteProjectPath
 if((Get-FileHash -LiteralPath $archivedPath).Hash.ToLowerInvariant() -cne $EvidenceSha256){throw 'CLEANUP_EXTERNAL_EVIDENCE_UNVERIFIED'}
 $response=Invoke-StabilityOrca @('project','setup-delete','--host','local','--setup',$Trial.id)
 Save-StabilityPrivateEvidence (Join-Path $private 'normal-delete.json') $response | Out-Null
 $usedForce=$false
 if($response.ok -ne $true){
  if(!$AllowSavedDetails -or !(Test-StabilitySavedDetailsRefusal $response)){throw 'CLEANUP_UNCLASSIFIED_ORCA_REFUSAL'}
  $rechecked=Get-StabilityRetirementObservation $Trial $observation.sessionId
  Save-StabilityPrivateEvidence (Join-Path $private 'saved-details-recheck.json') $rechecked | Out-Null
  $afterArchive=Get-StabilityRetirementObservation $Trial $observation.sessionId
  if(($before.setupIds -join "`n") -cne ($afterArchive.setupIds -join "`n")){throw 'CLEANUP_REGISTRATION_LIST_CHANGED'}
  Assert-StabilityFixtureIdle $Trial.absoluteProjectPath
  if((Get-FileHash -LiteralPath $archivedPath).Hash.ToLowerInvariant() -cne $EvidenceSha256){throw 'CLEANUP_EXTERNAL_EVIDENCE_UNVERIFIED'}
  $response=Invoke-StabilityOrca @('project','setup-delete','--host','local','--setup',$Trial.id,'--force')
  Save-StabilityPrivateEvidence (Join-Path $private 'saved-details-delete.json') $response | Out-Null
  if($response.ok -ne $true){throw 'CLEANUP_ORCA_SAVED_DETAILS_REMOVAL_REFUSED'}
  $usedForce=$true
 }
 $after=@(Get-StabilitySetupList)
 $expected=@($before.setupIds | Where-Object {$_ -cne $Trial.id})
 if(($expected -join "`n") -cne (@($after.id|Sort-Object) -join "`n") -or ($after|Where-Object {$_.path -ieq $Trial.absoluteProjectPath})){
  throw 'CLEANUP_REGISTRATION_REMOVAL_UNVERIFIED'
 }
 $afterFiles=@(Get-StabilityFixtureTree $Trial.absoluteProjectPath)
 $afterJson=ConvertTo-Json -InputObject $afterFiles -Depth 4 -Compress
 if($fileJson -cne $afterJson -or (Get-FileHash -LiteralPath $archivedPath).Hash.ToLowerInvariant() -cne $EvidenceSha256){
  throw 'CLEANUP_FILE_OR_EVIDENCE_CHANGED'
 }
 Save-StabilityPrivateEvidence (Join-Path $private 'after-registration.json') @{setupIds=@($after.id|Sort-Object);filesUnchanged=$true;evidenceSha256=$EvidenceSha256} | Out-Null
 [pscustomobject]@{registrationRemoved=$true;savedDetailsOnly=$usedForce;setupsBefore=$before.setupIds.Count;setupsAfter=$after.Count;
  filesUnchanged=$true;fixtureBytes=($afterFiles|Measure-Object bytes -Sum).Sum;evidenceSha256=$EvidenceSha256}
}

function Remove-StabilityFixtureFiles([string]$Project) {
 [void](Get-StabilityFixtureTree $Project)
 Assert-StabilityFixtureIdle $Project
 $problem=$null
 try { Remove-Item -LiteralPath $Project -Recurse -Force -ErrorAction Stop }
 catch {
  $kind=$_.Exception.GetType().Name
  $problem=switch($kind){
   'IOException' {'WINDOWS_FIXTURE_IN_USE_OR_IO_ERROR'}
   'UnauthorizedAccessException' {'WINDOWS_FIXTURE_ACCESS_DENIED'}
   default {'WINDOWS_FIXTURE_DELETION_UNCONFIRMED'}
  }
 }
 $present=Test-Path -LiteralPath $Project
 $bytes=0
 if($present){
  try {$bytes=[long]((Get-StabilityFixtureTree $Project | Measure-Object bytes -Sum).Sum)}
  catch {$bytes=$null}
 }
 [pscustomobject]@{filesRemoved=(!$present -and !$problem);fixturePathPresent=$present;remainingBytes=$bytes;fileIssue=$problem}
}
