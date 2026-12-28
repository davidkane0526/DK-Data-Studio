
$ErrorActionPreference='Stop';trap{Write-Host ('HOT PROBE ERROR: '+$_.Exception.Message);throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/dkts-185-signed-hot-288'){throw 'Hosted disposable proof only'}
$root=Join-Path $env:RUNNER_TEMP ('dkts-hot-idle-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory $root|Out-Null
$base='https://github.com/davidkane0526/DK-Test-Studio/releases/download/dkts-tauri-preview-v0.3.185/'
$name='DK-Test-Studio-Tauri-Preview-Setup-0.3.185-x64.exe'
function Pin([string]$n,[long]$size,[string]$sha){
 $p=Join-Path $root $n;Invoke-WebRequest ($base+$n) -OutFile $p -MaximumRedirection 4 -TimeoutSec 180
 if((Get-Item $p).Length -ne $size -or (Get-FileHash $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){throw 'Wrong signed asset bytes'}return $p
}
$setup=Pin $name 23659080 'bdf76905b5680e1f35477386e6fabc0e1e8f6fbca5bdcb25c1dccf0533b8d628'
$sig=Pin ($name+'.sig') 468 '218c9f1fff34160882726468eeb77e751ea8af95be6edc489fa9e160a0c3de28'
$key=Join-Path $root 'dkts-key.pub'
Set-Content -NoNewline -Encoding ascii $key 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK'
& cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- $key $sig $setup 0.3.185
if($LASTEXITCODE -ne 0){throw 'Official signature/version'}
$dest=Join-Path $root 'installed';$installer=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$dest") -PassThru
try{if(!$installer.WaitForExit(120000) -or $installer.ExitCode -ne 0){throw 'Install failed'}}finally{if(!$installer.HasExited){$installer.Kill($true)};$installer.Dispose()}
$exe=Join-Path $dest 'dkds-tauri-desktop.exe'
if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or (Get-Item $exe).VersionInfo.ProductVersion -notmatch '^0\.3\.185(?:$|[.+-])'){throw 'Wrong installed product'}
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
   if($child.HasExited){throw 'Official signed .185 exited'}
   $paths=@($dirs|ForEach-Object{Join-Path $_ "dkds-startup-$ownPid.tsv"}|Where-Object{Test-Path -LiteralPath $_ -PathType Leaf}|Select-Object -Unique)
   if($paths.Count -gt 1){throw 'Ambiguous trace'}
   if($paths.Count -eq 1){$trace=$paths[0];try{if((Trace $trace) -match '(?m)^workspace-ready	'){break}}catch [IO.IOException]{}}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 if(!$trace -or (Trace $trace) -notmatch '(?m)^workspace-ready	'){throw 'No definitive baseline workspace'}
 $listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object {$_.OwningProcess -eq $ownPid})
 $pairs=@();foreach($p in @((Join-Path $env:LOCALAPPDATA 'studio.dk.test.tauripreview'),(Join-Path $env:APPDATA 'studio.dk.test.tauripreview'))+$usual){
 foreach($name in @('mcp-peer-trust.dpapi','mcp-device-key.dpapi')){if(Test-Path -LiteralPath (Join-Path (Join-Path $p 'paired-peer') $name)){$pairs+=1}}}
 if($listeners.Count -or $pairs.Count){throw 'Not a fresh inactive pairing profile'}
 Write-Host 'SIGNED .185 HOT IDLE BEFORE: product=0.3.185 core=3.72.126 fresh=true ownerListeners=0 pairTrustFiles=0 instrumentActions=0'
 Click $child (Find $child @('软件管理','软件管理 ▾') 'ControlType.Button')
 Click $child (Find $child @('插件管理') 'ControlType.Button')
 $search=Find $child @('搜索插件名称、ID、能力…','搜索插件名称、ID、能力...') 'ControlType.Edit'
 [object]$value=$null;if(!$search.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value)){throw 'Search is unavailable'}
 ([System.Windows.Automation.ValuePattern]$value).SetValue('com.dkts.keithley-4200')
 Start-Sleep -Milliseconds 600
 $end=[DateTime]::UtcNow.AddSeconds(15)
 do{
   $card=@(Rows $child|Where-Object {$_.Current.Name -match '^com\.dkts\.keithley-4200\s*·\s*v0\.8\.286$'})
   if($card.Count){break};Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 if(!$card.Count){throw 'Cannot attest exact currently built-in official .286 card'}
 Write-Host 'SIGNED .185 ACTUAL BASELINE CARD: com.dkts.keithley-4200 · v0.8.286'

 if(Test-Path -LiteralPath 'C:/S4200'){throw 'Unexpected real/vendor KULT path: disposable no-KULT proof only'}
 $catalog=Invoke-RestMethod -Uri 'https://davidkane0526.github.io/DK-Test-Studio/plugin-2/latest-recovery.json' -TimeoutSec 25
 if($catalog.version -cne '0.8.288' -or $catalog.sha256 -cne 'b251fece53879a103c76992ad587e34d35b2ec1dffab7868afcee23752de8c09' -or $catalog.bytes -ne 2108378 -or $catalog.minimumCoreVersion -cne '3.72.126' -or $catalog.url -cne 'https://davidkane0526.github.io/DK-Test-Studio/plugin-2/DKTS-4200A-native-v0.8.288.dkplugin'){throw 'Public signed .288 exact target not yet available or changed; do not run other updates'}
 Click $child (Find $child @('检查更新') 'ControlType.Button')
 $modal=$null;$observedModal='';$end=[DateTime]::UtcNow.AddSeconds(60)
 do{
   if($child.HasExited){throw 'Unexpected exit before approval'}
   $h=[PairedProductDialogProof]::Dialog([uint32]$ownPid,'更新 DKTS 插件')
   if($h -ne [IntPtr]::Zero){try{
     $u=[System.Windows.Automation.AutomationElement]::FromHandle($h)
     $nodes=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object{!$_.Current.IsOffscreen})
     $body=($nodes|ForEach-Object{$_.Current.Name}) -join "`n"
     $ok=@($nodes|Where-Object{$_.Current.Name -eq '更新' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
     $observedModal=$body
     if($body.Contains('0.8.288') -and $body.Contains('自动重启') -and $ok.Count -eq 1){$modal=$h;$r=$ok[0].Current.BoundingRectangle;break}
     if($body.Contains('0.8.288') -and $body.Contains('重启后生效') -and $ok.Count -eq 1){break}
   }catch [System.Windows.Automation.ElementNotAvailableException]{}}
   Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 if(!$modal){
   if($observedModal){Write-Host ('PROOF OBSERVED NATIVE MODAL: '+($observedModal.Substring(0,[Math]::Min(600,$observedModal.Length))|ConvertTo-Json -Compress))}
   if(!$child.HasExited){
     $status=@(Rows $child|Where-Object {$_.Current.Name -match '插件更新|检查更新|更新失败|重启|等待|0\.8\.28[56]|校验|官方 DKTS'}|ForEach-Object{$_.Current.Name}|Select-Object -Unique)
     Write-Host ('PROOF OBSERVED UPDATE UI: '+($status|ConvertTo-Json -AsArray -Compress))
   }
   $stages=@((Trace $trace) -split '\r?\n'|Where-Object{$_ -match '^[a-z0-9-]+\t[0-9]+\t[0-9]+$'}|ForEach-Object {($_ -split '\t')[0]})
   Write-Host ('PROOF BEFORE APPROVAL TRACE: '+($stages -join ','))
   throw 'Missing exact approved version native hot-capable modal'
 }

 # The production confirm page intentionally arms acceptance 350ms after ready.
 # Do not send the first button press until the same exact visible modal is armed.
 Start-Sleep -Milliseconds 1000
 if([PairedProductDialogProof]::Dialog([uint32]$ownPid,'更新 DKTS 插件') -ne $modal){throw 'Exact approval changed while waiting for arming'}
 $u=[System.Windows.Automation.AutomationElement]::FromHandle($modal)
 $nodes=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object{!$_.Current.IsOffscreen})
 $body=($nodes|ForEach-Object{$_.Current.Name}) -join "`n"
 $ok=@($nodes|Where-Object{$_.Current.Name -eq '更新' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
 if(!$body.Contains('0.8.288') -or !$body.Contains('自动重启') -or $ok.Count -ne 1){throw 'Exact approval content changed'}
 $r=$ok[0].Current.BoundingRectangle
 [PairedProductDialogProof]::Click([uint32]$ownPid,'更新 DKTS 插件',$modal,$r.Left,$r.Top,$r.Width,$r.Height)
 $end=[DateTime]::UtcNow.AddSeconds(8)
 while([PairedProductDialogProof]::StillVisible($modal) -and [DateTime]::UtcNow -lt $end){Start-Sleep -Milliseconds 100}
 if([PairedProductDialogProof]::StillVisible($modal)){throw 'Synthetic trusted click did not close armed native modal; state not yet approved'}
 Write-Host 'SIGNED HOT UPDATE APPROVAL: armedNativeModalClosed=true actualClick=true exactPluginVersion=0.8.288 automaticRestartDisclosed=true'
 $seen=@();$end=[DateTime]::UtcNow.AddSeconds(120)
 do{
   if($child.HasExited){break}
   try{$seen=@((Trace $trace) -split '\r?\n'|Where-Object{$_ -match '^official-hot-(?:staged|deferred-[a-z-]+|reason-[a-z-]+|restart-requested|applying|applied|native-[a-z-]+)\t'})}catch [IO.IOException]{}
   if(@($seen|Where-Object {$_ -match '^official-hot-(applied|restart-requested|reason-unknown-resource-scope)\t'}).Count){break}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 $all=@((Trace $trace) -split '\r?\n'|Where-Object{$_ -match '^[a-z0-9-]+\t[0-9]+\t[0-9]+$'}|ForEach-Object {($_ -split '\t')[0]})
 Write-Host ('PROOF HOT TRACE STAGES: '+($all -join ','))
 $child.Refresh();Write-Host ('ORIGINAL SIGNED PROCESS EXITED: '+$child.HasExited)
 $unknown=$all -ccontains 'official-hot-reason-unknown-resource-scope'
 $restart=$all -ccontains 'official-hot-restart-requested'
 $applied=$all -ccontains 'official-hot-applied'
 if($unknown -or $restart -or !$applied -or $child.HasExited){throw 'Signed .185 did not commit hot update in the existing process'}
 # The updated workspace must actually expose its selected signed plugin and
 # not merely emit an early optimistic status event, then keep the same PID.
 Start-Sleep -Milliseconds 1000
 $child.Refresh()
 if($child.HasExited -or $child.Id -ne $ownPid){throw 'Original process did not remain alive'}
 # A durable exact selected row in the strictly disposable profile is stronger
 # than a transient label. Never read a user profile or print the archive.
 # Windows KnownFolder API may ignore test APPDATA overrides. The runner's
 # exact standard profile names were explicitly attested absent before launch;
 # no unrelated directory search/read is permitted.
 $proofProfiles=@((Join-Path $env:LOCALAPPDATA 'studio.dk.test.tauripreview'),(Join-Path $env:APPDATA 'studio.dk.test.tauripreview'))+$usual
 $selector=@($proofProfiles|Select-Object -Unique|ForEach-Object{Join-Path $_ 'official-dkts-plugin-v1/selected.json'}|Where-Object{Test-Path -LiteralPath $_ -PathType Leaf})
 if($selector.Count -ne 1){throw 'Expected one durable signed selector in the isolated profile'}
 $selection=Get-Content -LiteralPath $selector[0] -Raw|ConvertFrom-Json
 if($selection.trial -ne $false -or !$selection.selected -or !$selection.watermark){throw 'Selected archive still trial or missing settled watermark'}
 $raw=[Convert]::FromBase64String([string]$selection.selected.archive)
 $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($raw)).ToLowerInvariant()
 $signed=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$selection.selected.index))|ConvertFrom-Json
 $mark=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$selection.watermark.index))|ConvertFrom-Json
 if($raw.Length -ne 2108378 -or $hash -cne 'b251fece53879a103c76992ad587e34d35b2ec1dffab7868afcee23752de8c09' -or $signed.version -cne '0.8.288' -or $signed.sha256 -cne $hash -or $mark.version -cne '0.8.288' -or $mark.sha256 -cne $hash){throw 'Settled selected signed archive identity wrong'}
 Write-Host 'PROOF HOT DURABLE: exactSignedBytes=true trial=false watermark=.288 originalProcessAlive=true restartRequested=false'
 # Navigate through the actual product's Plugin Manager again after hot
 # activation. The same HWND/process must report .286 as the installed version.
 Click $child (Find $child @('软件管理','软件管理 ▾') 'ControlType.Button')
 Click $child (Find $child @('插件管理') 'ControlType.Button')
 $search=Find $child @('搜索插件名称、ID、能力…','搜索插件名称、ID、能力...') 'ControlType.Edit'
 [object]$value=$null
 if(!$search.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value)){throw 'Search unavailable after hot activation'}
 ([System.Windows.Automation.ValuePattern]$value).SetValue('com.dkts.keithley-4200')
 $end=[DateTime]::UtcNow.AddSeconds(10)
 do{
   # The actual shared Manager template renders one composite line:
   # '<exact plugin id> · v<version>'; it has no separate version-only node.
   $card=@(Rows $child|Where-Object {$_.Current.Name -match '^com\.dkts\.keithley-4200\s*·\s*v0\.8\.288$'})
   if($card.Count){break};Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 $observed=@(Rows $child|Where-Object {$_.Current.Name -match 'com\.dkts\.keithley-4200|v0\.8\.28[56]'}|ForEach-Object{$_.Current.Name}|Select-Object -Unique)
 Write-Host ('PROOF OBSERVED EXACT PLUGIN CARD: '+($observed|ConvertTo-Json -AsArray -Compress))
 if(!$card.Count -or $child.HasExited -or (Trace $trace) -match '(?m)^official-hot-restart-requested\t'){throw 'Exact composite new plugin UI or same process not observed'}
 Write-Host 'PROOF HOT IDLE GREEN: officialHost=0.3.185 exactCore=3.72.126 baseline=0.8.286 signedTarget=0.8.288 manualNativeApproval=true originalProcessAlive=true selectedSignedBytesExact=true selectedTrial=false watermarkExact=true installedCardVersion=0.8.288 restartRequested=false'
 # Manager can coalesce v1+v2 equal badges. Observe only the actual
 # accessible status, without claiming a separately invisible native row.
 $resourceSeen=[System.Collections.Generic.HashSet[string]]::new()
 $end=[DateTime]::UtcNow.AddSeconds(35);$notLocal=$false
 do{
   $resource=@(Rows $child|Where-Object {$_.Current.Name -in @('需在设备上安装','资源等待插件','资源等待空闲','资源安装失败','资源不可用','资源下载中','资源安装中','资源重试中','重试资源','重试安装此插件的资源')})
   foreach($row in $resource){$null=$resourceSeen.Add($row.Current.Name)}
   if(@($resource|Where-Object{$_.Current.Name -ceq '需在设备上安装' -and !$_.Current.IsOffscreen}).Count){$notLocal=$true;break}
   if($child.HasExited){throw 'Unexpected exit in resource check'}
   Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 $retry=@(Rows $child|Where-Object {$_.Current.Name -in @('重试资源','重试安装此插件的资源')})
 $bad=@(Rows $child|Where-Object {$_.Current.Name -in @('资源安装失败','资源不可用','资源下载中','资源安装中','资源重试中') -and !$_.Current.IsOffscreen})
 $v2path=@($proofProfiles|Select-Object -Unique|ForEach-Object{Join-Path $_ 'plugin-resources/keithley-4200-kult-v2'}|Where-Object {Test-Path -LiteralPath $_})
 Write-Host ('SIGNED .185 HOT RESOURCE CARD ACTUAL STATES: '+(@($resourceSeen)|ConvertTo-Json -AsArray -Compress))
 if(!$notLocal -or $retry.Count -or $bad.Count -or $v2path.Count -or (Test-Path -LiteralPath 'C:/S4200')){throw 'No-KULT resource status or noninstallation boundary failed'}
 $afterListeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object{$_.OwningProcess -eq $ownPid})
 if($afterListeners.Count){throw 'Unexpected owned listener after hot update'}
 Write-Host 'SIGNED .185 RESOURCE CARD PASS: actual visible not-local badge; no visible retry/failure/install; no v2 local resource staging or vendor files; no owned listener; no individual coalesced resource-row claim.'
 # Keep this one disposable process alive another 2s to catch an unexpected delayed exit.
 Start-Sleep -Milliseconds 2000
 if($child.HasExited){throw 'Unexpected deferred restart after apply'}
}finally{
 if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
 foreach($p in Get-Process dkds-tauri-desktop -ErrorAction SilentlyContinue){try{if($p.Path -ieq $exe){$p.Kill($true);$null=$p.WaitForExit(10000)}}catch{}}
 foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}
}
