# Run only after both exact published release assets have been independently pinned.
# Smoke test in a disposable Windows GitHub-hosted runner; no network sharing,
# pairing, plugin updates, instrument commands, or private signing keys.
param(
 [Parameter(Mandatory)][ValidateSet('DKDS','DKTS')][string]$Product,
 [Parameter(Mandatory)][ValidateRange(1,2147483647)][long]$InstallerSize,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$InstallerSha256,
 [Parameter(Mandatory)][ValidateRange(1,65535)][long]$SignatureSize,
 [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$SignatureSha256
)
$ErrorActionPreference='Stop';trap{Write-Host ('PUBLISHED INSTALLER PROBE ERROR: '+$_.Exception.Message);throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/paired-mcp-published-entry-65-186' -or !$env:RUNNER_TEMP -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Hosted disposable published-entry proof only'}
if(@(Get-Process dkds-tauri-desktop -ErrorAction SilentlyContinue).Count){throw 'Existing application process; proof needs an isolated runner'}
$Product=$Product.ToUpperInvariant()
if($Product -ceq 'DKDS'){
 $version='0.1.65';$identifier='com.dk.datastudio.tauripreview'
 $name='DK-Data-Studio-Tauri-Preview-Setup-0.1.65-x64.exe'
 $url='https://github.com/davidkane0526/DK-Data-Studio/releases/download/dkds-tauri-preview-v0.1.65/'+$name
 $publicKey='dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDdDMjIyQTIwRkM4OUNCNUUKUldSZXk0bjhJQ29pZkphOUpxODFjeWhWeFA0OUh0Sy9IT2VISTYzLzBxdU9zLzc5L0t2ZHEwSzkK'
}else{
 $version='0.3.186';$identifier='studio.dk.test.tauripreview'
 $name='DK-Test-Studio-Tauri-Preview-Setup-0.3.186-x64.exe'
 $url='https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-tauri-preview-v0.3.186/'+$name
 $publicKey='dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK'
}
$root=Join-Path $env:RUNNER_TEMP ('paired-published-'+$Product+'-'+[guid]::NewGuid().ToString('N'))
if($root -match '\s'){throw 'NSIS proof path cannot contain spaces'}
New-Item -ItemType Directory $root|Out-Null
$usual=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object{Join-Path $_ $identifier}|Select-Object -Unique
foreach($p in $usual){if(Test-Path -LiteralPath $p){throw 'Existing non-fixture profile'}}
$setup=Join-Path $root $name;$sig=$setup+'.sig';$key=Join-Path $root 'official-public-key.pub'
function Download-Exact($uri,$file,[long]$size,[string]$sha){
 Invoke-WebRequest -Uri $uri -OutFile $file -MaximumRedirection 4 -TimeoutSec 180
 if((Get-Item -LiteralPath $file).Length -ne $size -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){throw 'Wrong pinned official release asset bytes'}
}
Download-Exact $url $setup $InstallerSize $InstallerSha256
Download-Exact ($url+'.sig') $sig $SignatureSize $SignatureSha256
Set-Content -NoNewline -Encoding ascii -LiteralPath $key -Value $publicKey
& cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- $key $sig $setup $version
if($LASTEXITCODE -ne 0){throw 'Official updater signature or signed version mismatch'}
Write-Host ('PUBLISHED SIGNATURE PASS: '+$Product+' '+$version+' '+$InstallerSize+' '+$InstallerSha256)
$dest=Join-Path $root 'installed';$installer=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$dest") -PassThru
try{if(!$installer.WaitForExit(120000) -or $installer.ExitCode -ne 0){throw 'Install failed'}}finally{if(!$installer.HasExited){$installer.Kill($true)};$installer.Dispose()}
$exe=Join-Path $dest 'dkds-tauri-desktop.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -notmatch ('^'+[regex]::Escape($version)+'(?:$|[.+-])')){throw 'Wrong installed product'}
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
   if($child.HasExited){throw 'Official signed installer exited'}
   $paths=@($dirs|ForEach-Object{Join-Path $_ "dkds-startup-$ownPid.tsv"}|Where-Object{Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -Unique)
   if($paths.Count -gt 1){throw 'Ambiguous trace'}
   if($paths.Count -eq 1){$trace=$paths[0];try{if((Trace $trace) -match '(?m)^workspace-ready	'){break}}catch [IO.IOException]{}}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 if(!$trace -or (Trace $trace) -notmatch '(?m)^workspace-ready	'){throw 'No definitive healthy workspace'}
 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object {$_.OwningProcess -eq $ownPid})
 $pairs=@();foreach($p in @((Join-Path $env:LOCALAPPDATA $identifier),(Join-Path $env:APPDATA $identifier))+$usual){
 foreach($name in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $p 'paired-peer') $name)){$pairs+=1}}}
 if($listeners.Count -or $pairs.Count){throw 'Not a fresh inactive pairing profile'}
 Write-Host ('PUBLISHED INSTALLER BEFORE: '+$Product+' '+$version+' official-signed, fresh=true ownerListeners=0 pairTrustFiles=0 instrumentActions=0')
 if($Product -ceq 'DKTS'){
   Click $child (Find $child @('软件管理','软件管理 ▾') 'ControlType.Button')
   Click $child (Find $child @('插件管理') 'ControlType.Button')
   $search=Find $child @('搜索插件名称、ID、能力…','搜索插件名称、ID、能力...') 'ControlType.Edit'
   [object]$value=$null;if(!$search.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value)){throw 'Search is unavailable'}
   ([System.Windows.Automation.ValuePattern]$value).SetValue('com.dkts.keithley-4200')
   $end=[DateTime]::UtcNow.AddSeconds(20);$card=@()
   do{ $card=@(Rows $child|Where-Object {$_.Current.Name -match '^com\.dkts\.keithley-4200\s*·\s*v0\.8\.288$'});if($card.Count){break};Start-Sleep -Milliseconds 150 }while([DateTime]::UtcNow -lt $end)
   if(!$card.Count){throw 'Cannot attest actual installed official .288 plugin card'}
   Write-Host 'PUBLISHED DKTS ACTUAL PLUGIN CARD PASS: com.dkts.keithley-4200 · v0.8.288; no updates or hardware requested'
 }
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
 Write-Host ('PUBLISHED INSTALLED SETTINGS: '+($observed|ConvertTo-Json -AsArray -Compress))
 if($controls.Count -ne 5 -or @($controls|ForEach-Object{$_.Current.Name}|Select-Object -Unique).Count -ne 5 -or ($controls|Where-Object{$_.Current.IsEnabled})){throw 'Absent scoped UI or unexpectedly enabled unpaired action'}
 $label=@(Rows $child|Where-Object{$_.Current.Name -ceq '配对 MCP'})
 if(!$label.Count){throw 'Read-only scope settings group missing'}
 $purpose=@(Rows $child|Where-Object{$_.Current.Name -ceq '授权用途' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.ComboBox'})
 if($purpose.Count -ne 1 -or !$purpose[0].Current.IsEnabled){throw 'Current-test purpose selector absent in installed product'}
 # The status button labels are computed from the current selection; additionally
 # attest the combo's selected item when the renderer exposes either UIA pattern.
 [object]$valuePattern=$null;[object]$selectionPattern=$null;$purposeValue=''
 if($purpose[0].TryGetCurrentPattern([System.Windows.Automation.SelectionPattern]::Pattern,[ref]$selectionPattern)){
   $picked=@(([System.Windows.Automation.SelectionPattern]$selectionPattern).Current.GetSelection())
   if($picked.Count -eq 1){$purposeValue=$picked[0].Current.Name}
 }
 if(!$purposeValue -and $purpose[0].TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$valuePattern)){$purposeValue=([System.Windows.Automation.ValuePattern]$valuePattern).Current.Value}
 if($purposeValue -and $purposeValue -cnotin @('连接状态（只读）','status')){throw 'Unexpected installed default purpose'}
 Write-Host ('PUBLISHED INSTALLED PURPOSE: native current-test selector and default status action names; UIA selected value='+$(if($purposeValue){$purposeValue}else{'not exposed; default attested by actual action labels'})+'; no pairing or scope opened')
 if($Product -ceq 'DKTS'){
   $source=@(Rows $child|Where-Object {$_.Current.Name -ceq '尚未开放本机状态'})
   $unavailable=@(Rows $child|Where-Object {$_.Current.Name -match '^本机 DKTS 状态暂不可用'})
   if($source.Count){Write-Host 'PUBLISHED DKTS LOCAL STATUS SOURCE: available, no hardware connection'}
   elseif($unavailable.Count){throw 'DKTS UI explicitly reports local state source unavailable'}
   else{Write-Host 'PUBLISHED DKTS LOCAL STATUS SOURCE: UIA text not exposed; actual installed bundled .288 card independently attested'}
 }
 if(@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object {$_.OwningProcess -eq $ownPid}).Count){throw 'Published build defaulted to a listener'}
 foreach($profile in @((Join-Path $env:LOCALAPPDATA $identifier),(Join-Path $env:APPDATA $identifier))+$usual){
   foreach($n in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $profile 'paired-peer') $n)){throw 'Settings query unexpectedly initialized peer trust'}}
 }
 if(!$child.CloseMainWindow() -or !$child.WaitForExit(25000) -or $child.ExitCode -ne 0){throw 'Ordinary exact-owner exit failed'}
 foreach($profile in @((Join-Path $env:LOCALAPPDATA $identifier),(Join-Path $env:APPDATA $identifier))+$usual){
   foreach($n in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $profile 'paired-peer') $n)){throw 'Normal exit unexpectedly persisted peer trust'}}
 }
 Write-Host ('PUBLISHED INSTALLED ENTRY PASS: '+$Product+' '+$version+', genuine official signed installer, purpose selector/default status and five actual scope controls disabled, no default port/trust, ordinary exit, no instrument actions.')
}finally{
 if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
 foreach($p in Get-Process dkds-tauri-desktop -ErrorAction SilentlyContinue){try{if($p.Path -ieq $exe){$p.Kill($true);$null=$p.WaitForExit(10000)}}catch{}}
 foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}
}
