#requires -Version 5.1
# Run from the original checkout. Never change the Compose project name on update.
[CmdletBinding()]
param(
 [Parameter(Mandatory,Position=0)][ValidateSet('Install','Update','Backup','Restore','Check','Preflight','BackupSchedule')][string]$Action,
 [ValidateSet('Preview','Enable','Status','Disable','Test','Run')][string]$Mode='Preview',
 [string]$At,
 [string]$File, [switch]$Activate, [string]$ConfirmRestore,
 [ValidateRange(1024,65535)][int]$Port = 3000
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'windows-startup.ps1')
function NewHex {
 $bytes=New-Object byte[] 32
 $rng=[System.Security.Cryptography.RandomNumberGenerator]::Create()
 try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
 return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
}
function QueryDb([string]$Database,[string]$Statement) {
 Compose exec -T db psql -X -v ON_ERROR_STOP=1 -U mikromanager -d $Database -Atc $Statement
}
function Get-DatabaseId([string]$Database) {
 # A PostgreSQL database keeps its OID across renames. Check it through a
 # connection to the actual name, not just the exit status of the rename.
 $id=QueryDb $Database 'select oid from pg_database where datname=current_database()'
 if(!$id -or $id -notmatch '^[1-9][0-9]*$'){Stop-Stage 'Could not identify the database. Verify the active database before switching.'}
 return $id
}
function Test-ActiveDatabase([string]$ExpectedId) {
 try {return (Get-DatabaseId mikromanager) -ceq $ExpectedId}
 catch {return $false}
}
function SaveDump {
 $dir=Join-Path $PWD 'private-backups'
 [IO.Directory]::CreateDirectory($dir) | Out-Null
 $name='ssh-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N')+'.dump'
 $dest=Join-Path $dir $name
 $temp='/tmp/'+$name
 try {
  Compose exec -T db pg_dump -Fc --no-owner -U mikromanager -d mikromanager -f $temp
  Compose exec -T db pg_restore --list $temp | Out-Null
  if(Test-Path -LiteralPath $dest){Stop-Stage 'Backup filename collision. Retry Backup.'}
  Compose cp "db:$temp" $dest
  if((Get-Item -LiteralPath $dest).Length -eq 0){Stop-Stage 'Empty backup. Check disk space before retrying Backup.'}
  Write-Host "Backup saved: $dest. Keep the matching .env separately."
 } finally {
  # Allow a bounded cleanup after a timeout without changing the original
  # failure's stage or stopping the db container.
  if ($stage.LimitMs) { $stage.LimitMs = $stage.Clock.ElapsedMilliseconds + 15000 }
  Compose exec -T db rm -f $temp
 }
}

