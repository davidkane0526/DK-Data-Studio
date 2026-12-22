param([Parameter(Mandatory=$true)][System.Diagnostics.Process]$OwnedProcess,
      [Parameter(Mandatory=$true)][string]$ExpectedExe)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'UIA inspection requires a disposable hosted Windows runner.'
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$OwnedProcess.Refresh()
$hwnd = $OwnedProcess.MainWindowHandle
if ($OwnedProcess.HasExited -or $hwnd -eq [IntPtr]::Zero -or
    $OwnedProcess.MainModule.FileName -ne $ExpectedExe) { throw 'No exact owned installed application window.' }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($root.Current.ProcessId -ne $OwnedProcess.Id -or $root.Current.NativeWindowHandle -ne $hwnd.ToInt64()) {
  throw 'UIA root does not identify the owned app window.'
}
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$queue = [System.Collections.Generic.Queue[System.Windows.Automation.AutomationElement]]::new()
$queue.Enqueue($root)
$matches = [System.Collections.Generic.List[object]]::new()
$clock = [Diagnostics.Stopwatch]::StartNew()
$hostCount = 0; $foreignCount = 0; $foreignVersionCandidate = 0
for ($n = 0; $queue.Count -and $n -lt 900 -and $clock.Elapsed.TotalSeconds -lt 15; $n++) {
  $item = $queue.Dequeue()
  $props = $item.Current
  if ($props.ProcessId -eq $OwnedProcess.Id) { $hostCount++ }
  else {
    $foreignCount++
    if ($props.ControlType.ProgrammaticName -eq 'ControlType.Button') {
      if ($props.AutomationId -eq 'appVersionBtn' -or $props.Name -eq 'v0.1.3') { $foreignVersionCandidate++ }
    }
  }
  if ($props.ProcessId -eq $OwnedProcess.Id -and
      ($props.AutomationId -in @('appVersionBtn','updateBtn','updatePanel') -or
       $props.Name -in @('v0.1.3','软件更新','Software Update'))) {
    $matches.Add([pscustomobject]@{ Id=$props.AutomationId; Name=$props.Name;
      Kind=$props.ControlType.ProgrammaticName; Visible=(-not $props.IsOffscreen); Enabled=$props.IsEnabled })
  }
  $child = $walker.GetFirstChild($item)
  for ($i=0; $null -ne $child -and $i -lt 900 -and $queue.Count -lt 900 -and $clock.Elapsed.TotalSeconds -lt 15; $i++) {
    $queue.Enqueue($child)
    $child = $walker.GetNextSibling($child)
  }
}
$OwnedProcess.Refresh()
if ($OwnedProcess.HasExited -or $OwnedProcess.MainWindowHandle -ne $hwnd) { throw 'Owned root changed during UIA inspection.' }
Write-Output "UIA owned-root traversal: host=$hostCount foreign=$foreignCount foreignVersionCandidates=$foreignVersionCandidate pending=$($queue.Count)"
$matches | Select-Object -First 12 | ConvertTo-Json -Compress | Write-Output
$badge = @($matches | Where-Object { $_.Kind -eq 'ControlType.Button' -and $_.Visible -and $_.Enabled -and
  ($_.Id -eq 'appVersionBtn' -or $_.Name -eq 'v0.1.3') })
if ($badge.Count -ne 1) { throw 'A unique enabled, visible owned version button was not established.' }
Write-Output 'PASS read-only owned version badge; update dock and consent not opened.'
