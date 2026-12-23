param([Parameter(Mandatory=$true)][int]$TargetProcessId,[Parameter(Mandatory=$true)][string]$TracePath)
$ErrorActionPreference='Stop'
$stage='init'
trap { @{failureStage=$stage}|ConvertTo-Json -Compress;exit 1 }
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $TargetProcessId -le 0) { throw 'Hosted benchmark only' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class DkdsHostedUi {
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; public POINT(int x,int y){X=x;Y=y;} }
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
}
'@
if ([DkdsHostedUi]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero) {throw 'Cannot set hosted input DPI context'}
$clock=[Diagnostics.Stopwatch]::StartNew()
$deadline=120000
$stage='trace-ready'
$ready=$false
while ($clock.ElapsedMilliseconds -lt $deadline) {
 if (Test-Path -LiteralPath $TracePath) {
  $lines=Get-Content -LiteralPath $TracePath -ErrorAction Stop
  if (($lines -match '^workspace-ready\t[0-9]{1,9}\t[0-9]{1,16}$') -and ($lines -match '^(custom|fallback)-frame-shown\t[0-9]{1,9}\t[0-9]{1,16}$')) {$ready=$true;break}
 }
 Start-Sleep -Milliseconds 25
}
if (!$ready) {throw 'No native workspace-ready witness'}
$stage='window'
$p=Get-Process -Id $TargetProcessId
$p.Refresh()
$hwnd=$p.MainWindowHandle
if ($hwnd -eq [IntPtr]::Zero) {throw 'No exact benchmark window'}
$pidCheck=[uint32]0
[void][DkdsHostedUi]::GetWindowThreadProcessId($hwnd,[ref]$pidCheck)
if ($pidCheck -ne $TargetProcessId) {throw 'Benchmark HWND PID mismatch'}
$stage='foreground'
$focusRequested=$false
if ([DkdsHostedUi]::GetForegroundWindow() -ne $hwnd) {
 $focusRequested=$true;[void][DkdsHostedUi]::SetForegroundWindow($hwnd)
 Start-Sleep -Milliseconds 50
}
if ([DkdsHostedUi]::GetForegroundWindow() -ne $hwnd) {throw 'Benchmark window not foreground'}
$stage='uia'
$root=[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($root.Current.ProcessId -ne $TargetProcessId) {throw 'UIA root PID mismatch'}
function Find-VisibleButton([string]$name) {
 $condition=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty,$name)
 $items=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition)
 $visible=@()
 foreach ($node in $items) {
  try {
   $c=$node.Current
   if ($c.ControlType -eq [System.Windows.Automation.ControlType]::Button -and !$c.IsOffscreen -and $c.IsEnabled -and !$c.BoundingRectangle.IsEmpty) {$visible+=,$node}
  }catch [System.Windows.Automation.ElementNotAvailableException] {}
 }
 if ($visible.Count -gt 1) {throw 'Ambiguous actual benchmark button'}
 if ($visible.Count -eq 1) {return $visible[0]}
 return $null
}
function Click-Exact([System.Windows.Automation.AutomationElement]$element) {
 if ([DkdsHostedUi]::GetForegroundWindow() -ne $hwnd) {throw 'Lost benchmark foreground'}
 $point=New-Object System.Windows.Point
 if (!$element.TryGetClickablePoint([ref]$point) -or [double]::IsNaN($point.X) -or [double]::IsNaN($point.Y) -or [double]::IsInfinity($point.X) -or [double]::IsInfinity($point.Y)) {throw 'Benchmark button not clickable'}
 $x=[int][Math]::Round($point.X);$y=[int][Math]::Round($point.Y)
 $hit=[DkdsHostedUi]::WindowFromPoint([DkdsHostedUi+POINT]::new($x,$y))
 if ($hit -eq [IntPtr]::Zero -or [DkdsHostedUi]::GetAncestor($hit,2) -ne $hwnd) {throw 'Benchmark click point outside exact HWND'}
 if (![DkdsHostedUi]::SetCursorPos($x,$y)) {throw 'Cannot move hosted mouse'}
 # OS mouse input, never UIA InvokePattern/DOM dispatch.
 $when=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
 [DkdsHostedUi]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
 [DkdsHostedUi]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
 return $when
}
$ter='TER'+[char]0x5206+[char]0x6790
$tools=[string][char]0x5DE5+[char]0x5177
$menuClick=0L
$stage='find-ter'
$button=Find-VisibleButton $ter
if (!$button) {
 $stage='find-tool'
 $trigger=$null
 while ($clock.ElapsedMilliseconds -lt $deadline -and !$trigger) {
  $trigger=Find-VisibleButton $tools
  if (!$trigger) {Start-Sleep -Milliseconds 25}
 }
 if (!$trigger) {throw 'No actual Tools menu control'}
 $stage='click-tool'
 $menuClick=Click-Exact $trigger
 $stage='find-ter'
 while ($clock.ElapsedMilliseconds -lt $deadline -and !$button) {
  $button=Find-VisibleButton $ter
  if (!$button) {Start-Sleep -Milliseconds 25}
 }
}
if (!$button) {throw 'No visible actual TER control'}
$stage='click-ter'
$terClick=Click-Exact $button
@{menuClickUnixMs=$menuClick;terClickUnixMs=$terClick;focusRequested=$focusRequested;ownerPidVerified=$true;rootHitVerified=$true}|ConvertTo-Json -Compress
