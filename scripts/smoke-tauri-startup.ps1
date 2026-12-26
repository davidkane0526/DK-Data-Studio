param(
  [ValidateSet("isolated-first", "default-first")] [string]$Order = "isolated-first",
  [switch]$WaitForObservedChildren,
  [switch]$SingleIsolated,
  [ValidateSet("production", "destroy-first", "api-exit-first")] [string]$CloseMethod = "production"
)
$ErrorActionPreference = "Stop"

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DkdsNativeFrame {
  [StructLayout(LayoutKind.Sequential)]
  public struct Bounds { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct Point { public int X, Y; }
  [DllImport("user32.dll", EntryPoint="FindWindowW", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern IntPtr FindWindow(string className, string title);
  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint ownerPid);
  public static bool HasMainHwnd(uint targetPid) {
    // FindWindow checks top-level windows even before they are visible.
    IntPtr hwnd = FindWindow(null, "DK Data Studio (Tauri preview)");
    uint ownerPid;
    return hwnd != IntPtr.Zero && GetWindowThreadProcessId(hwnd, out ownerPid) != 0 && ownerPid == targetPid;
  }
  private delegate bool EnumWindow(IntPtr hwnd,IntPtr data);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback,IntPtr data);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
  public static bool HasUnexpectedVisibleSurface(uint targetPid) {
    IntPtr main=FindWindow(null,"DK Data Studio (Tauri preview)"); bool unexpected=false;
    uint ownerPid;
    if(main!=IntPtr.Zero&&(GetWindowThreadProcessId(main,out ownerPid)==0||ownerPid!=targetPid))main=IntPtr.Zero;
    EnumWindows((hwnd, data)=>{
      uint pid;Bounds rect;
      if(hwnd!=main&&GetWindowThreadProcessId(hwnd,out pid)!=0&&pid==targetPid&&IsWindowVisible(hwnd)
          &&GetWindowRect(hwnd,out rect)&&rect.Right-rect.Left>=120&&rect.Bottom-rect.Top>=80)unexpected=true;
      return !unexpected;
    },IntPtr.Zero);
    return unexpected;
  }
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hwnd, out Bounds rect);
  [DllImport("user32.dll")]
  public static extern bool GetClientRect(IntPtr hwnd, out Bounds rect);
  [DllImport("user32.dll")]
  public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")]
  public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")]
  public static extern int GetSystemMetricsForDpi(int index, uint dpi);
  [DllImport("user32.dll")]
  public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  public static string Inspect(IntPtr hwnd) {
    IntPtr previous = SetThreadDpiAwarenessContext(new IntPtr(-4));
    try {
      Bounds outer, client;
      Point origin = new Point();
      uint dpi = GetDpiForWindow(hwnd);
      if (previous == IntPtr.Zero || dpi == 0 || !GetWindowRect(hwnd, out outer) ||
          !GetClientRect(hwnd, out client) || !ClientToScreen(hwnd, ref origin))
        throw new InvalidOperationException("Could not measure the first visible client rectangle.");
      int top = origin.Y - outer.Top;
      int bottom = outer.Bottom - (origin.Y + client.Bottom);
      int title = GetSystemMetricsForDpi(4, dpi); // SM_CYCAPTION
      if (title <= 0 || client.Right <= 0 || client.Bottom <= 0)
        throw new InvalidOperationException("Invalid first visible client rectangle.");
      string sizes = String.Format("top={0}px, bottom={1}px, system caption={2}px at {3} DPI", top, bottom, title, dpi);
      // Tao retains WS_CAPTION even when it suppresses non-client
      // title layout via WM_NCCALCSIZE. Measure the extra top inset.
      if (top - bottom >= (title + 1) / 2)
        throw new InvalidOperationException("System titlebar inset on first visible frame: " + sizes);
      return sizes;
    } finally {
      if (previous != IntPtr.Zero) SetThreadDpiAwarenessContext(previous);
    }
  }
}
'@
# Same production executable, same runner, same launch and close.
# Never alter or delete the app default profile. Isolated runs share
# only a directory under RUNNER_TEMP for their own first/relaunch pair.
$profileOverrideBefore = [Environment]::GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", "Process")
Write-Output ("Inherited override present: " + (-not [string]::IsNullOrEmpty($profileOverrideBefore)))
$sandboxProfile = Join-Path $env:RUNNER_TEMP ("dkds-boot-" + [Guid]::NewGuid())
$profileCases = if ($SingleIsolated) {
  @("isolated-first")
} elseif ($Order -eq "default-first") {
  @("default-first", "isolated-first", "default-relaunch", "isolated-relaunch")
} else {
  @("isolated-first", "default-first", "isolated-relaunch", "default-relaunch")
}
$runnerImage = "$env:ImageOS/$env:ImageVersion"
Write-Output ("Startup order experiment: order=$Order; image=$runnerImage")
function Read-StartupTrace([string]$TraceFile, [hashtable]$Stages, [hashtable]$WebStages) {
  $entryUtcMs = $null
  if ($TraceFile -and (Test-Path -LiteralPath $TraceFile)) {
    foreach ($line in Get-Content -LiteralPath $TraceFile) {
      $fields = $line -split "`t"
      if ($fields.Count -eq 3 -and $fields[1] -match '^\d+$' -and $fields[2] -match '^\d+$') {
        if ($allowedTraceStages -contains $fields[0]) {
          $Stages[$fields[0]] = [long]$fields[1]
          $entryUtcMs = [long]$fields[2]
        } elseif ($expectedWebStages -contains $fields[0]) {
          $WebStages[$fields[0]] = [long]$fields[1]
        }
      }
    }
  }
  return $entryUtcMs
}
# Use the process's recorded Rust entry UTC and workspace monotonic offset,
# not the time PowerShell finally reads that line. Both are from the same
# newly created process trace. Keep the original 28 s launch-call budget.
function Assert-StartupDeadline([Nullable[long]]$EntryUtcMs, [long]$LaunchUtcMs, [hashtable]$Stages) {
  if ($null -eq $EntryUtcMs -or -not $Stages.ContainsKey("workspace-ready")) {
    throw "Production startup trace is missing workspace-ready."
  }
  $readySinceLaunchMs = $EntryUtcMs - $LaunchUtcMs + [long]$Stages["workspace-ready"]
  if ($readySinceLaunchMs -lt 0 -or $readySinceLaunchMs -gt 28000) {
    throw "Production workspace readiness exceeded its 28000 ms launch-call budget ($readySinceLaunchMs ms)."
  }
  return $readySinceLaunchMs
}
$requiredStages = @("rust-entry", "before-tauri-run", "tauri-builder-returned", "host-setup", "entry-navigation", "custom-frame-shown", "workspace-ready")
$closeTraceStages = @(
  "close-request", "close-request-origin-denied", "close-request-activity-busy",
  "close-token-unavailable", "close-request-armed", "close-request-eval-failed",
  "close-request-eval-queued", "close-response-ipc", "close-response-main",
  "close-response-context-denied", "close-response-not-authorized", "close-authorized",
  "close-destroy-requested", "close-destroy-failed", "close-destroy-returned",
  "close-destroyed-event-enter", "close-destroyed-precleanup-complete",
  "close-cleanup-before-workers", "close-cleanup-workers-complete", "close-cleanup-mcp-complete",
  "close-destroyed-cleanup-complete", "close-approved-empty-runtime-exit", "close-approved-runtime-windows-remain",
  "close-runtime-exit-requested", "close-runtime-exit", "close-runtime-returned",
  "close-main-resource-cleanup-start", "close-main-resource-cleanup-complete", "close-approved-input-disabled", "close-approved-api-exit-context-changed", "close-approved-api-exit-requested"
)
$allowedTraceStages = $requiredStages + @("native-cover-shown", "native-cover-cleared", "native-cover-transparent-owner-hidden") + $closeTraceStages
# External stages are omitted when the optional startup external scan was skipped.
# The vector is flushed on workspace-ready, so a failed startup can have no renderer markers.
$expectedWebStages = @("web-js-entry", "web-builtin-start", "web-builtin-end", "web-external-start", "web-external-end", "web-critical-activation-end", "web-super-selection-end", "web-activation-end", "web-snapshot-end", "web-project-mounted", "web-first-render-start", "web-first-render-end", "web-workspace-ready")
try {
  foreach ($profileCase in $profileCases) {
    $profileOverride = $profileOverrideBefore
    if ($profileCase.StartsWith("isolated-")) { $profileOverride = $sandboxProfile }
    [Environment]::SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", $profileOverride, "Process")
    $launchUtcMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $elapsed = [System.Diagnostics.Stopwatch]::StartNew()
    $startupArgs = @("--diagnose-startup")
    if ($CloseMethod -ne "production") {
      if ($env:GITHUB_ACTIONS -cne "true" -or $env:RUNNER_ENVIRONMENT -cne "github-hosted") { throw "Hosted close experiment only." }
      if ($CloseMethod -eq "destroy-first") { $startupArgs += "--diagnose-approved-destroy-first" }
    }
    $process = Start-Process -PassThru -FilePath "src-tauri/target/release/dkds-tauri-desktop.exe" -ArgumentList $startupArgs
    $stages = @{}
    $webStages = @{}
    $entryUtcMs = $null
    $observedMs = $null
    $traceFile = $null
    $firstHwndMs = $null
    $failurePhase = "process-start"
    try {
      $returnedMs = $elapsed.ElapsedMilliseconds
      $processCreatedUtcMs = ([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds()
      $traceFile = Join-Path ([IO.Path]::GetTempPath()) "dkds-startup-$($process.Id).tsv"
      $window = $false
      $failurePhase = "first-visible-frame"
      while ($elapsed.Elapsed.TotalSeconds -lt 30) {
        $process.Refresh()
        if ($process.HasExited) { throw "Tauri window exited before start: $($process.ExitCode)" }
        if ([DkdsNativeFrame]::HasUnexpectedVisibleSurface([uint32]$process.Id)) { throw "Unexpected visible startup window." }
        if ($null -eq $firstHwndMs -and [DkdsNativeFrame]::HasMainHwnd([uint32]$process.Id)) {
          $firstHwndMs = $elapsed.ElapsedMilliseconds
        }
        if ($process.MainWindowHandle -ne [IntPtr]::Zero -and $process.MainWindowTitle -like "*Tauri preview*") {
          $observedMs = $elapsed.ElapsedMilliseconds
          $firstVisibleHandle = $process.MainWindowHandle
          $frame = [DkdsNativeFrame]::Inspect($firstVisibleHandle)
          Write-Output "PASS first visible Windows frame has no OS caption ($observedMs ms from Start-Process call; $frame)."
          $window = $true
          break
        }
        Start-Sleep -Milliseconds 25
      }
      if (-not $window) { throw "The expected native Tauri window did not open." }

      # Use the same executable and launch method as the regular smoke
      # test. The opt-in trace distinguishes main entry from launcher delay
      # and actual show from the time PowerShell first polls the HWND.
      $failurePhase = "trace-readiness"
      while ($elapsed.Elapsed.TotalSeconds -lt 28) {
        $entryUtcMs = Read-StartupTrace $traceFile $stages $webStages
        if ($stages.ContainsKey("workspace-ready")) { break }
        Start-Sleep -Milliseconds 25
      }
      # A trace write just before the deadline may land after the last poll.
      # Re-read once; a later actual readiness event must still fail, and
      # the normal process/window requirements are never relaxed.
      $entryUtcMs = Read-StartupTrace $traceFile $stages $webStages
      foreach ($stage in $requiredStages) {
        if (-not $stages.ContainsKey($stage)) { throw "Production startup trace is missing $stage." }
      }
      $readySinceLaunchMs = Assert-StartupDeadline $entryUtcMs $launchUtcMs $stages
      $failurePhase = "frame-acceptance"
      if ($stages["custom-frame-shown"] -gt $stages["workspace-ready"]) { throw "Production frame showed after workspace readiness." }
      $process.Refresh()
      if ($process.MainWindowHandle -ne $firstVisibleHandle) {
        throw "Starting DKDS changed the visible native main window."
      }
      $null = [DkdsNativeFrame]::Inspect($process.MainWindowHandle)
      if ([DkdsNativeFrame]::HasUnexpectedVisibleSurface([uint32]$process.Id)) { throw "Unexpected additional visible startup window." }
      if (@($stages.Keys | Where-Object { $_ -like 'native-cover-*' }).Count) { throw 'Unexpected native startup animation.' }
      Write-Output "PASS direct custom main frame without startup animation ($profileCase)."
      $phaseDeltas = [ordered]@{
        rustEntryToBeforeRunMs = $stages["before-tauri-run"] - $stages["rust-entry"]
        beforeRunToBuilderReturnedMs = $stages["tauri-builder-returned"] - $stages["before-tauri-run"]
        builderReturnedToHostSetupMs = $stages["host-setup"] - $stages["tauri-builder-returned"]
        hostSetupToEntryNavigationMs = $stages["entry-navigation"] - $stages["host-setup"]
        entryNavigationToCustomFrameMs = $stages["custom-frame-shown"] - $stages["entry-navigation"]
        customFrameToWorkspaceReadyMs = $stages["workspace-ready"] - $stages["custom-frame-shown"]
      }
      # Sample only after the readiness measurement. A direct child
      # might be absent, reused or already gone; this is not a trace
      # of WebView2 initialization or proof of the source of a delay.
      $webView2Sample = [ordered]@{
        status = "unavailable"
        sampledAfterWorkspaceReady = $true
        directChildren = @()
      }
      try {
        $filter = "ParentProcessId = $($process.Id) AND Name = 'msedgewebview2.exe'"
        $webView2Sample.directChildren = @(Get-CimInstance -Namespace root/cimv2 -ClassName Win32_Process -Filter $filter -Property ProcessId,CreationDate -OperationTimeoutSec 3 -ErrorAction Stop | ForEach-Object {
          if ($null -ne $_.CreationDate) {
            $createdUtcMs = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()
            if ($createdUtcMs -ge $processCreatedUtcMs) {
              [ordered]@{ pid = $_.ProcessId; launchCallToCreatedMs = $createdUtcMs - $launchUtcMs }
            }
          }
        })
        $webView2Sample.status = if ($webView2Sample.directChildren.Count) { "observed" } else { "no-direct-child-observed" }
      } catch {
        # Optional evidence must not fail acceptance or log WMI paths.
        $webView2Sample.directChildren = @()
      }
      $timeline = [ordered]@{
        profileCase = $profileCase
      startupOrder = $Order
        launchCallToProcessCreatedMs = $processCreatedUtcMs - $launchUtcMs
        launchCallToRustEntryMs = $entryUtcMs - $launchUtcMs
        startProcessReturnMs = $returnedMs
        launchCallToFirstHwndMs = $firstHwndMs
        launchCallToObservedFrameMs = $observedMs
        launchCallToWorkspaceReadyMs = $readySinceLaunchMs
        rustStagesMs = $stages
        webStagesSinceNavigationMs = $webStages
        webStagesNotObserved = @($expectedWebStages | Where-Object { -not $webStages.ContainsKey($_) })
        rustPhaseDeltasMs = $phaseDeltas
        webView2DirectChildSample = $webView2Sample
      }
      Write-Output ("Production startup timeline " + ($timeline | ConvertTo-Json -Compress -Depth 5))

      # A visible window can precede Core readiness. Retried native closes
      # must then exit normally; a force stop never passes this gate.
      $failurePhase = "clean-close"
      $requested = $false
      for ($i = 0; $i -lt 30 -and -not $process.HasExited; $i++) {
        $process.Refresh()
        # Keep retrying only while the real project guard has not approved
        # quit. After authorization, let the native event loop retire itself.
        $null = Read-StartupTrace $traceFile $stages $webStages
        if (-not $stages.ContainsKey("close-authorized") -and $process.CloseMainWindow()) { $requested = $true }
        if ($process.WaitForExit(500)) { break }
      }
      if (-not $requested -or -not $process.HasExited -or $process.ExitCode -ne 0) {
        $exit = if ($process.HasExited) { $process.ExitCode } else { "still-running" }
        throw "The clean native Tauri window did not exit normally after CloseMainWindow (requested=$requested, exit=$exit)."
      }
      $null = Read-StartupTrace $traceFile $stages $webStages
      $closeStages = [ordered]@{}
      foreach ($stage in $closeTraceStages) {
        if ($stages.ContainsKey($stage)) { $closeStages[$stage] = $stages[$stage] }
      }
      Write-Output ("Production native close trace " + ($closeStages | ConvertTo-Json -Compress))
      if ($CloseMethod -in @("production", "api-exit-first")) {
        if (-not $stages.ContainsKey("close-authorized") -or -not $stages.ContainsKey("close-approved-input-disabled") -or
            -not $stages.ContainsKey("close-approved-api-exit-requested") -or -not $stages.ContainsKey("close-main-resource-cleanup-complete") -or
            -not $stages.ContainsKey("close-runtime-exit-requested") -or -not $stages.ContainsKey("close-runtime-exit") -or
            $stages.ContainsKey("close-destroy-requested") -or $stages.ContainsKey("close-approved-api-exit-context-changed") -or
            $stages["close-approved-input-disabled"] -lt $stages["close-authorized"] -or
            $stages["close-main-resource-cleanup-complete"] -gt $stages["close-approved-api-exit-requested"] -or
            $stages["close-runtime-exit"] -lt $stages["close-runtime-exit-requested"]) {
          throw "Approved native API-first exit did not complete the exact input/cleanup/runtime Exit sequence before normal process exit."
        }
      } elseif (-not $stages.ContainsKey("close-authorized") -or -not $stages.ContainsKey("close-destroy-requested") -or
                -not $stages.ContainsKey("close-main-resource-cleanup-complete") -or -not $stages.ContainsKey("close-runtime-exit")) {
        throw "Hosted destroy-first control did not complete approved native cleanup/runtime Exit."
      }
      if ($WaitForObservedChildren) {
        foreach ($child in $webView2Sample.directChildren) {
          try {
            $stillRunning = Get-Process -Id $child.pid -ErrorAction Stop
            if (([DateTimeOffset]$stillRunning.StartTime).ToUnixTimeMilliseconds() -eq $child.createdUtcMs) {
              if (-not $stillRunning.WaitForExit(3000)) {
                Write-Output "Startup order experiment: a same-app direct child did not exit within the observation window."
              }
            }
          } catch {
            # The sampled process may have already exited, or cannot be inspected.
          }
        }
      }
    } catch {
      # Late samples are evidence only and cannot make this case pass.
      $failure = $_
      try { $null = Read-StartupTrace $traceFile $stages $webStages } catch {}
      $partial = [ordered]@{
        profileCase = $profileCase
        startupOrder = $Order
        closeMethod = $CloseMethod
        status = "failed"
        complete = $false
        failurePhase = $failurePhase
        elapsedMs = $elapsed.ElapsedMilliseconds
        launchCallToFirstHwndMs = $firstHwndMs
        launchCallToObservedFrameMs = $observedMs
        rustStagesMs = $stages
        webStagesSinceNavigationMs = $webStages
        webStagesNotObserved = @($expectedWebStages | Where-Object { -not $webStages.ContainsKey($_) })
        rustEntryToLaunchOffsetMs = if ($null -ne $entryUtcMs) { $entryUtcMs - $launchUtcMs } else { $null }
        missingAtSample = @($requiredStages | Where-Object { -not $stages.ContainsKey($_) })
      }
      Write-Output ("Production startup partial timeline " + ($partial | ConvertTo-Json -Compress -Depth 5))
      throw $failure
    } finally {
      if (-not $process.HasExited) {
        Stop-Process -InputObject $process -Force -ErrorAction SilentlyContinue
      }
      $process.Dispose()
      if ($traceFile) { Remove-Item -LiteralPath $traceFile -Force -ErrorAction SilentlyContinue }
    }
  }
} finally {
  [Environment]::SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", $profileOverrideBefore, "Process")
}
