param([Parameter(Mandatory)][ValidateSet('DKDS','DKTS')][string]$Product,
      [Parameter(Mandatory)][string]$Pins,[Parameter(Mandatory)][switch]$DisposableRunner)
$ErrorActionPreference='Stop'
if(!$DisposableRunner -or !$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_REPOSITORY -ne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Hosted interactive disposable runner only'}
$cfg=(Get-Content -Raw -LiteralPath $Pins|ConvertFrom-Json -AsHashtable)[$Product]
$repo=if($Product -eq 'DKDS'){'DK-Data-Studio'}else{'DK-Test-Studio'}
$identifier=if($Product -eq 'DKDS'){'com.dk.datastudio.tauripreview'}else{'studio.dk.test.tauripreview'}
$oldExpected=if($Product -eq 'DKDS'){'0.1.8'}else{'0.3.132'}
$newExpected=if($Product -eq 'DKDS'){'0.1.9'}else{'0.3.133'}
$root=Join-Path $env:RUNNER_TEMP ('dk-native-pair-'+[guid]::NewGuid().ToString('N'))
if($root -match '\s'){throw 'NSIS destination must not have spaces'}
New-Item -ItemType Directory -Path $root|Out-Null
$profiles=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object{Join-Path $_ $identifier}|Select-Object -Unique
foreach($p in $profiles){if(Test-Path -LiteralPath $p){throw 'Preexisting application profile: refusing benchmark'}}
Add-Type @'
using System;using System.Runtime.InteropServices;
public static class Surface {
 [StructLayout(LayoutKind.Sequential)]struct R{public int l,t,r,b;}
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")]static extern bool GetClientRect(IntPtr h,out R r);
 [DllImport("user32.dll")]static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int x,int n);
 public static bool Check(IntPtr h,uint pid){uint p;int c;R r;return h!=IntPtr.Zero&&GetWindowThreadProcessId(h,out p)!=0&&p==pid&&GetWindow(h,4)==IntPtr.Zero&&IsWindowVisible(h)&&!IsIconic(h)&&DwmGetWindowAttribute(h,14,out c,4)==0&&c==0&&GetClientRect(h,out r)&&r.r-r.l>=650&&r.b-r.t>=450;}
}
'@
function Invoke-Installer([string]$File,[string[]]$Arguments,[string]$Working){
 $child=Start-Process -FilePath $File -ArgumentList $Arguments -WorkingDirectory $Working -PassThru
 try{if(!$child.WaitForExit(150000) -or $child.ExitCode -ne 0){throw 'Bounded installer operation failed'}}finally{if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
}
function WebView-Key($row){ if($null -eq $row.CreationDate){throw 'WebView2 process generation unavailable'}; return ([string]$row.ProcessId+':'+$row.CreationDate.ToUniversalTime().Ticks) }
function WebView-Role($row){$s=$row.CommandLine;if(!$s){return 'unknown'};if($s -match '(?:^|\s)--type=(renderer|gpu-process|utility)(?:\s|$)'){return $Matches[1]};if($s -match '(?:^|\s)--type='){return 'other'};return 'browser'}
function Scoped-WebViews([string]$Profile,[Collections.Generic.HashSet[string]]$Known,[int]$HostId=0,[datetime]$HostCreated=[datetime]::MinValue){
 $rows=@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -OperationTimeoutSec 5)
 $matched=[Collections.Generic.HashSet[string]]::new();$ids=[Collections.Generic.HashSet[int]]::new()
 if($HostId){$null=$ids.Add($HostId)}
 foreach($r in $rows){if($r.CommandLine -and $r.CommandLine.IndexOf($Profile,[StringComparison]::OrdinalIgnoreCase) -ge 0){$null=$Known.Add((WebView-Key $r))}}
 $rows=@($rows|Where-Object {$null -ne $_.CreationDate})
 do{$changed=$false;foreach($r in $rows){
   $k=WebView-Key $r
   if($Known.Contains($k) -or ($ids.Contains([int]$r.ParentProcessId) -and (!$HostId -or $r.CreationDate.ToUniversalTime() -ge $HostCreated))){
     if($matched.Add($k)){$changed=$true};$null=$Known.Add($k);$null=$ids.Add([int]$r.ProcessId)
   }
 }}while($changed)
 return @($rows|Where-Object{$matched.Contains((WebView-Key $_))}|ForEach-Object{[pscustomobject]@{Id=[int]$_.ProcessId;Role=(WebView-Role $_)}})
}
function Role-Counts($rows){return @($rows|Group-Object Role|Sort-Object Name|ForEach-Object{[pscustomobject]@{role=$_.Name;count=$_.Count}})}
$bins=@{}
foreach($side in @('old','new')){
 $a=$cfg[$side]; $expected=if($side -eq 'old'){$oldExpected}else{$newExpected}
 if($a.version -cne $expected -or $a.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $a.size -lt 1000000 -or $a.assetId -lt 1){throw 'Invalid release pin'}
 $tag=$Product.ToLowerInvariant()+'-tauri-preview-v'+$expected
 $name="$repo-Tauri-Preview-Setup-$expected-x64.exe"
 $meta=Invoke-RestMethod -Uri "https://api.github.com/repos/davidkane0526/$repo/releases/tags/$tag" -Headers @{'Accept'='application/vnd.github+json'} -TimeoutSec 30
 $url="https://github.com/davidkane0526/$repo/releases/download/$tag/$name"
 $assets=@($meta.assets|Where-Object {$_.id -eq $a.assetId -and $_.name -ceq $name})
 if($meta.tag_name -cne $tag -or $meta.draft -or $assets.Count -ne 1 -or $assets[0].browser_download_url -cne $url -or $assets[0].size -ne $a.size -or $assets[0].digest -cne ('sha256:'+$a.sha256)){throw 'Release metadata pin mismatch'}
 $file=Join-Path $root $name; Invoke-WebRequest -Uri $url -OutFile $file -TimeoutSec 180
 if((Get-Item -LiteralPath $file).Length -ne $a.size -or (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant() -cne $a.sha256){throw 'Asset hash mismatch'}
 $bins[$side]=$file
}
$results=[Collections.Generic.List[object]]::new();$original=[Environment]::GetEnvironmentVariable('WEBVIEW2_USER_DATA_FOLDER','Process');$index=0
$report=Join-Path $env:RUNNER_TEMP "native-startup-$Product.json"
# Four paired observations. Fresh app and WebView2 profiles; OS/cache not reset.
foreach($side in @('old','new','new','old','new','old','old','new')){
 $index++;$version=$cfg[$side].version;$run=Join-Path $root ('sample-'+$index);New-Item -ItemType Directory -Path $run|Out-Null
 $dest=Join-Path $run 'install';$profile=Join-Path $run 'webview';$proc=$null;$trace=$null
 try {
  foreach($p in $profiles){if(Test-Path -LiteralPath $p){throw 'Profile was not fresh'}}
  Invoke-Installer $bins[$side] @('/S',"/D=$dest") $run
  $exe=Join-Path $dest 'dkds-tauri-desktop.exe';$uninstall=Join-Path $dest 'uninstall.exe'
  if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or !(Test-Path -LiteralPath $uninstall -PathType Leaf)){throw 'Setup path mismatch'}
  foreach($p in $profiles){if(Test-Path -LiteralPath $p){Move-Item -LiteralPath $p -Destination (Join-Path $run ('installer-profile-'+[guid]::NewGuid()))}}
  [Environment]::SetEnvironmentVariable('WEBVIEW2_USER_DATA_FOLDER',$profile,'Process')
  $launch=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();$clock=[Diagnostics.Stopwatch]::StartNew()
  $proc=Start-Process -FilePath $exe -WorkingDirectory $dest -ArgumentList '--diagnose-startup' -PassThru
  $trace=Join-Path ([IO.Path]::GetTempPath()) ('dkds-startup-'+$proc.Id+'.tsv');$stages=@{};$entry=$null;$observed=$null
  while($clock.Elapsed.TotalSeconds -lt 80){
   $proc.Refresh();if($proc.HasExited){throw 'Exited before readiness'}
   if(Test-Path -LiteralPath $trace){foreach($line in Get-Content -LiteralPath $trace){$f=$line -split "`t";if($f.Count -eq 3 -and $f[1] -match '^\d+$' -and $f[2] -match '^\d+$' -and ($f[0] -in @('rust-entry','custom-frame-shown','workspace-ready','native-cover-shown','native-cover-cleared') -or $f[0] -ceq "preview-updater-enabled-v$version")){
      if($null -ne $entry -and $entry -ne [long]$f[2]){throw 'Trace clock changed'}
      $stages[$f[0]]=[long]$f[1];$entry=[long]$f[2]
   }}}
   if($null -eq $observed -and $stages.ContainsKey('custom-frame-shown') -and [Surface]::Check($proc.MainWindowHandle,[uint32]$proc.Id)){$observed=$clock.ElapsedMilliseconds}
   if($null -ne $observed -and $stages.ContainsKey('workspace-ready')){break};Start-Sleep -Milliseconds 25
  }
  if($proc.Path -ine $exe -or !$stages.ContainsKey("preview-updater-enabled-v$version") -or !$stages.ContainsKey('rust-entry') -or !$stages.ContainsKey('custom-frame-shown') -or $null -eq $observed -or !(Test-Path -LiteralPath $profile)){throw 'Installed version, app path, profile, or frame proof missing'}
  $ready=if($stages.ContainsKey('workspace-ready')){$entry-$launch+$stages['workspace-ready']}else{$null}
  $frame=$entry-$launch+$stages['custom-frame-shown']; if($frame -lt 0 -or ($null -ne $ready -and $ready -lt $frame)){throw 'Invalid native time order'}
  $known=[Collections.Generic.HashSet[string]]::new()
  $before=@(Scoped-WebViews $profile $known $proc.Id ($proc.StartTime.ToUniversalTime()))
  if(!$proc.CloseMainWindow() -or !$proc.WaitForExit(15000) -or $proc.ExitCode -ne 0){throw 'Normal close failed'}
  $sample=[pscustomobject]@{Product=$Product;Sample=$index;Pair=[math]::Ceiling($index/2);Side=$side;Version=$version;NativeFrameMs=$frame;ObservedAfterFrameHwndMs=$observed;WorkspaceReadyMs=$ready;Profile='fresh application and WebView2, not cold OS';Image="$env:ImageOS/$env:ImageVersion";AssetSHA256=$cfg[$side].sha256;CleanupStatus='pending';BeforeCloseRoles=@(Role-Counts $before);WebViewWaitMs=$null;LastWebViewRoles=@();MaxWebViewCount=0}
  $results.Add($sample);$results|ConvertTo-Json -Depth 6 -AsArray|Set-Content -LiteralPath $report
  $closeClock=[Diagnostics.Stopwatch]::StartNew();$empty=0
  do{
   $scoped=@(Scoped-WebViews $profile $known)
   $sample.LastWebViewRoles=@(Role-Counts $scoped);$sample.MaxWebViewCount=[math]::Max($sample.MaxWebViewCount,$scoped.Count)
   if($scoped.Count){$empty=0}else{$empty++}
   if($empty -ge 2){break};Start-Sleep -Milliseconds 300
  }while($closeClock.Elapsed.TotalSeconds -lt 45)
  $sample.WebViewWaitMs=$closeClock.ElapsedMilliseconds
  $sample.CleanupStatus=if($empty -ge 2){'webview-exited'}else{'webview-timeout'}
  $results|ConvertTo-Json -Depth 6 -AsArray|Set-Content -LiteralPath $report
  Write-Host "Post-close WebView2 cleanup version=$version sample=$index waitMs=$($sample.WebViewWaitMs) max=$($sample.MaxWebViewCount) roles=$($sample.LastWebViewRoles|ConvertTo-Json -Compress -AsArray)"
  if($empty -lt 2){throw 'Sample WebView2 still running after bounded 45 s; provisional timing not eligible for pairs'}
  foreach($p in $profiles){if(Test-Path -LiteralPath $p){Move-Item -LiteralPath $p -Destination (Join-Path $run ('app-profile-'+[guid]::NewGuid()))}}
  Invoke-Installer $uninstall @('/S') $run
  $deadline=[DateTime]::UtcNow.AddSeconds(15)
  while((Test-Path -LiteralPath $exe) -and [DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 100}
  if(Test-Path -LiteralPath $exe){throw 'Owned executable remained after uninstall'}
  foreach($p in $profiles){if(Test-Path -LiteralPath $p){Move-Item -LiteralPath $p -Destination (Join-Path $run ('uninstaller-profile-'+[guid]::NewGuid()))}}
  $sample.CleanupStatus='complete'
  $results|ConvertTo-Json -Depth 6 -AsArray|Set-Content -LiteralPath $report
 }finally{if($proc){if(!$proc.HasExited){$proc.Kill($true)};$proc.Dispose()};[Environment]::SetEnvironmentVariable('WEBVIEW2_USER_DATA_FOLDER',$original,'Process')}
}
$results|Format-Table Sample,Pair,Side,Version,NativeFrameMs,ObservedAfterFrameHwndMs,WorkspaceReadyMs
if(@($results|Where-Object {$null -eq $_.WorkspaceReadyMs}).Count){Write-Warning 'Missing workspace readiness: report only valid frame metrics, not inferred readiness'}