function Get-AppPort([string]$Value) {
 $number=0
 if ($Value -notmatch '^[0-9]{1,5}$' -or ![int]::TryParse($Value,[ref]$number) -or $number -lt 1 -or $number -gt 65535) {
  Stop-Stage 'Invalid APP_PORT. Choose a number from 1 to 65535.'
 }
 return $number
}

Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
$version=$null
if ($Action -eq 'BackupSchedule') {
 # Never fall through to Install, Compose up, Restore or the manual dump path.
 $backupExit=1
 try {
  if ($Activate -or $File -or $ConfirmRestore -or $PSBoundParameters.ContainsKey('Port')) {
   Stop-Stage 'Use only -Mode and, for Preview or Enable, -At with BackupSchedule.'
  }
  . (Join-Path $PSScriptRoot 'windows-preflight.ps1')
  . (Join-Path $PSScriptRoot 'windows-backup-schedule.ps1')
  Invoke-BackupSchedule
  exit 0
 } catch {
  $advice=$_.Exception.Data['OperatorMessage']
  if (!$advice -and $stage) { $advice=$stage.Advice }
  if (!$advice) { $advice='Cannot verify backup settings. Check permissions and Windows Task Scheduler.' }
  Write-Host "[FAILED] $advice"
  exit $backupExit
 }
}
Confirm-LocalTarget
Wait-Engine
Start-Stage 'Configuration' 30 'Check the source Compose file, VERSION and original .env in this checkout.'
$version=(Get-Content -Raw VERSION).Trim()
if($version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$'){Stop-Stage 'Invalid VERSION. Check the source checkout.'}
if($env:ALLOW_DESTRUCTIVE_MIGRATIONS -eq '1' -or $env:ALLOW_ORPHAN_CLEANUP -eq '1'){Stop-Stage 'Destructive migrations must be off.'}
if(!(Test-Path .env)){
 if($Action -ne 'Install'){Stop-Stage 'Restore your original .env first.'}
 if((DockerRun volume ls --filter 'label=com.docker.compose.volume=pgdata' -q)){Stop-Stage 'Existing Compose data detected. Restore the original .env, or prepare a separate new checkout with its own .env.'}
 $data="DB_PASSWORD=$(NewHex)`nCREDENTIAL_ENCRYPTION_KEY=$(NewHex)`nSESSION_SECRET=$(NewHex)`nAPP_PORT=$Port`nAPP_BIND=127.0.0.1`nSOURCE_COOKIE_SECURE=false`nCOOKIE_SECURE=true`nTRUST_PROXY_HOPS=0`n"
 $handle=[IO.File]::Open((Join-Path $PWD '.env'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
 try{$bytes=[Text.Encoding]::UTF8.GetBytes($data);$handle.Write($bytes,0,$bytes.Length)}finally{$handle.Dispose()}
 Write-Host 'Created .env for this installation. Protect it and back it up separately now.'
}
# Do not emit interpolated Compose config, secrets or environment files.
$portNumber=3000
foreach($line in [IO.File]::ReadLines((Join-Path $PWD '.env'))){
 if($line -match '^\s*APP_PORT\s*=\s*(.*)$'){$portNumber=Get-AppPort (($Matches[1] -replace '\s+#.*$', '').Trim().Trim('"',"'"))}
 if($line -match '^\s*(ALLOW_DESTRUCTIVE_MIGRATIONS|ALLOW_ORPHAN_CLEANUP)\s*='){Stop-Stage 'Disable destructive migrations first.'}
}
if($env:APP_PORT){$portNumber=Get-AppPort $env:APP_PORT}
Compose config -q
$existing=Compose ps -a -q db
if(!$existing -and $Action -ne 'Install'){Stop-Stage 'No existing database container in this Compose project. Check the original checkout and project name.'}
if($Action -eq 'Preflight'){
 . (Join-Path $PSScriptRoot 'windows-preflight.ps1')
 $result=Invoke-UpdatePreflight
 exit $result
}
if($Action -eq 'Check'){
 Wait-Database
 WaitHealthy
 return
}
if($Action -in @('Install','Update')){
 Start-Stage 'Port availability' 15 'Check APP_PORT and the running app in Docker Desktop.'
 if(!(Compose ps -q app)){
  $test=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$portNumber)
  try{$test.Start()}catch{Stop-Stage 'Port unavailable. Free the configured app port or choose an unused APP_PORT before retrying.'}finally{$test.Stop()}
 }
 # Build first; a failed build cannot take down an installed version.
 Start-Stage 'Image build' 1800 'Check Docker Desktop disk space and network access to image and package registries before retrying.'
 Compose build app
}
Start-Stage 'Database start' 300 'Check Docker Desktop resources and the PostgreSQL image download. Keep the original volume.'
Compose up -d db
Wait-Database
if($Action -eq 'Backup'){
 Start-Stage 'Backup' 0 'Check database status and free disk space before retrying Backup.'
 SaveDump
 return
}
if($Action -eq 'Restore' -and !$Activate -and $ConfirmRestore){Stop-Stage 'Specify -Activate to confirm a database switch.'}
if(($Action -in @('Update','Install') -and $existing) -or $Activate){
 Start-Stage 'Maintenance checks' 60 'Check database access and active work before retrying maintenance.'
 if((QueryDb mikromanager "select to_regclass('public.batch_jobs')") -eq 'batch_jobs'){
  if((QueryDb mikromanager "select count(*) from batch_jobs where status='running'") -ne '0'){Stop-Stage 'Let running jobs finish before switching versions.'}
 }
 if((QueryDb mikromanager "select to_regclass('public.upgrade_runs')") -eq 'upgrade_runs'){
  if((QueryDb mikromanager "select count(*) from upgrade_runs where status='running'") -ne '0'){Stop-Stage 'Let firmware operations finish first.'}
 }
 if((QueryDb mikromanager "select to_regclass('public.work_queue')") -eq 'work_queue'){
  if((QueryDb mikromanager "select count(*) from work_queue where state='active'") -ne '0'){Stop-Stage 'Close active sessions before maintenance.'}
 }
}
if($Action -eq 'Restore'){
 Start-Stage 'Restore' 0 'Check the trusted dump, database state and disk space. Verify which database is active before proceeding.'
 if(!$File -or !(Test-Path -LiteralPath $File -PathType Leaf)){Stop-Stage 'Specify a trusted database dump using -File.'}
 if($Activate -and $ConfirmRestore -cne 'SWITCH-DATABASE'){Stop-Stage 'Activation replaces the active database. Supply -ConfirmRestore SWITCH-DATABASE.'}
 $suffix=[guid]::NewGuid().ToString('N')
 $temp='/tmp/restore_'+$suffix+'.dump'
 $candidate='restore_'+$suffix
 try {
  Compose cp (Resolve-Path -LiteralPath $File).Path "db:$temp"
  Compose exec -T db pg_restore --list $temp | Out-Null
  Compose exec -T db createdb -U mikromanager $candidate
  Compose exec -T db pg_restore --single-transaction --exit-on-error --no-owner --no-privileges -U mikromanager -d $candidate $temp
  QueryDb $candidate 'select count(*) from users; select count(*) from batch_jobs' | Out-Null
  Write-Host "Verified restore in isolated database $candidate."
 } finally { Compose exec -T db rm -f $temp }
 if(!$Activate){return}
 # Refuse to replay snapshots of unfinished work. Disable recurring activity
 # in the restored COPY until an administrator reviews targets and timing.
 if((QueryDb $candidate "select count(*) from batch_jobs where status='running'") -ne '0'){Stop-Stage 'Restored database has unfinished jobs. Reconcile the isolated copy first.'}
 if((QueryDb $candidate "select count(*) from upgrade_runs where status='running'") -ne '0'){Stop-Stage 'Unfinished upgrades in restored database.'}
 if((QueryDb $candidate "select to_regclass('public.work_queue')") -eq 'work_queue'){
  if((QueryDb $candidate "select count(*) from work_queue where state not in ('completed','interrupted')") -ne '0'){Stop-Stage 'Restored database has unresolved queue entries.'}
 }
 # A restored request may be older than its device-side effects. Keep
 # outstanding runbooks and approvals isolated until an operator reconciles them.
 if((QueryDb $candidate "select to_regclass('public.fleet_changes')") -eq 'fleet_changes'){
  if((QueryDb $candidate "select count(*) from fleet_changes where state in ('checking','review','running','backup','verify')") -ne '0'){Stop-Stage 'Reconcile outstanding changes in the isolated database before activation.'}
  QueryDb $candidate "update fleet_changes set paused=true where state='scheduled'" | Out-Null
 }
 QueryDb $candidate "update schedules set enabled=false; update app_settings set value=jsonb_set(value,'{enabled}','false'::jsonb) where key='backup_schedule'; update app_settings set value=jsonb_set(value,'{automatic}','false'::jsonb) where key='output_retention'" | Out-Null
 if((QueryDb $candidate "select to_regclass('public.health_monitors')") -eq 'health_monitors'){QueryDb $candidate 'update health_monitors set enabled=false' | Out-Null}
 $previous='previous_'+$suffix
 $originalId=Get-DatabaseId mikromanager
 $candidateId=Get-DatabaseId $candidate
 if($originalId -ceq $candidateId){Stop-Stage 'Cannot distinguish the original and restored databases. No switch attempted.'}
 $offline="Keep the app stopped. Have a database administrator verify mikromanager, $previous and $candidate before restarting."
 Compose stop app
 $originalMoved=$false
 $failure='Pre-switch backup failed.'
 try {
  SaveDump
  $failure='Original database rename failed.'
  QueryDb postgres "alter database mikromanager rename to $previous" | Out-Null
  $originalMoved=$true
  $failure='Restored database rename failed.'
  QueryDb postgres "alter database $candidate rename to mikromanager" | Out-Null
 } catch {
  if($originalMoved){
   try {QueryDb postgres "alter database $previous rename to mikromanager" | Out-Null}
   catch {Stop-Stage "$failure Rollback failed. $offline"}
  }
  # A failed CLI call can also mean the server committed but the reply was lost.
  if(!(Test-ActiveDatabase $originalId)){Stop-Stage "$failure Cannot confirm the original database. $offline"}
  $recovered="$failure Original database confirmed as mikromanager."
  try {Compose start app}
  catch {Stop-Stage "$recovered App restart not confirmed. Run Check before resuming work."}
  Stop-Stage "$recovered App restart requested. Run Check before resuming work."
 }
 if(!(Test-ActiveDatabase $candidateId)){Stop-Stage "Cannot confirm the restored database. $offline"}
 Write-Host "Former database kept as $previous. Schedules and monitoring in the restored copy are disabled."
} elseif ($existing) {
 Start-Stage 'Pre-update backup' 1800 'Verify database status, free disk space and the backup before retrying. The app was not switched.'
 SaveDump
}
Start-Stage 'App start' 120 'Check the app and db containers in Docker Desktop. If startup continues, leave the app running and retry Check.'
Compose up -d --no-build app
WaitHealthy
} catch {
 # PowerShell conversion/file errors can include values or entire source lines.
 $message=$_.Exception.Data['OperatorMessage']
 if (!$message) { $message=$stage.Advice }
 $elapsed=[math]::Floor($stage.Clock.Elapsed.TotalSeconds)
 if ($Action -eq 'Preflight') {
  Write-Host "[$($stage.Name) +${elapsed}s] $message"
  Write-Host '[BLOCKED] Do not start Update. Remaining checks are UNKNOWN. Resolve the issue and rerun Preflight.'
  exit 1
 }
 throw "[$($stage.Name) +${elapsed}s] $message"
} finally {
 Pop-Location
}
