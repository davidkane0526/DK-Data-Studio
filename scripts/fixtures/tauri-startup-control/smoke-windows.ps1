param([string]$PrebuiltExe)
$ErrorActionPreference = "Stop"
$fixture = Join-Path $env:RUNNER_TEMP ("dkds-startup-control-" + [Guid]::NewGuid())
if ($PrebuiltExe) {
  $exe = (Resolve-Path -LiteralPath $PrebuiltExe).Path
  $null = New-Item -ItemType Directory -Path $fixture
} else {
  node "$PSScriptRoot/stage.cjs" $fixture
  if ($LASTEXITCODE -ne 0) { throw "Could not stage startup control." }
  rustup toolchain install stable --profile minimal
  if ($LASTEXITCODE -ne 0) { throw "Could not initialize the stable Rust toolchain." }
  rustc +stable --edition=2021 --test "$PSScriptRoot/control_page.rs" -o "$fixture/control-page-test.exe"
  if ($LASTEXITCODE -ne 0) { throw "Control page URL tests did not compile." }
  & "$fixture/control-page-test.exe"
  if ($LASTEXITCODE -ne 0) { throw "Control page URL tests failed." }
  cargo +stable build --locked --release --manifest-path "$fixture/Cargo.toml" --target-dir "$fixture/target" --features custom-protocol
  if ($LASTEXITCODE -ne 0) { throw "Startup control compilation failed." }

  $exe = "$fixture/target/release/dkds-tauri-desktop.exe"
}
$sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash
$before = [Environment]::GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", "Process")
$process = $null
$trace = $null
$stages = @{}
$required = @("rust-entry", "before-tauri-run", "tauri-builder-returned", "host-setup", "control-page-ready")
$traceStages = $required + @("control-event-loop-ready", "control-page-started", "control-other-page-started", "control-other-page-finished")
try {
  [Environment]::SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", "$fixture/webview-profile", "Process")
  $elapsed = [Diagnostics.Stopwatch]::StartNew()
  $process = Start-Process -PassThru -FilePath $exe -ArgumentList "--diagnose-startup"
  $trace = Join-Path ([IO.Path]::GetTempPath()) "dkds-startup-$($process.Id).tsv"
  while ($elapsed.Elapsed.TotalSeconds -lt 30) {
    if ($process.HasExited) { throw "Startup control exited before readiness." }
    if (Test-Path -LiteralPath $trace) {
      foreach ($line in Get-Content -LiteralPath $trace) {
        $fields = $line -split "`t"
        if ($fields.Count -eq 3 -and $traceStages -contains $fields[0] -and $fields[1] -match '^\d+$') {
          $stages[$fields[0]] = [long]$fields[1]
        }
      }
      if (@($required | Where-Object { -not $stages.ContainsKey($_) }).Count -eq 0) { break }
    }
    Start-Sleep -Milliseconds 25
  }

  $missing = @($required | Where-Object { -not $stages.ContainsKey($_) })
  $complete = $missing.Count -eq 0 -and $elapsed.Elapsed.TotalSeconds -lt 30
  $result = [ordered]@{
    complete = $complete
    sha256 = $sha256
    image = "$env:ImageOS/$env:ImageVersion"
    observedMs = $elapsed.ElapsedMilliseconds
    stagesMs = $stages
    missing = $missing
  }
  Write-Output ("Minimal WebView2 startup control " + ($result | ConvertTo-Json -Compress -Depth 4))
  if (-not $complete) { throw "Minimal startup control did not reach host and page readiness within 30s." }
  if ($stages["tauri-builder-returned"] -gt $stages["host-setup"] -or
      $stages["host-setup"] -gt $stages["control-page-ready"]) {
    throw "Minimal startup control reported an unexpected stage ordering."
  }
  Write-Output "PASS isolated minimal WebView2 control reached Rust host and local page readiness."
} finally {
  if ($null -ne $process) {
    if (-not $process.HasExited) { Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue }
    $stopped = $process.WaitForExit(3000)
    $process.Dispose()
  }
  if ($trace) { Remove-Item -LiteralPath $trace -Force -ErrorAction SilentlyContinue }
  [Environment]::SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", $before, "Process")
  if ($null -ne $process -and -not $stopped) { throw "The owned startup control did not exit during cleanup." }
}
