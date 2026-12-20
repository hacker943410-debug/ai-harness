param([Parameter(Mandatory=$true)][string]$EvidenceDirectory,[switch]$RemoveSavedDetails)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$utf8 = [Text.UTF8Encoding]::new($false)
$orcaCli = if ($env:ORCA_CLI_COMMAND) { $env:ORCA_CLI_COMMAND } else { 'orca.exe' }
$evidence = [IO.Path]::GetFullPath($EvidenceDirectory)
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
if ($evidence.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase)) { throw 'The evidence directory must be outside the temporary directory.' }
$project = Join-Path $temp ('jh86-orca-live-' + [Guid]::NewGuid().ToString('N'))
$run = Join-Path $evidence ([IO.Path]::GetFileName($project))
New-Item -ItemType Directory -Path $project,$run | Out-Null

function Save-Evidence($Name,$Value) {
  $file = Join-Path $run $Name
  [IO.File]::WriteAllText($file,($Value | ConvertTo-Json -Depth 40)+[Environment]::NewLine,$utf8)
}

function Invoke-OrcaJson {
  $output = & $orcaCli @args --environment local --json
  $exit = $LASTEXITCODE
  $json = $output | ConvertFrom-Json
  if ($exit -ne 0 -or !$json.ok) { throw "Orca command refused: $($json.error.code)" }
  $json.result
}

function Invoke-LocalNode {
  & node @args | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Node command exited $LASTEXITCODE" }
}

function Get-Setups { @( (Invoke-OrcaJson project setups --host local).setups ) }

function Assert-SettledSetup($Id,$Path,$KnownSession,$PriorIds) {
  $expected = $Id+'::'+$Path
  $target = @(Get-Setups | Where-Object id -EQ $Id)
  if ($Id -in $PriorIds -or $target.Count -ne 1 -or $target[0].path -ne $Path) { throw 'Setup ID or path has changed.' }
  $agents = Invoke-OrcaJson agent list --worktree ('id:'+$expected)
  if ($agents.truncated -or @($agents.agents).Count -ne 1 -or $agents.agents[0].state -ne 'done' -or
      $agents.agents[0].orcaSessionId -ne ($KnownSession -replace '^orca_session_id:','') -or $agents.agents[0].worktreeId -ne $expected) {
    throw 'An active or unconfirmed agent session was found.'
  }
  $terminals = @( (Invoke-OrcaJson terminal list --worktree ('id:'+$expected)).terminals | Where-Object { $_ } )
  if ($terminals.Count) { throw 'The temporary setup still has an open terminal.' }
}

