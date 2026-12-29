#requires -Version 5.1
# Read-only snapshot for a source installation. Never call Update from here.
# A confirmed blocker takes precedence over inconclusive evidence.
function Write-Readiness([string]$State,[string]$Message) {
 if ($State -eq 'BLOCKED') { $script:readinessCode=1 }
 if ($State -eq 'UNKNOWN' -and !$script:readinessCode) { $script:readinessCode=2 }
 Write-Host "[$State] $Message"
}

function Test-SourceProject([switch]$DatabaseOnly) {
 foreach ($file in 'Dockerfile','docker-compose.yml','docker-entrypoint.sh','package.json') {
  if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
   Stop-Stage 'Source files are missing. Use the complete original GitHub checkout.'
  }
 }
 # Presence only. Neither read container environments nor display file values.
 $keys = @{}
 foreach ($line in [IO.File]::ReadLines((Join-Path $PWD '.env'))) {
  if ($line -cmatch '^\s*(?:export\s+)?(DB_PASSWORD|CREDENTIAL_ENCRYPTION_KEY|SESSION_SECRET)\s*=(.*)$') {
   $keys[$Matches[1]] = $Matches[2].Trim() -notmatch '^(?:$|#|""(?:\s|$)|''''(?:\s|$))'
  }
 }
 if (!$keys['DB_PASSWORD'] -or !$keys['CREDENTIAL_ENCRYPTION_KEY'] -or !$keys['SESSION_SECRET']) {
  Stop-Stage 'Required settings are missing. Recover the original .env and keys; do not regenerate them.'
 }
 # A local context alone cannot distinguish two installations. Compare the
 # source metadata without printing project names, paths or volume details.
 $appId=$null
 $containers=@($existing)
 if (!$DatabaseOnly) {
  $appId=Compose ps -q app
  if (!$appId) { Stop-Stage 'App is not running. Check the original project in Docker Desktop.' }
  $containers+=$appId
 }
 $dirFormat='{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
 $fileFormat='{{index .Config.Labels "com.docker.compose.project.config_files"}}'
 foreach ($container in $containers) {
  $folder=DockerRun inspect --type container --format $dirFormat $container
  $config=DockerRun inspect --type container --format $fileFormat $container
  if (!$folder -or !$config -or $folder -eq '<no value>' -or $config -eq '<no value>') {
   Stop-Stage 'UNKNOWN project ownership. Verify the original Compose folder and source file.'
  }
  $compare=[StringComparison]::Ordinal
  if ([IO.Path]::DirectorySeparatorChar -eq '\') { $compare=[StringComparison]::OrdinalIgnoreCase }
  if (!$folder.Replace('\','/').TrimEnd('/').Equals($PWD.Path.Replace('\','/'),$compare) -or
      !$config.Replace('\','/').Equals((Join-Path $PWD 'docker-compose.yml').Replace('\','/'),$compare)) {
   Stop-Stage 'Project mismatch. Use the original folder, Compose project name and source file. Do not reinstall.'
  }
 }
 $mount=DockerRun inspect --type container --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}{{end}}{{end}}' $existing
 if ($mount -cne 'volume') { Stop-Stage 'UNKNOWN database volume. Confirm the original PostgreSQL volume before updating.' }
 Write-Readiness OK 'Local Docker target, source project, required settings and database volume detected.'
 return $appId
}

function Get-BackupDriveSpace([string]$Directory) {
 # Do not write a probe file or create the destination. A junction or a
 # network share can be on a different volume from the checkout.
 $path=[IO.DirectoryInfo]::new($Directory)
 if (!$path.Exists) { $path=$path.Parent }
 $cursor=$path
 while ($cursor) {
  if ($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $null }
  $cursor=$cursor.Parent
 }
 if ([IO.Path]::DirectorySeparatorChar -eq '\') {
  if ($path.Root.FullName -notmatch '^[a-zA-Z]:\\$') { return $null }
  $drive=[IO.DriveInfo]::new($path.Root.FullName)
  if ($drive.DriveType -ne [IO.DriveType]::Fixed) { return $null }
 } else {
  # The isolated Linux workflow may keep its checkout on a separate mount.
  $drive=[IO.DriveInfo]::GetDrives() | Where-Object {
   ($path.FullName+'/').StartsWith(($_.Name.TrimEnd('/')+'/'),[StringComparison]::Ordinal)
  } | Sort-Object { $_.Name.Length } -Descending | Select-Object -First 1
 }
 if ($drive -and $drive.IsReady) { return $drive.AvailableFreeSpace }
}

function Test-RecentDump([string]$Directory) {
 try {
  $now=[datetime]::UtcNow
  if (Test-Path -LiteralPath $Directory -PathType Container) {
   $folder=[IO.DirectoryInfo]::new($Directory)
   if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unknown location' }
   foreach ($file in $folder.EnumerateFiles('*.dump')) {
    [void](Get-RemainingMs)
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
    if ($file.Length -gt 0 -and $file.LastWriteTimeUtc -le $now -and $file.LastWriteTimeUtc -ge $now.AddHours(-24)) {
     Write-Readiness WARN 'Nonempty dump seen within 24 hours by file time only. Contents and restore are unverified. Keep the matching keys separately.'
     return
    }
   }
  }
 } catch {
  Write-Readiness UNKNOWN 'Cannot inspect local dump evidence. Verify your private backup folder and retry.'
  return
 }
 Write-Readiness UNKNOWN 'No recent nonempty dump found. Run Backup separately and protect the matching .env before updating.'
}

function Test-BackupSpace([string]$Directory,[string]$ContainerId) {
 Start-Stage 'Backup space' 15 'Check free space on the backup drive and in Docker Desktop.'
 try {
  $size=Get-ReadOnlyValue 'select pg_database_size(current_database())' $ContainerId
  if (!$size -or $size -notmatch '^[1-9][0-9]{0,17}$') { throw 'Missing size' }
  $estimate=[math]::Ceiling(([decimal]$size * 1.25 + 64MB) / 1MB)
 } catch {
  Write-Readiness UNKNOWN 'Cannot estimate backup size. Verify database access and free space on both the host and Docker Desktop.'
  return
 }
 foreach ($location in 'Host','Docker') {
  try {
   if ($location -eq 'Host') {
    $free=Get-BackupDriveSpace $Directory
   } else {
    # SaveDump stages its archive in the database container before copying it.
    $df=if ($ContainerId) { DockerRun exec $ContainerId df -Pk /tmp } else { Compose exec -T db df -Pk /tmp }
    if (!$df -or $df -notmatch '\A[^\r\n]+\r?\n\S+\s+\d+\s+\d+\s+([0-9]{1,16})\s+\d+%\s+/[^\r\n]*\z') { throw 'Missing space' }
    $free=[decimal]$Matches[1] * 1KB
   }
   if ($null -eq $free -or $free -lt 0) { throw 'Missing space' }
   $available=[math]::Floor($free / 1MB)
   $summary="$location backup space: $available MiB free, estimated $estimate MiB needed."
   if ($available -lt $estimate) { Write-Readiness BLOCKED "$summary Free more space before Update." }
   else { Write-Readiness OK $summary }
  } catch {
   Write-Readiness UNKNOWN "$location free space unavailable. Check storage manually and retry."
  }
 }
}

function Get-ReadOnlyValue([string]$Statement,[string]$ContainerId) {
 # A separate read-only connection and server-side deadline also bound a
 # query if the local CLI is interrupted. Only fixed aggregate SELECTs here.
 $options='PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=5000'
 if ($ContainerId) {
  DockerRun exec -e $options $ContainerId psql -X -w -v ON_ERROR_STOP=1 -U mikromanager -d mikromanager -Atc $Statement
 } else {
  Compose exec -T -e $options db psql -X -v ON_ERROR_STOP=1 -U mikromanager -d mikromanager -Atc $Statement
 }
}

function Test-ActiveOperations {
 Start-Stage 'Active operations' 15 'Check active work in Operations before retrying.'
 try {
  $flags=Get-ReadOnlyValue "select exists(select 1 from public.batch_jobs where status='running'), exists(select 1 from public.upgrade_runs where status='running'), exists(select 1 from public.work_queue where state='active'), exists(select 1 from public.fleet_changes where state in ('checking','backup','running','verify'))"
  if (!$flags -or $flags -cnotmatch '\A[tf]\|[tf]\|[tf]\|[tf]\z') { throw 'Incomplete status' }
  $busy=$flags.Split('|')
  if ($busy[0] -eq 't') { Write-Readiness BLOCKED 'Running batch jobs. Let them finish.' }
  if ($busy[1] -eq 't') { Write-Readiness BLOCKED 'Firmware upgrades in progress. Wait for completion.' }
  if ($busy[2] -eq 't') { Write-Readiness BLOCKED 'Active device work or terminal sessions. Drain work and close terminals.' }
  if ($busy[3] -eq 't') { Write-Readiness BLOCKED 'Fleet changes in progress. Let them finish.' }
  if ($flags -ceq 'f|f|f|f') { Write-Readiness OK 'No active operations observed.' }
 } catch {
  if ($stage.Clock.ElapsedMilliseconds -ge $stage.LimitMs) {
   Write-Readiness UNKNOWN 'Timed out. Check active work in Operations and retry Preflight.'
  } else {
   Write-Readiness UNKNOWN 'Active operations could not be confirmed. Review database access and running work; older schemas may not expose every check.'
  }
 }
}

function Invoke-UpdatePreflight {
 $script:readinessCode=0
 Start-Stage 'Source project' 15 'Confirm the original checkout, Compose project and database volume.'
 $originalApp=Test-SourceProject
 Wait-Database
 $app=WaitHealthy
 if ($app.Id -cne $originalApp) { Stop-Stage 'App changed during inspection. Retry Preflight.' }
 Write-Readiness OK 'Database, published port and application HTTP health confirmed.'
 if (!$app.Label -or $app.Label -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {
  Write-Readiness UNKNOWN 'Cannot verify the running version label. Check the installed image.'
 } elseif ($app.Label -cne $version) {
  Write-Readiness WARN 'Running version differs from the checkout. This is expected before an upgrade. Confirm the intended release.'
 } else { Write-Readiness OK 'Running version matches the checkout.' }
 Start-Stage 'Backup evidence' 10 'Verify the most recent private database backup.'
 $directory=Join-Path $PWD 'private-backups'
 Test-RecentDump $directory
 Test-BackupSpace $directory
 Test-ActiveOperations
 switch ($script:readinessCode) {
  0 { Write-Host '[READY] No blockers observed. Confirm your backup and maintenance window before running Update.' }
  1 { Write-Host '[BLOCKED] Do not start Update. Resolve the blockers and rerun Preflight.' }
  2 { Write-Host '[UNKNOWN] Do not start Update. Resolve missing evidence and rerun Preflight.' }
 }
 return $script:readinessCode
}
