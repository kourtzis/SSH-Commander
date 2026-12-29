# Appended only in the disposable test copy. Never use real task management.
function Get-BackupAccount {
 $base=Split-Path -Parent $PWD.Path
 if ((Get-Content scenario) -eq 'daily-inside') { $base=$PWD.Path }
 return @{Sid='S-1-5-21-1234';Base=$base;Shell=(Join-Path $PWD 'test shell.exe')}
}
function New-PrivateFolder([string]$Path,[string]$Sid) {
 if ((Get-Content scenario) -eq 'daily-denied') { throw 'do-not-emit' }
 [void][IO.Directory]::CreateDirectory($Path)
}
function Assert-PrivateAccess([string]$Path,[string]$Sid,[switch]$FileOnly) {
 if (!(Test-Path -LiteralPath $Path) -or (Get-Content scenario) -eq 'daily-public') { throw 'do-not-emit' }
}
function Get-BackupDriveSpace { if ((Get-Content scenario) -eq 'daily-host-full') { return 0 }; return 1GB }
function Get-ScheduledTask {
 [CmdletBinding()]param($TaskPath)
 if ((Get-Content scenario) -eq 'daily-service') { throw 'do-not-emit' }
 if (Test-Path 'task.json') {
  # Preserve the exact CIM string: some PowerShell versions implicitly
  # turn ISO timestamps into DateTime in ConvertFrom-Json.
  $raw=(Get-Content -Raw task.json -Encoding UTF8) -replace '("StartBoundary"\s*:\s*")','$1@'
  $task=$raw | ConvertFrom-Json
  $task.Triggers[0].StartBoundary=$task.Triggers[0].StartBoundary.Substring(1)
  return $task
 }
}
function Export-ScheduledTask {
 [CmdletBinding()]param($TaskName,$TaskPath)
 $sid=if ((Get-Content scenario) -eq 'daily-other-owner') { 'S-1-5-99' } else { 'S-1-5-21-1234' }
 return "<Task><Principals><Principal><UserId>$sid</UserId></Principal></Principals></Task>"
}
function Get-ScheduledTaskInfo($TaskName,$TaskPath) {
 return @{NextRunTime=[datetime]::Now.AddHours(1); LastTaskResult=5}
}
function New-ScheduledTaskTrigger([switch]$Daily,[datetime]$At) {
 if (!$Daily) { throw 'not daily' }
 return @{CimClass=@{CimClassName='MSFT_TaskDailyTrigger'}; DaysInterval=1; Enabled=$true; StartBoundary=($At.ToString('s')+'+02:00')}
}
function New-ScheduledTaskAction($Execute,$Argument,$WorkingDirectory) {
 return @{Execute=$Execute; Arguments=$Argument; WorkingDirectory=$WorkingDirectory}
}
function New-ScheduledTaskPrincipal($UserId,$LogonType,$RunLevel) {
 return @{UserId=$UserId; LogonType=$LogonType; RunLevel=$RunLevel}
}
function New-ScheduledTaskSettingsSet($MultipleInstances,[timespan]$ExecutionTimeLimit) {
 return @{Enabled=$true;MultipleInstances=$MultipleInstances;Maximum=$ExecutionTimeLimit.TotalMinutes}
}
function Save-MockTask($Task) {
 [IO.File]::WriteAllText((Join-Path $PWD 'task.json'),($Task | ConvertTo-Json -Depth 8))
}
function Register-ScheduledTask {
 [CmdletBinding()]param($TaskName,$TaskPath,$Action,$Principal,$Settings,$Trigger,$Description)
 if (Test-Path task.json) { throw 'name conflict' }
 Save-MockTask @{TaskName=$TaskName;TaskPath=$TaskPath;Actions=@($Action);Principal=$Principal;Settings=$Settings;Triggers=@($Trigger);Description=$Description;State='Ready'}
}
function Set-ScheduledTask($TaskName,$TaskPath,$Trigger) {
 $old=Get-ScheduledTask
 if ($old.Settings.Enabled) { throw 'changed a live task' }
 $old.Triggers=@($Trigger)
 Save-MockTask $old
}
function Disable-ScheduledTask($InputObject) { $InputObject.Settings.Enabled=$false; Save-MockTask $InputObject }
function Enable-ScheduledTask($InputObject) { $InputObject.Settings.Enabled=$true; Save-MockTask $InputObject }
