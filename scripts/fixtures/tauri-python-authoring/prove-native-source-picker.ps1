# Opt-in unattended hosted proof of the real picker and its native Cancel.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:GITHUB_REF -ne 'refs/heads/feat/tauri-rust-desktop' -or
    -not [IO.Path]::IsPathFullyQualified([string]$env:RUNNER_TEMP)) {
  throw 'Native picker proof requires the disposable hosted feature-branch runner.'
}
$root = Join-Path $env:RUNNER_TEMP ('dkds-authoring-picker-' + [Guid]::NewGuid())
$app = Join-Path $root 'app'
$env:DKDS_TOP_QA_DIR = Join-Path $root 'native-zip-fixture'
$env:DKDS_TOP_QA_PHASE = 'authoring-resource'
$env:APPDATA = Join-Path $root 'roaming'
$env:LOCALAPPDATA = Join-Path $root 'local'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $root 'webview'
New-Item -ItemType Directory -Path @($app, $env:DKDS_TOP_QA_DIR, $env:APPDATA, $env:LOCALAPPDATA, $env:WEBVIEW2_USER_DATA_FOLDER) | Out-Null
$exe = Join-Path $app 'dkds-tauri-desktop.exe'
Copy-Item -LiteralPath src-tauri/target/debug/dkds-tauri-desktop.exe -Destination $exe
Copy-Item -LiteralPath (Join-Path $env:DKDS_TOP_CI_PYTHON_RESOURCE_ROOT 'dkds-python-embed') -Destination $app -Recurse
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$stdout = Join-Path $root 'picker-app.out'
$stderr = Join-Path $root 'picker-app.err'
$process = Start-Process -FilePath $exe -ArgumentList '--authoring-resource-proof-picker' -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
try {
  $desk = [Windows.Automation.AutomationElement]::RootElement
  $mainMatch = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$process.Id),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'DK Data Studio (Tauri preview)'))
  $ctaMatch = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'从 Python / Jupyter 创建'))
  $button = $null
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  do {
    $process.Refresh()
    if ($process.HasExited) { throw 'Fixture exited before the real native Picker CTA became accessible.' }
    $mains = @($desk.FindAll([Windows.Automation.TreeScope]::Children,$mainMatch))
    if ($mains.Count -gt 1) { throw 'Duplicate isolated preview windows found.' }
    if ($mains.Count -eq 1) {
      $buttons = @($mains[0].FindAll([Windows.Automation.TreeScope]::Descendants,$ctaMatch) | Where-Object {
        $_.Current.IsEnabled -and -not $_.Current.IsOffscreen -and -not $_.Current.BoundingRectangle.IsEmpty
      })
      if ($buttons.Count -gt 1) { throw 'Duplicate visible authoring controls found under preview.' }
      if ($buttons.Count -eq 1) { $button = $buttons[0]; break }
    }
    Start-Sleep -Milliseconds 200
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($null -eq $button) { throw 'UIA could not locate the original visible authoring CTA.' }

  # A native accessibility action on this one exact scoped control; the app
  # still requires a trusted click. If WebView2 does not deliver one, fail.
  $invoke = $null
  if (-not $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) {
    throw 'The original CTA does not expose native UIA Invoke.'
  }
  $invoke.Invoke()
  & (Get-Command pwsh -CommandType Application).Source -NoProfile -File (Join-Path $PSScriptRoot 'discover-owned-dialog.ps1') -AppProcessId $process.Id -ExpectedDialog source -CancelSource
  if ($LASTEXITCODE -ne 0 -or $process.HasExited) {
    throw 'Native picker ownership/cancel was not verified with the app still open.'
  }
  if (Test-Path -LiteralPath (Join-Path $env:DKDS_TOP_QA_DIR 'plugin-installed')) {
    $zips = @(Get-ChildItem -LiteralPath (Join-Path $env:DKDS_TOP_QA_DIR 'plugin-installed') -Recurse -File -Filter '*.dkplugin')
    if ($zips.Count) { throw 'Cancel unexpectedly left an installed plugin.' }
  }
  Write-Output 'PASS original native authoring source picker opened and canceled; no file selected and no install consent tested.'
} catch {
  $proof = @(Get-Content -LiteralPath @($stdout,$stderr) -ErrorAction SilentlyContinue |
    Where-Object { $_ -cmatch '^AUTHORING_PICKER_PROOF (ipc-enter|before-dialog|dialog-returned-selection|dialog-returned-cancel|untrusted-dom-click)$' })
  $proof | Write-Output
  if ($proof -contains 'AUTHORING_PICKER_PROOF untrusted-dom-click') {
    Write-Output 'Picker diagnosis: UIA delivered an untrusted DOM event; production gate rejected it.'
  } elseif ($proof -contains 'AUTHORING_PICKER_PROOF before-dialog') {
    Write-Output 'Picker diagnosis: native IPC reached the real blocking dialog; verify hosted UIA observation.'
  } elseif ($proof -contains 'AUTHORING_PICKER_PROOF ipc-enter') {
    Write-Output 'Picker diagnosis: native IPC entered but did not reach the OS chooser.'
  } else {
    Write-Output 'Picker diagnosis: no native IPC or renderer untrusted-click marker was observed.'
  }
  throw
} finally {
  if (-not $process.HasExited) {
    $null = $process.CloseMainWindow()
    if (-not $process.WaitForExit(5000)) { $process.Kill(); $process.WaitForExit() }
  }
  $process.Dispose()
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
