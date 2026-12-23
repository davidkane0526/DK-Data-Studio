param([Parameter(Mandatory=$true)][string]$Installer, [string]$ExpectedUpdaterVersion = '', [switch]$DiscoverInstalledUpdater, [ValidateSet('none','tree')][string]$ProviderTrial, [switch]$ExpectAuthoringResources, [switch]$RequireDirectMain)
$ErrorActionPreference = "Stop"

# Deliberately processes only the unsigned Tauri branch preview on the hosted
# CI runner. Never install or remove an existing user or Electron installation.
if ($env:GITHUB_ACTIONS -ne "true" -or -not $env:RUNNER_TEMP) {
  throw "This preview installer smoke test only runs on a hosted CI runner."
}
$inputFile = (Resolve-Path -LiteralPath $Installer).Path
if (-not [IO.Path]::GetFileName($inputFile).EndsWith("-setup.exe")) {
  throw "Expected the generated Tauri preview NSIS installer."
}
$root = Join-Path $env:RUNNER_TEMP ("dkds-preview-install-" + [Guid]::NewGuid())
$install = Join-Path $root "app"
$probe = Join-Path $root "projects"
if ($install -match '\s') { throw "Use a CI temp path without spaces for the NSIS /D= argument." }
$null = New-Item -ItemType Directory -Path $probe
$original = Join-Path $probe "untouched-project.json"
[IO.File]::WriteAllText($original, '{"test":"independent synthetic user project"}')
$hash = (Get-FileHash -LiteralPath $original -Algorithm SHA256).Hash

