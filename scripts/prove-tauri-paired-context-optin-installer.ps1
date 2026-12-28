
$ErrorActionPreference='Stop';trap{Write-Host ('OPT-IN INSTALLER PROBE ERROR: '+$_.Exception.Message);throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/paired-mcp-context-64-enable'){throw 'Hosted disposable proof only'}
# Exact disposable signer files created by the existing release rehearsal.
# Never use or inspect the official signing key.
$proof=Join-Path $env:RUNNER_TEMP 'paired-context-release-enable-proof'
$setup=Join-Path $proof 'DK-Data-Studio-Tauri-Preview-Setup-0.1.1-x64.exe'
$sig=$setup+'.sig';$key=Join-Path $proof 'disposable.key.pub'
if(!(Test-Path -LiteralPath $setup -PathType Leaf) -or !(Test-Path -LiteralPath $sig -PathType Leaf) -or !(Test-Path -LiteralPath $key -PathType Leaf)){throw 'Missing actual disposable signed release recipe'}
& cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- $key $sig $setup 0.1.1
if($LASTEXITCODE -ne 0){throw 'Disposable signature/version'}
$root=Join-Path $env:RUNNER_TEMP ('paired-context-install-proof-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory $root|Out-Null
$dest=Join-Path $root 'installed';$installer=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$dest") -PassThru
try{if(!$installer.WaitForExit(120000) -or $installer.ExitCode -ne 0){throw 'Install failed'}}finally{if(!$installer.HasExited){$installer.Kill($true)};$installer.Dispose()}
$exe=Join-Path $dest 'dkds-tauri-desktop.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or (Get-Item $exe).VersionInfo.ProductVersion -notmatch '^0\.1\.1(?:$|[.+-])'){throw 'Wrong installed product'}
$usual=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object{Join-Path $_ 'com.dk.datastudio.tauripreview'}|Select-Object -Unique
foreach($p in $usual){if(Test-Path -LiteralPath $p){throw 'Existing non-fixture profile'}}
Add-Type -AssemblyName WindowsBase,UIAutomationClient,UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BenchmarkWindow {
 [StructLayout(LayoutKind.Sequential)]public struct Point{public int X,Y;public Point(int x,int y){X=x;Y=y;}}
 [StructLayout(LayoutKind.Sequential)]struct R{public int L,T,Rt,B;}
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")]static extern bool GetClientRect(IntPtr h,out R r);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")]static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int value,int count);
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
 [DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint flag);
 [DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 public static bool IsMain(IntPtr h,uint owner) {uint pid;int cloaked;R r;
   return h!=IntPtr.Zero&&GetWindowThreadProcessId(h,out pid)!=0&&pid==owner&&GetWindow(h,4)==IntPtr.Zero&&IsWindowVisible(h)&&!IsIconic(h)&&DwmGetWindowAttribute(h,14,out cloaked,4)==0&&cloaked==0&&GetClientRect(h,out r)&&r.Rt-r.L>=650&&r.B-r.T>=450;
 }
}
'@
if([BenchmarkWindow]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero){throw 'Cannot attest hosted DPI coordinates'}
function Click-Tool([IntPtr]$hwnd,$node){
    if([BenchmarkWindow]::GetForegroundWindow() -ne $hwnd){$null=[BenchmarkWindow]::SetForegroundWindow($hwnd);Start-Sleep -Milliseconds 50}
    if([BenchmarkWindow]::GetForegroundWindow() -ne $hwnd){return $false}
    $point=[System.Windows.Point]::new(0.0,0.0)
    if(!$node.TryGetClickablePoint([ref]$point) -or [double]::IsNaN($point.X) -or [double]::IsNaN($point.Y) -or [double]::IsInfinity($point.X) -or [double]::IsInfinity($point.Y)){return $false}
    $x=[int][Math]::Round($point.X);$y=[int][Math]::Round($point.Y)
    $hit=[BenchmarkWindow]::WindowFromPoint([BenchmarkWindow+Point]::new($x,$y))
    if($hit -eq [IntPtr]::Zero -or [BenchmarkWindow]::GetAncestor($hit,2) -ne $hwnd){return $false}
    if(![BenchmarkWindow]::SetCursorPos($x,$y)){return $false}
    [BenchmarkWindow]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[BenchmarkWindow]::mouse_event(4,0,0,0,[UIntPtr]::Zero);return $true
}

