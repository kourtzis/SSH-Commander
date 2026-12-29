#requires -Version 5.1
. (Join-Path $PSScriptRoot 'windows-backup-folder.ps1')

function Get-BackupPlan {
 $account=Get-BackupAccount
 $scriptFile=Join-Path $PSScriptRoot 'windows.ps1'
 if ($scriptFile -match '[%"\r\n]' -or !(Test-Path -LiteralPath $account.Shell -PathType Leaf)) {
  Stop-Stage 'Use a local checkout without percent signs and install Windows PowerShell 5.1.'
 }
 $hash=[Security.Cryptography.SHA256]::Create()
 try {
  $bytes=[Text.Encoding]::UTF8.GetBytes($PWD.Path.ToUpperInvariant())
  $key=[BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-','').Substring(0,24)
 } finally { $hash.Dispose() }
 $name="SSHCommander-Database-$key"
 return @{
  Name=$name; Description="SSH Commander local database backup v1 ($key)"
  Base=$account.Base; Directory=(Join-Path $account.Base $name)
  Shell=$account.Shell; Sid=$account.Sid
  Arguments=('-NoProfile -NonInteractive -File "'+$scriptFile+'" BackupSchedule -Mode Run')
 }
}

function Get-BackupPrincipalSid($Task) {
 # The ScheduledTasks provider may present a localized or unqualified
 # account name. Prefer the registered principal's SID to a name lookup:
 # a local account and a domain user can have the same short name.
 $user=[string]$Task.Principal.UserId
 if ($user -cmatch '^S-1-\d+(?:-\d+)+$') { return $user }
 $xml=[Xml.XmlDocument]::new()
 $xml.XmlResolver=$null
 $xml.LoadXml((Export-ScheduledTask -TaskName $Task.TaskName -TaskPath $Task.TaskPath -ErrorAction Stop))
 $nodes=$xml.SelectNodes("/*[local-name()='Task']/*[local-name()='Principals']/*[local-name()='Principal']/*[local-name()='UserId']")
 if ($nodes.Count -ne 1) { Stop-Stage 'Cannot verify the registered Windows account.' }
 $registered=$nodes[0].InnerText
 if ($registered -cmatch '^S-1-\d+(?:-\d+)+$') { return $registered }
 # Only translate an explicitly qualified account. Never accept a bare
 # name as proof of ownership if the task XML did not disambiguate it.
 if ($registered -notmatch '^[^\\]+\\[^\\]+$') { Stop-Stage 'Cannot verify the registered Windows account.' }
 return [Security.Principal.NTAccount]::new($registered).Translate([Security.Principal.SecurityIdentifier]).Value
}

function Get-ManagedBackupTask($Plan) {
 # Never replace a name collision or touch tasks for another principal.
 # Filter locally: a name/path query may error on an empty task folder.
 # Do not treat service or permission failures as "not installed".
 $found=@(Get-ScheduledTask -ErrorAction Stop | Where-Object {
  $_.TaskPath -eq '\' -and $_.TaskName -eq $Plan.Name
 })
 if (!$found.Count) { return }
 $task=$found[0]
 $other='Task name already in use or settings changed. Check Task Scheduler privately. No task modified.'
 $owner=Get-BackupPrincipalSid $task
 if ($found.Count -ne 1 -or $task.TaskPath -ne '\' -or $task.Description -cne $Plan.Description -or
     $owner -ne $Plan.Sid -or $task.Principal.LogonType -ne 'Interactive' -or $task.Principal.RunLevel -ne 'Limited' -or
     @($task.Actions).Count -ne 1 -or $task.Actions[0].Execute -ine $Plan.Shell -or
     $task.Actions[0].Arguments -cne $Plan.Arguments -or $task.Actions[0].WorkingDirectory -ine $PWD.Path -or
     $task.Settings.MultipleInstances -ne 'IgnoreNew' -or @($task.Triggers).Count -ne 1 -or
     $task.Triggers[0].CimClass.CimClassName -ne 'MSFT_TaskDailyTrigger' -or
     $task.Triggers[0].DaysInterval -ne 1 -or !$task.Triggers[0].Enabled -or
     $task.Triggers[0].StartBoundary -cnotmatch '^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:00(?:\.0+)?$') { Stop-Stage $other }
 return $task
}

function Get-TaskClock($Task) {
 return ($Task.Triggers[0].StartBoundary -split 'T')[1].Substring(0,5)
}

function Show-BackupStatus($Plan,$Task) {
 if (!$Task) { Write-Host 'Schedule: not registered.' }
 else {
  $state=if (!$Task.Settings.Enabled) { 'disabled' } elseif ($Task.State -eq 'Running') { 'running' } else { 'enabled' }
  Write-Host ("Schedule: $state. Daily at "+(Get-TaskClock $Task)+" local time; signed-in account only.")
  $info=Get-ScheduledTaskInfo -TaskName $Plan.Name -TaskPath '\'
  $result=switch ($info.LastTaskResult) {
   0 { 'success' }
   2 { 'overlap prevented' }
   3 { 'check private storage, permissions and free space' }
   4 { 'check local Docker, original project and database health' }
   5 { 'dump, archive verification or copy failed' }
   6 { 'check registration and account' }
   267011 { 'not run yet' }
   267009 { 'running' }
   default { 'unconfirmed; check Task Scheduler' }
  }
  Write-Host "Last scheduled result: $result."
  if ($Task.Settings.Enabled -and $info.NextRunTime) {
   Write-Host ("Next scheduled time (local): "+$info.NextRunTime.ToString('s'))
  }
 }
 Show-LastBackup $Plan
}

function Enable-BackupTask($Plan,$Task) {
 $when=[datetime]::ParseExact($At,'HH:mm',[Globalization.CultureInfo]::InvariantCulture)
 $trigger=New-ScheduledTaskTrigger -Daily -At $when
 # Windows can include a UTC offset here. A floating wall time keeps
 # "synchronize across time zones" off, including when changing the time.
 $trigger.StartBoundary=$when.ToString("yyyy-MM-dd'T'HH:mm:ss",[Globalization.CultureInfo]::InvariantCulture)
 if ($Task) {
  if ($Task.Settings.Enabled) {
   if ((Get-TaskClock $Task) -ne $At) { Stop-Stage 'Disable this schedule before changing its time.' }
   Write-Host 'Schedule already enabled.'
   return
  }
  if ((Get-TaskClock $Task) -ne $At) {
   Set-ScheduledTask -TaskName $Plan.Name -TaskPath '\' -Trigger $trigger | Out-Null
   $Task=Get-ManagedBackupTask $Plan
   if (!$Task -or (Get-TaskClock $Task) -ne $At) { Stop-Stage 'Could not confirm the updated time.' }
  }
  Enable-ScheduledTask -InputObject $Task | Out-Null
 } else {
  $job=New-ScheduledTaskAction -Execute $Plan.Shell -Argument $Plan.Arguments -WorkingDirectory $PWD.Path
  $principal=New-ScheduledTaskPrincipal -UserId $Plan.Sid -LogonType Interactive -RunLevel Limited
  $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([timespan]::FromMinutes(40))
  # No Force: even a competing registration must not overwrite another task.
  Register-ScheduledTask -TaskName $Plan.Name -TaskPath '\' -Action $job -Principal $principal -Settings $settings -Trigger $trigger -Description $Plan.Description | Out-Null
 }
 $check=Get-ManagedBackupTask $Plan
 if (!$check -or !$check.Settings.Enabled -or (Get-TaskClock $check) -ne $At) {
  Stop-Stage 'Could not confirm registration. Inspect Task Scheduler before retrying.'
 }
 Write-Host "Enabled daily at $At local time. Check Status after the first run."
}

function Confirm-BackupDatabase($Plan) {
 $script:backupExit=4
 Confirm-LocalTarget
 Wait-Engine
 Start-Stage 'Backup source' 30 'Check the existing local project, matching .env, data volume and healthy database.'
 if (!(Test-Path -LiteralPath '.env' -PathType Leaf)) { Stop-Stage 'Restore your original .env first.' }
 Compose config -q
 $existing=Compose ps -a -q db
 if (!$existing -or $existing -cnotmatch '\A[a-f0-9]{12,64}\z') { Stop-Stage 'Cannot identify one existing database container.' }
 Test-SourceProject -DatabaseOnly | Out-Null
 $health=DockerRun inspect --type container --format '{{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{end}}' $existing
 if ($health -cne 'running:healthy') { Stop-Stage 'Database must already be running and healthy. Nothing started.' }
 $script:backupExit=3
 $script:readinessCode=0
 Test-BackupSpace $Plan.Directory $existing
 if ($script:readinessCode) { Stop-Stage 'Insufficient or unknown backup space. Check both local storage and Docker Desktop.' }
 return $existing
}

function Get-ArchiveDigest([string]$Path) {
 # Bound verification of large files with the same deadline as the copy.
 $hash=[Security.Cryptography.SHA256]::Create()
 try {
  $stream=[IO.File]::OpenRead($Path)
  try {
   $buffer=New-Object byte[] 1048576
   while (($length=$stream.Read($buffer,0,$buffer.Length)) -gt 0) {
    [void](Get-RemainingMs)
    [void]$hash.TransformBlock($buffer,0,$length,$buffer,0)
   }
   [void]$hash.TransformFinalBlock($buffer,0,0)
   return [BitConverter]::ToString($hash.Hash).Replace('-','')
  } finally { $stream.Dispose() }
 } finally { $hash.Dispose() }
}

function Save-ScheduledDump($Plan,[string]$Container) {
 $script:backupExit=5
 Start-Stage 'Scheduled archive' 1800 'Backup failed. Check disk space, Docker health and archive readability. Never use partial files.'
 $key=[guid]::NewGuid().ToString('N')
 $name='ssh-db-'+[datetime]::UtcNow.ToString('yyyyMMddTHHmmssZ')+'-'+$key+'.dump'
 $dest=Join-Path $Plan.Directory $name
 $partial=$dest+'.partial'
 $temp="/tmp/ssh-db-$key"
 $archive="$temp/data.dump"
 if ((Test-Path -LiteralPath $dest) -or (Test-Path -LiteralPath $partial)) { Stop-Stage 'Filename collision. Retry Test.' }
 # Pin all operations to the inspected ID, not a replacement Compose service.
 # Container-side limits also protect against a disconnected local CLI.
 DockerRun exec $Container mkdir -m 700 $temp
 try {
  DockerRun exec $Container timeout 1500 pg_dump -w -Fc --no-owner -U mikromanager -d mikromanager -f $archive
  DockerRun exec $Container timeout 60 pg_restore --list $archive
  DockerRun exec $Container timeout 240 pg_restore --file=/dev/null $archive
  $digest=DockerRun exec $Container sha256sum $archive
  if (!$digest -or $digest -cnotmatch '\A([a-f0-9]{64})  /tmp/ssh-db-[a-f0-9]{32}/data\.dump\z') { Stop-Stage $stage.Advice }
  $expected=$Matches[1]
  if (!(Test-BackupLocation $Plan)) { Stop-Stage 'Private backup directory missing.' }
  DockerRun cp "${Container}:$archive" $partial
  Assert-PrivateAccess $partial $Plan.Sid -FileOnly
  if ((Get-Item -LiteralPath $partial).Length -eq 0 -or (Get-ArchiveDigest $partial) -ine $expected) {
   Stop-Stage 'Copied archive did not pass verification. Never use partial files.'
  }
  [void](Get-RemainingMs)
 } finally {
  # Clean only our own temporary container files, never a host backup.
  $stage.LimitMs=$stage.Clock.ElapsedMilliseconds+15000
  DockerRun exec $Container rm -f $archive
  DockerRun exec $Container rmdir $temp
 }
 [IO.File]::Move($partial,$dest)
 Write-Host '[OK] New private database backup saved. Archive read and copy verified. Protect the matching .env separately.'
}

function Invoke-BackupSchedule {
 $script:backupExit=6
 Start-Stage 'Task Scheduler' 30 'Check the signed-in account, local storage and Windows Task Scheduler.'
 $plan=Get-BackupPlan
 $task=Get-ManagedBackupTask $plan
 if ($Mode -in @('Preview','Enable')) {
  if (!$At -and $Mode -eq 'Preview') { $script:At='02:00' }
  if ($At -cnotmatch '\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z') { Stop-Stage 'Choose -At HH:mm in 24-hour local time.' }
 } elseif ($At) { Stop-Stage 'Only Preview and Enable accept -At.' }
 if ($Mode -eq 'Status') { Show-BackupStatus $plan $task; return }
 if ($Mode -eq 'Disable') {
  if ($task -and $task.Settings.Enabled) {
   Disable-ScheduledTask -InputObject $task | Out-Null
   if ((Get-ManagedBackupTask $plan).Settings.Enabled) { Stop-Stage 'Disable not confirmed. Check Task Scheduler.' }
  }
  Write-Host 'Schedule disabled or absent. Existing backups kept. A running backup may finish.'
  return
 }
 if ($Mode -eq 'Run' -and (!$task -or !$task.Settings.Enabled)) { Stop-Stage 'No enabled matching backup task.' }
 $script:backupExit=2
 $lock=[Threading.Mutex]::new($false,('Global\'+$plan.Name))
 $held=$false
 try {
  try { $held=$lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held=$true }
  if (!$held) { Stop-Stage 'Backup already in progress. No second run started.' }
  $script:backupExit=3
  Start-Stage 'Private storage' 15 'Check access to local, private, non-linked storage outside the checkout.'
  $exists=Test-BackupLocation $plan
  if ($Mode -eq 'Run' -and !$exists) { Stop-Stage 'Private backup folder missing. Check storage before re-enabling.' }
  if ($Mode -in @('Preview','Enable')) {
   Write-Host "Daily at $At local time. Signed-in account only, limited privileges, no stored password."
   Write-Host ("Destination: %LOCALAPPDATA%\"+$plan.Name+" (this account and SYSTEM only).")
   Write-Host 'No catch-up, service starts, uploads or pruning. Dumps are unencrypted. Protect the matching .env separately.'
  }
  $container=Confirm-BackupDatabase $plan
  if ($Mode -eq 'Preview') {
   Write-Host 'Preview only. No files or tasks created. Use Test to verify writing and Enable to register.'
   return
  }
  Start-Stage 'Private storage' 15 'Cannot verify private folder access. Check owner and permissions.'
  if (!(Test-BackupLocation $plan -Create:($Mode -ne 'Run'))) { Stop-Stage $stage.Advice }
  if ($Mode -eq 'Enable') {
   $script:backupExit=6
   Start-Stage 'Registration' 30 'Registration not confirmed. Check permissions and Task Scheduler.'
   Enable-BackupTask $plan $task
   return
  }
  Save-ScheduledDump $plan $container
 } finally {
  if ($held) { $lock.ReleaseMutex() }
  $lock.Dispose()
 }
}
