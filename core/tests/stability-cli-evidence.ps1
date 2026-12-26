function Get-StabilityCliResult($Lines,[int]$ExitCode) {
 $events=@(foreach($line in $Lines){
   try { ([string]$line) | ConvertFrom-Json -ErrorAction Stop } catch {}
 })
 $items=@(foreach($event in $events){
  $property=$event.PSObject.Properties['item']
  if($property -and $property.Value -and $event.type -eq 'item.completed'){$property.Value}
 })
 $number=0
 $actions=@(foreach($item in $items){
  $number++
  if($item.type -eq 'command_execution'){
   $command=[string]$item.command
   $details=@($item.aggregated_output,$item.error,$item.message) -join "`n"
   $category=switch -Regex ($command){
    'codex-chat\s+run(?:-verified)?(?:\s|$)' {'HARNESS_RUN';break}
    'codex-chat\s+result(?:\s|$)' {'HARNESS_RESULT';break}
    '(?s)(?:apply_patch|Set-Content|WriteAllText|Out-File|New-Item).*?native-codex[/\\]+request\.json' {'REQUEST_FILE_WRITE_COMMAND';break}
    'native-codex[/\\]+request\.json' {'REQUEST_FILE_COMMAND';break}
    'native-codex[/\\]+(?:response|exchange)\.json' {'EXCHANGE_FILE_COMMAND';break}
    'AGENTS\.md' {'PROJECT_GUIDANCE_COMMAND';break}
    default {'OTHER_COMMAND'}
   }
   $observed=if($details -match '\bNATIVE_CODEX_[A-Z_]+\b'){$Matches[0]}
    elseif($details -match 'sandbox[^\r\n]{0,100}(?:setup|launch|init)[^\r\n]{0,80}(?:failed|error)|windows sandbox:'){ 'SANDBOX_START_FAILURE' }
    elseif($details -match 'read.?only|PermissionDenied|access is denied|UnauthorizedAccess|outside (?:the )?writable'){ 'WRITE_BOUNDARY_REPORTED' }
    elseif($details -match 'command.prevented|blocked by policy|is not allowed to execute|exec command rejected'){'COMMAND_BOUNDARY_REPORTED'}
    else{$null}
   $harness=$null
   if($category -in 'HARNESS_RUN','HARNESS_RESULT'){
    try {
     $reply=$item.aggregated_output|ConvertFrom-Json -ErrorAction Stop
     $runFingerprint=$null
     if($reply.runId -cmatch '^[a-f0-9-]{32,36}$'){
      $runFingerprint=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($reply.runId))).Replace('-','').ToLowerInvariant()
     }
     if($reply.result -cmatch '^[A-Z_]{3,80}$'){$harness=@{result=$reply.result;runFingerprint=$runFingerprint}}
    } catch {}
   }
   @{sequence=$number;action=$category;exit=$item.exit_code;observed=$observed;harness=$harness;
     state=if($item.status -in 'completed','failed','in_progress'){$item.status}}
  }elseif($item.type -eq 'file_change'){
   foreach($change in @($item.changes | Where-Object {$_})){
    $category=switch -Regex ([string]$change.path){
     'native-codex[/\\]+request\.json$' {'REQUEST_FILE_CHANGE';break}
     'native-codex[/\\]+response\.json$' {'RESPONSE_FILE_CHANGE';break}
     default {'OTHER_FILE_CHANGE'}
    }
    @{sequence=$number;action=$category;status=if($item.status -in 'completed','failed','in_progress'){$item.status};
     change=if($change.kind -in 'add','update','delete'){$change.kind}}
   }
  }
 })
 $raw=$Lines -join "`n"
 $issue=if($raw -match '(?:not logged in|invalid_grant|401 Unauthorized)'){'AUTHENTICATION_UNAVAILABLE'}
  elseif($raw -match '(?:rate limit|usage limit|quota exceeded|429 Too Many)'){'PROVIDER_LIMIT'}
  elseif($ExitCode){'CLI_FAILED'}else{$null}
 $assistant=@($items | Where-Object type -EQ 'agent_message' | Select-Object -Last 1)
 $assistantClaim=if($assistant.Count -and $assistant[0].text -match 'sandbox[^\r\n]{0,100}(?:setup|launch|init)[^\r\n]{0,80}(?:failed|error)|windows sandbox:'){'SANDBOX_START_FAILURE'}
  elseif($assistant.Count -and $assistant[0].text -match 'read.?only|writ(?:e|ing) (?:is )?not allowed|\uAD8C\uD55C|\uC77D\uAE30\s*\uC804\uC6A9|\uC4F8 \uC218 \uC5C6|\uC4F0\uAE30 \uC81C\uC57D'){'WRITE_BOUNDARY_REPORTED'}else{$null}
 $turn=@($events | Where-Object type -eq 'turn.completed' | Select-Object -Last 1)
 [ordered]@{issue=$issue;assistantClaim=$assistantClaim;actions=$actions;
  eventTypes=@($events.type | Where-Object {$_ -cmatch '^[a-z_.]+$'} | Group-Object | ForEach-Object { @{name=$_.Name;count=$_.Count} });
  itemTypes=@($items.type | Where-Object {$_ -cmatch '^[a-z_]+$'} | Group-Object | ForEach-Object { @{name=$_.Name;count=$_.Count} });
  usage=if($turn.Count){$turn[0].usage | Select-Object input_tokens,cached_input_tokens,output_tokens}}
}