function Rows($child){
 $child.Refresh();$h=$child.MainWindowHandle
 if(![BenchmarkWindow]::IsMain($h,[uint32]$child.Id)){return @()}
 try{return @([System.Windows.Automation.AutomationElement]::FromHandle($h).FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition))}catch [System.Windows.Automation.ElementNotAvailableException]{return @()}
}
function Find($child,[string[]]$names,[string]$type){
 $end=[DateTime]::UtcNow.AddSeconds(45)
 do{if($child.HasExited){throw 'Old instance exited before control'};try{$rows=@(Rows $child|Where-Object{$_.Current.Name -cin $names -and $_.Current.IsEnabled -and $_.Current.ControlType.ProgrammaticName -eq $type})
 if($rows.Count -eq 1){return $rows[0]}}catch [System.Windows.Automation.ElementNotAvailableException]{}
 Start-Sleep -Milliseconds 125}while([DateTime]::UtcNow -lt $end)
 throw ('Expected control: '+($names -join '/'))
}
function Click($child,$node){
 if($node.Current.IsOffscreen){[object]$s=$null;if($node.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern,[ref]$s)){([System.Windows.Automation.ScrollItemPattern]$s).ScrollIntoView();Start-Sleep -Milliseconds 250}}
 if(!(Click-Tool $child.MainWindowHandle $node)){throw 'Owned clickable control not found'}
}
function Trace($path){
 $s=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete));$r=[IO.StreamReader]::new($s);try{$r.ReadToEnd()}finally{$r.Dispose();$s.Dispose()}
}
$old=@{};$child=$null
foreach($k in @('APPDATA','LOCALAPPDATA','TEMP','TMP','WEBVIEW2_USER_DATA_FOLDER')){$old[$k]=[Environment]::GetEnvironmentVariable($k,'Process');$p=Join-Path $root ('fresh-'+$k);New-Item -ItemType Directory $p|Out-Null;[Environment]::SetEnvironmentVariable($k,$p,'Process')}
try{
 $child=Start-Process -FilePath $exe -WorkingDirectory $dest -ArgumentList '--diagnose-startup' -PassThru
 $ownPid=$child.Id;$dirs=@($env:TMP,$env:TEMP,$old['TMP'],$old['TEMP'],[IO.Path]::GetTempPath())|Where-Object{$_}|Select-Object -Unique
 $trace=$null;$end=[DateTime]::UtcNow.AddSeconds(75)
 do{
   if($child.HasExited){throw 'Disposable signed installer exited'}
   $paths=@($dirs|ForEach-Object{Join-Path $_ "dkds-startup-$ownPid.tsv"}|Where-Object{Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -Unique)
   if($paths.Count -gt 1){throw 'Ambiguous trace'}
   if($paths.Count -eq 1){$trace=$paths[0];try{if((Trace $trace) -match '(?m)^workspace-ready	'){break}}catch [IO.IOException]{}}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 if(!$trace -or (Trace $trace) -notmatch '(?m)^workspace-ready	'){throw 'No definitive old workspace'}
 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object {$_.OwningProcess -eq $ownPid})
 $pairs=@();foreach($p in @((Join-Path $env:LOCALAPPDATA 'com.dk.datastudio.tauripreview'),(Join-Path $env:APPDATA 'com.dk.datastudio.tauripreview'))+$usual){
 foreach($name in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $p 'paired-peer') $name)){$pairs+=1}}}
 if($listeners.Count -or $pairs.Count){throw 'Not a fresh inactive pairing profile'}
 Write-Host 'OPT-IN INSTALLER BEFORE: disposable-signed own product, fresh=true ownerListeners=0 pairTrustFiles=0 instrumentActions=0'
 Click $child (Find $child @('软件管理','软件管理 ▾') 'ControlType.Button')
 Click $child (Find $child @('AI Agent / MCP…','AI Agent / MCP...') 'ControlType.Button')
 $names=@('开放 MCP 状态','停止开放 MCP','连接对方 MCP','断开 MCP','复制 MCP 配置')
 $end=[DateTime]::UtcNow.AddSeconds(45);$controls=@()
 do{
   $controls=@(Rows $child|Where-Object{$_.Current.Name -cin $names -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button'})
   if($controls.Count -eq 5 -and @($controls|ForEach-Object{$_.Current.Name}|Select-Object -Unique).Count -eq 5){break}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 $observed=@($controls|ForEach-Object{[pscustomobject]@{name=$_.Current.Name;enabled=$_.Current.IsEnabled;offscreen=$_.Current.IsOffscreen}})
 Write-Host ('OPT-IN INSTALLED SETTINGS: '+($observed|ConvertTo-Json -AsArray -Compress))
 if($controls.Count -ne 5 -or ($controls|Where-Object{$_.Current.IsEnabled})){throw 'Absent scoped UI or unexpectedly enabled unpaired action'}
 $label=@(Rows $child|Where-Object{$_.Current.Name -ceq '配对 MCP'})
 if(!$label.Count){throw 'Read-only scope settings group missing'}
 $purpose=@(Rows $child|Where-Object{$_.Current.Name -ceq '授权用途' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.ComboBox'})
 if($purpose.Count -ne 1 -or !$purpose[0].Current.IsEnabled){throw 'Current-test purpose selector absent in installed product'}
 Write-Host 'OPT-IN INSTALLED PURPOSE: exact native current-test purpose selector and default status action names; no pairing or scope opened.'
 if(@(Get-NetTCPConnection -State Listen|Where-Object {$_.OwningProcess -eq $ownPid}).Count){throw 'Opt-in build defaulted to a listener'}
 foreach($profile in @((Join-Path $env:LOCALAPPDATA 'com.dk.datastudio.tauripreview'),(Join-Path $env:APPDATA 'com.dk.datastudio.tauripreview'))+$usual){
   foreach($n in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $profile 'paired-peer') $n)){throw 'Settings query unexpectedly initialized peer trust'}}
 }
 if(!$child.CloseMainWindow() -or !$child.WaitForExit(25000) -or $child.ExitCode -ne 0){throw 'Ordinary exact-owner exit failed'}
 Write-Host 'OPT-IN INSTALLED ENTRY PASS: genuine disposable-signed release recipe, purpose selector and five actual scope controls all disabled before pairing, no default port/trust, ordinary exit, no real network/data/instrument.'
}finally{
 if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
 foreach($p in Get-Process dkds-tauri-desktop -ErrorAction SilentlyContinue){try{if($p.Path -ieq $exe){$p.Kill($true);$null=$p.WaitForExit(10000)}}catch{}}
 foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}
}
