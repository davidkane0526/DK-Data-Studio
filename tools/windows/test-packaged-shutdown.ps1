param(
  [Parameter(Mandatory=$true)][string]$ExecutablePath,
  [ValidateRange(1,60)][int]$StartupTimeoutSeconds = 25,
  [ValidateRange(1,30)][int]$ExitTimeoutSeconds = 12,
  [switch]$CommandCloseSmoke
)

$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $ExecutablePath).Path
if (-not ('Dkds.PackagedShutdown.Probe' -as [type])) {
  Add-Type -LiteralPath (Join-Path $PSScriptRoot 'PackagedShutdownProbe.cs')
}

$probe = $null
try {
  Write-Host "Launching packaged Desktop runtime in its own Job Object: $exe"
  $hadSmokeEnv = Test-Path Env:DKDS_WINDOW_COMMAND_CLOSE_SMOKE
  $previousSmokeEnv = $env:DKDS_WINDOW_COMMAND_CLOSE_SMOKE
  try {
    if ($CommandCloseSmoke) { $env:DKDS_WINDOW_COMMAND_CLOSE_SMOKE = '1' }
    else { Remove-Item Env:DKDS_WINDOW_COMMAND_CLOSE_SMOKE -ErrorAction SilentlyContinue }
    $probe = [Dkds.PackagedShutdown.Probe]::Start($exe, '', (Split-Path -Parent $exe))
  } finally {
    if ($hadSmokeEnv) { $env:DKDS_WINDOW_COMMAND_CLOSE_SMOKE = $previousSmokeEnv }
    else { Remove-Item Env:DKDS_WINDOW_COMMAND_CLOSE_SMOKE -ErrorAction SilentlyContinue }
  }

  Write-Host "Root PID=$($probe.RootProcessId)"
  $window = $probe.WaitForWindow('DK Data Studio.exe', ($StartupTimeoutSeconds * 1000))
  if ($null -eq $window) {
    $counts = $probe.GetCounts()
    throw "The packaged Desktop runtime did not expose an owned application window within $StartupTimeoutSeconds seconds (active=$($counts.Active) total=$($counts.Total))."
  }

  if ($CommandCloseSmoke) {
    Write-Host "Waiting for renderer titlebar close command PID=$($window.ProcessId) HWND=$($window.Handle)"
  } else {
    Write-Host "Closing main window PID=$($window.ProcessId) HWND=$($window.Handle)"
    $probe.RequestClose($window)
  }

  if (-not $probe.WaitForEmpty($ExitTimeoutSeconds * 1000)) {
    $counts = $probe.GetCounts()
    throw "Residual owned application processes after main-window close: active=$($counts.Active), total=$($counts.Total), deadline=${ExitTimeoutSeconds}s."
  }

  if ($CommandCloseSmoke) {
    Write-Host 'Packaged Desktop renderer titlebar-close process tree reached zero.'
  } else {
    Write-Host 'Packaged Desktop normal-close process tree reached zero.'
  }
} finally {
  # Must run after the unforced zero check (or on failure). Closing the private
  # job can clean up its members without ever addressing a reused PID.
  if ($null -ne $probe) { $probe.Dispose() }
}
