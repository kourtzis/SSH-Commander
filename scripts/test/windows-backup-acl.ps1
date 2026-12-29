#requires -Version 5.1
# Windows runners only. Exercise the actual NTFS descriptor on a disposable,
# empty directory without registering anything or contacting Docker.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot '../windows-startup.ps1')
. (Join-Path $PSScriptRoot '../windows-backup-folder.ps1')
$user=Get-BackupAccount
$folder=Join-Path ([IO.Path]::GetTempPath()) ('ssh-acl-'+[guid]::NewGuid().ToString('N'))
New-PrivateFolder $folder $user.Sid
try {
 Assert-PrivateAccess $folder $user.Sid
 $file=Join-Path $folder 'empty'
 [IO.File]::WriteAllBytes($file,[byte[]]@())
 # Elevated CI runners can default new file ownership to Administrators.
 # Simulate the standard interactive account used by the limited task.
 $acl=Get-Acl -LiteralPath $file
 $acl.SetOwner([Security.Principal.SecurityIdentifier]::new($user.Sid))
 Set-Acl -LiteralPath $file -AclObject $acl
 Assert-PrivateAccess $file $user.Sid -FileOnly
 $denied=$false
 try { Assert-PrivateAccess $folder 'S-1-5-18' } catch { $denied=$true }
 if (!$denied) { throw 'Accepted another owner' }
} finally { Remove-Item -LiteralPath $folder -Force -Recurse }
