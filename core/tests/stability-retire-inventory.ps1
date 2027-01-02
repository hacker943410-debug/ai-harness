param(
 [Parameter(Mandatory=$true)][string]$PriorRun,
 [Parameter(Mandatory=$true)][string]$RetirementEvidence,
 [Parameter(Mandatory=$true)][ValidateSet('First','Remaining')][string]$Phase
)

$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'stability-cleanup.ps1')
$prior=[IO.Path]::GetFullPath($PriorRun)
$output=[IO.Path]::GetFullPath($RetirementEvidence)
$published=Join-Path $prior 'submission-verified'
$inventory=Get-Content -LiteralPath (Join-Path $prior 'registration-inventory-verified-local.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$trials=@($inventory.registrations | Where-Object createdHere)
if($trials.Count -ne 23 -or @($trials.id | Sort-Object -Unique).Count -ne 23){throw 'CLEANUP_PRIOR_OWN_INVENTORY_MISMATCH'}
$manifestFile=Join-Path $published 'EVIDENCE_SHA256SUMS.txt'
$manifestDigest=(Get-FileHash -LiteralPath $manifestFile).Hash.ToLowerInvariant()
if($manifestDigest -cne '31daefc82da540b60ff1f53a0c862ece50aeacae83963f9015f9cd07172e2830'){
 throw 'CLEANUP_PRIOR_EVIDENCE_INDEX_MISMATCH'
}
$digests=@{}
foreach($entry in [IO.File]::ReadAllLines($manifestFile)){
 if($entry -cnotmatch '^([a-f0-9]{64})  ([a-zA-Z0-9_.\-/]+)$' -or $Matches[2] -match '(^|/)\.\.(/|$)'){
  throw 'CLEANUP_PRIOR_EVIDENCE_INDEX_INVALID'
 }
 $digests.Add($Matches[2],$Matches[1])
}
if($digests.Count -ne 49){throw 'CLEANUP_PRIOR_EVIDENCE_INDEX_MISMATCH'}
foreach($name in $digests.Keys){
 if((Get-FileHash -LiteralPath (Join-Path $published $name)).Hash.ToLowerInvariant() -cne $digests[$name]){
  throw 'CLEANUP_PRIOR_EVIDENCE_MISMATCH'
 }
}
$first=@($trials | Where-Object {$_.phase -ceq 'candidate-verified-evidence' -and $_.trial -ceq 'orca-optin-ordinary-1'})
if($first.Count -ne 1){throw 'CLEANUP_PILOT_IDENTITY_UNVERIFIED'}
$first=$first[0]
$setups=@(Get-StabilitySetupList)
$protected=@($setups | Where-Object {$_.id -cnotin @($trials.id)} | Sort-Object id)
$protectedJson=ConvertTo-Json -InputObject @($protected) -Depth 12 -Compress
if($protected.Count -ne 8){throw 'CLEANUP_PROTECTED_INVENTORY_MISMATCH'}
if(!(Test-Path -LiteralPath $output)){New-Item -ItemType Directory -Path $output | Out-Null}
$pilotFile=Join-Path $output 'pilot.json'
if($Phase -ceq 'First'){
 if($setups.Count -ne 31 -or (Test-Path -LiteralPath $pilotFile)){throw 'CLEANUP_PILOT_INVENTORY_MISMATCH'}
 Save-StabilityPrivateEvidence (Join-Path $output 'protected.json') @{protected=$protected;priorEvidenceSha256=$manifestDigest} | Out-Null
 $targets=@($first)
}else{
 $pilot=Get-Content -LiteralPath $pilotFile -Raw -Encoding UTF8 | ConvertFrom-Json
 $started=Get-Content -LiteralPath (Join-Path $output 'protected.json') -Raw -Encoding UTF8 | ConvertFrom-Json
 if($pilot.registrationRemoved -ne $true -or $pilot.filesUnchanged -ne $true -or $pilot.setupsBefore -ne 31 -or
    $pilot.setupsAfter -ne 30 -or $setups.Count -ne 30 -or $first.id -cin @($setups.id) -or
    (ConvertTo-Json -InputObject @($started.protected) -Depth 12 -Compress) -cne $protectedJson){
  throw 'CLEANUP_PILOT_GATE_UNPROVEN'
 }
 $targets=@($trials | Where-Object id -CNE $first.id)
}

$results=@(foreach($trial in $targets){
 $currentProtected=@(Get-StabilitySetupList | Where-Object {$_.id -cnotin @($trials.id)} | Sort-Object id)
 if((ConvertTo-Json -InputObject $currentProtected -Depth 12 -Compress) -cne $protectedJson){throw 'CLEANUP_PROTECTED_INVENTORY_CHANGED'}
 if($trial.phase -cnotin @('baseline-evidence','candidate-initial-evidence','candidate-final-evidence','candidate-verified-evidence') -or
    $trial.trial -cnotmatch '^orca-(default|optin)-(ordinary|precise|simple|complex)-[1-5]$'){throw 'CLEANUP_CREATION_RECORD_MISMATCH'}
 $label=$trial.phase+'/'+$trial.trial
 $localFile=Join-Path $prior ($label+'-local-registration.json')
 $creation=Get-Content -LiteralPath $localFile -Raw -Encoding UTF8 | ConvertFrom-Json
 if($creation.setup -cne $trial.id -or $creation.project -cne $trial.absoluteProjectPath -or $creation.workspace -cne $trial.workspace -or
    $creation.baselineCount -ne $trial.baselineCount -or (Compare-Object @($creation.baselineIds) @($trial.baselineIds))){
   throw 'CLEANUP_CREATION_RECORD_MISMATCH'
 }
 $receipt='evidence/'+$label+'.json'
 $archived=Join-Path $published $receipt
 $run=Get-Content -LiteralPath $archived -Raw -Encoding UTF8 | ConvertFrom-Json
 if($run.session -cne 'done'){throw 'CLEANUP_ARCHIVED_TURN_UNSETTLED'}
 if($run.receiptSha256){
  $source=Join-Path $trial.absoluteProjectPath '.jh-artifacts/j-harness-core/managed-development.json'
  if((Get-FileHash -LiteralPath $source).Hash.ToLowerInvariant() -cne $run.receiptSha256){throw 'CLEANUP_ARCHIVED_RECEIPT_MISMATCH'}
 }
 $result=[ordered]@{phase=$trial.phase;trial=$trial.trial;priorReason=$trial.cleanupIssue;registrationRemoved=$false;filesRemoved=$false;fixtureBytes=$trial.remainingBytes}
 try {
  $retired=Invoke-StabilityFixtureRetirement $trial '' $archived $digests[$receipt] (Join-Path $output ($label.Replace('/','-'))) -AllowSavedDetails
  foreach($field in $retired.PSObject.Properties){$result[$field.Name]=$field.Value}
  # Check the full pre/post pilot result and protected list before considering
  # these files or another registration eligible for removal.
  $afterProtected=@(Get-StabilitySetupList | Where-Object {$_.id -cnotin @($trials.id)} | Sort-Object id)
  if((ConvertTo-Json -InputObject $afterProtected -Depth 12 -Compress) -cne $protectedJson){throw 'CLEANUP_PROTECTED_INVENTORY_CHANGED'}
  $files=Remove-StabilityFixtureFiles $trial.absoluteProjectPath
  foreach($field in $files.PSObject.Properties){$result[$field.Name]=$field.Value}
 }catch{
  $result.issue=if($_.Exception.Message -cmatch '^CLEANUP_[A-Z_]+$'){$_.Exception.Message}else{'CLEANUP_UNCLASSIFIED_FAILURE'}
  if($result.registrationRemoved -or $result.issue -in @('CLEANUP_REGISTRATION_REMOVAL_UNVERIFIED','CLEANUP_FILE_OR_EVIDENCE_CHANGED')){throw}
 }
 $entry=[pscustomobject]$result
 if($Phase -ceq 'First'){Save-StabilityPrivateEvidence $pilotFile $entry | Out-Null}
 else{Save-StabilityPrivateEvidence (Join-Path $output ($label.Replace('/','-')+'-result.json')) $entry | Out-Null}
 $entry
})
$latest=@(Get-StabilitySetupList)
[pscustomobject]@{phase=$Phase;setupsBefore=$setups.Count;setupsAfter=$latest.Count;presentOwned=@($latest|Where-Object id -CIn @($trials.id)).Count;results=$results}
