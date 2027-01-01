param(
 [Parameter(Mandatory=$true)][string]$Archive,
 [Parameter(Mandatory=$true)][string]$CandidateArchive,
 [Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-f]{64}$')][string]$CandidateSha256,
 [Parameter(Mandatory=$true)][string]$PreviousBootstrap,
 [Parameter(Mandatory=$true)][string]$TargetBootstrap,
 [Parameter(Mandatory=$true)][string]$EvidencePath,
 [switch]$UsePublicDownload,
 [ValidateSet("8.6.0","8.6.1","8.6.2","8.6.3","8.6.4","8.6.3-word.1")][string]$TargetVersion="8.6.0",
 [ValidateRange(0,12)][int]$HistoryRuns=0
)

$ErrorActionPreference='Stop'
$utf8=[Text.UTF8Encoding]::new($false)
$target862=$TargetVersion -ceq '8.6.2'
$wordCandidate=$TargetVersion -ceq '8.6.3-word.1'
$wordTarget=$wordCandidate -or $TargetVersion -cin '8.6.3','8.6.4'
if($wordCandidate -and $UsePublicDownload){throw 'LOCAL_WORD_CANDIDATE_REQUIRES_ARCHIVE'}
$previousRelease = if ($TargetVersion -ceq '8.6.4') {
 @{version='8.6.3';zip='2863c3eb263b01e8e368ae347a7fca1269095778709acd566115a23a4a5705b2';
   installer='c7003623d1c446c8a2c29623e2d36b43ade81631485b523948b0d87b04def364';
   manifest='f928bd019dbd69e8177e786ae626e65f0095488eaaf84fdad6730305f63d6c53';
   recovered='V8_6_3_PUBLISHED_RESTORED_VERIFIED'}
} elseif ($wordTarget) {
 @{version='8.6.2';zip='b93830bf976fac692a3636cb6d6faf8a9fd302a96d9033ae21ee57d7813b12a5';
   installer='b4b9215e0b9b7c68c3af1eaaef9f9bae3f33fbe85664776c6fce83fb5defa0ed';
   manifest='a2c00fc33f0803b80a77716108cffa3c3da61221cc9e03746ddc9e7669e01890';
   recovered='V8_6_2_PUBLISHED_RESTORED_VERIFIED'}
} elseif ($target862) {
 @{version='8.6.1';zip='b0212e89465bbcf3fb9e1b006788a4939e17d24ee97deadf0cd09469dfbba5ce';
   installer='134500805b915186f58973861f11362a65be0d4e5909c798f5d926f677b6fe8f';
   manifest='3428e9d24c2c185e35180d6a1f86e72e53acb9aa9edbac109c8ab65813e5bcd2';
   recovered='V8_6_1_PUBLISHED_RESTORED_VERIFIED'}
} elseif ($TargetVersion -ceq '8.6.1') {
 @{ version='8.6.0'; zip='7378750e0a02e166be9cfc1fd6a7b86814bf0675d8b7f256589f959d02f2683d';
    installer='7d0f6700fcebdab81ced089f6965267549dd1e69473217538d1077920e12117c';
    manifest='d3a9e8527d37de80edb590d79616eb769aa2098b7eca4a8ece3ac1ac4bcdc26f';
    recovered='V8_6_0_PUBLISHED_RESTORED_VERIFIED' }
} else {
 @{ version='8.5.1'; zip='fd7ac39088a4d56d1271aa5f5a274ac344878fd186156ae201cad73997ea38ec';
    installer='b4d520c232922c2f2b4a37409838e76c900b35af865988b34aaa61d1a8e8c555';
    manifest='3a047a009e543d5649cc46e0db4d65457ec6ccefff333666c981d44d3d93b360';
    recovered='V8_5_1_PUBLISHED_RESTORED_VERIFIED' }
}
$expectedZip=$previousRelease.zip
$archiveFile=(Get-Item -LiteralPath $Archive).FullName
$candidateFile=(Get-Item -LiteralPath $CandidateArchive).FullName
$previousInstaller=(Get-Item -LiteralPath $PreviousBootstrap).FullName
$targetInstaller=(Get-Item -LiteralPath $TargetBootstrap).FullName
$evidence=[IO.Path]::GetFullPath($EvidencePath)
if((Get-FileHash -LiteralPath $archiveFile).Hash.ToLowerInvariant() -cne $expectedZip){throw 'PUBLISHED_ZIP_HASH_MISMATCH'}
if((Get-FileHash -LiteralPath $previousInstaller).Hash.ToLowerInvariant() -cne $previousRelease.installer){
 throw 'PUBLISHED_PREVIOUS_INSTALLER_HASH_MISMATCH'
}
if($CandidateSha256 -ceq $expectedZip -or (Get-FileHash -LiteralPath $candidateFile).Hash.ToLowerInvariant() -cne $CandidateSha256){
 throw 'CANDIDATE_ZIP_HASH_MISMATCH'
}
$source=(Get-Item -LiteralPath (Join-Path $PSScriptRoot '../..')).FullName
$temp=(Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd('\')
# Recovery stores a full previous runtime under the transaction directory.
# Keep this synthetic root short enough for Windows PowerShell file cleanup.
$root=Join-Path $temp ('jhp-'+[guid]::NewGuid().ToString('N').Substring(0,12))
$candidate=Join-Path $root 'candidate'
$candidateRuntime=Join-Path $root 'candidate/.agents/j-harness'
$data=[ordered]@{previousVersion=$previousRelease.version; archiveSha256=$expectedZip;candidateArchiveSha256=$CandidateSha256;sourceHead=(git -C $source rev-parse HEAD);sourceTree=(git -C $source rev-parse 'HEAD^{tree}');
 host=(Get-CimInstance Win32_OperatingSystem).Caption;historyRuns=$HistoryRuns;cases=@()}
[IO.Directory]::CreateDirectory((Split-Path -Parent $evidence)) | Out-Null
[IO.Directory]::CreateDirectory($root) | Out-Null

function Run-Json($executable,$arguments,$status=0){
 $preference=$ErrorActionPreference
 try {
  $ErrorActionPreference='Continue'
  $output=@(& $executable @arguments 2>&1 | ForEach-Object { $_.ToString() })
  $actual=$LASTEXITCODE
 } finally {$ErrorActionPreference=$preference}
 if($actual -ne $status){throw "UNEXPECTED_EXIT_$actual $($output -join ' ')"}
 return ($output -join "`n")|ConvertFrom-Json
}

function Assert-InstallerRejection($arguments,[string]$reason){
 $preference=$ErrorActionPreference
 try{
  $ErrorActionPreference='Continue'
  $output=@(& powershell.exe @arguments 2>&1 | ForEach-Object { $_.ToString() })
  $actual=$LASTEXITCODE
 }finally{$ErrorActionPreference=$preference}
 if($actual -eq 0 -or ($output -join ' ') -cnotmatch [regex]::Escape($reason)){throw ('EXPECTED_INSTALLER_REJECTION_MISSING_'+$reason)}
 return $reason
}

function Digests($project,$names){
 $result=[ordered]@{}
 foreach($name in $names){$result[$name]=(Get-FileHash -LiteralPath (Join-Path $project $name)).Hash.ToLowerInvariant()}
 return $result
}

function Compare-Digests($expected,$actual){
 if(($expected|ConvertTo-Json -Compress) -cne ($actual|ConvertTo-Json -Compress)){
  $different=@((@($expected.Keys)+@($actual.Keys)) | Sort-Object -Unique | Where-Object {$expected[$_] -cne $actual[$_]})
  throw ('PRESERVED_BYTES_CHANGED: '+($different -join ', '))
 }
}

function Next-GuideDigest($project,$version){
 $guide=[IO.File]::ReadAllText((Join-Path $project 'AGENTS.md'),$utf8)
 $block=[regex]'(?s)<!-- J-HARNESS-PORTABLE:START -->.*?<!-- J-HARNESS-PORTABLE:END -->'
 $oldLabel=[regex]::Escape($previousRelease.version)
 $label=[regex]('(?<=## J Harness Core )'+$oldLabel+'|(?<=\[J Harness v)'+$oldLabel)
 if($block.Matches($guide).Count -ne 1 -or $label.Matches($block.Match($guide).Value).Count -ne 3){throw 'EXPECTED_PUBLISHED_GUIDE_LABELS'}
 # User bytes outside the managed block stay exact.
 $expected=$block.Replace($guide,{
   param($span)
   $body=$label.Replace($span.Value,$version)
   if($version -ceq '8.6.1'){
    $pivot='Skip redundant progress and manual lookups. todo list, todo log <ID>. Keep TODO.md short.'
    $profile="For a requested company Word or PowerPoint format, use './JHarness.cmd templates list' and 'templates show <profile-id>' to verify the registered format. Edit working copies of the verified assets."
    $newline=if($body.Contains("`r`n")){"`r`n"}else{"`n"}
    if(!$body.Contains($pivot)){throw 'MANAGED_GUIDE_PROFILE_POSITION_MISSING'}
    $body=$body.Replace($pivot,$profile+$newline+$pivot)
   }
   $body
 })
 $hash=[Security.Cryptography.SHA256]::Create()
 try {return ([BitConverter]::ToString($hash.ComputeHash($utf8.GetBytes($expected)))).Replace('-','').ToLowerInvariant()}
 finally {$hash.Dispose()}
}

function Get-WordGuideOutsideBlock($project,[switch]$Updated){
 $guide=[IO.File]::ReadAllText((Join-Path $project 'AGENTS.md'),$utf8)
 $block=[regex]'(?s)<!-- J-HARNESS-PORTABLE:START -->.*?<!-- J-HARNESS-PORTABLE:END -->'
 if($block.Matches($guide).Count -ne 1){throw 'EXPECTED_ONE_MANAGED_GUIDE'}
 if($Updated){
  $managed=$block.Match($guide).Value
  if(!$managed.Contains('## J Harness Core '+$TargetVersion) -or
     !$managed.Contains('skills read jh-company-word') -or !$managed.Contains('templates show <profile-id>')){
   throw 'INSTALLED_WORD_GUIDANCE_MISMATCH'
  }
 }
 return $block.Replace($guide,'')
}

function Policies($runtime){
 $folder=Join-Path $runtime 'runtime/policies'
 $names=@(Get-ChildItem -LiteralPath $folder -File -Filter '*.md' | Sort-Object Name | Select-Object -ExpandProperty Name)
 if($names.Count -ne 26){throw 'EXPECTED_26_POLICIES'}
 return Digests $folder $names
}

try {
 $wrong=Join-Path $root 'wrong.zip'
 $untouched=Join-Path $root 'sha-refused'
 [IO.File]::WriteAllText($wrong,'Synthetic invalid package.',$utf8)
 $failure=Run-Json 'powershell.exe' @('-NoProfile','-ExecutionPolicy','Bypass','-File',$targetInstaller,'-Action','Install','-ApproveInstall',
  '-PackagePath',$wrong,'-ProjectPath',$untouched) 2
 if($failure.error -ne 'V8_PACKAGE_SHA256_MISMATCH_NO_FALLBACK' -or (Test-Path -LiteralPath $untouched)){throw 'WRONG_PACKAGE_NOT_REFUSED'}
 $data.wrongZip=$failure.error
 # Use the ZIP reader that handles the published package's Korean filenames on both runners.
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($candidateFile,$candidate)
 $pin=(Get-FileHash -LiteralPath (Join-Path $candidateRuntime 'manifest.json')).Hash.ToLowerInvariant()
 $data.candidateManifest=$pin
 $manifest=Get-Content -LiteralPath (Join-Path $candidateRuntime 'manifest.json') -Raw | ConvertFrom-Json
 if($manifest.version -cne $targetVersion -or $manifest.distributionVersion -cne $targetVersion){throw 'CANDIDATE_VERSION_MISMATCH'}
 if($target862 -or $wordTarget){
  $metadata=Get-Content -LiteralPath (Join-Path $candidateRuntime 'runtime/core/package.json') -Raw | ConvertFrom-Json
  if($metadata.version -cne $manifest.version){throw 'CANDIDATE_GUIDE_CORE_VERSION_MISMATCH'}
  $quickStartPin=(Get-FileHash -LiteralPath (Join-Path $candidate 'README.md')).Hash
  $quickStart=Join-Path $candidate 'JHarness-README.md'
  $quickText=[IO.File]::ReadAllText($quickStart,$utf8)
  if((Get-FileHash -LiteralPath $quickStart).Hash -cne $quickStartPin -or
     !$quickText.StartsWith('# J Harness '+$manifest.version+' Windows x64 ')){throw 'QUICK_START_VERSION_MISMATCH'}
  if($wordCandidate){
   if(!$quickText.Contains('local candidate') -or !$quickText.Contains('Install-JHarnessLocal.ps1') -or
      !$quickText.Contains('manifest SHA-256')){throw 'QUICK_START_LOCAL_CANDIDATE_MISMATCH'}
  }elseif(!$quickText.Contains('[J Harness v'+$manifest.version+']') -or !$quickText.Contains('-Upgrade') -or
           !$quickText.Contains('/v'+$TargetVersion+'/scripts/Install-JHarnessFromGitHub.ps1')){throw 'QUICK_START_RELEASE_ROUTE_MISMATCH'}
  foreach($name in @('PORTABLE.md','PORTABLE-REFERENCE.md')){
   $file=Join-Path $candidateRuntime $name
   $guide=[IO.File]::ReadAllText($file,$utf8)
   $record=@($manifest.files|Where-Object path -CEQ $name)
   if(($guide -split '\r?\n')[0] -cne ('# J Harness '+$manifest.version+' Windows '+[string][char]0xC774+[string][char]0xB3D9+[string][char]0xD615) -or
      $record.Count -ne 1 -or (Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant() -cne $record[0].sha256){throw 'CANDIDATE_GUIDE_TITLE_OR_DIGEST_MISMATCH'}
   $guideVersion=if($wordCandidate){'8.6.2'}else{$TargetVersion}
   if($name -ceq 'PORTABLE-REFERENCE.md' -and (!$guide.Contains('[J Harness v'+$manifest.version+']') -or
      !$guide.Contains('-Upgrade') -or !$guide.Contains('/v'+$guideVersion+'/scripts/Install-JHarnessFromGitHub.ps1') -or
      $guide.Contains('[J Harness v8.6.1]'))){throw 'GUIDE_BADGE_OR_ROUTE_MISMATCH'}
  }
  $data.guideVersion=$metadata.version
 }
 $data.targetVersion=$targetVersion
 $node=Join-Path $candidateRuntime 'vendor/win-x64/node.exe'
 $options=@('-NoProfile','-ExecutionPolicy','Bypass','-File')
 $localInstaller=$options+@((Join-Path $candidate 'Install-JHarnessLocal.ps1'),'-Upgrade')
 $upgradeInstaller=$options+@($targetInstaller,'-Upgrade')
 $oldInstaller=$options+@($previousInstaller)
 $data.candidateEntry='STANDARD_PINNED_BOOTSTRAP'
 $data.publicDownload=[bool]$UsePublicDownload
 if(!$UsePublicDownload){
  $upgradeInstaller+=@('-PackagePath',$candidateFile)
  $oldInstaller+=@('-PackagePath',$archiveFile)
 }
 if($wordCandidate){
  $upgradeInstaller=$localInstaller+@('-LocalCandidate','-ExpectedManifestSha256',$pin)
  $data.candidateEntry='LOCAL_CANDIDATE_MANIFEST_PIN'
 }
 $upgrade=Join-Path $candidateRuntime 'upgrade.mjs'
 $fault=Join-Path $root 'interrupt.mjs'
 [IO.File]::WriteAllText($fault,@'
import fs from 'node:fs';
import path from 'node:path';
import {syncBuiltinESMExports} from 'node:module';
const binding=path.resolve(process.argv[3],'.ai','harness-project.json');
const rename=fs.renameSync;
fs.renameSync=(source,target)=>{
 if(path.resolve(target)===binding&&source.endsWith('0.after'))process.exit(77);
 return rename(source,target);
};
syncBuiltinESMExports();
'@,$utf8)
 $faultUrl=[Uri]::new($fault).AbsoluteUri
 foreach($mode in 'repeat','recover'){
  $project=Join-Path $root ($mode.Substring(0,3)+' '+[char]0xD55C+[char]0xAE00)
  foreach($folder in 'src','tests'){[IO.Directory]::CreateDirectory((Join-Path $project $folder)) | Out-Null}
  $inputs=[ordered]@{'README.md'='This synthetic project exercises the published Windows package transition and checks that the existing workflow and guide are preserved.';'AGENTS.md'='Keep this project rule including its literal [J Harness v8.5.1] example.';
   'src/value.mjs'='export const value = 90;';'tests/value.mjs'="import assert from 'node:assert/strict'; import {value} from '../src/value.mjs'; assert.equal(value,90);"}
  foreach($entry in $inputs.GetEnumerator()){[IO.File]::WriteAllText((Join-Path $project $entry.Key),$entry.Value,$utf8)}
  $installed=Run-Json 'powershell.exe' ($oldInstaller+@('-Action','Install','-ApproveInstall','-ProjectPath',$project))
  if($installed.result -ne 'V8_PROJECT_INSTALL_COMPLETE' -or $installed.effective -ne 'READY_LOCAL'){throw 'PUBLISHED_INSTALL_FAILED'}
  [IO.File]::WriteAllText((Join-Path $project '.ai/harness-develop.json'),'{"client":"codex","editable":["src/value.mjs"],"check":"tests/value.mjs","acceptance":"Returns 90.","review":"required","reviewerModel":{"mode":"inherit"}}',$utf8)
  $runtime=Join-Path $project '.agents/j-harness'
  $projectNode=Join-Path $runtime 'vendor/win-x64/node.exe'
  $entry=@((Join-Path $runtime 'portable.mjs'),'--project',$project)
  $previous=(Get-FileHash -LiteralPath (Join-Path $runtime 'manifest.json')).Hash.ToLowerInvariant()
  if($previous -cne $previousRelease.manifest){throw 'PUBLISHED_PREVIOUS_MANIFEST_MISMATCH'}
  $policies=Policies $runtime
  $history='.jh-artifacts/j-harness-core/workflow.json'
  $events='.jh-artifacts/j-harness-core/events.jsonl'
  $controls=@('AGENTS.md','README.md','.ai/harness-develop.json','src/value.mjs','tests/value.mjs',$history)
  $completed=@()
  if($HistoryRuns){
   $controls+=@($events)
   [IO.File]::AppendAllText((Join-Path $project 'README.md'),"`nLocal policy: retain the registered acceptance check and independent reviewer configuration.`n",$utf8)
   for($index=1;$index -le $HistoryRuns;$index++){
    $round=Run-Json $projectNode ($entry+@('begin',"Correct the display note for historical check $index"))
    Run-Json $projectNode ($entry+@('advance','plan','--note','The registered calculation still returns 90','--scope','src/value.mjs','--test-file','tests/value.mjs','--',$projectNode,'tests/value.mjs')) | Out-Null
    Run-Json $projectNode ($entry+@('advance','implement')) | Out-Null
    [IO.File]::AppendAllText((Join-Path $project 'src/value.mjs'),"`n// Historical note $index.`n",$utf8)
    $todo=(Run-Json $projectNode ($entry+@('todo','list'))).active.id
    $closed=Run-Json $projectNode ($entry+@('verify','--finish',$todo,'--',$projectNode,'tests/value.mjs'))
    if($closed.result -ne 'COMPLETE_LOCAL_VERIFIED' -or !$round.runId){throw 'HISTORICAL_TODO_NOT_COMPLETED'}
    if($round.runId -cin $completed){throw 'HISTORICAL_TODO_RUN_DUPLICATED'}
    $completed+=@($round.runId)
   }
  }
  $oldControls=$controls+@('.ai/harness-project.json','.agents/j-harness/manifest.json')
  if($target862 -or $wordTarget){
   $profile='.ai/templates/synthetic-company'
   New-Item -ItemType Directory -Path (Join-Path $project $profile) | Out-Null
   $document=Join-Path $project ($profile+'/sample.docx')
   [IO.File]::WriteAllText($document,'Synthetic profile bytes',$utf8)
   $docHash=(Get-FileHash -LiteralPath $document).Hash.ToLowerInvariant()
   [IO.File]::WriteAllText((Join-Path $project ($profile+'/profile.json')),
    (@{schema=1;title='Synthetic company format';aliases=@('sample');assets=@(@{file='sample.docx';sha256=$docHash})}|ConvertTo-Json -Depth 5),$utf8)
   $templateBefore=Run-Json $projectNode ($entry+@('templates','show','synthetic-company'))
   $profileFiles=@(($profile+'/sample.docx'),($profile+'/profile.json'))
   $oldControls+=$profileFiles
   $controls+=$profileFiles
  }
  $beforeRejections=Digests $project $oldControls
  $candidateArgs=$upgradeInstaller+@('-ProjectPath',$project)
  $previousManifest=Join-Path $runtime 'manifest.json'
  $publishedBytes=[IO.File]::ReadAllBytes($previousManifest)
  try {
   [IO.File]::AppendAllText($previousManifest,[Environment]::NewLine,$utf8)
   $unrecognized=Assert-InstallerRejection ($candidateArgs+@('-Action','Plan')) 'PINNED_PORTABLE_UPGRADE_SOURCE_REQUIRED'
  } finally {[IO.File]::WriteAllBytes($previousManifest,$publishedBytes)}
  $wrongPin=Assert-InstallerRejection ($localInstaller+@('-ProjectPath',$project,'-Action','Plan','-ExpectedManifestSha256',('0'*64))) 'APPROVED_PACKAGE_MANIFEST_MISMATCH'
  Compare-Digests $beforeRejections (Digests $project $oldControls)
  Run-Json $projectNode ($entry+@('begin','Correct the display label for the synthetic amount')) | Out-Null
  Run-Json $projectNode ($entry+@('advance','plan','--note','The registered calculation returns 90','--scope','src/value.mjs','--test-file','tests/value.mjs','--',$projectNode,'tests/value.mjs')) | Out-Null
  Run-Json $projectNode ($entry+@('advance','implement')) | Out-Null
  [IO.File]::AppendAllText((Join-Path $project 'src/value.mjs'),"`n// Unit display.`n",$utf8)
  $active=Digests $project $oldControls
  $held=Assert-InstallerRejection ($candidateArgs+@('-Action','Install','-ApproveInstall')) 'ACTIVE_TODO_REQUIRES_STABLE_CHECKPOINT'
  Compare-Digests $active (Digests $project $oldControls)
  $todo=(Run-Json $projectNode ($entry+@('todo','list'))).active.id
  $finished=Run-Json $projectNode ($entry+@('verify','--finish',$todo,'--',$projectNode,'tests/value.mjs'))
  if($finished.result -cne 'COMPLETE_LOCAL_VERIFIED'){throw 'CHECKPOINT_TODO_NOT_COMPLETED'}
  $checkpoint=Digests $project $oldControls
  $preview=Run-Json 'powershell.exe' ($candidateArgs+@('-Action','Plan'))
  if($preview.result -ne 'PLAN_ONLY_NOT_UPGRADED' -or $preview.manifestSha256 -cne $pin -or
     $preview.previousProductVersion -cne $previousRelease.version -or $preview.productVersion -cne $targetVersion){throw 'CHECKPOINT_PLAN_FAILED'}
  $repeat=$null
  $nextGuide=if($wordTarget){$null}else{Next-GuideDigest $project $targetVersion}
  $ownerGuide=if($wordTarget){Get-WordGuideOutsideBlock $project}
  $reapplied=$null
  if($mode -eq 'repeat'){
   $after=Run-Json 'powershell.exe' ($candidateArgs+@('-Action','Install','-ApproveInstall'))
   if($after.result -ne 'V8_PROJECT_UPGRADE_COMPLETE'){throw 'UPGRADE_FAILED'}
   $repeat=Run-Json 'powershell.exe' ($candidateArgs+@('-Action','Install','-ApproveInstall'))
   if($repeat.result -ne 'ALREADY_CURRENT'){throw 'REPEAT_NOT_IDEMPOTENT'}
   if((Get-FileHash -LiteralPath (Join-Path $runtime 'manifest.json')).Hash.ToLowerInvariant() -cne $pin){throw 'REPEAT_MANIFEST_CHANGED'}
   $keys=$controls
  }else{
   $faultArguments=@('--import',$faultUrl,$upgrade,'Install',$project)
   if($wordCandidate){$faultArguments+=@('--local-candidate',$pin)}
   & $node @faultArguments | Out-Null
   if($LASTEXITCODE -ne 77 -or (Get-FileHash -LiteralPath (Join-Path $runtime 'manifest.json')).Hash.ToLowerInvariant() -cne $pin){throw 'INTERRUPTED_ACTIVATION_NOT_OBSERVED'}
   $after=Run-Json 'powershell.exe' ($candidateArgs+@('-Action','Recover','-ApproveInstall'))
   if($after.result -cne $previousRelease.recovered){throw 'PUBLISHED_ROLLBACK_FAILED'}
   if((Get-FileHash -LiteralPath (Join-Path $runtime 'manifest.json')).Hash.ToLowerInvariant() -cne $previous){throw 'RECOVERED_MANIFEST_CHANGED'}
   $keys=$oldControls
  }
  $actual=Digests $project $keys
  $expected=[ordered]@{}
  foreach($key in $keys){$expected[$key]=$checkpoint[$key]}
  if($mode -eq 'repeat'){
   if($wordTarget){
    if((Get-WordGuideOutsideBlock $project -Updated) -cne $ownerGuide){throw 'USER_GUIDANCE_CHANGED'}
    $nextGuide=$actual['AGENTS.md']
   }
   $expected['AGENTS.md']=$nextGuide
  }
  Compare-Digests $expected $actual
  Compare-Digests $policies (Policies $runtime)
  $status=Run-Json (Join-Path $project 'JHarness.cmd') @('status')
  if($status.effective -ne 'READY_LOCAL'){throw 'PROJECT_NOT_READY'}
  $historyEvidence=$null
  if($HistoryRuns){
   $ledger=Join-Path $project $events
   $records=@([IO.File]::ReadAllLines($ledger) | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json })
   foreach($run in $completed){
    $todoEvents=@($records | Where-Object {$_.runId -ceq $run -and $_.kind -ceq 'todo_updated' -and $_.action -ceq 'done'})
    $handoffs=@($records | Where-Object {$_.runId -ceq $run -and $_.kind -ceq 'handoff' -and $_.result -ceq 'COMPLETE_LOCAL_VERIFIED'})
    if($todoEvents.Count -ne 1 -or $handoffs.Count -ne 1){throw 'HISTORICAL_TODO_RECORD_MISSING_OR_DUPLICATED'}
   }
   $historyEvidence=[ordered]@{completedTodos=$completed.Count;completedHandoffs=$completed.Count;
    ledgerRecords=$records.Count;ledgerBytes=(Get-Item -LiteralPath $ledger).Length;ledgerSha256=$actual[$events]}
  }
  if($mode -eq 'recover'){
   $reapplied=Run-Json 'powershell.exe' ($candidateArgs+@('-Action','Install','-ApproveInstall'))
   if($reapplied.result -cne 'V8_PROJECT_UPGRADE_COMPLETE' -or $reapplied.manifestSha256 -cne $pin -or $reapplied.effective -cne 'READY_LOCAL'){
    throw 'REAPPLY_AFTER_RECOVERY_FAILED'
   }
   $expectedAfterReapply=[ordered]@{}
   foreach($key in $controls){$expectedAfterReapply[$key]=$checkpoint[$key]}
   $afterReapply=Digests $project $controls
   if($wordTarget){
    if((Get-WordGuideOutsideBlock $project -Updated) -cne $ownerGuide){throw 'USER_GUIDANCE_CHANGED_AFTER_REAPPLY'}
    $nextGuide=$afterReapply['AGENTS.md']
   }
   $expectedAfterReapply['AGENTS.md']=$nextGuide
   Compare-Digests $expectedAfterReapply $afterReapply
   Compare-Digests $policies (Policies $runtime)
  }
  if($target862 -or $wordTarget){
   $installedQuickStart=Join-Path $project 'JHarness-README.md'
   $candidateStatus=Run-Json (Join-Path $project 'JHarness.cmd') @('status')
   if((Get-FileHash -LiteralPath $installedQuickStart).Hash -cne $quickStartPin -or
      $candidateStatus.version -cne $manifest.version -or $candidateStatus.effective -cne 'READY_LOCAL'){
    throw 'INSTALLED_CANDIDATE_GUIDE_OR_VERSION_MISMATCH'
   }
   $templateAfter=Run-Json (Join-Path $project 'JHarness.cmd') @('templates','show','synthetic-company')
   if($templateAfter.scope -cne 'project' -or $templateAfter.assets[0].sha256 -cne $docHash -or
      $templateAfter.assets[0].sha256 -cne $templateBefore.assets[0].sha256){throw 'COMPANY_TEMPLATE_PROFILE_NOT_PRESERVED'}
   if($wordTarget){
    $skill=Run-Json (Join-Path $project 'JHarness.cmd') @('skills','read','jh-company-word')
    if($skill.kind -cne 'BUILTIN' -or !$skill.content.Contains('profile-status')){throw 'UPDATED_WORD_SKILL_NOT_AVAILABLE'}
   }
  }
  $data.cases+=@([ordered]@{mode=$mode;originalManifest=$previous;held=$held;activeOriginal=$active;activeUnchanged=$true;
   wrongPinRejected=$wrongPin;unrecognizedPredecessorRejected=$unrecognized;
   checkpoint=$preview.result;result=$after.result;repeat=$repeat.result;reapplied=$reapplied.result;ready=$status.effective;policyCount=26;policyDigests=$policies;
   publishedInstall=$installed.result;historicalCompleted=$completed.Count;history=$historyEvidence;companyProfilePreserved=($target862 -or $wordTarget);
   original=$checkpoint;expected=$expected;preserved=$actual})
 }
} catch {
 $data.failure=$_.Exception.Message
 throw
} finally {
 $data.cleanup='PENDING'
 $sealed=$data|ConvertTo-Json -Depth 12
 [IO.File]::WriteAllText($evidence,$sealed,$utf8)
 if([IO.File]::ReadAllText($evidence,$utf8) -cne $sealed){throw 'TRANSITION_EVIDENCE_READBACK_FAILED'}
 $item=Get-Item -LiteralPath $root
 if($item.FullName -cne $root -or (Split-Path -Parent $item.FullName) -cne $temp -or
    $item.Name -cnotmatch '^jhp-[0-9a-f]{12}$' -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){
  throw 'TRANSITION_CLEANUP_PATH_UNVERIFIED'
 }
 Remove-Item -LiteralPath $item.FullName -Recurse -Force
 if(Test-Path -LiteralPath $root){throw 'TRANSITION_CLEANUP_INCOMPLETE'}
 $data.cleanup='REMOVED'
 [IO.File]::WriteAllText($evidence,($data|ConvertTo-Json -Depth 12),$utf8)
}
