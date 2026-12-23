# Windows-only process fixture for the private Job Object used by the app smoke.
$ErrorActionPreference = 'Stop'
if (-not ('Dkds.PackagedShutdown.Probe' -as [type])) {
  Add-Type -LiteralPath (Join-Path $PSScriptRoot 'PackagedShutdownProbe.cs')
}
$psImage = (Get-Process -Id $PID -ErrorAction Stop).Path
$folder = Join-Path ([IO.Path]::GetTempPath()) ('dkds-shutdown-fixtures-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $folder
$outside = $normal = $stuck = $ownedChild = $null

function Literal([string]$content) { "'" + $content.Replace("'", "''") + "'" }
function EncodedArgs([string]$text) {
  "-NoProfile -NonInteractive -EncodedCommand " + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($text))
}
function Wait-Condition([scriptblock]$condition, [int]$maxMs, [string]$description) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  do {
    if (& $condition) { return }
    Start-Sleep -Milliseconds 40
  } while ($watch.ElapsedMilliseconds -lt $maxMs)
  throw "Fixture timeout: $description"
}
function Hold([string]$readyPath, [string]$signalPath) {
  $template = @'
$ErrorActionPreference = 'Stop'
$born = (Get-Process -Id $PID).StartTime.ToUniversalTime().Ticks
[IO.File]::WriteAllText(__READY__ + '.new', "$PID,$born")
[IO.File]::Move(__READY__ + '.new', __READY__)
$watch = [Diagnostics.Stopwatch]::StartNew()
while (-not [IO.File]::Exists(__SIGNAL__) -and $watch.ElapsedMilliseconds -lt 120000) {
  Start-Sleep -Milliseconds 40
}
'@
  $template.Replace('__READY__', (Literal $readyPath)).Replace('__SIGNAL__', (Literal $signalPath))
}
function Spawn-And-Leave([string]$child) {
  # Force CreateProcess rather than a ShellExecute broker outside the job.
  $template = @'
$ErrorActionPreference = 'Stop'
$start = [Diagnostics.ProcessStartInfo]::new(__IMAGE__, __ARGS__)
$start.UseShellExecute = $false
$process = [Diagnostics.Process]::Start($start)
if ($null -eq $process) { throw 'Fixture could not start its child.' }
$process.Dispose()
exit
'@
  $template.Replace('__IMAGE__', (Literal $psImage)).Replace('__ARGS__', (Literal (EncodedArgs $child)))
}
function Must-Remain([Dkds.PackagedShutdown.Probe]$probe, [string]$label) {
  Wait-Condition { $probe.GetCounts().Active -eq 1 } 8000 "${label}: one orphaned leaf remains"
  if ($probe.GetCounts().Total -lt 3) { throw "$label did not account for both short-lived ancestors." }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  if ($probe.WaitForEmpty(250)) { throw "$label was incorrectly allowed through the exit gate." }
  if ($watch.ElapsedMilliseconds -gt 2500) { throw "$label accounting did not respect its deadline." }
}

try {
  $outsideReady = Join-Path $folder 'outside.ready'
  $outsideRelease = Join-Path $folder 'outside.release'
  $outside = Start-Process -FilePath $psImage -ArgumentList (EncodedArgs (Hold $outsideReady $outsideRelease)) -PassThru
  Wait-Condition { [IO.File]::Exists($outsideReady) } 8000 'unrelated process is running'

  $ready = Join-Path $folder 'normal.ready'
  $signal = Join-Path $folder 'normal.release'
  $rootArgs = EncodedArgs (Spawn-And-Leave (Spawn-And-Leave (Hold $ready $signal)))
  $normal = [Dkds.PackagedShutdown.Probe]::Start($psImage, $rootArgs, $folder)
  Wait-Condition { [IO.File]::Exists($ready) } 10000 'natural-exit leaf is running'
  Must-Remain $normal 'Natural-exit subtree'
  [IO.File]::WriteAllText($signal, '')
  if (-not $normal.WaitForEmpty(8000)) { throw 'An actually empty private job did not pass the exit gate.' }
  if ($outside.HasExited) { throw 'Draining the private job affected an unrelated process.' }
  $normal.Dispose()
  $normal = $null

  $ready = Join-Path $folder 'stuck.ready'
  $signal = Join-Path $folder 'stuck.release'
  $rootArgs = EncodedArgs (Spawn-And-Leave (Spawn-And-Leave (Hold $ready $signal)))
  $stuck = [Dkds.PackagedShutdown.Probe]::Start($psImage, $rootArgs, $folder)
  Wait-Condition { [IO.File]::Exists($ready) } 10000 'cleanup leaf is running'
  Must-Remain $stuck 'Cleanup subtree'
  $identity = [IO.File]::ReadAllText($ready).Split(',')
  $ownedChild = [Diagnostics.Process]::GetProcessById([int]$identity[0])
  $null = $ownedChild.Handle
  if ($ownedChild.StartTime.ToUniversalTime().Ticks -ne [long]$identity[1]) {
    throw 'Fixture leaf identity changed before its observation.'
  }
  if ($ownedChild.HasExited) { throw 'Fixture leaf exited naturally before cleanup; cannot prove isolated failure cleanup.' }
  $stuck.Dispose()
  $stuck = $null
  if (-not $ownedChild.WaitForExit(8000)) { throw 'Failure cleanup did not close the owned leaf.' }
  if ($outside.HasExited) { throw 'Failure cleanup affected an unrelated process; isolation failed.' }
  Write-Host 'Private shutdown Job Object fixture PASS: orphaned descendants reject shutdown; natural exit passes; cleanup stops only its own subtree.'
} finally {
  if ($null -ne $stuck) { $stuck.Dispose() }
  if ($null -ne $normal) { $normal.Dispose() }
  if ($null -ne $ownedChild) { $ownedChild.Dispose() }
  if ($null -ne $outside) {
    [IO.File]::WriteAllText($outsideRelease, '')
    $null = $outside.WaitForExit(8000)
    $outside.Dispose()
  }
  Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
}
