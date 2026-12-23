param([Parameter(Mandatory=$true)][System.Diagnostics.Process]$OwnedProcess,
      [Parameter(Mandatory=$true)][string]$ExpectedExe,
      [Parameter(Mandatory=$true)][ValidateSet('0.1.3','0.1.5')][string]$ExpectedVersion)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'UIA inspection requires a disposable hosted Windows runner.'
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$OwnedProcess.Refresh()
$hwnd = $OwnedProcess.MainWindowHandle
if ($OwnedProcess.HasExited -or $hwnd -eq [IntPtr]::Zero -or
    $OwnedProcess.MainModule.FileName -ne $ExpectedExe) { throw 'No exact owned installed application window.' }
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class DkdsProofGeometry {
  [StructLayout(LayoutKind.Sequential)] private struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] private struct MONITORINFO { public uint Size; public RECT Monitor,Work; public uint Flags; }
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool GetWindowRect(IntPtr hwnd,out RECT rect);
  [DllImport("user32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool GetClientRect(IntPtr hwnd,out RECT rect);
  [DllImport("user32.dll", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)] private static extern bool ClientToScreen(IntPtr hwnd,ref POINT pt);
  [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd,uint flags);
  [DllImport("user32.dll", EntryPoint="GetMonitorInfoW", SetLastError=true)] [return:MarshalAs(UnmanagedType.Bool)]
  private static extern bool GetMonitorInfo(IntPtr monitor,ref MONITORINFO info);
  [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll",SetLastError=true)] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  private static string Display(RECT r) { return string.Format("{0},{1} {2}x{3}",r.L,r.T,r.R-r.L,r.B-r.T); }
  public static string Read(IntPtr hwnd,uint expected) {
    IntPtr previous=SetThreadDpiAwarenessContext(new IntPtr(-4)); // Per-monitor aware V2
    if (previous==IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    try { return ReadPhysical(hwnd,expected); }
    finally { if (SetThreadDpiAwarenessContext(previous)==IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error()); }
  }
  private static string ReadPhysical(IntPtr hwnd,uint expected) {
    uint actual;
    if (GetWindowThreadProcessId(hwnd,out actual)==0 || actual!=expected)
      throw new InvalidOperationException("Geometry root does not belong to the exact installed process.");
    RECT bounds,client;
    if (!GetWindowRect(hwnd,out bounds) || !GetClientRect(hwnd,out client))
      throw new Win32Exception(Marshal.GetLastWin32Error());
    POINT tl=new POINT { X=client.L,Y=client.T }, br=new POINT { X=client.R,Y=client.B };
    if (!ClientToScreen(hwnd,ref tl) || !ClientToScreen(hwnd,ref br))
      throw new Win32Exception(Marshal.GetLastWin32Error());
    MONITORINFO m=new MONITORINFO { Size=(uint)Marshal.SizeOf<MONITORINFO>() };
    IntPtr monitor=MonitorFromWindow(hwnd,2);
    if (monitor==IntPtr.Zero || !GetMonitorInfo(monitor,ref m))
      throw new Win32Exception(Marshal.GetLastWin32Error());
    if (GetWindowThreadProcessId(hwnd,out actual)==0 || actual!=expected)
      throw new InvalidOperationException("Geometry root changed.");
    bool inside = bounds.L>=m.Work.L && bounds.T>=m.Work.T && bounds.R<=m.Work.R && bounds.B<=m.Work.B;
    return string.Format("physicalOuter={0}; physicalClient={1}; physicalWorkarea={2}; windowDpi={3}; wholeWindowInWorkarea={4}", Display(bounds),
      Display(new RECT { L=tl.X,T=tl.Y,R=br.X,B=br.Y }),Display(m.Work),GetDpiForWindow(hwnd),inside);
  }
}
'@
Write-Output "Installed v$ExpectedVersion geometry: $([DkdsProofGeometry]::Read($hwnd,[uint32]$OwnedProcess.Id))"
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
      if ($props.AutomationId -eq 'appVersionBtn' -or $props.Name -eq ('v'+$ExpectedVersion)) { $foreignVersionCandidate++ }
    }
  }
  if ($props.ProcessId -eq $OwnedProcess.Id -and
      ($props.AutomationId -in @('appVersionBtn','updateBtn','updatePanel') -or
       $props.Name -in @(('v'+$ExpectedVersion),'软件更新','Software Update'))) {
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
  ($_.Id -eq 'appVersionBtn' -or $_.Name -eq ('v'+$ExpectedVersion)) })
if ($badge.Count -ne 1) { throw 'A unique enabled, visible owned version button was not established.' }
Write-Output 'PASS read-only owned version badge; update dock and consent not opened.'
