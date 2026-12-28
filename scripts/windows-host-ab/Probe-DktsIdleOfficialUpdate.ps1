
$ErrorActionPreference='Stop';trap{Write-Host ('HOT PROBE ERROR: '+$_.Exception.Message);throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/dkts-182-hot-idle'){throw 'Hosted disposable proof only'}
$root=Join-Path $env:RUNNER_TEMP ('dkts-hot-idle-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory $root|Out-Null
$base='https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-tauri-preview-v0.3.182/'
$name='DK-Test-Studio-Tauri-Preview-Setup-0.3.182-x64.exe'
function Pin([string]$n,[long]$size,[string]$sha){
 $p=Join-Path $root $n;Invoke-WebRequest ($base+$n) -OutFile $p -MaximumRedirection 4 -TimeoutSec 180
 if((Get-Item $p).Length -ne $size -or (Get-FileHash $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){throw 'Wrong signed asset bytes'}return $p
}
$setup=Pin $name 23629546 '8e8df1b9e6766f26256abf8303f0ea5c29f307981f0d23367c3e964d507bc6ce'
$sig=Pin ($name+'.sig') 468 '6794ff6ab9d1ad56baafda167ed4d4c26690b7f31149a1f828ecd17663d6564f'
$key=Join-Path $root 'dkts-key.pub'
Set-Content -NoNewline -Encoding ascii $key 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK'
& cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- $key $sig $setup 0.3.182
if($LASTEXITCODE -ne 0){throw 'Official signature/version'}
$dest=Join-Path $root 'installed';$installer=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$dest") -PassThru
try{if(!$installer.WaitForExit(120000) -or $installer.ExitCode -ne 0){throw 'Install failed'}}finally{if(!$installer.HasExited){$installer.Kill($true)};$installer.Dispose()}
$exe=Join-Path $dest 'dkds-tauri-desktop.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or (Get-Item $exe).VersionInfo.ProductVersion -notmatch '^0\.3\.182(?:$|[.+-])'){throw 'Wrong installed product'}
$usual=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object{Join-Path $_ 'studio.dk.test.tauripreview'}|Select-Object -Unique
foreach($p in $usual){if(Test-Path -LiteralPath $p){throw 'Existing non-fixture profile'}}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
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

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class PairedProductDialogProof {
 [StructLayout(LayoutKind.Sequential)] struct RECT {public int left,top,right,bottom;}
 [StructLayout(LayoutKind.Sequential)] struct POINT {public int x,y;}
 [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int dx,dy;public uint mouseData,dwFlags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct INPUT {public uint type;public MOUSEINPUT mi;}
 delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,EnumProc callback,IntPtr l);
 [DllImport("user32.dll")]static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsChild(IntPtr p,IntPtr c);
 [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")]static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll",SetLastError=true)]static extern uint SendInput(uint n,INPUT[] input,int size);
 static uint Pid(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
 static string Text(IntPtr h,bool cls=false){var b=new StringBuilder(512);if(cls)GetClassName(h,b,b.Capacity);else GetWindowText(h,b,b.Capacity);return b.ToString();}
 public static IntPtr Dialog(uint pid,string title){var h=GetForegroundWindow();if(h==IntPtr.Zero||Pid(h)!=pid||!IsWindowVisible(h)||Text(h,true)=="#32770"||Text(h)!=title)return IntPtr.Zero;var owner=GetWindow(h,4);if(owner==IntPtr.Zero||Pid(owner)!=pid||!IsWindowVisible(owner)||IsWindowEnabled(owner)||Text(owner)!="DK Test Studio (Tauri preview)")return IntPtr.Zero;return h;}
 public static bool StillVisible(IntPtr h){return IsWindow(h)&&IsWindowVisible(h);}
 public static void Click(uint pid,string title,IntPtr dialog,double x,double y,double w,double h){
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));if(old==IntPtr.Zero)throw new Exception("Physical DPI mapping unavailable.");
  try{if(Dialog(pid,title)!=dialog)throw new Exception("Consent dialog identity changed.");RECT r=new RECT();
   if(!GetWindowRect(dialog,out r)||w<12||h<10||x<r.left||y<r.top||x+w>r.right||y+h>r.bottom)throw new Exception("Consent button bounds unavailable.");
   var p=new POINT{x=(int)Math.Round(x+w/2),y=(int)Math.Round(y+h/2)};if(!SetCursorPos(p.x,p.y))throw new Exception("Consent pointer move failed.");
   var hit=WindowFromPoint(p);if(Dialog(pid,title)!=dialog||(hit!=dialog&&!IsChild(dialog,hit)))throw new Exception("Consent exact hit changed.");
   var eventRows=new INPUT[]{new INPUT{mi=new MOUSEINPUT{dwFlags=2}},new INPUT{mi=new MOUSEINPUT{dwFlags=4}}};if(SendInput(2,eventRows,Marshal.SizeOf<INPUT>())!=2)throw new Exception("Consent native mouse input failed.");
  }finally{SetThreadDpiAwarenessContext(old);}
 }
}
'@
# Only the launched app and its WebView2 descendants may supply accessibility nodes.
function Is-FixtureProcess([int]$id,[int]$owner){
 if($id -eq $owner){return $true}
 for($i=0;$i -lt 8;$i++){
  if($id -le 0){return $false}
  $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
  if(!$proc -or $proc.Name -ine 'msedgewebview2.exe' -or !$proc.ParentProcessId){return $false}
  $id=[int]$proc.ParentProcessId
  if($id -eq $owner){return $true}
 }
 return $false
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
   if($child.HasExited){throw 'Signed .182 exited'}
   $paths=@($dirs|ForEach-Object{Join-Path $_ "dkds-startup-$ownPid.tsv"}|Where-Object{Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -Unique)
   if($paths.Count -gt 1){throw 'Ambiguous trace'}
   if($paths.Count -eq 1){$trace=$paths[0];try{if((Trace $trace) -match '(?m)^workspace-ready	'){break}}catch [IO.IOException]{}}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 if(!$trace -or (Trace $trace) -notmatch '(?m)^workspace-ready	'){throw 'No definitive old workspace'}
 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object {$_.OwningProcess -eq $ownPid})
 $pairs=@();foreach($p in @((Join-Path $env:LOCALAPPDATA 'studio.dk.test.tauripreview'),(Join-Path $env:APPDATA 'studio.dk.test.tauripreview'))+$usual){
 foreach($name in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $p 'paired-peer') $name)){$pairs+=1}}}
 if($listeners.Count -or $pairs.Count){throw 'Not a fresh inactive pairing profile'}
 Write-Host 'SIGNED HOT IDLE BEFORE: product=0.3.182 fresh=true ownerListeners=0 pairTrustFiles=0 instrumentActions=0'
 Click $child (Find $child @('软件管理','软件管理 ▾') 'ControlType.Button')
 Click $child (Find $child @('插件管理') 'ControlType.Button')
 $search=Find $child @('搜索插件名称、ID、能力…','搜索插件名称、ID、能力...') 'ControlType.Edit'
 [object]$value=$null;if(!$search.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value)){throw 'Search is unavailable'}
 ([System.Windows.Automation.ValuePattern]$value).SetValue('com.dkts.keithley-4200')
 Start-Sleep -Milliseconds 600
 $card=@(Rows $child|Where-Object{$_.Current.Name -match 'DK Test Studio.*Keithley 4200A' -or $_.Current.Name -eq 'v0.8.284'})
 if(!$card.Count){throw 'Cannot attest exact DKTS 4200 card'}
 Click $child (Find $child @('检查更新') 'ControlType.Button')
 $modal=$null;$end=[DateTime]::UtcNow.AddSeconds(90)
 do{
   if($child.HasExited){throw 'Unexpected exit before approval'}
   $h=[PairedProductDialogProof]::Dialog([uint32]$ownPid,'更新 DKTS 插件')
   if($h -ne [IntPtr]::Zero){try{
     $u=[System.Windows.Automation.AutomationElement]::FromHandle($h)
     $nodes=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object{!$_.Current.IsOffscreen})
     $body=($nodes|ForEach-Object{$_.Current.Name}) -join "`n"
     $ok=@($nodes|Where-Object{$_.Current.Name -eq '更新' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
     if($body.Contains('0.8.286') -and $body.Contains('自动重启') -and $ok.Count -eq 1){$modal=$h;$r=$ok[0].Current.BoundingRectangle;break}
   }catch [System.Windows.Automation.ElementNotAvailableException]{}}
   Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 if(!$modal){throw 'Missing exact approved version native hot-capable modal'}
 # The production confirm page intentionally arms acceptance 350ms after ready.
 # Do not send the first button press until the same exact visible modal is armed.
 Start-Sleep -Milliseconds 1000
 if([PairedProductDialogProof]::Dialog([uint32]$ownPid,'更新 DKTS 插件') -ne $modal){throw 'Exact approval changed while waiting for arming'}
 $u=[System.Windows.Automation.AutomationElement]::FromHandle($modal)
 $nodes=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object{!$_.Current.IsOffscreen})
 $body=($nodes|ForEach-Object{$_.Current.Name}) -join "`n"
 $ok=@($nodes|Where-Object{$_.Current.Name -eq '更新' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
 if(!$body.Contains('0.8.286') -or !$body.Contains('自动重启') -or $ok.Count -ne 1){throw 'Exact approval content changed'}
 $r=$ok[0].Current.BoundingRectangle
 [PairedProductDialogProof]::Click([uint32]$ownPid,'更新 DKTS 插件',$modal,$r.Left,$r.Top,$r.Width,$r.Height)
 $end=[DateTime]::UtcNow.AddSeconds(8)
 while([PairedProductDialogProof]::StillVisible($modal) -and [DateTime]::UtcNow -lt $end){Start-Sleep -Milliseconds 100}
 if([PairedProductDialogProof]::StillVisible($modal)){throw 'Synthetic trusted click did not close armed native modal; state not yet approved'}
 Write-Host 'SIGNED HOT UPDATE APPROVAL: armedNativeModalClosed=true actualClick=true exactPluginVersion=0.8.286 automaticRestartDisclosed=true'
 $seen=@();$end=[DateTime]::UtcNow.AddSeconds(90)
 do{
   try{$seen=@((Trace $trace) -split '\r?\n'|Where-Object{$_ -match '^official-hot-(?:staged|deferred-[a-z-]+|reason-[a-z-]+|restart-requested|applying|applied|native-[a-z-]+)\t'})}catch [IO.IOException]{}
   if(@($seen|Where-Object {$_ -match '^official-hot-reason-unknown-resource-scope	'}).Count -and @($seen|Where-Object{$_ -match '^official-hot-restart-requested	'}).Count){break}
   Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 $seen|Write-Host
 $all=@((Trace $trace) -split '\r?\n'|Where-Object{$_ -match '^[a-z0-9-]+\t[0-9]+\t[0-9]+$'}|ForEach-Object {($_ -split '\t')[0]})
 Write-Host ('SIGNED HOT TRACE STAGES: '+($all -join ','))
 $child.Refresh();Write-Host ('OLD SIGNED PROCESS EXITED: '+$child.HasExited)
 if(!$child.HasExited){
   $relevant=@(Rows $child|Where-Object {$_.Current.Name -match '插件更新|安装更新|热更新|重启|更新失败|等待|0\.8\.286'}|ForEach-Object{$_.Current.Name}|Select-Object -Unique)
   Write-Host ('HOT STATUS UI WITNESS: '+($relevant|ConvertTo-Json -AsArray -Compress))
 }
 $unknown=@($seen|Where-Object {$_ -match '^official-hot-reason-unknown-resource-scope	'}).Count -gt 0
 $restart=@($seen|Where-Object {$_ -match '^official-hot-restart-requested	'}).Count -gt 0
 $applied=@($seen|Where-Object {$_ -match '^official-hot-applied	'}).Count -gt 0
 if(!$unknown -or !$restart -or $applied){throw 'Expected exact unknown-scope red evidence missing'}
 $proof=[pscustomobject]@{host='0.3.182';target='0.8.286';freshProfile=$true;ownerListenersBefore=0;pairTrustBefore=0;manualApproval=$true;hotUnknownScope=$unknown;restartRequested=$restart;hotAppliedBeforeRestart=$applied}
 Write-Host ('SIGNED HOT IDLE RED: '+($proof|ConvertTo-Json -Compress));$proof|ConvertTo-Json|Set-Content (Join-Path $env:RUNNER_TEMP 'dkts-182-hot-idle-red.json')
 $null=$child.WaitForExit(20000)
}finally{
 if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
 foreach($p in Get-Process dkds-tauri-desktop -ErrorAction SilentlyContinue){try{if($p.Path -ieq $exe){$p.Kill($true);$null=$p.WaitForExit(10000)}}catch{}}
 foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}
}
