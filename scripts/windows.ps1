#requires -Version 5.1
# Run from the original checkout. Never change the Compose project name on update.
[CmdletBinding()]
param(
 [Parameter(Mandatory,Position=0)][ValidateSet('Install','Update','Backup','Restore','Check')][string]$Action,
 [string]$File, [switch]$Activate, [string]$ConfirmRestore,
 [ValidateRange(1024,65535)][int]$Port = 3000
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Set-Location (Split-Path -Parent $PSScriptRoot)
function DockerRun {
 & docker @args
 if ($LASTEXITCODE -ne 0) { throw 'Docker command failed. No volumes were removed.' }
}
function Compose { DockerRun compose -f docker-compose.yml @args }
function NewHex {
 $bytes=New-Object byte[] 32
 $rng=[System.Security.Cryptography.RandomNumberGenerator]::Create()
 try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
 return [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
}
function QueryDb([string]$Database,[string]$Statement) {
 Compose exec -T db psql -X -v ON_ERROR_STOP=1 -U mikromanager -d $Database -Atc $Statement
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
  if(Test-Path -LiteralPath $dest){throw 'Backup filename collision'}
  Compose cp "db:$temp" $dest
  if((Get-Item -LiteralPath $dest).Length -eq 0){throw 'Empty backup'}
  Write-Host "Backup saved: $dest. Keep the matching .env separately."
 } finally { Compose exec -T db rm -f $temp }
}
function WaitHealthy {
 $until=(Get-Date).AddMinutes(3)
 do {
  try {
   $response=Invoke-RestMethod -Uri "http://127.0.0.1:$portNumber/api/healthz" -TimeoutSec 3
   if($response.status -eq 'ok'){
    $running=Compose ps -q app
    if($running -and (DockerRun inspect --format '{{.Config.Labels.version}}' $running) -eq $version){
     Write-Host "SSH Commander $version ready at http://localhost:$portNumber";return
    }
   }
  } catch { }
  Start-Sleep -Seconds 3
 } while ((Get-Date) -lt $until)
 throw 'Application health/version check failed. Inspect docker compose ps and app logs.'
}
if((DockerRun info --format '{{.OSType}}') -ne 'linux'){throw 'Start Docker Desktop with Linux containers.'}
DockerRun compose version | Out-Null
$version=(Get-Content -Raw VERSION).Trim()
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid VERSION'}
$env:SSH_BUILD_VERSION=$version
if($env:ALLOW_DESTRUCTIVE_MIGRATIONS -eq '1' -or $env:ALLOW_ORPHAN_CLEANUP -eq '1'){throw 'Destructive migrations must be off.'}
if(!(Test-Path .env)){
 if($Action -ne 'Install'){throw 'Restore your original .env first.'}
 if((DockerRun volume ls --filter 'label=com.docker.compose.volume=pgdata' -q)){throw 'Existing Compose data detected. Restore the original .env, or prepare a separate new checkout with its own .env.'}
 $data="DB_PASSWORD=$(NewHex)`nCREDENTIAL_ENCRYPTION_KEY=$(NewHex)`nSESSION_SECRET=$(NewHex)`nAPP_PORT=$Port`nAPP_BIND=127.0.0.1`nSOURCE_COOKIE_SECURE=false`nCOOKIE_SECURE=true`nTRUST_PROXY_HOPS=0`n"
 $handle=[IO.File]::Open((Join-Path $PWD '.env'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
 try{$bytes=[Text.Encoding]::UTF8.GetBytes($data);$handle.Write($bytes,0,$bytes.Length)}finally{$handle.Dispose()}
 Write-Host 'Created .env for this installation. Protect it and back it up separately now.'
}
# Do not emit interpolated Compose config, secrets or environment files.
Compose config -q
$portNumber=3000
foreach($line in [IO.File]::ReadLines((Join-Path $PWD '.env'))){
 if($line -match '^APP_PORT=(\d+)$'){$portNumber=[int]$Matches[1]}
 if($line -match '^\s*(ALLOW_DESTRUCTIVE_MIGRATIONS|ALLOW_ORPHAN_CLEANUP)\s*='){throw 'Disable destructive migrations first.'}
}
if($env:APP_PORT){$portNumber=[int]$env:APP_PORT}
if($portNumber -lt 1 -or $portNumber -gt 65535){throw 'Invalid APP_PORT'}
$existing=Compose ps -a -q db
if(!$existing -and $Action -ne 'Install'){throw 'No existing database container in this Compose project. Check the original checkout and project name.'}
if($Action -eq 'Check'){WaitHealthy;return}
if($Action -in @('Install','Update')){
 if(!(Compose ps -q app)){
  $test=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$portNumber)
  try{$test.Start()}catch{throw "APP_PORT $portNumber is busy. Choose another port."}finally{$test.Stop()}
 }
 # Build first; a failed build cannot take down an installed version.
 Compose build app
}
Compose up -d --wait --wait-timeout 90 db
if($Action -eq 'Backup'){SaveDump;return}
if($Action -eq 'Restore' -and !$Activate -and $ConfirmRestore){throw 'Specify -Activate to confirm a database switch.'}
if(($Action -in @('Update','Install') -and $existing) -or $Activate){
 if((QueryDb mikromanager "select to_regclass('public.batch_jobs')") -eq 'batch_jobs'){
  if((QueryDb mikromanager "select count(*) from batch_jobs where status='running'") -ne '0'){throw 'Let running jobs finish before switching versions.'}
 }
 if((QueryDb mikromanager "select to_regclass('public.upgrade_runs')") -eq 'upgrade_runs'){
  if((QueryDb mikromanager "select count(*) from upgrade_runs where status='running'") -ne '0'){throw 'Let firmware operations finish first.'}
 }
 if((QueryDb mikromanager "select to_regclass('public.work_queue')") -eq 'work_queue'){
  if((QueryDb mikromanager "select count(*) from work_queue where state='active'") -ne '0'){throw 'Close active sessions before maintenance.'}
 }
}
if($Action -eq 'Restore'){
 if(!$File -or !(Test-Path -LiteralPath $File -PathType Leaf)){throw 'Specify a trusted database dump using -File.'}
 if($Activate -and $ConfirmRestore -cne 'SWITCH-DATABASE'){throw 'Activation replaces the active database. Supply -ConfirmRestore SWITCH-DATABASE.'}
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
 if((QueryDb $candidate "select count(*) from batch_jobs where status='running'") -ne '0'){throw 'Restored database has unfinished jobs. Reconcile the isolated copy first.'}
 if((QueryDb $candidate "select count(*) from upgrade_runs where status='running'") -ne '0'){throw 'Unfinished upgrades in restored database.'}
 if((QueryDb $candidate "select to_regclass('public.work_queue')") -eq 'work_queue'){
  if((QueryDb $candidate "select count(*) from work_queue where state not in ('completed','interrupted')") -ne '0'){throw 'Restored database has unresolved queue entries.'}
 }
 # A restored request may be older than its device-side effects. Keep
 # outstanding runbooks and approvals isolated until an operator reconciles them.
 if((QueryDb $candidate "select to_regclass('public.fleet_changes')") -eq 'fleet_changes'){
  if((QueryDb $candidate "select count(*) from fleet_changes where state in ('checking','review','running','backup','verify')") -ne '0'){throw 'Reconcile outstanding changes in the isolated database before activation.'}
  QueryDb $candidate "update fleet_changes set paused=true where state='scheduled'" | Out-Null
 }
 QueryDb $candidate "update schedules set enabled=false; update app_settings set value=jsonb_set(value,'{enabled}','false'::jsonb) where key='backup_schedule'; update app_settings set value=jsonb_set(value,'{automatic}','false'::jsonb) where key='output_retention'" | Out-Null
 if((QueryDb $candidate "select to_regclass('public.health_monitors')") -eq 'health_monitors'){QueryDb $candidate 'update health_monitors set enabled=false' | Out-Null}
 $previous='previous_'+$suffix
 Compose stop app
 try {
  SaveDump
  QueryDb postgres "alter database mikromanager rename to $previous" | Out-Null
  try {QueryDb postgres "alter database $candidate rename to mikromanager" | Out-Null}
  catch {QueryDb postgres "alter database $previous rename to mikromanager" | Out-Null;throw}
  Write-Host "Former database kept as $previous. Schedules and monitoring in the restored copy are disabled."
 } catch {Compose start app;throw}
} elseif ($existing) {SaveDump}
Compose up -d --no-build app
WaitHealthy
