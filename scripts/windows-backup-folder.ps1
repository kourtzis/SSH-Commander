#requires -Version 5.1
# No user-supplied output path or task command. The private directory is a
# direct child of this account's local (not roaming) application data.
function Get-BackupAccount {
 if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  Stop-Stage 'BackupSchedule requires Windows Task Scheduler and Docker Desktop.'
 }
 $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
 try {
  if (!$identity.IsAuthenticated -or $identity.IsSystem -or $identity.IsAnonymous -or $identity.IsGuest) {
   Stop-Stage 'Use your signed-in Windows Docker Desktop account, not a service account.'
  }
  return @{
   Sid=$identity.User.Value
   Base=[Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
   Shell=Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
  }
 } finally { $identity.Dispose() }
}

function New-PrivateFolder([string]$Path,[string]$Sid) {
 # Set the security descriptor at creation. Never try to repair or take
 # ownership of an existing directory with unknown contents.
 $owner=[Security.Principal.SecurityIdentifier]::new($Sid)
 $security=[Security.AccessControl.DirectorySecurity]::new()
 $security.SetOwner($owner)
 $security.SetAccessRuleProtection($true,$false)
 foreach ($who in $owner,[Security.Principal.SecurityIdentifier]::new('S-1-5-18')) {
  $rule=[Security.AccessControl.FileSystemAccessRule]::new($who,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $security.AddAccessRule($rule)
 }
 if ($PSVersionTable.PSVersion.Major -ge 7) {
  [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($Path),$security)
 } else {
  [void][IO.Directory]::CreateDirectory($Path,$security)
 }
}

function Assert-PrivateAccess([string]$Path,[string]$Sid,[switch]$FileOnly) {
 $item=Get-Item -LiteralPath $Path -Force
 if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint -or $item.PSIsContainer -eq [bool]$FileOnly) {
  Stop-Stage 'Linked or unexpected backup storage. Use a private local directory.'
 }
 $acl=Get-Acl -LiteralPath $Path
 $sidType=[Security.Principal.SecurityIdentifier]
 $ok=$acl.GetOwner($sidType).Value -eq $Sid -and ($FileOnly -or $acl.AreAccessRulesProtected)
 $full=$false
 foreach ($rule in $acl.GetAccessRules($true,$true,$sidType)) {
  if ($rule.IdentityReference.Value -notin @($Sid,'S-1-5-18') -or $rule.AccessControlType -ne 'Allow') {
   $ok=$false
  }
  if ($rule.IdentityReference.Value -eq $Sid -and $rule.FileSystemRights -eq 'FullControl' -and
      ($FileOnly -or ([int]$rule.InheritanceFlags -eq 3 -and [int]$rule.PropagationFlags -eq 0))) { $full=$true }
 }
 if (!$ok -or !$full) {
  Stop-Stage 'Backup permissions are not private. Check ownership and access for this account and SYSTEM.'
 }
}

function Test-BackupLocation($Plan,[switch]$Create) {
 $base=$Plan.Base
 if (!$base -or ![IO.Directory]::Exists($base) -or $Plan.Directory.Length -gt 174) {
  Stop-Stage 'Local application data is unavailable or the destination is too long.'
 }
 $folder=[IO.DirectoryInfo]::new($Plan.Directory)
 $source=[IO.DirectoryInfo]::new($PWD.Path)
 $sep=[IO.Path]::DirectorySeparatorChar
 $comparison=[StringComparison]::OrdinalIgnoreCase
 if (($folder.FullName+$sep).StartsWith(($source.FullName+$sep),$comparison) -or
     ($source.FullName+$sep).StartsWith(($folder.FullName+$sep),$comparison)) {
  Stop-Stage 'Backup storage must be separate from the checkout.'
 }
 foreach ($root in $source,$folder.Parent) {
  if ($sep -eq '\') {
   if ($root.Root.FullName -notmatch '^[A-Za-z]:\\$' -or
       [IO.DriveInfo]::new($root.Root.FullName).DriveType -ne 'Fixed') {
    Stop-Stage 'Use local fixed storage for the checkout and private backups.'
   }
  }
  for ($cursor=$root; $cursor; $cursor=$cursor.Parent) {
   if (!$cursor.Exists -or $cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    Stop-Stage 'A storage path is unavailable or linked. Use local folders without junctions.'
   }
  }
 }
 if (!(Test-Path -LiteralPath $Plan.Directory)) {
  if (!$Create) { return $false }
  New-PrivateFolder $Plan.Directory $Plan.Sid
 }
 Assert-PrivateAccess $Plan.Directory $Plan.Sid
 return $true
}

function Show-LastBackup($Plan) {
 # Only a completed, verified publish receives the final filename. File
 # evidence is independent of the most recent Task Scheduler exit code.
 if (Test-BackupLocation $Plan) {
  $latest=$null
  foreach ($file in ([IO.DirectoryInfo]::new($Plan.Directory)).EnumerateFiles('*.dump')) {
   [void](Get-RemainingMs)
   if ($file.Name -cnotmatch '^ssh-db-\d{8}T\d{6}Z-[a-f0-9]{32}\.dump$' -or
       ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -le 0 -or
       $file.LastWriteTimeUtc -gt [datetime]::UtcNow) { continue }
   if (!$latest -or $file.LastWriteTimeUtc -gt $latest.LastWriteTimeUtc) { $latest=$file }
  }
  if ($latest) {
   Assert-PrivateAccess $latest.FullName $Plan.Sid -FileOnly
   Write-Host ("Last success evidence (latest completed file, includes Test): "+$latest.LastWriteTimeUtc.ToString('u'))
   return
  }
 }
 Write-Host 'Last success: no completed backup found.'
}
