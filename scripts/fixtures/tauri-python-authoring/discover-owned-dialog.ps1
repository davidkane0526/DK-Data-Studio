# Scoped UIA discovery; optional source Cancel only on an exact owned dialog.
# Never types, selects files, confirms install, or touches another process.
param(
  [Parameter(Mandatory=$true)][int]$AppProcessId,
  [Parameter(Mandatory=$true)][ValidateSet('source','install')][string]$ExpectedDialog,
  [switch]$CancelSource
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($CancelSource -and $ExpectedDialog -ne 'source') { throw 'Only source picker Cancel is supported.' }
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:GITHUB_REF -ne 'refs/heads/feat/tauri-rust-desktop' -or
    -not [IO.Path]::IsPathFullyQualified([string]$env:RUNNER_TEMP)) {
  throw 'UIA discovery is limited to the isolated Windows feature-branch fixture.'
}

$root = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
$process = Get-Process -Id $AppProcessId
try {
  $path = $process.MainModule.FileName
  if (-not $path.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($path) -cne 'dkds-tauri-desktop.exe' -or
      [IO.Path]::GetRelativePath($root,$path) -notmatch '\Adkds-authoring-picker-[0-9a-f-]{36}\\app\\dkds-tauri-desktop\.exe\z') {
    throw 'Expected only the disposable preview process.'
  }
  Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DkdsProofOwnedDialog {
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint command);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
'@
  $title = if ($ExpectedDialog -eq 'source') { '选择 Python / Jupyter 源码' } else { '安装插件 ZIP' }
  $rootElement = [Windows.Automation.AutomationElement]::RootElement
  $conditions = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$AppProcessId),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$title))
  $mainConditions = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$AppProcessId),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'DK Data Studio (Tauri preview)'))
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  do {
    $process.Refresh()
    if ($process.HasExited) { throw 'The isolated preview exited before the owned dialog appeared.' }
    $windows = @($rootElement.FindAll([Windows.Automation.TreeScope]::Children,$mainConditions) | Where-Object {
      $handle = [IntPtr]$_.Current.NativeWindowHandle
      $handle -ne [IntPtr]::Zero -and [DkdsProofOwnedDialog]::GetWindow($handle,4) -eq [IntPtr]::Zero
    })
    if ($windows.Count -gt 1) { throw 'More than one isolated preview main window matched.' }
    $main = if ($windows.Count -eq 1) { [IntPtr]$windows[0].Current.NativeWindowHandle } else { [IntPtr]::Zero }
    $modalMatches = @($rootElement.FindAll([Windows.Automation.TreeScope]::Children,$conditions) | Where-Object {
      $handle = [IntPtr]$_.Current.NativeWindowHandle
      $main -ne [IntPtr]::Zero -and $handle -ne $main -and
        [DkdsProofOwnedDialog]::GetWindow($handle,4) -eq $main -and # GW_OWNER
        [DkdsProofOwnedDialog]::IsWindowVisible($handle)
    })
    if ($modalMatches.Count -gt 1) { throw 'More than one same-process owned modal matched the expected title.' }
    if ($modalMatches.Count -eq 1) {
      $seen = @()
      $cancelControls = @()
      $walker = [Windows.Automation.TreeWalker]::ControlViewWalker
      $queue = [Collections.Generic.Queue[Windows.Automation.AutomationElement]]::new()
      $queue.Enqueue($modalMatches[0])
      # Bounded tree discovery. Do not report any typed value, title, label or path.
      for ($i=0; $queue.Count -gt 0 -and $i -lt 160; $i++) {
        $node = $queue.Dequeue()
        $c = $node.Current
        if ($c.ProcessId -eq $AppProcessId -and $c.AutomationId -match '\A[A-Za-z0-9_.-]{1,64}\z') {
          $valuePattern = $null
          $invokePattern = $null
          if ($CancelSource -and $c.ControlType -eq [Windows.Automation.ControlType]::Button -and
              $c.AutomationId -ceq '2' -and $c.Name -cin @('Cancel','取消') -and $c.IsEnabled) {
            $cancelControls += $node
          }
          $seen += [pscustomobject]@{
            automationId=$c.AutomationId
            controlType=$c.ControlType.ProgrammaticName
            valueAvailable=$node.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$valuePattern)
            invokeAvailable=$node.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invokePattern)
          }
        }
        for ($child=$walker.GetFirstChild($node); $null -ne $child -and $queue.Count -lt 160; $child=$walker.GetNextSibling($child)) {
          if ($child.Current.ProcessId -eq $AppProcessId) { $queue.Enqueue($child) }
          else { break }
        }
      }
      if (-not $seen.Count) { throw 'Matched modal, but no process-owned automation controls were exposed.' }
      Write-Output ("PASS owned authoring modal discovered ({0}): {1}" -f $ExpectedDialog,($seen | ConvertTo-Json -Compress))
      if ($CancelSource) {
        if ($cancelControls.Count -ne 1) { throw 'Expected unique native IDCANCEL in the owned source picker.' }
        $dialogHandle = [IntPtr]$modalMatches[0].Current.NativeWindowHandle
        $cancelInvoke = $null
        if (-not $cancelControls[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$cancelInvoke)) {
          throw 'Native source picker Cancel has no Invoke pattern.'
        }
        if ([DkdsProofOwnedDialog]::GetWindow($dialogHandle,4) -ne $main -or
            -not [DkdsProofOwnedDialog]::IsWindowVisible($dialogHandle) -or
            $cancelControls[0].Current.ProcessId -ne $AppProcessId -or $cancelControls[0].Current.IsOffscreen) {
          throw 'Owned native source Cancel became unavailable.'
        }
        $cancelInvoke.Invoke()
        $closeBy = [DateTime]::UtcNow.AddSeconds(5)
        while ([DkdsProofOwnedDialog]::IsWindowVisible($dialogHandle) -and [DateTime]::UtcNow -lt $closeBy) {
          Start-Sleep -Milliseconds 100
        }
        if ([DkdsProofOwnedDialog]::IsWindowVisible($dialogHandle)) { throw 'Native picker did not close after Cancel.' }
        Write-Output 'PASS same-process owned native source picker canceled without selecting a file.'
      }
      exit 0
    }
    Start-Sleep -Milliseconds 150
  } while ([DateTime]::UtcNow -lt $deadline)
  # Diagnostic counts only; keep the exact owner/title test unchanged.
  $appCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$AppProcessId)
  $appWindows = @($rootElement.FindAll([Windows.Automation.TreeScope]::Children,$appCondition))
  $sameAppOwnedCount = @($appWindows | Where-Object {
    $h=[IntPtr]$_.Current.NativeWindowHandle
    $main -ne [IntPtr]::Zero -and $h -ne $main -and [DkdsProofOwnedDialog]::GetWindow($h,4) -eq $main
  }).Count
  Write-Output "Picker UIA observation: preview root observed=$($main -ne [IntPtr]::Zero); same-process top-level count=$($appWindows.Count); directly owned count=$sameAppOwnedCount."
  throw 'The exact same-process, main-window-owned authoring modal was not observable through UIA.'
} finally {
  $process.Dispose()
}
