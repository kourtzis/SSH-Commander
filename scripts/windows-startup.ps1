#requires -Version 5.1
# Shared by Install, Update and the read-only Check. Only fixed messages and
# validated public metadata go to the console, never Docker/HTTP output.
$stage = $null
$heartbeatMs = 10000
$pollMs = 3000

function Start-Stage([string]$Name, [int]$Seconds, [string]$Advice) {
 $script:stage = @{
  Name=$Name; LimitMs=1000*$Seconds; Advice=$Advice
  Clock=[Diagnostics.Stopwatch]::StartNew(); Next=$heartbeatMs
 }
 Write-Host "[$Name +0s] $Action"
}

function Stop-Stage([string]$Message) {
 $errorInfo = [InvalidOperationException]::new('Startup check failed')
 $errorInfo.Data['OperatorMessage'] = $Message
 throw $errorInfo
}

function Get-RemainingMs {
 $elapsed = $stage.Clock.ElapsedMilliseconds
 if ($elapsed -ge $stage.Next) {
  Write-Host "[$($stage.Name) +$([math]::Floor($elapsed/1000))s] Still waiting..."
  $stage.Next = $elapsed + $heartbeatMs
 }
 # A manual restore may be inside a transaction or reversing a rename. Never
 # interrupt it with a startup deadline. Its later readiness checks are bounded.
 if (!$stage.LimitMs) { return [int]::MaxValue }
 if ($elapsed -ge $stage.LimitMs) { Stop-Stage "Timed out. $($stage.Advice)" }
 return [int]($stage.LimitMs - $elapsed)
}

function Wait-Poll {
 Start-Sleep -Milliseconds ([math]::Min($pollMs, (Get-RemainingMs)))
 [void](Get-RemainingMs)
}

# ProcessStartInfo.ArgumentList isn't available on Windows PowerShell 5.1.
# Use the native argv quoting rules, not cmd.exe or a PowerShell command string.
function New-DockerProcess([string[]]$Arguments) {
 $p = [Diagnostics.Process]::new()
 $p.StartInfo.FileName = $dockerPath
 $p.StartInfo.WorkingDirectory = $PWD.Path
 $p.StartInfo.UseShellExecute = $false
 $p.StartInfo.CreateNoWindow = $true
 $p.StartInfo.RedirectStandardOutput = $true
 $p.StartInfo.RedirectStandardError = $true
 $p.StartInfo.RedirectStandardInput = $true
 if ($version) { $p.StartInfo.EnvironmentVariables['SSH_BUILD_VERSION'] = $version }
 $quoted = foreach ($arg in $Arguments) {
  '"' + ($arg -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
 }
 $p.StartInfo.Arguments = $quoted -join ' '
 return $p
}

# Docker invokes Compose as a child process. On Windows PowerShell 5.1 the
# .NET Framework has no Kill(entireProcessTree), so target just this CLI tree.
function Stop-LocalCli([Diagnostics.Process]$Process) {
 if ($Process.HasExited) { return }
 if ($PSVersionTable.PSVersion.Major -ge 7) {
  $Process.Kill($true)
  return
 }
 $kill = [Diagnostics.Process]::new()
 try {
  $kill.StartInfo.FileName = Join-Path ([Environment]::SystemDirectory) 'taskkill.exe'
  $kill.StartInfo.Arguments = "/PID $($Process.Id) /T /F"
  $kill.StartInfo.UseShellExecute = $false
  $kill.StartInfo.CreateNoWindow = $true
  $kill.StartInfo.RedirectStandardError = $true
  $kill.StartInfo.RedirectStandardOutput = $true
  [void]$kill.Start()
  [void]$kill.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
  [void]$kill.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
  if (!$kill.WaitForExit(1500)) { $kill.Kill() }
 } finally {
  $kill.Dispose()
  if (!$Process.HasExited) { $Process.Kill() }
 }
}

function Invoke-DockerProcess([string[]]$Arguments) {
 [void](Get-RemainingMs)
 $p = New-DockerProcess $Arguments
 # Drain both pipes concurrently, including large builds. Retain only small
 # query results and the app launch error for classifying a port collision.
 $capture = $Arguments[0] -in @('info','inspect','volume') -or
  ($Arguments[0] -eq 'compose' -and ($Arguments[1] -eq 'version' -or
   $Arguments[3] -in @('ps','port') -or $Arguments -contains '-Atc'))
 $launch = $Arguments -contains 'up' -and $Arguments[-1] -eq 'app'
 try {
  [void]$p.Start()
  $p.StandardInput.Close()
  if ($capture) { $stdout=$p.StandardOutput.ReadToEndAsync() }
  else { $stdout=$p.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null) }
  if ($launch) { $stderr=$p.StandardError.ReadToEndAsync() }
  else { $stderr=$p.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null) }
  # A hung plugin can keep the pipes open after the CLI exits. Bound both.
  while (!$p.WaitForExit([math]::Min(500,(Get-RemainingMs)))) {}
  while (!$stdout.IsCompleted -or !$stderr.IsCompleted) {
   Start-Sleep -Milliseconds ([math]::Min(50,(Get-RemainingMs)))
  }
  [void](Get-RemainingMs)
  if ($stdout.IsFaulted -or $stderr.IsFaulted) { Stop-Stage $stage.Advice }
  if ($launch -and $p.ExitCode -ne 0 -and
      $stderr.Result -match 'port is already allocated|address already in use|ports are not available|bind:') {
   Stop-Stage 'Port unavailable. Free the configured app port or choose an unused APP_PORT before retrying.'
  }
  $text = if ($capture) { $stdout.Result.Trim() } else { '' }
  return @{Code=$p.ExitCode; Text=$text}
 } finally {
  # Only stop the local CLI on timeout. Never stop a container, interrupt
  # its entrypoint migrations or try to undo a partially completed start.
  try { Stop-LocalCli $p } catch { }
  $p.Dispose()
 }
}

