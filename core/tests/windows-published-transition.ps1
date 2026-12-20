param(
 [Parameter(Mandatory=$true)][string]$Archive,
 [Parameter(Mandatory=$true)][string]$EvidencePath,
 [ValidateRange(0,5)][int]$HistoryRuns=0
)

$ErrorActionPreference='Stop'
$utf8=[Text.UTF8Encoding]::new($false)
$expectedZip='fd7ac39088a4d56d1271aa5f5a274ac344878fd186156ae201cad73997ea38ec'
$archiveFile=(Get-Item -LiteralPath $Archive).FullName
$evidence=[IO.Path]::GetFullPath($EvidencePath)
if((Get-FileHash -LiteralPath $archiveFile).Hash.ToLowerInvariant() -cne $expectedZip){throw 'PUBLISHED_ZIP_HASH_MISMATCH'}
$source=(Get-Item -LiteralPath (Join-Path $PSScriptRoot '../..')).FullName
$node=(Get-Command node.exe).Source
$temp=(Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd('\')
# Recovery stores a full previous runtime under the transaction directory.
# Keep this synthetic root short enough for Windows PowerShell file cleanup.
$root=Join-Path $temp ('jhp-'+[guid]::NewGuid().ToString('N').Substring(0,12))
$official=Join-Path $root 'official'
$candidateRuntime=Join-Path $root 'candidate/.agents/j-harness'
$data=[ordered]@{archiveSha256=$expectedZip;sourceHead=(git -C $source rev-parse HEAD);sourceTree=(git -C $source rev-parse 'HEAD^{tree}');
 host=(Get-CimInstance Win32_OperatingSystem).Caption;historyRuns=$HistoryRuns;cases=@()}
[IO.Directory]::CreateDirectory((Split-Path -Parent $evidence)) | Out-Null
[IO.Directory]::CreateDirectory($official) | Out-Null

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

function Digests($project,$names){
 $result=[ordered]@{}
 foreach($name in $names){$result[$name]=(Get-FileHash -LiteralPath (Join-Path $project $name)).Hash.ToLowerInvariant()}
 return $result
}

function Compare-Digests($expected,$actual){
 if(($expected|ConvertTo-Json -Compress) -cne ($actual|ConvertTo-Json -Compress)){throw 'PRESERVED_BYTES_CHANGED'}
}

function Policies($runtime){
 $folder=Join-Path $runtime 'runtime/policies'
 $names=@(Get-ChildItem -LiteralPath $folder -File -Filter '*.md' | Sort-Object Name | Select-Object -ExpandProperty Name)
 if($names.Count -ne 26){throw 'EXPECTED_26_POLICIES'}
 return Digests $folder $names
}

try {
 $bootstrap=Join-Path $source 'scripts/Install-JHarnessFromGitHub.ps1'
 $wrong=Join-Path $root 'wrong.zip'
 $untouched=Join-Path $root 'sha-refused'
 [IO.File]::WriteAllText($wrong,'Synthetic invalid package.',$utf8)
 $failure=Run-Json 'powershell.exe' @('-NoProfile','-File',$bootstrap,'-Action','Install','-ApproveInstall',
  '-PackagePath',$wrong,'-ProjectPath',$untouched) 2
 if($failure.error -ne 'V8_PACKAGE_SHA256_MISMATCH_NO_FALLBACK' -or (Test-Path -LiteralPath $untouched)){throw 'WRONG_PACKAGE_NOT_REFUSED'}
 $data.wrongZip=$failure.error
 # Use the ZIP reader that handles the published package's Korean filenames on both runners.
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($archiveFile,$official)
 $vendor=Join-Path $official '.agents/j-harness/vendor/win-x64'
 $candidate=Split-Path -Parent (Split-Path -Parent $candidateRuntime)
 [IO.Directory]::CreateDirectory($candidate) | Out-Null
 Get-ChildItem -LiteralPath $official -File | Copy-Item -Destination $candidate
 & $node (Join-Path $source 'core/portable/build-runtime.mjs') $candidateRuntime (Join-Path $vendor 'node.exe') (Join-Path $vendor 'LICENSE') | Out-Null
 if($LASTEXITCODE){throw 'CANDIDATE_BUILD_FAILED'}
 $pin=(Get-FileHash -LiteralPath (Join-Path $candidateRuntime 'manifest.json')).Hash.ToLowerInvariant()
 $data.candidateManifest=$pin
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
  $inputs=[ordered]@{'README.md'='This synthetic project exercises the published Windows package transition and checks that the existing workflow and guide are preserved.';'AGENTS.md'='Keep this project rule.';
   'src/value.mjs'='export const value = 90;';'tests/value.mjs'="import assert from 'node:assert/strict'; import {value} from '../src/value.mjs'; assert.equal(value,90);"}
  foreach($entry in $inputs.GetEnumerator()){[IO.File]::WriteAllText((Join-Path $project $entry.Key),$entry.Value,$utf8)}
  $installed=Run-Json 'powershell.exe' @('-NoProfile','-File',$bootstrap,'-Action','Install','-ApproveInstall',
   '-PackagePath',$archiveFile,'-ProjectPath',$project)
  if($installed.result -ne 'V8_PROJECT_INSTALL_COMPLETE' -or $installed.effective -ne 'READY_LOCAL'){throw 'PUBLISHED_INSTALL_FAILED'}
  [IO.File]::WriteAllText((Join-Path $project '.ai/harness-develop.json'),'{"client":"codex","editable":["src/value.mjs"],"check":"tests/value.mjs","acceptance":"Returns 90.","review":"required","reviewerModel":{"mode":"inherit"}}',$utf8)
  $runtime=Join-Path $project '.agents/j-harness'
  $projectNode=Join-Path $runtime 'vendor/win-x64/node.exe'
  $entry=@((Join-Path $runtime 'portable.mjs'),'--project',$project)
  $previous=(Get-FileHash -LiteralPath (Join-Path $runtime 'manifest.json')).Hash.ToLowerInvariant()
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
  Run-Json $projectNode ($entry+@('begin','Correct the display label for the synthetic amount')) | Out-Null
  Run-Json $projectNode ($entry+@('advance','plan','--note','The registered calculation returns 90','--scope','src/value.mjs','--test-file','tests/value.mjs','--',$projectNode,'tests/value.mjs')) | Out-Null
  Run-Json $projectNode ($entry+@('advance','implement')) | Out-Null
  [IO.File]::AppendAllText((Join-Path $project 'src/value.mjs'),"`n// Unit display.`n",$utf8)
  $active=Digests $project $oldControls
  $hold=Run-Json $node @($upgrade,'Install',$project,'--local-candidate',$pin) 2
  if($hold.reason -ne 'ACTIVE_TODO_REQUIRES_STABLE_CHECKPOINT'){throw 'ACTIVE_TODO_NOT_HELD'}
  Compare-Digests $active (Digests $project $oldControls)
  $todo=(Run-Json $projectNode ($entry+@('todo','list'))).active.id
  $finished=Run-Json $projectNode ($entry+@('verify','--finish',$todo,'--',$projectNode,'tests/value.mjs'))
  if($finished.result -cne 'COMPLETE_LOCAL_VERIFIED'){throw 'CHECKPOINT_TODO_NOT_COMPLETED'}
  $checkpoint=Digests $project $oldControls
  $preview=Run-Json $node @($upgrade,'Plan',$project,'--local-candidate',$pin)
  if($preview.result -ne 'PLAN_ONLY_NOT_UPGRADED'){throw 'CHECKPOINT_PLAN_FAILED'}
  $repeat=$null
  if($mode -eq 'repeat'){
   $after=Run-Json $node @($upgrade,'Install',$project,'--local-candidate',$pin)
   if($after.result -ne 'V8_PROJECT_UPGRADE_COMPLETE'){throw 'UPGRADE_FAILED'}
   $repeat=Run-Json $node @($upgrade,'Install',$project,'--local-candidate',$pin)
   if($repeat.result -ne 'ALREADY_CURRENT'){throw 'REPEAT_NOT_IDEMPOTENT'}
   $keys=$controls
  }else{
   & $node --import $faultUrl $upgrade Install $project --local-candidate $pin | Out-Null
   if($LASTEXITCODE -ne 77 -or (Get-FileHash -LiteralPath (Join-Path $runtime 'manifest.json')).Hash.ToLowerInvariant() -cne $pin){throw 'INTERRUPTED_ACTIVATION_NOT_OBSERVED'}
   $after=Run-Json $node @($upgrade,'Recover',$project,'--local-candidate',$pin)
   if($after.result -ne 'V8_5_1_PUBLISHED_RESTORED_VERIFIED'){throw 'PUBLISHED_ROLLBACK_FAILED'}
   $keys=$oldControls
  }
  $actual=Digests $project $keys
  $expected=[ordered]@{}
  foreach($key in $keys){$expected[$key]=$checkpoint[$key]}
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
  $data.cases+=@([ordered]@{mode=$mode;originalManifest=$previous;held=$hold.reason;activeOriginal=$active;activeUnchanged=$true;
   checkpoint=$preview.result;result=$after.result;repeat=$repeat.result;ready=$status.effective;policyCount=26;policyDigests=$policies;
   publishedInstall=$installed.result;historicalCompleted=$completed.Count;history=$historyEvidence;original=$expected;preserved=$actual})
 }
} catch {
 $data.failure=$_.Exception.Message
 throw
} finally {
 $data.cleanup='PENDING'
 [IO.File]::WriteAllText($evidence,($data|ConvertTo-Json -Depth 12),$utf8)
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
