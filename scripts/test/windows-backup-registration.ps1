#requires -Version 5.1
# Only for a disposable GitHub Windows runner. Never register the application
# command: even if the test task fires, its only action displays program help.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
 throw 'This check requires a disposable hosted Windows runner.'
}
. (Join-Path $PSScriptRoot '../windows-startup.ps1')
. (Join-Path $PSScriptRoot '../windows-backup-schedule.ps1')
$plan=Get-BackupPlan
$plan.Name='SSHCommander-CI-'+[guid]::NewGuid().ToString('N')
$plan.Description='Disposable registration test '+$plan.Name
$plan.Shell=Join-Path ([Environment]::SystemDirectory) 'where.exe'
$plan.Arguments='/?'
$culture=[Globalization.CultureInfo]::InvariantCulture
$now=[datetime]::Now
$At=$now.AddHours(5).ToString('HH:mm',$culture)
if (Get-ManagedBackupTask $plan) { throw 'Unexpected CI task collision' }
try {
 Enable-BackupTask $plan $null
 $task=Get-ManagedBackupTask $plan
 if (!$task.Settings.Enabled -or (Get-TaskClock $task) -ne $At) { throw 'Cannot read back the daily trigger' }
 Disable-ScheduledTask -InputObject $task | Out-Null
 $task=Get-ManagedBackupTask $plan
 if ($task.Settings.Enabled) { throw 'Daily trigger was not disabled' }
 $At=$now.AddHours(6).ToString('HH:mm',$culture)
 Enable-BackupTask $plan $task
 $task=Get-ManagedBackupTask $plan
 if (!$task.Settings.Enabled -or (Get-TaskClock $task) -ne $At) { throw 'Daily trigger time did not change' }
 Disable-ScheduledTask -InputObject $task | Out-Null
} finally {
 # A failed round trip must still clean up this test's exact marker, even
 # if the failure was a difference in how the scheduler reports triggers.
 $ours=Get-ScheduledTask -TaskName $plan.Name -TaskPath '\' -ErrorAction SilentlyContinue
 if ($ours -and $ours.Description -ceq $plan.Description -and $ours.Actions[0].Execute -ieq $plan.Shell -and
     $ours.Actions[0].Arguments -ceq $plan.Arguments) {
  Unregister-ScheduledTask -InputObject $ours -Confirm:$false
 }
}
if (Get-ManagedBackupTask $plan) { throw 'CI task cleanup failed' }