$setup = $null
$session = $null
$waitId = $null
$ended = $false
$cleanup = [ordered]@{path=$project;id=$null;result='NOT_REGISTERED'}
try {
  $before = @(Get-Setups | ForEach-Object { $_.id })
  if (Get-Setups | Where-Object path -EQ $project) { throw 'Temporary path already registered.' }
  Invoke-LocalNode (Join-Path $PSScriptRoot 'orchestration-live-fixture.mjs') $project orca
  $runtime = Join-Path $project '.agents/j-harness'
  $entry = Join-Path $runtime 'portable.mjs'
  Invoke-LocalNode $entry --project $project orchestration enable codex --allow-codex
  Invoke-LocalNode $entry --project $project orca-chat enable
  $setup = (Invoke-OrcaJson repo add --path $project --kind folder).repo.id
  $cleanup.id = $setup
  $registration = @(Get-Setups | Where-Object { $_.id -eq $setup -or $_.path -eq $project })
  if (!$setup -or $setup -in $before -or $registration.Count -ne 1 -or $registration[0].id -ne $setup -or $registration[0].path -ne $project) {
    throw 'New registration identity could not be confirmed.'
  }
  Save-Evidence 'registration.json' @{id=$setup;path=$project;notPreviouslyRegistered=$true}
  $selector = 'id:'+$setup+'::'+$project
  $launch = Invoke-OrcaJson agent launch --agent codex --worktree $selector --surface chat
  if ($launch.outcome.kind -ne 'structured') { throw 'A structured chat was not started.' }
  $session = 'orca_session_id:'+$launch.outcome.sessionId
  $request = 'Fix the discount calculation mismatch between the cart and order quotes. Find the cause, apply the same 10 percent rate, and run the registered tests.'
  $send = Invoke-OrcaJson agent send $session $request
  $waitId = $send.receipt.requestId
  $wait = Invoke-OrcaJson agent wait $waitId --timeout 240
  $ended = $wait.status -eq 'done'
  Save-Evidence 'turn.json' @{status=$wait.status;outcome=$wait.outcome;originalTurn=$wait.turn}
  if (!$ended -or $wait.outcome -ne 'success') { throw 'The natural-language turn did not complete successfully.' }
} finally {
  if ($setup) {
    try {
      $slot = Join-Path $project '.jh-artifacts/j-harness-core'
      $source = Join-Path $slot 'managed-development.json'
      if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw 'No product receipt to preserve.' }
      $receipt = Get-Content -LiteralPath $source -Raw -Encoding UTF8 | ConvertFrom-Json
      if (!$receipt.orchestration -or $receipt.nativeChat.reviewTransport -ne 'ORCA_NATIVE_APP_SERVER') {
        throw 'The receipt does not attest the intended product path.'
      }
      $files = @($source) + @($receipt.checks | ForEach-Object {
        if ($_.id -notmatch '^[a-f0-9-]{36}$') { throw 'Invalid check identifier.' }
        Join-Path $slot ('logs/'+$_.id+'.stdout.txt')
        Join-Path $slot ('logs/'+$_.id+'.stderr.txt')
      })
      $preserved = foreach ($file in $files) {
        $output = Join-Path $run ([IO.Path]::GetFileName($file))
        Copy-Item -LiteralPath $file -Destination $output
        $sourceHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $output).Hash -ne $sourceHash) { throw 'Evidence hash mismatch.' }
        @{name=[IO.Path]::GetFileName($output);sha256=$sourceHash}
      }
      Save-Evidence 'evidence-hashes.json' @($preserved)
      $places = @( (Invoke-OrcaJson agent show $session).places )
      $expected = $setup+'::'+$project
      if (!$ended -or $places.Count -ne 1 -or $places[0].state -ne 'done' -or $places[0].worktreeId -ne $expected) {
        throw 'Chat termination or project ownership is unresolved.'
      }
      Assert-SettledSetup $setup $project $session $before
      Save-Evidence 'workspace.json' @{id=$setup;path=$project;host='local';agent='codex';state='done';terminalCount=0}
      $deleted = & $orcaCli project setup-delete --setup $setup --environment local --json | ConvertFrom-Json
      if (!$deleted.ok) {
        $cleanup.refusal = $deleted.error.message
        if (!$RemoveSavedDetails -or $cleanup.refusal -notmatch '^This project has saved details for 1 workspace\.') {
          throw 'Normal setup deletion refused.'
        }
        Assert-SettledSetup $setup $project $session $before
        Invoke-OrcaJson project setup-delete --setup $setup --force | Out-Null
        $cleanup.forcedSavedDetails = $true
      }
      if (Get-Setups | Where-Object id -EQ $setup) { throw 'Orca still lists the setup.' }
      $cleanup.result = 'REMOVED_AND_VERIFIED'
    } catch {
      $cleanup.result = 'PRESERVED_FOR_REVIEW'
      $cleanup.reason = $_.Exception.Message
    }
    Save-Evidence 'cleanup.json' $cleanup
  }
}

if ($cleanup.result -ne 'REMOVED_AND_VERIFIED' -or $receipt.result -ne 'COMPLETE_LOCAL_VERIFIED') {
  throw "Live run or cleanup unfinished. See $run"
}
Write-Output $run
