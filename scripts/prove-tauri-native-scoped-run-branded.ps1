#requires -Version 7
param([Parameter(Mandatory)] [string]$ProviderExe,[Parameter(Mandatory)] [string]$ReceiverExe,[Parameter(Mandatory)] [string]$SignedFixtureRoot)
$ErrorActionPreference='Stop'
if(!$IsWindows -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Test-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/dkts-paired-smu-time-system-291' -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP){throw 'Disposable hosted two-app synthetic run-control proof only'}
$ProviderExe=(Resolve-Path -LiteralPath $ProviderExe).Path
$ReceiverExe=(Resolve-Path -LiteralPath $ReceiverExe).Path
$SignedFixtureRoot=(Resolve-Path -LiteralPath $SignedFixtureRoot).Path
$runner=([IO.Path]::GetFullPath($env:RUNNER_TEMP)).TrimEnd('\')
if([IO.Path]::GetDirectoryName($SignedFixtureRoot) -cne $runner){throw 'Fixture signing bundle outside actual RUNNER_TEMP'}
if($ProviderExe -ceq $ReceiverExe -or !(Test-Path -LiteralPath (Join-Path $SignedFixtureRoot 'fixture-product.pub'))){throw 'Expected two separate builds and disposable test public key'}

if(@(Get-Process -Name 'dkds-tauri-desktop' -ErrorAction SilentlyContinue).Count){throw 'No near-miss process should already exist'}
Add-Type -AssemblyName WindowsBase,UIAutomationClient,UIAutomationTypes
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
 public static IntPtr Dialog(uint pid,string title){var h=GetForegroundWindow();if(h==IntPtr.Zero||Pid(h)!=pid||!IsWindowVisible(h)||Text(h,true)=="#32770"||Text(h)!=title)return IntPtr.Zero;var owner=GetWindow(h,4);if(owner==IntPtr.Zero||Pid(owner)!=pid||!IsWindowVisible(owner)||IsWindowEnabled(owner)||(Text(owner)!="DK Data Studio (Tauri preview)"&&Text(owner)!="DK Test Studio (Tauri preview)"))return IntPtr.Zero;return h;}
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
function Wait-Prompt($p,[string]$title,[bool]$isPair){
 $deadline=[DateTime]::UtcNow.AddSeconds(60);$shape='roots=0'
 while([DateTime]::UtcNow -lt $deadline){
  if($p.HasExited){throw ('Fixture exited before exact framework consent; exit='+$p.ExitCode+'; '+$shape)}
  $h=[PairedProductDialogProof]::Dialog([uint32]$p.Id,$title)
  if($h -ne [IntPtr]::Zero){try{
   Start-Sleep -Milliseconds 1000
   $e=[System.Windows.Automation.AutomationElement]::FromHandle($h)
   if($e.Current.ProcessId -ne $p.Id -or $e.Current.NativeWindowHandle -ne $h.ToInt64()){throw 'Framework consent UIA owner changed.'}
   $nodes=@($e.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition))
   if($nodes.Count -gt 160){throw 'Unexpected confirmation hierarchy.'}
   $cache=@{};$names=@();$yes=@();$no=@()
   foreach($el in $nodes){$r=$el.Current;$id=[int]$r.ProcessId
    if(!$cache.ContainsKey($id)){$cache[$id]=Is-FixtureProcess $id $p.Id}
    if(!$cache[$id] -or $r.IsOffscreen){continue}
    $label=([string]$r.Name).Trim();$names+=,$label
    if($r.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $r.IsEnabled){if($label -ceq $(if($title -ceq '授权选定流程 MCP'){'授权'}else{'确定'})){$yes+=,$el};if($label -ceq '取消'){$no+=,$el}}
   }
   $body=$names-join "`n";$shape='roots=1;nodes='+$nodes.Count+';accept='+$yes.Count+';cancel='+$no.Count
   if($yes.Count -ne 1 -or $no.Count -ne 1){continue}
   $yr=$yes[0].Current.BoundingRectangle;$nr=$no[0].Current.BoundingRectangle
   if($yr.IsEmpty -or $nr.IsEmpty -or $yr.IntersectsWith($nr)){throw 'Confirmation geometry invalid.'}
   if($isPair){$fp=[regex]::Match($body,'指纹[：:]\s*([0-9a-f]{64})(?![0-9a-f])');$device=[regex]::Match($body,'设备[：:]\s*(dkds-[0-9a-f]{64})(?![0-9a-f])');$currentScope=$body.Contains('状态查询范围不变') -and $body.Contains('工程共享需另行确认');$shape+=';fingerprint='+$fp.Success+';id='+$device.Success+';currentScope='+$currentScope;if($fp.Success -and $device.Success -and $currentScope){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=0;Yes=$yr;No=$nr}}}
   else{$fp=[regex]::Match($body,'(?:Fingerprint:|指纹[：:])\s*([0-9a-f]{64})(?![0-9a-f])');$device=[regex]::Match($body,'(?:Device:|设备[：:])\s*(dkds-[0-9a-f]{64})(?![0-9a-f])');$port=[regex]::Match($body,'127\.0\.0\.1:(\d{1,5})(?!\d)');$exactAccess=if($title -ceq '授权选定流程 MCP'){$body.Contains('仅允许指定电脑重复启动这个原样流程') -and $body.Contains('不允许改参数') -and $body.Contains('SMU 固定偏置时间测试 (ME1)') -and $body.Contains('DC 逐点扫描')}else{$body.Contains('DKTS exact selected saved routine; start/status/owned stop only.')};if($fp.Success -and $device.Success -and $port.Success -and $exactAccess){$n=[int]$port.Groups[1].Value;if($n -ge 1024 -and $n -le 65535 -and $n -ne 8766){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=$n;Yes=$yr;No=$nr}}}}
  }catch{# No arbitrary window or missing identity fallback.
  }}Start-Sleep -Milliseconds 75
 }throw ('Exact owned framework consent not observed for '+$title+'; '+$shape)
}
function Click-Prompt($p,[string]$title,$row,[bool]$approve){
 $rect=if($approve){$row.Yes}else{$row.No}
 [PairedProductDialogProof]::Click([uint32]$p.Id,$title,$row.Handle,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
 Write-Host ('DKDS_PAIRED_PROOF trusted-framework-click '+$(if($approve){'accept'}else{'cancel'}))
}
function Wait-Gone($p,[string]$title,[IntPtr]$h){
 $deadline=[DateTime]::UtcNow.AddSeconds(5)
 while([DateTime]::UtcNow -lt $deadline){if($p.HasExited -or ![PairedProductDialogProof]::StillVisible($h)){Start-Sleep -Milliseconds 400;return};Start-Sleep -Milliseconds 25}
 throw 'Native modal did not close.'
}
function Finish-ProductProcess($p,[string]$stdout,[string]$stderr,[string]$marker){if(!$p.WaitForExit(120000)){throw 'Paired product fixture timed out.'};$p.WaitForExit();$out=[IO.File]::ReadAllText($stdout);$err=[IO.File]::ReadAllText($stderr);if($p.ExitCode -ne 0 -or !$out.Contains($marker)){throw ('Paired product fixture did not emit exact marker; exit='+$p.ExitCode+'; expected='+$marker)};Write-Host $marker}

Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ScopedScopeUi{
 [StructLayout(LayoutKind.Sequential)] public struct Point{public int X,Y;public Point(int x,int y){X=x;Y=y;}}
 [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [StructLayout(LayoutKind.Sequential)] public struct Rect{public int L,T,R,B;}
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int cmd);
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int cx,int cy,uint flags);
 [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint f);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
 public static bool Own(IntPtr h,uint pid){uint p;return h!=IntPtr.Zero&&IsWindowVisible(h)&&GetWindowThreadProcessId(h,out p)!=0&&p==pid;}
}
'@
if([ScopedScopeUi]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero){throw 'No physical window coordinates'}
function Wait-File($p,[string]$path,[int]$seconds=90){
 $deadline=[DateTime]::UtcNow.AddSeconds($seconds)
 do{if(Test-Path -LiteralPath $path -PathType Leaf){return};if($p.HasExited){throw 'Fixture exited before expected marker'};Start-Sleep -Milliseconds 100}while([DateTime]::UtcNow -lt $deadline)
 throw ('Fixture marker missing: '+[IO.Path]::GetFileName($path))
}
$script:fixtureApps=@()
function Place-FixtureWindows {
 $width=[ScopedScopeUi]::GetSystemMetrics(0);$height=[ScopedScopeUi]::GetSystemMetrics(1)
 if($width -lt 1000 -or $height -lt 680){throw 'Hosted screen too small for actual owned-window interaction'}
 # Keep both WebView2 windows shown and use exposed left/right title strips.
 # Only these exact disposable HWNDs are moved. No global desktop/display
 # settings and no restore-from-minimize accessibility race.
 $i=0
 foreach($app in $script:fixtureApps){
   $app.Process.Refresh();$h=$app.Process.MainWindowHandle
   if(![ScopedScopeUi]::Own($h,[uint32]$app.Process.Id)){throw 'Expected exact disposable main window'}
   $r=[ScopedScopeUi+Rect]::new()
   if(![ScopedScopeUi]::GetWindowRect($h,[ref]$r)){throw 'Owned frame unavailable'}
   $w=[Math]::Max(900,[Math]::Min(($r.R-$r.L),($width-100)))
   $tall=[Math]::Min(($r.B-$r.T),($height-30))
   $x=if($i -eq 0){0}else{$width-$w}
   if(![ScopedScopeUi]::SetWindowPos($h,[IntPtr]::Zero,$x,12,$w,$tall,0x14)){throw 'Could not place exact owned frame'}
   $i++
 }
 Start-Sleep -Milliseconds 500
 $left=[ScopedScopeUi+Rect]::new();$right=[ScopedScopeUi+Rect]::new()
 $script:fixtureApps[0].Process.Refresh();$script:fixtureApps[1].Process.Refresh()
 if(![ScopedScopeUi]::GetWindowRect($script:fixtureApps[0].Process.MainWindowHandle,[ref]$left) -or ![ScopedScopeUi]::GetWindowRect($script:fixtureApps[1].Process.MainWindowHandle,[ref]$right) -or $right.L-$left.L -lt 48 -or [Math]::Min($width,$right.R)-$left.R -lt 48){throw 'Owned exposed title strips unavailable'}
 Write-Host 'DKDS_PAIRED_PROOF two owned live windows have distinct exposed title strips'
}
function Owned-Main($app){
 $app.Process.Refresh();$h=$app.Process.MainWindowHandle
 if(![ScopedScopeUi]::Own($h,[uint32]$app.Process.Id)){throw 'Expected owned main HWND'}
 if([ScopedScopeUi]::GetForegroundWindow() -ne $h){
  # Foreground activation may be refused by normal Windows policy. Click an
  # actually uncovered area of this still-visible physical frame; never
  # minimize the other WebView or use an unrelated input target.
  $r=[ScopedScopeUi+Rect]::new()
  if([ScopedScopeUi]::GetWindowRect($h,[ref]$r)){
    foreach($fraction in @(0.04,0.07,0.12,0.9,0.95,0.5,0.25,0.75)){
      foreach($dy in @(3,13,23)){
       $x=[int]($r.L+($r.R-$r.L)*$fraction);$y=$r.T+$dy
       if($x -lt 0 -or $x -ge [ScopedScopeUi]::GetSystemMetrics(0) -or $y -lt 0 -or $y -ge [ScopedScopeUi]::GetSystemMetrics(1)){continue}
       $pos=[ScopedScopeUi+Point]::new($x,$y);$hit=[ScopedScopeUi]::WindowFromPoint($pos)
       if($hit -ne [IntPtr]::Zero -and [ScopedScopeUi]::GetAncestor($hit,2) -eq $h -and [ScopedScopeUi]::SetCursorPos($x,$y)){
         $a=[System.Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($x,$y))
         if($a.Current.ControlType -notin @([System.Windows.Automation.ControlType]::Button,[System.Windows.Automation.ControlType]::Edit,[System.Windows.Automation.ControlType]::CheckBox,[System.Windows.Automation.ControlType]::MenuItem,[System.Windows.Automation.ControlType]::ComboBox)){
           [ScopedScopeUi]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[ScopedScopeUi]::mouse_event(4,0,0,0,[UIntPtr]::Zero);Start-Sleep -Milliseconds 350
           if([ScopedScopeUi]::GetForegroundWindow() -eq $h){break}
         }
       }
      }
      if([ScopedScopeUi]::GetForegroundWindow() -eq $h){break}
    }
  }
  if([ScopedScopeUi]::GetForegroundWindow() -ne $h){$null=[ScopedScopeUi]::SetForegroundWindow($h);Start-Sleep -Milliseconds 350}
 }
 if([ScopedScopeUi]::GetForegroundWindow() -ne $h){throw 'App not foreground'}
 Start-Sleep -Milliseconds 250
 return $h
}
function Button($app,[string]$name,[bool]$enabled=$true,[int]$seconds=30){
 $clock=[Diagnostics.Stopwatch]::StartNew()
 do{
   if($app.Process.HasExited){throw 'App exited before expected control'}
   $app.Process.Refresh();$h=$app.Process.MainWindowHandle
   if([ScopedScopeUi]::Own($h,[uint32]$app.Process.Id)){
      try{
       $u=[System.Windows.Automation.AutomationElement]::FromHandle($h)
       $matches=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object{
          $_.Current.Name -ceq $name -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and (!$enabled -or $_.Current.IsEnabled)})
       if($matches.Count -eq 1){return $matches[0]}
      }catch [System.Windows.Automation.ElementNotAvailableException]{}
   };Start-Sleep -Milliseconds 150
 }while($clock.Elapsed.TotalSeconds -lt $seconds)
 try{
   $app.Process.Refresh();$h=$app.Process.MainWindowHandle
   if([ScopedScopeUi]::Own($h,[uint32]$app.Process.Id)){
     $root=[System.Windows.Automation.AutomationElement]::FromHandle($h)
     $all=@($root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition))
     $rows=@($all|Where-Object{$_.Current.Name -in @('配对','开放选定流程 MCP','连接选定流程 MCP','复制 MCP 配置','停止开放 MCP','关闭') }|ForEach-Object{[pscustomobject]@{name=$_.Current.Name;enabled=$_.Current.IsEnabled;offscreen=$_.Current.IsOffscreen;type=$_.Current.ControlType.ProgrammaticName}})
     Write-Host ('DKDS_PAIRED_PROOF UIA inventory '+$app.Role+' count='+$all.Count+' fixedControls='+($rows|ConvertTo-Json -AsArray -Compress))
   }
 }catch{}
 throw ('Expected native control missing: '+$name)
}
function Hit-Control($app,[string]$name){
 $h=Owned-Main $app;$clock=[Diagnostics.Stopwatch]::StartNew()
 do{
   $el=Button $app $name $true
   if($el.Current.IsOffscreen){
     [object]$scroll=$null
     if($el.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){([System.Windows.Automation.ScrollItemPattern]$scroll).ScrollIntoView();Start-Sleep -Milliseconds 120}
   }
   if(!$el.Current.IsOffscreen){
     $r=$el.Current.BoundingRectangle
     if(!$r.IsEmpty){
       $x=[int][math]::Round($r.Left+$r.Width/2);$y=[int][math]::Round($r.Top+$r.Height/2)
       $pos=[ScopedScopeUi+Point]::new($x,$y);$hw=[ScopedScopeUi]::WindowFromPoint($pos)
       if($hw -ne [IntPtr]::Zero -and [ScopedScopeUi]::GetAncestor($hw,2) -eq $h -and [ScopedScopeUi]::GetForegroundWindow() -eq $h -and [ScopedScopeUi]::SetCursorPos($x,$y)){
         Start-Sleep -Milliseconds 100
         $same=$false;$hit=[System.Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($x,$y));$want=$el.GetRuntimeId() -join ','
         $walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
         for($n=0;$n -lt 8 -and $hit;$n++){
           if(($hit.GetRuntimeId() -join ',') -ceq $want){$same=$true;break}
           $hit=$walker.GetParent($hit)
         }
         if($same -and [ScopedScopeUi]::GetForegroundWindow() -eq $h){
           [ScopedScopeUi]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[ScopedScopeUi]::mouse_event(4,0,0,0,[UIntPtr]::Zero);return
         }
       }
     }
   }
   Start-Sleep -Milliseconds 150
 }while($clock.Elapsed.TotalSeconds -lt 30)
 throw ('Could not click exact owned control: '+$name)
}
$portListener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$portListener.Start();$port=([Net.IPEndPoint]$portListener.LocalEndpoint).Port;$portListener.Stop()
if($port -lt 1024 -or $port -in @(8766,8767,8768)){throw 'Bad fixture port'}
function Start-Role([string]$role){
 $base=Join-Path $env:RUNNER_TEMP ('dkds-peer-product-'+[guid]::NewGuid().ToString('N'))
 $qa=Join-Path $base 'native-zip-fixture';$profile=Join-Path $base 'browser'
 New-Item -ItemType Directory $qa,$profile|Out-Null
 $out=Join-Path $base 'stdout.txt';$err=Join-Path $base 'stderr.txt'
 $old=@{};$changes=@{WEBVIEW2_USER_DATA_FOLDER=$profile;DKDS_TOP_QA_DIR=$qa;DKDS_TOP_QA_PHASE=('mcp-peer-product-branded-'+$role);DKDS_PAIRED_SCOPE_PROOF_PORT="$port";APPDATA=(Join-Path $base 'roaming');LOCALAPPDATA=(Join-Path $base 'local')}
 foreach($k in $changes.Keys){$old[$k]=[Environment]::GetEnvironmentVariable($k,'Process');[Environment]::SetEnvironmentVariable($k,$changes[$k],'Process')}
 $exe=if($role -ceq 'provider'){$ProviderExe}else{$ReceiverExe}
 if($role -ceq 'provider'){
   Copy-Item -LiteralPath (Join-Path $SignedFixtureRoot 'fixture-product.pub') -Destination (Join-Path $qa 'fixture-product.pub')
   Copy-Item -Recurse -LiteralPath (Join-Path $SignedFixtureRoot 'product-signed-plugin-profile') -Destination (Join-Path $qa 'product-signed-plugin-profile')
   # The runner's shared build-temp ACL is not the normal app-private
   # LocalAppData. Compare the precise actual newly created base DACL
   # against the production read-only-trust rule before isolating it.
   $privateRoot=Join-Path $qa 'product-native-private-profile'
   if(Test-Path -LiteralPath $privateRoot){throw 'Expected fresh private fixture base'}
   New-Item -ItemType Directory -Path $privateRoot|Out-Null
   $user=[Security.Principal.WindowsIdentity]::GetCurrent().User
   $system=[Security.Principal.SecurityIdentifier]::new('S-1-5-18')
   $admins=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
   $trusted=@($user.Value,$system.Value,$admins.Value)
   $inherited=Get-Acl -LiteralPath $privateRoot
   $unrelatedWrites=0
   foreach($entry in $inherited.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
     if($entry.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or ($entry.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly)){continue}
     # The exact production base allow mask is READ+EXECUTE+SYNCHRONIZE.
     $mask=[uint64]([int64][int]$entry.FileSystemRights -band 0xffffffffL)
     if($entry.IdentityReference.Value -notin $trusted -and ($mask -band 0x5fedff56L)){$unrelatedWrites++}
   }
   $priorOwner=$inherited.GetOwner([Security.Principal.SecurityIdentifier])
   Write-Host ('BRANDED_PRODUCT_TRACE original-inherited-profile ownerCurrent='+($priorOwner.Value -ceq $user.Value)+' ownerAdmin='+($priorOwner.Value -ceq $admins.Value)+' unrelatedMutationAceCount='+$unrelatedWrites)
   # This is a fresh test folder only, not a production ACL modification.
   # The real native product check still runs on the exact directory.
   $acl=[Security.AccessControl.DirectorySecurity]::new()
   $acl.SetOwner($user);$acl.SetAccessRuleProtection($true,$false)
   foreach($sid in @($user,$system)){
     $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::FullControl,
       ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit),
       [Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow)
     $acl.AddAccessRule($rule)
   }
   Set-Acl -LiteralPath $privateRoot -AclObject $acl
   $verified=Get-Acl -LiteralPath $privateRoot
   $trustees=@($verified.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])|ForEach-Object {$_.IdentityReference.Value}|Sort-Object -Unique)
   if(!$verified.AreAccessRulesProtected -or $verified.GetOwner([Security.Principal.SecurityIdentifier]).Value -cne $user.Value -or $trustees.Count -ne 2 -or $user.Value -notin $trustees -or $system.Value -notin $trustees){throw 'Fresh fixture native profile ACL mismatch'}
   Write-Host 'BRANDED_PRODUCT_TRACE actual fixture profile current-user/SYSTEM only and protected'
 }
 try{$proc=Start-Process -FilePath $exe -ArgumentList @('--paired-peer-product-proof','--paired-run-product-branded-proof') -PassThru -RedirectStandardOutput $out -RedirectStandardError $err}
 finally{foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}}
 return [pscustomobject]@{Role=$role;Process=$proc;Root=$qa;Out=$out;Err=$err}
}
function Approve-Card($app,$other){
 $null=Owned-Main $app
 $pending=Join-Path $app.Root "scoped-other-card.tmp";$destination=Join-Path $app.Root "scoped-other-card.json"
 Set-Content -LiteralPath $pending -NoNewline -Encoding UTF8 -Value $other.card
 Move-Item -LiteralPath $pending -Destination $destination
 Wait-File $app.Process (Join-Path $app.Root 'scoped-pair-ready') 30
 Hit-Control $app '配对'
 $cancelRow=Wait-Prompt $app.Process '确认设备配对' $true
 if($cancelRow.Fingerprint -cne $other.fingerprint -or $cancelRow.Device -cne $other.peer){throw 'Pair Cancel prompt did not identify the counterpart'}
 Click-Prompt $app.Process '确认设备配对' $cancelRow $false
 Wait-Gone $app.Process '确认设备配对' $cancelRow.Handle
 # The cancelled pair must not grant any independent scope.
 $scopeButton=if($app.Role -ceq 'provider'){'开放 MCP 状态'}else{'连接对方 MCP'}
 if((Button $app $scopeButton $false).Current.IsEnabled){throw 'Pair Cancel unexpectedly selected a trusted peer'}
 Hit-Control $app '配对'
 $row=Wait-Prompt $app.Process '确认设备配对' $true
 if($row.Fingerprint -cne $other.fingerprint -or $row.Device -cne $other.peer){throw 'Pair prompt did not identify the counterpart'}
 Click-Prompt $app.Process '确认设备配对' $row $true
 Wait-Gone $app.Process '确认设备配对' $row.Handle
 Set-Content -LiteralPath (Join-Path $app.Root 'scoped-pair-finished') -NoNewline -Encoding ascii -Value 'done'
 Wait-File $app.Process (Join-Path $app.Root 'scoped-ui-ready')
 Write-Host ('PRESENT PAIRED SCOPE UI: '+$app.Role)
}
function Decide-Scope($app,$other,[string]$button,[string]$title,[bool]$approve){
 Write-Host ('DKDS_PAIRED_PROOF exact purpose dialog '+$app.Role+' '+$(if($approve){'accept'}else{'cancel'}))
 Hit-Control $app $button
 $row=Wait-Prompt $app.Process $title $false
 if($row.Fingerprint -cne $other.fingerprint -or $row.Device -cne $other.peer -or $row.Port -ne $port){throw 'Scope prompt route or fingerprint mismatch'}
 Click-Prompt $app.Process $title $row $approve;Wait-Gone $app.Process $title $row.Handle
}
function Port-Closed([int]$n){
 $deadline=[DateTime]::UtcNow.AddSeconds(12)
 do{
  $client=[Net.Sockets.TcpClient]::new();$closed=$false
  try{$client.Connect([Net.IPAddress]::Loopback,$n)}catch [Net.Sockets.SocketException]{$closed=$_.Exception.SocketErrorCode -eq [Net.Sockets.SocketError]::ConnectionRefused}finally{$client.Dispose()}
  if($closed){return};Start-Sleep -Milliseconds 250
 }while([DateTime]::UtcNow -lt $deadline)
 throw 'Synthetic endpoint did not close by explicit refusal'
}
$provider=$null;$receiver=$null;$config=$null
try {
  $provider=Start-Role 'provider';Wait-File $provider.Process (Join-Path $provider.Root 'brand-standing-ready') 90
  Hit-Control $provider '允许 AI 长期测量'
  $null=Button $provider '结束 AI 长期授权' $true
  Set-Content -LiteralPath (Join-Path $provider.Root 'brand-standing-finished') -NoNewline -Encoding ascii -Value 'done'
  Wait-File $provider.Process (Join-Path $provider.Root 'scoped-own-card.json')
  $receiver=Start-Role 'receiver';Wait-File $receiver.Process (Join-Path $receiver.Root 'scoped-own-card.json')
  $script:fixtureApps=@($provider,$receiver)
  Place-FixtureWindows
  $a=Get-Content -Raw (Join-Path $provider.Root 'scoped-own-card.json')|ConvertFrom-Json
  $b=Get-Content -Raw (Join-Path $receiver.Root 'scoped-own-card.json')|ConvertFrom-Json
  if($a.peer -ceq $b.peer -or $a.fingerprint -ceq $b.fingerprint){throw 'Synthetic peers are not independent'}
  Port-Closed $port
  Write-Host 'DKDS_PAIRED_PROOF begin provider identity confirmation'
  Approve-Card $provider $b
  Write-Host 'DKDS_PAIRED_PROOF begin receiver identity confirmation'
  Approve-Card $receiver $a
  # Each actual settings button opens the exact independent native purpose
  # confirmation. Cancel and re-approve, never copy an approval bit.
  Decide-Scope $provider $b '开放选定流程 MCP' '授权选定流程 MCP' $false
  Port-Closed $port
  # Prior cancelled native mailbox must actually retire (not an arbitrary
  # sleep or a bypass). Bound the observed idle transition for this test.
  Set-Content -LiteralPath (Join-Path $provider.Root 'brand-cancel-idle-request') -NoNewline -Encoding ascii -Value 'true'
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-cancel-idle-done') 12
  Decide-Scope $provider $b '开放选定流程 MCP' '授权选定流程 MCP' $true
  $null=Button $provider '停止开放 MCP' $true
  Decide-Scope $receiver $a '连接选定流程 MCP' '连接选定流程 MCP' $false
  $copy=Button $receiver '复制 MCP 配置' $false
  if($copy.Current.IsEnabled){throw 'Denied receiver unexpectedly exposes token'}
  Decide-Scope $receiver $a '连接选定流程 MCP' '连接选定流程 MCP' $true
  $null=Button $receiver '复制 MCP 配置' $true
  Set-Clipboard -Value 'empty synthetic clipboard'
  Hit-Control $receiver '复制 MCP 配置'
  $deadline=[DateTime]::UtcNow.AddSeconds(8)
  do{
   try{$config=(Get-Clipboard -Raw|ConvertFrom-Json).mcpServers.'dkts-paired-selected-routine'}catch{}
   if($config){break};Start-Sleep -Milliseconds 150
  }while([DateTime]::UtcNow -lt $deadline)
  if(!$config -or $config.url -notmatch '^http://127\.0\.0\.1:([1-9][0-9]{0,4})/mcp$' -or $config.headers.'x-dkds-token' -notmatch '^[0-9a-f]{64}$'){throw 'No exact local config copied'}
  $localPort=([Uri]$config.url).Port
  if($localPort -eq $port){throw 'Local client URI collided with paired TLS'}
  $headers=@{'x-dkds-token'=$config.headers.'x-dkds-token';'mcp-protocol-version'='2025-06-18';Accept='application/json, text/event-stream'}
  function Rpc($id,[string]$method,$params){
   $body=@{jsonrpc='2.0';id=$id;method=$method;params=$params}|ConvertTo-Json -Compress -Depth 6
   $operation=if($method -ceq 'tools/call'){$params.name}else{$method}
   # Only the fixed fixture operation and numeric ID, never request params,
   # headers, tokens, raw tables, path, or user/instrument identity.
   Write-Host ("BRANDED_RPC_BEGIN id="+$id+" operation="+$operation)
   try{
    $reply=Invoke-RestMethod -NoProxy -TimeoutSec 30 -Method Post -Uri $config.url -Headers $headers -ContentType 'application/json' -Body $body
    $row=$reply.result.structuredContent
    if($reply.error){Write-Host ("BRANDED_RPC_END id="+$id+" refused="+$reply.error.code)}
    elseif($row -and $row.state){Write-Host ("BRANDED_RPC_END id="+$id+" state="+$row.state+" shutdown="+$row.shutdown+" archive="+$row.archive+" rows="+$row.rows)}
    elseif($row -and $null -ne $row.canStart){Write-Host ("BRANDED_RPC_END id="+$id+" ready="+$row.canStart+" blocker="+$row.blocker)}
    else{Write-Host ("BRANDED_RPC_END id="+$id+" ok")}
    return $reply
   }catch{
    $status=if($_.Exception.Response){[int]$_.Exception.Response.StatusCode}else{0}
    Write-Host ("BRANDED_RPC_ERROR id="+$id+" operation="+$operation+" http="+$status)
    throw
   }
  }
  $init=Rpc 1 'initialize' @{protocolVersion='2025-06-18';capabilities=@{};clientInfo=@{name='Synthetic routine fixture';version='1'}}
  if(!$init.result.capabilities.tools -or $init.result.capabilities.resources){throw 'MCP negotiation escaped its approved tool purpose'}
  $list=Rpc 2 'tools/list' @{}
  $expectedTools=@('dkts_run_status','dkts_selected_routine','dkts_start_selected_routine','dkts_stop_owned_run')
  if((@($list.result.tools|ForEach-Object{$_.name}|Sort-Object) -join ',') -cne ($expectedTools -join ',')){throw 'Expected only the four exact synthetic routine tools'}
  function Tool([int]$id,[string]$name,$arguments){Rpc $id 'tools/call' @{name=$name;arguments=$arguments}}
  function Scoped-Value($reply,[string[]]$schema){
    if(!$reply.result -or $reply.error -or $reply.result.isError -ne $false -or @($reply.result.content).Count -ne 1 -or $reply.result.content[0].type -cne 'text'){throw 'Expected exact typed scoped tool result'}
    $raw=$reply.result.structuredContent
    if(!$raw -or (@($raw.PSObject.Properties.Name|Sort-Object) -join ',') -cne (@($schema|Sort-Object) -join ',')){throw 'Unexpected scoped result fields'}
    $text=$reply.result.content[0].text|ConvertFrom-Json
    if(($text|ConvertTo-Json -Compress -Depth 10) -cne ($raw|ConvertTo-Json -Compress -Depth 10)){throw 'Typed and text projections differ'}
    return $raw
  }
  $selectionFields=@('selectionToken','steps','loopCount','canStart','blocker','stopCapability')
  $receiptFields=@('state','outcome','runToken','rows','points','shutdown','archive','stopPending','stopRequested')
  function Receipt($reply){Scoped-Value $reply $receiptFields}
  function NonzeroToken([string]$token){return $token -cmatch '^[0-9a-f]{32}$' -and $token -cne '00000000000000000000000000000000'}
  function Denied-Tool([int]$id,[string]$name,$arguments){
    try{$reply=Tool $id $name $arguments}
    catch{
      # HTTP500 bounded dispatch denial is expected for a syntactically
      # valid but unowned/busy request. Never accept a connectivity timeout.
      $response=$_.Exception.Response
      if($response -and [int]$response.StatusCode -eq 500){return}
      throw
    }
    if($reply.result -or !$reply.error -or [int]$reply.error.code -ge 0){throw 'Expected scoped refusal without a success result'}
  }
  function Wait-Terminal([string]$runToken,[string]$outcome,[int]$id){
    $deadline=[DateTime]::UtcNow.AddSeconds(50)
    $previous=0;$partialSamples=0
    do{
      $last=Receipt (Tool $id 'dkts_run_status' @{runToken=$runToken})
      if($last.runToken -cne $runToken){throw 'Cross-run status response'}
      if($outcome -ceq 'completed' -and $last.state -ceq 'running' -and $null -ne $last.rows){
        if($last.rows -lt $previous -or $last.rows -gt $last.points){throw 'Regressing actual native live row count'}
        $previous=$last.rows;if($last.rows -gt 0 -and $last.rows -lt $last.points){$partialSamples++}
      }
      if($last.state -ceq 'terminal' -and $last.archive -ceq 'archived'){
        $allowedShutdown=if($outcome -ceq 'completed'){@('commands-sent')}else{@('commands-sent','not-started')}
        if($last.outcome -cne $outcome -or $last.shutdown -cnotin $allowedShutdown -or $null -eq $last.points -or $last.points -le 0 -or $null -eq $last.rows -or $last.rows -lt 0 -or $last.rows -gt $last.points){throw 'Wrong actual renderer terminal receipt'}
        if($outcome -ceq 'completed'){
          if($last.rows -ne $last.points -or $partialSamples -lt 1){throw 'Natural mixed synthetic completion or actual live progress incomplete'}
          Write-Host ('BRANDED_LIVE_ROWS_PROOF '+(@{partialSamples=$partialSamples;lastObservedRows=$previous;terminalRows=$last.rows;plannedPoints=$last.points}|ConvertTo-Json -Compress))
        }
        return $last
      }
      Start-Sleep -Milliseconds 100
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Synthetic run failed to reach its own archived terminal'
  }
  function Wait-Ready([string]$selectionToken,[int]$id){
    $deadline=[DateTime]::UtcNow.AddSeconds(6)
    do{
      $ready=Scoped-Value (Tool $id 'dkts_selected_routine' @{}) $selectionFields
      if($ready.selectionToken -cne $selectionToken){throw 'Scope selection unexpectedly changed'}
      if($ready.canStart -eq $true -and $ready.blocker -ceq 'none'){return}
      Start-Sleep -Milliseconds 100
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Archived synthetic run did not retire activity'
  }
  $selected=Scoped-Value (Tool 3 'dkts_selected_routine' @{}) $selectionFields
  if(!(NonzeroToken $selected.selectionToken) -or !$selected.canStart -or $selected.blocker -cne 'none' -or $selected.stopCapability -cne 'owned-run-only' -or $selected.loopCount -ne 2 -or (@($selected.steps) -join ',') -cne 'smu-time-system,dc-point-by-point'){throw 'Wrong exact authorized synthetic selection'}
  $selection=$selected.selectionToken
  # Reject generic tools, wrong selection token, extra parameters and a wrong resource before launch.
  Denied-Tool 4 'dkts_connection_status' @{}
  Denied-Tool 5 'dkts_start_selected_routine' @{requestId='f0000000000000000000000000000001';selectionToken='f0000000000000000000000000000002'}
  Denied-Tool 6 'dkts_start_selected_routine' @{requestId='f0000000000000000000000000000003';selectionToken=$selection;extra='synthetic'}
  Denied-Tool 61 'dkts_start_selected_routine' @{requestId='f0000000000000000000000000000005';selectionToken=$selection;timeProgram=@{}}
  $bad=Rpc 7 'resources/read' @{uri='dkts://paired/current-test'}
  if($bad.result -or !$bad.error){throw 'Previous context resource unexpectedly accepted'}

  $startId='10000000000000000000000000000001';$startArgs=@{requestId=$startId;selectionToken=$selection}
  $first=Receipt (Tool 8 'dkts_start_selected_routine' $startArgs)
  if($first.state -cne 'running' -or !(NonzeroToken $first.runToken)){throw 'Synthetic first run did not start'}
  $run1=$first.runToken
  # Two hosted synthetic-only rendering bursts while this actual saved
  # routine acquires. Request the duplicate and status during the real busy
  # main thread. Neither request may release stale scope or repeat launch.
  Set-Content -LiteralPath (Join-Path $provider.Root 'brand-busy-1-request') -NoNewline -Encoding ascii -Value 'true'
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-busy-1-started') 5
  $duplicate=Receipt (Tool 9 'dkts_start_selected_routine' $startArgs)
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-busy-1-finished') 5
  if($duplicate.runToken -cne $run1){throw 'Duplicate start launched another run after real rendering stall'}
  $busy=Scoped-Value (Tool 10 'dkts_selected_routine' @{}) $selectionFields
  if($busy.canStart -ne $false -or $busy.blocker -cne 'busy'){throw 'Expected live busy witness before second request'}
  Denied-Tool 11 'dkts_start_selected_routine' @{requestId='10000000000000000000000000000002';selectionToken=$selection}
  Set-Content -LiteralPath (Join-Path $provider.Root 'brand-busy-2-request') -NoNewline -Encoding ascii -Value 'true'
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-busy-2-started') 5
  $byRequest=Receipt (Tool 12 'dkts_run_status' @{startRequestId=$startId})
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-busy-2-finished') 5
  if($byRequest.runToken -cne $run1){throw 'Busy refusal/rendering stall disturbed the original owner'}
  $completed=Wait-Terminal $run1 'completed' 13
  $replay=Receipt (Tool 14 'dkts_start_selected_routine' $startArgs)
  if($replay.runToken -cne $run1 -or $replay.state -cne 'terminal' -or $replay.archive -cne 'archived'){throw 'Archived request replay was not inert'}
  Wait-Ready $selection 15
  # The actual local provider has verified all full DO raw literals, source
  # metadata and both original tables before a second launch.
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-time-first-archive-ready') 25

  $second=Receipt (Tool 16 'dkts_start_selected_routine' @{requestId='20000000000000000000000000000001';selectionToken=$selection})
  if($second.state -cne 'running' -or !(NonzeroToken $second.runToken) -or $second.runToken -ceq $run1){throw 'Wrong new synthetic run'}
  $run2=$second.runToken
  Set-Content -LiteralPath (Join-Path $provider.Root 'brand-time-partial-request') -NoNewline -Encoding ascii -Value 'true'
  # The finite actual synthetic transport has produced the complete first RD
  # row, with all four exact source columns, while ME1 remains genuinely in
  # flight. Only now stop the exact run; no fake completion or guessed sleep.
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-time-partial-ready') 16
  $wrong='f0000000000000000000000000000004'
  Denied-Tool 17 'dkts_stop_owned_run' @{requestId='20000000000000000000000000000002';runToken=$wrong}
  $still=Receipt (Tool 18 'dkts_run_status' @{runToken=$run2})
  if($still.runToken -cne $run2 -or $still.state -cne 'running'){throw 'Wrong stop affected another run'}
  $stopId='20000000000000000000000000000003'
  $stopping=Receipt (Tool 19 'dkts_stop_owned_run' @{requestId=$stopId;runToken=$run2})
  if($stopping.runToken -cne $run2 -or $stopping.state -cnotin @('stopping','terminal') -or !$stopping.stopRequested){throw 'Exact synthetic-owner stop not acknowledged'}
  $stopped=Wait-Terminal $run2 'stopped' 20
  if($stopped.rows -ne 1 -or $stopped.rows -ge $stopped.points -or $stopped.shutdown -cne 'commands-sent'){throw 'Explicit ME1 stop did not preserve exact one-row RD prefix'}
  $stopReplay=Receipt (Tool 201 'dkts_stop_owned_run' @{requestId=$stopId;runToken=$run2})
  if($stopReplay.runToken -cne $run2 -or $stopReplay.state -cne 'terminal' -or $stopReplay.archive -cne 'archived' -or $stopReplay.rows -ne 1){throw 'Exact stop request replay disturbed the actual original archive'}
  Wait-Ready $selection 21

  $third=Receipt (Tool 22 'dkts_start_selected_routine' @{requestId='30000000000000000000000000000001';selectionToken=$selection})
  if($third.state -cne 'running' -or !(NonzeroToken $third.runToken) -or $third.runToken -cin @($run1,$run2)){throw 'Third synthetic run not active before owner switch'}
  $call=@{name='dkts_run_status';arguments=@{runToken=$third.runToken}}
  # Synthetic run-control authorization must belong to the original native tab/mount.
  # Signal a synthetic real new project action in the renderer fixture; await
  # a native scratch witness emitted only after its actual owner has changed.
  Set-Content -LiteralPath (Join-Path $provider.Root 'scoped-project-switch') -NoNewline -Encoding ascii -Value 'true'
  Wait-File $provider.Process (Join-Path $provider.Root 'scoped-project-switched') 25
  $after=$null
  try{$after=Rpc 23 'tools/call' $call}catch{# Either revoked endpoint or bounded denial is expected.
  }
  if($after -and $after.result){throw 'Revoked synthetic run grant released data after project switch'}
  Port-Closed $port;Port-Closed $localPort
  $copy=Button $receiver '复制 MCP 配置' $false
  $deadline=[DateTime]::UtcNow.AddSeconds(6)
  while($copy.Current.IsEnabled){if([DateTime]::UtcNow -gt $deadline){throw 'Receiver UI did not reflect remote stop'};Start-Sleep -Milliseconds 250;$copy=Button $receiver '复制 MCP 配置' $false}
  # Finish both synthetic renderer harnesses; actual UI roles were closed.
  Set-Content -LiteralPath (Join-Path $provider.Root 'scoped-finish') -NoNewline -Encoding ascii -Value 'done'
  Set-Content -LiteralPath (Join-Path $receiver.Root 'scoped-finish') -NoNewline -Encoding ascii -Value 'done'
  Wait-File $provider.Process (Join-Path $provider.Root 'brand-original-reopened') 100
  foreach($app in @($provider,$receiver)){Finish-ProductProcess $app.Process $app.Out $app.Err ("PASS native paired branded "+$app.Role+": explicit independent purposes")}
  $freshOverOldBudget=@(Get-Content -LiteralPath $provider.Out|Where-Object{$_ -match '^BRANDED_ROUTE_TRACE owner-observation kind=fresh-exact elapsedMs=([0-9]+)$' -and [int]$Matches[1] -gt 350})
  if(!$freshOverOldBudget.Count){throw 'No actual fresh COM owner observation exceeded the old 350ms limit'}
  Write-Host ('BRANDED_BUSY_OWNER_PROOF '+(@{windows=2;oldBudgetMs=350;freshSlowOwnerReads=$freshOverOldBudget.Count}|ConvertTo-Json -Compress))
  $localLines=@(Get-Content -LiteralPath $provider.Out|Where-Object{$_ -match '^BRANDED_PRODUCT_SUMMARY \{.*\}$'})
  if($localLines.Count -ne 1){throw 'Missing actual brand product archive summary'}
  $local=($localLines[0] -replace '^BRANDED_PRODUCT_SUMMARY ','')|ConvertFrom-Json
  if($local.archived -ne 3 -or $local.completed -ne 1 -or $local.stopped -ne 2 -or $local.legacyUnchanged -ne $true -or $local.rows -ne 8 -or $local.pointReads -ne 4 -or $local.systemStarts -lt 3 -or $local.zero -le 0 -or $local.timeTables -ne 2 -or $local.timeRdRows -lt 3 -or $local.timeStops -lt 1 -or !$local.actualPartialPreserved -or !$local.firstArchiveUnchanged){throw 'Branded native SMU time original archive invariant failed'}
  Write-Host ('BRANDED_PRODUCT_SUMMARY '+($local|ConvertTo-Json -Compress))
  Write-Host 'PAIRED BRANDED SMU TIME PASS: actual signed historical time + DC selection, independent consent, exact normal DO and interrupted one-row RD prefix, owner switch and request replay, original acquisition archives unchanged, both ports closed.'
}catch{
 foreach($app in @($provider,$receiver)){if($app){foreach($log in @($app.Out,$app.Err)){if(Test-Path -LiteralPath $log){foreach($line in (@(Get-Content -LiteralPath $log|Where-Object{$_ -match '^RUN_RENDERER_BRIDGE_TRACE '}|Select-Object -First 12)+@(Get-Content -LiteralPath $log|Where-Object{$_ -match '^RUN_RENDERER_BRIDGE_TRACE '}|Select-Object -Last 40)+@(Get-Content -LiteralPath $log|Where-Object{$_ -match '^BRANDED_(PRODUCT|ROUTE)_TRACE '}|Select-Object -Last 120)+@(Get-Content -LiteralPath $log -Tail 30|Where-Object{$_ -notmatch '^RUN_RENDERER_BRIDGE_TRACE |^BRANDED_(PRODUCT|ROUTE)_TRACE '}))){if($line -match '^(FAIL|PASS native paired run-renderer|DKDS_PAIRED_PROOF|RUN_RENDERER_(NATIVE|LOCAL)_SUMMARY|BRANDED_PRODUCT_SUMMARY|BRANDED_PRODUCT_TRACE|BRANDED_ROUTE_TRACE|RUN_RENDERER_BRIDGE_TRACE|PASS native paired branded)'){$safe=($line -replace '[0-9a-f]{32,}','<redacted>' -replace '[\x00-\x1F]','');Write-Host ($safe.Substring(0,[Math]::Min(240,$safe.Length)))}}}}}}
 throw
}finally{
 Set-Clipboard -Value 'empty synthetic clipboard'
 foreach($app in @($provider,$receiver)){
  if($app){if(!$app.Process.HasExited){$app.Process.Kill($true);$app.Process.WaitForExit()};$app.Process.Dispose()}
 }
}