function DockerRun {
 $result = Invoke-DockerProcess $args
 if ($result.Code -ne 0) { Stop-Stage $stage.Advice }
 if ($result.Text) { return $result.Text }
}

function Compose { DockerRun compose -f docker-compose.yml @args }

function Wait-Engine {
 Start-Stage 'Docker Desktop' 60 'Engine unavailable. Start Docker Desktop, wait for the Linux engine and check the Docker context.'
 $cli = Get-Command docker -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
 if (!$cli) { Stop-Stage 'Docker CLI missing. Install Docker Desktop and reopen PowerShell.' }
 $script:dockerPath = $cli.Source
 do {
  $result = Invoke-DockerProcess @('info','--format','{{.OSType}}')
  if ($result.Code -eq 0) {
   if ($result.Text -ne 'linux') { Stop-Stage 'Switch Docker Desktop to Linux containers, then retry.' }
   break
  }
  Wait-Poll
 } while ($true)
 Start-Stage 'Docker Compose' 15 'Compose unavailable. Enable the Compose plugin in Docker Desktop or update Docker Desktop.'
 $composeVersion = DockerRun compose version --short
 if ($composeVersion -notmatch '^v?([0-9]+)\.' -or [int]$Matches[1] -lt 2) { Stop-Stage $stage.Advice }
}

function Wait-Database {
 Start-Stage 'Database health' 90 'PostgreSQL is not ready. Check the db container status in Docker Desktop, then run Check again.'
 $dbId = if ($Action -eq 'Check') { $existing } else { Compose ps -a -q db }
 if (!$dbId) { Stop-Stage 'No database container. Check the original checkout and Compose project name.' }
 do {
  $state = DockerRun inspect --type container --format '{{.State.Status}}:{{if .State.Health}}{{.State.Health.Status}}{{end}}' $dbId
  switch -Wildcard ($state) {
   'running:healthy' { return }
   'running:starting' { $stage.Advice = 'PostgreSQL is still starting. Allow recovery to finish, then run Check again.' }
   'running:unhealthy' { $stage.Advice = 'PostgreSQL is unhealthy. Check Docker Desktop disk space and db status; keep the original volume.' }
   'restarting:*' { $stage.Advice = 'PostgreSQL is restarting. Check Docker Desktop resources and the original database configuration.' }
   'running:' { Stop-Stage 'Missing database health check. Verify the source Compose file and project.' }
   default { Stop-Stage 'Database is not running. Check the db container in the original Docker Desktop project.' }
  }
  # Docker can mark a slow first initialization unhealthy before it recovers.
  Wait-Poll
 } while ($true)
}

function Test-AppHealth {
 # Bound the response body as well as the connection. Do not follow redirects
 # from another service on the same port or send a local probe to a proxy.
 $limit = [math]::Min(3000,(Get-RemainingMs))
 try {
  $request = $client.GetAsync("http://127.0.0.1:$portNumber/api/healthz")
  if (!$request.Wait($limit)) { return $false }
  $response = $request.GetAwaiter().GetResult()
  try {
   if ([int]$response.StatusCode -ne 200) { return $false }
   $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
   return ($body -is [pscustomobject] -and $body.status -is [string] -and $body.status -ceq 'ok')
  } finally { $response.Dispose() }
 } catch { return $false }
 finally { $client.CancelPendingRequests() }
}

function WaitHealthy {
 Start-Stage 'App port' 15 'Check the running app and its published port in Docker Desktop. Use the original project and APP_PORT.'
 $running = Compose ps -q app
 if (!$running) { Stop-Stage 'App is not running. Check the app container in the original Docker Desktop project.' }
 $published = Compose port app 3000
 if ($published -notmatch ":${portNumber}(\s|$)") { Stop-Stage 'Port mismatch. Compare the published app port in Docker Desktop with APP_PORT.' }
 Start-Stage 'App health' 180 'No healthy HTTP response. Startup migrations may still be running. Leave the app running and retry Check.'
 Add-Type -AssemblyName System.Net.Http
 $handler = [Net.Http.HttpClientHandler]::new()
 $handler.UseProxy = $false
 $handler.AllowAutoRedirect = $false
 $client = [Net.Http.HttpClient]::new($handler)
 try {
  $client.Timeout = [TimeSpan]::FromSeconds(3)
  $client.MaxResponseContentBufferSize = 4096
  while (!(Test-AppHealth)) { Wait-Poll }
  [void](Get-RemainingMs)
 } finally { $client.Dispose() }

 Start-Stage 'Image version' 15 'Could not verify the running image. Check the app container, then retry Check.'
 if ((Compose ps -q app) -ne $running) { Stop-Stage 'App changed during the health check. Run Check again.' }
 $label = DockerRun inspect --type container --format '{{.Config.Labels.version}}' $running
 if ($label -cne $version) {
  Stop-Stage "Version mismatch. Expected $version. Confirm the checkout, then run Update during maintenance."
 }
 Write-Host "SSH Commander $version ready at http://localhost:$portNumber (database healthy, HTTP healthy, image version verified)."
}