$installed = $null
$trace = $null
$sameProfile = [Environment]::GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER","Process")
try {
  $setup = Start-Process -FilePath $inputFile -ArgumentList @("/S","/D=$install") -Wait -PassThru
  if ($setup.ExitCode -ne 0) { throw "Preview setup exited $($setup.ExitCode)." }
  $exe = Join-Path $install "dkds-tauri-desktop.exe"
  $uninstall = Join-Path $install "uninstall.exe"
  if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or -not (Test-Path -LiteralPath $uninstall -PathType Leaf)) {
    throw "Preview installer did not write its executable and uninstaller to the CI scratch install directory."
  }

  if ($ExpectAuthoringResources) {
    if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Authoring smoke requires the disposable hosted runner.' }
    node scripts/tauri-preview-python-resource.cjs verify $install
    if ($LASTEXITCODE -ne 0) { throw 'Installed preview missing its verified bundled compiler.' }
    Write-Output 'PASS installed signed-preview candidate has the exact pinned offline compiler.'
  }

  [Environment]::SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER",(Join-Path $root "webview"),"Process")
  $installed = Start-Process -FilePath $exe -ArgumentList "--diagnose-startup" -PassThru
  $trace = Join-Path ([IO.Path]::GetTempPath()) "dkds-startup-$($installed.Id).tsv"
  $deadline = [DateTime]::UtcNow.AddSeconds(40)
  $ready = $false
  while ([DateTime]::UtcNow -lt $deadline) {
    $installed.Refresh()
    if ($installed.HasExited) { throw "Installed preview exited before workspace readiness." }
    if ($installed.MainWindowHandle -ne [IntPtr]::Zero -and (Test-Path -LiteralPath $trace)) {
      $ready = [bool](Select-String -LiteralPath $trace -Pattern "^workspace-ready`t" -Quiet)
      if ($ready -and $DiscoverInstalledUpdater) {
        $shown = [bool](Select-String -LiteralPath $trace -Pattern "^custom-frame-shown`t" -Quiet)
        $cover = [bool](Select-String -LiteralPath $trace -Pattern "^native-cover-shown`t" -Quiet)
        $clear = [bool](Select-String -LiteralPath $trace -Pattern "^native-cover-cleared`t" -Quiet)
        $ready = $shown -and (-not $cover -or $clear)
      }
      if ($ready) { break }
    }
    Start-Sleep -Milliseconds 75
  }
  if (-not $ready) { throw "Installed preview never reached workspace readiness." }
  if ($RequireDirectMain) {
    if (-not (Select-String -LiteralPath $trace -Pattern "^custom-frame-shown`t" -Quiet) -or
        (Select-String -LiteralPath $trace -Pattern "^native-cover-" -Quiet)) {
      throw "Installed preview did not start directly in the custom main frame."
    }
    Write-Output "PASS installed preview direct custom main frame, no startup animation."
  }
  if ($ExpectedUpdaterVersion) {
    if ($ExpectedUpdaterVersion -notmatch '^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') { throw "Invalid expected updater version." }
    $label = [regex]::Escape("preview-updater-enabled-v$ExpectedUpdaterVersion")
    if (-not (Select-String -LiteralPath $trace -Pattern "^$label`t" -Quiet)) { throw "Installed preview did not initialize the dedicated updater at the expected app version." }
    Write-Output "PASS native updater configured at installed application version $ExpectedUpdaterVersion."
  }
  if ($ProviderTrial -and (-not $DiscoverInstalledUpdater -or $ExpectedUpdaterVersion -ne '0.1.5')) {
    throw 'Provider trial requires the pinned signed hosted 0.1.5 discovery lane.'
  }
  $discoveryError = $null
  $beforeProvider = [Diagnostics.Stopwatch]::StartNew()
  if ($DiscoverInstalledUpdater) {
    if ($ExpectedUpdaterVersion -notin @('0.1.3','0.1.5') -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Not the pinned hosted proof.' }
    if ($ProviderTrial -ne 'none') {
    try { & (Join-Path $PSScriptRoot 'inspect-installed-tauri-updater-uia.ps1') -OwnedProcess $installed -ExpectedExe $exe -ExpectedVersion $ExpectedUpdaterVersion }
    catch {
      $discoveryError = $_
      $summary = ($_.Exception.Message -replace '[\r\n]', ' ')
      if ($summary.Length -gt 230) { $summary = $summary.Substring(0,230) }
      Write-Warning ('Owned updater UIA discovery failed: ' + $summary)
    }
    }
    if ($ProviderTrial) {
      Write-Output "Provider trial mode=$ProviderTrial inspectionMs=$($beforeProvider.ElapsedMilliseconds)."
      if ($beforeProvider.ElapsedMilliseconds -ge 20000) {
        throw 'Provider inspection exceeded the common 20 s close-request boundary; not a comparable run.'
      }
      while ($beforeProvider.ElapsedMilliseconds -lt 20000) { Start-Sleep -Milliseconds 25 }
      Write-Output "Provider trial mode=$ProviderTrial closeRequestMs=$($beforeProvider.ElapsedMilliseconds)."
    }
  }
  if ($DiscoverInstalledUpdater) {
    $installed.Refresh()
    if ($installed.HasExited) { throw "Installed preview exited before normal close; code=$($installed.ExitCode)." }
    $closeSent = $installed.CloseMainWindow()
    if (-not $closeSent) { throw "Normal close message not sent; no enabled owned main window." }
    Write-Output "Installed preview accepted the normal close message."
    if (-not $installed.WaitForExit(8000)) { throw "Installed preview did not exit within 8 s after the normal close message." }
    if ($installed.ExitCode -ne 0) { throw "Installed preview normal close returned exit code $($installed.ExitCode)." }
    Write-Output "PASS installed preview normal close."
  } elseif (-not $installed.CloseMainWindow() -or -not $installed.WaitForExit(8000) -or $installed.ExitCode -ne 0) {
    throw "Installed preview did not honor normal window close."
  }

  $remove = Start-Process -FilePath $uninstall -ArgumentList "/S" -WorkingDirectory $root -PassThru -Wait
  if ($remove.ExitCode -ne 0) { throw "Preview uninstaller exited $($remove.ExitCode)." }
  if ($DiscoverInstalledUpdater -or $ExpectAuthoringResources) {
    $removalDeadline = [DateTime]::UtcNow.AddSeconds(20)
    while (((Test-Path -LiteralPath $exe -PathType Leaf) -or ($ExpectAuthoringResources -and
        @(Get-ChildItem -LiteralPath (Join-Path $install "dkds-python-embed") -Force -ErrorAction SilentlyContinue).Count)) -and
        [DateTime]::UtcNow -lt $removalDeadline) {
      Start-Sleep -Milliseconds 100
    }
  }
  if (Test-Path -LiteralPath $exe -PathType Leaf) { throw "Preview executable remains after uninstall." }
  if ($ExpectAuthoringResources) {
    node scripts/tauri-preview-python-resource.cjs removed $install
    if ($LASTEXITCODE -ne 0) { throw 'Preview uninstaller left behind bundled compiler files.' }
  }
  if ($hash -ne (Get-FileHash -LiteralPath $original -Algorithm SHA256).Hash) {
    throw "Preview install/uninstall touched the independent project sentinel."
  }
  Write-Output "PASS installed Tauri preview opened its workspace, closed normally, and uninstalled without touching external project data."
  if ($discoveryError) { throw $discoveryError }
} finally {
  [Environment]::SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER",$sameProfile,"Process")
  if ($installed) {
    if (-not $installed.HasExited) { Stop-Process -InputObject $installed -Force -ErrorAction SilentlyContinue }
    $installed.Dispose()
  }
  if ($DiscoverInstalledUpdater -and $trace -and (Test-Path -LiteralPath $trace -PathType Leaf)) {
    Get-Content -LiteralPath $trace -TotalCount 160 | Where-Object {
      $_ -match '^(native-cover-(shown|cleared)|custom-frame-shown|fallback-frame-shown|workspace-ready|web-(project-mounted|workspace-ready|first-render-end)|close-request(-origin-denied|-activity-busy|-armed|-eval-failed|-eval-queued)?|close-token-unavailable|close-authorized|close-destroy-(requested|failed|returned)|close-response(-allowed|-denied|-ipc|-main|-context-denied|-not-authorized)?)[	][0-9]{1,9}[	][0-9]{1,16}$'
    } | Select-Object -First 24 | ForEach-Object { Write-Output "fixture phase: $_" }
  }
  if ($trace) { Remove-Item -LiteralPath $trace -Force -ErrorAction SilentlyContinue }
}
