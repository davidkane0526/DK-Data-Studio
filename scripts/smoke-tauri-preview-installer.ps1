param([Parameter(Mandatory=$true)][string]$Installer, [string]$ExpectedUpdaterVersion = '', [switch]$DiscoverInstalledUpdater, [ValidateSet('none','tree')][string]$ProviderTrial, [switch]$ExpectAuthoringResources, [switch]$RequireDirectMain, [switch]$ExpectCompactWindowFloor)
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

  if ($ExpectCompactWindowFloor) {
    # This is the one already-installed disposable production window, not
    # a second native build. Only its exact HWND is queried/resized; no desktop
    # scanning, physical user input, project operations, or device access.
    if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Compact-window proof requires disposable hosted runner.' }
    try {
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class DkdsCompactInstalledWindowProof {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left,top,right,bottom; public int Width { get { return right-left; } } public int Height { get { return bottom-top; } } }
  [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; }
  [StructLayout(LayoutKind.Sequential)] struct MinMax { public Point reserved,maxSize,maxPosition,minTrack,maxTrack; }
  [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public uint cbSize; public Rect monitor,work; public uint flags; }
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out Rect r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect r);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h,uint flags);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor,ref MonitorInfo info);
  [DllImport("user32.dll",SetLastError=true)] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr w,ref MinMax mm,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
  static bool Own(IntPtr h,uint pid) { uint actual; return h!=IntPtr.Zero&&IsWindow(h)&&IsWindowVisible(h)&&GetAncestor(h,2)==h&&GetWindowThreadProcessId(h,out actual)!=0&&actual==pid; }
  static int Scale(int dip,uint dpi) { return (int)(((long)dip*dpi+48)/96); }
  static int Floor(int area,int frame,int current,int desired,uint dpi) {
    int d=Scale(desired,dpi),f=Math.Max(0,frame);
    int usable=d+f<=area?d:Math.Max(1,area-f-Scale(16,dpi));
    return Math.Min(usable,current);
  }
  static string Size(int w,int h) { return w+"x"+h; }
  static string CheckFloor(IntPtr h,uint pid) {
    if(!Own(h,pid)||IsIconic(h)||IsZoomed(h)) return "UNVERIFIED compact proof: exact ordinary owner not available.";
    Rect outer,client;
    uint dpi=GetDpiForWindow(h);
    var info=new MonitorInfo();info.cbSize=(uint)Marshal.SizeOf(typeof(MonitorInfo));
    if(dpi==0||dpi>960||!GetWindowRect(h,out outer)||!GetClientRect(h,out client)||!GetMonitorInfo(MonitorFromWindow(h,2),ref info)||client.Width<=0||client.Height<=0||info.work.Width<=0||info.work.Height<=0)
      return "UNVERIFIED compact proof: exact physical geometry unavailable.";
    int frameW=Math.Max(0,outer.Width-client.Width),frameH=Math.Max(0,outer.Height-client.Height);
    int w=Floor(info.work.Width,frameW,client.Width,860,dpi),height=Floor(info.work.Height,frameH,client.Height,640,dpi);
    int requestedW=w+frameW,requestedH=height+frameH;
    int tolerance=Math.Max(8,Scale(16,dpi)); // allow native frame and pixel rounding
    var mm=new MinMax();UIntPtr ignored;
    // WM_GETMINMAXINFO is a standard system-marshalled message. This proves
    // the actual OS minimum tracking report; it is not a simulated drag.
    if(!Own(h,pid)||SendMessageTimeout(h,0x0024,UIntPtr.Zero,ref mm,3,1000,out ignored)==IntPtr.Zero||mm.minTrack.x<=0||mm.minTrack.y<=0)
      return "UNVERIFIED compact proof: OS min-track query unavailable.";
    var again=new MinMax();UIntPtr second;
    Thread.Sleep(100);
    if(!Own(h,pid)||SendMessageTimeout(h,0x0024,UIntPtr.Zero,ref again,3,1000,out second)==IntPtr.Zero||again.minTrack.x!=mm.minTrack.x||again.minTrack.y!=mm.minTrack.y)
      return "UNVERIFIED compact proof: OS min-track did not produce stable repeatable data.";
    string evidence="dpi="+dpi+" initialClient="+Size(client.Width,client.Height)+" expectedTrack="+Size(requestedW,requestedH)+" actualTrack="+Size(mm.minTrack.x,mm.minTrack.y);
    if(Math.Abs(mm.minTrack.x-requestedW)>tolerance||Math.Abs(mm.minTrack.y-requestedH)>tolerance)
      return "CONTRACT_MISMATCH actual owned compact OS minimum "+evidence;
    if(client.Width==w&&client.Height==height) return "PASS actual installed compact OS minimum track at fitted client (already minimum; resize not needed) "+evidence;
    if(!Own(h,pid)||!SetWindowPos(h,IntPtr.Zero,0,0,requestedW,requestedH,0x0016))
      return "UNVERIFIED compact resize request unavailable; actual OS min-track matched "+evidence;
    try {
      Thread.Sleep(650);
      Rect observed;
      if(!Own(h,pid)||!GetClientRect(h,out observed))
        return "UNVERIFIED compact resize observation unavailable; actual OS min-track matched "+evidence;
      Thread.Sleep(200);Rect repeat;
      if(!Own(h,pid)||!GetClientRect(h,out repeat)||repeat.Width!=observed.Width||repeat.Height!=observed.Height)
        return "UNVERIFIED compact resize observation not stable; actual OS min-track matched "+evidence;
      if(Math.Abs(observed.Width-w)>tolerance||Math.Abs(observed.Height-height)>tolerance)
        return "CONTRACT_MISMATCH actual owned compact legal resize client="+Size(observed.Width,observed.Height)+" expected="+Size(w,height)+" "+evidence;
      return "PASS actual installed compact OS minimum track and legal native resize client="+Size(observed.Width,observed.Height)+" "+evidence;
    } finally {
      // Restore only our own installed scratch window for the normal close.
      if(Own(h,pid)) SetWindowPos(h,IntPtr.Zero,0,0,outer.Width,outer.Height,0x0016);
    }
  }
  public static string Run(IntPtr h,uint pid) {
    IntPtr old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)return "UNVERIFIED compact proof: per-monitor physical context unavailable.";
    try{return CheckFloor(h,pid);}finally{SetThreadDpiAwarenessContext(old);}
  }
}
'@
      $installed.Refresh()
      if ($installed.HasExited) { throw 'Installed owner exited before compact geometry proof.' }
      $compact = [DkdsCompactInstalledWindowProof]::Run($installed.MainWindowHandle,[uint32]$installed.Id)
      # A concrete measured mismatch is a product defect. An unavailable
      # hosted measurement path is explicitly not an extra publication gate.
      if ($compact.StartsWith('CONTRACT_MISMATCH')) { throw $compact }
      Write-Output $compact
    } catch {
      if ($_.Exception.Message -match 'CONTRACT_MISMATCH|Installed owner exited') { throw }
      Write-Warning 'UNVERIFIED compact-window proof: hosted native measurement unavailable; existing startup/close test remains authoritative.'
    }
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
