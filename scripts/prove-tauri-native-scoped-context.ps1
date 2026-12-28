#requires -Version 7
$ErrorActionPreference='Stop'
if($env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/paired-mcp-context-64' -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP){throw 'Disposable hosted two-app current-test context proof only'}
$exe=(Resolve-Path 'src-tauri/target/release/dkds-tauri-desktop.exe').Path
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
 public static IntPtr Dialog(uint pid,string title){var h=GetForegroundWindow();if(h==IntPtr.Zero||Pid(h)!=pid||!IsWindowVisible(h)||Text(h,true)=="#32770"||Text(h)!=title)return IntPtr.Zero;var owner=GetWindow(h,4);if(owner==IntPtr.Zero||Pid(owner)!=pid||!IsWindowVisible(owner)||IsWindowEnabled(owner)||Text(owner)!="DK Data Studio (Tauri preview)")return IntPtr.Zero;return h;}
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
    if($r.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $r.IsEnabled){if($label -ceq '确定'){$yes+=,$el};if($label -ceq '取消'){$no+=,$el}}
   }
   $body=$names-join "`n";$shape='roots=1;nodes='+$nodes.Count+';accept='+$yes.Count+';cancel='+$no.Count
   if($yes.Count -ne 1 -or $no.Count -ne 1){continue}
   $yr=$yes[0].Current.BoundingRectangle;$nr=$no[0].Current.BoundingRectangle
   if($yr.IsEmpty -or $nr.IsEmpty -or $yr.IntersectsWith($nr)){throw 'Confirmation geometry invalid.'}
   if($isPair){$fp=[regex]::Match($body,'指纹[：:]\s*([0-9a-f]{64})(?![0-9a-f])');$device=[regex]::Match($body,'设备[：:]\s*(dkds-[0-9a-f]{64})(?![0-9a-f])');$currentScope=$body.Contains('状态查询范围不变') -and $body.Contains('工程共享需另行确认');$shape+=';fingerprint='+$fp.Success+';id='+$device.Success+';currentScope='+$currentScope;if($fp.Success -and $device.Success -and $currentScope){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=0;Yes=$yr;No=$nr}}}
   else{$fp=[regex]::Match($body,'Fingerprint:\s*([0-9a-f]{64})(?![0-9a-f])');$device=[regex]::Match($body,'Device:\s*(dkds-[0-9a-f]{64})(?![0-9a-f])');$port=[regex]::Match($body,'127\.0\.0\.1:(\d{1,5})(?!\d)');if($fp.Success -and $device.Success -and $port.Success -and $body.Contains('DKTS current test context only') -and ($title -ceq '连接配对只读 MCP' -or $body.Contains('dkts://paired/current-test'))){$n=[int]$port.Groups[1].Value;if($n -ge 1024 -and $n -le 65535 -and $n -ne 8766){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=$n;Yes=$yr;No=$nr}}}}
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
function Finish-ProductProcess($p,[string]$stdout,[string]$stderr,[string]$marker){if(!$p.WaitForExit(45000)){throw 'Paired product fixture timed out.'};$p.WaitForExit();$out=[IO.File]::ReadAllText($stdout);$err=[IO.File]::ReadAllText($stderr);if($p.ExitCode -ne 0 -or !$out.Contains($marker)){throw 'Paired product fixture did not emit exact marker.'};Write-Host $marker}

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
 do{if($p.HasExited){throw 'Fixture exited before expected marker'};if(Test-Path -LiteralPath $path -PathType Leaf){return};Start-Sleep -Milliseconds 100}while([DateTime]::UtcNow -lt $deadline)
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
     $rows=@($all|Where-Object{$_.Current.Name -in @('配对','开放当前测试 MCP','连接当前测试 MCP','复制 MCP 配置','停止开放 MCP','关闭') }|ForEach-Object{[pscustomobject]@{name=$_.Current.Name;enabled=$_.Current.IsEnabled;offscreen=$_.Current.IsOffscreen;type=$_.Current.ControlType.ProgrammaticName}})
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
 $old=@{};$changes=@{WEBVIEW2_USER_DATA_FOLDER=$profile;DKDS_TOP_QA_DIR=$qa;DKDS_TOP_QA_PHASE=('mcp-peer-context-'+$role);DKDS_PAIRED_SCOPE_PROOF_PORT="$port";APPDATA=(Join-Path $base 'roaming');LOCALAPPDATA=(Join-Path $base 'local')}
 foreach($k in $changes.Keys){$old[$k]=[Environment]::GetEnvironmentVariable($k,'Process');[Environment]::SetEnvironmentVariable($k,$changes[$k],'Process')}
 try{$proc=Start-Process -FilePath $exe -ArgumentList @('--paired-peer-product-proof','--paired-current-test-proof') -PassThru -RedirectStandardOutput $out -RedirectStandardError $err}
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
  $provider=Start-Role 'provider';Wait-File $provider.Process (Join-Path $provider.Root 'scoped-own-card.json')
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
  Decide-Scope $provider $b '开放当前测试 MCP' '开放配对只读 MCP' $false
  Port-Closed $port
  Decide-Scope $provider $b '开放当前测试 MCP' '开放配对只读 MCP' $true
  $null=Button $provider '停止开放 MCP' $true
  Decide-Scope $receiver $a '连接当前测试 MCP' '连接配对只读 MCP' $false
  $copy=Button $receiver '复制 MCP 配置' $false
  if($copy.Current.IsEnabled){throw 'Denied receiver unexpectedly exposes token'}
  Decide-Scope $receiver $a '连接当前测试 MCP' '连接配对只读 MCP' $true
  $null=Button $receiver '复制 MCP 配置' $true
  Set-Clipboard -Value 'empty synthetic clipboard'
  Hit-Control $receiver '复制 MCP 配置'
  $deadline=[DateTime]::UtcNow.AddSeconds(8)
  do{
   try{$config=(Get-Clipboard -Raw|ConvertFrom-Json).mcpServers.'dkts-paired-current-test'}catch{}
   if($config){break};Start-Sleep -Milliseconds 150
  }while([DateTime]::UtcNow -lt $deadline)
  if(!$config -or $config.url -notmatch '^http://127\.0\.0\.1:([1-9][0-9]{0,4})/mcp$' -or $config.headers.'x-dkds-token' -notmatch '^[0-9a-f]{64}$'){throw 'No exact local config copied'}
  $localPort=([Uri]$config.url).Port
  if($localPort -eq $port){throw 'Local client URI collided with paired TLS'}
  $headers=@{'x-dkds-token'=$config.headers.'x-dkds-token';'mcp-protocol-version'='2025-06-18';Accept='application/json, text/event-stream'}
  function Rpc($id,[string]$method,$params){
   $body=@{jsonrpc='2.0';id=$id;method=$method;params=$params}|ConvertTo-Json -Compress -Depth 6
   Invoke-RestMethod -NoProxy -TimeoutSec 10 -Method Post -Uri $config.url -Headers $headers -ContentType 'application/json' -Body $body
  }
  $init=Rpc 1 'initialize' @{protocolVersion='2025-06-18';capabilities=@{};clientInfo=@{name='Context fixture';version='1'}}
  if(!$init.result.capabilities.resources -or $init.result.capabilities.tools){throw 'MCP resource negotiation escaped its purpose'}
  $list=Rpc 2 'resources/list' @{}
  if(@($list.result.resources).Count -ne 1 -or $list.result.resources[0].uri -cne 'dkts://paired/current-test'){throw 'Broader resource scope than approved'}
  $call=@{uri='dkts://paired/current-test'}
  function Context-Value($reply){
    if(@($reply.result.contents).Count -ne 1 -or $reply.result.contents[0].uri -cne 'dkts://paired/current-test' -or $reply.result.contents[0].mimeType -cne 'application/json'){throw 'Invalid scoped resource response'}
    $raw=$reply.result.contents[0].text|ConvertFrom-Json
    $expected=@('activeRun','connection','schema','selectedTestKind','shutdownUnknown','version')
    if((@($raw.PSObject.Properties.Name|Sort-Object) -join ',') -cne ($expected -join ',') -or $raw.schema -ne 1 -or $raw.version -cne '0.0.1' -or $raw.shutdownUnknown -ne $false){throw 'Out-of-schema current-test metadata'}
    return $raw
  }
  # Interoperate with the pinned official TypeScript SDK, not only raw requests.
  $env:DKDS_SCOPED_MCP_URL=$config.url;$env:DKDS_SCOPED_MCP_TOKEN=$config.headers.'x-dkds-token'
  try{node scripts/prove-paired-context-sdk.mjs;if($LASTEXITCODE -ne 0){throw 'Official MCP SDK current-test interoperability failed'}}finally{Remove-Item Env:DKDS_SCOPED_MCP_URL,Env:DKDS_SCOPED_MCP_TOKEN -ErrorAction SilentlyContinue}
  $first=Context-Value (Rpc 3 'resources/read' $call)
  if($first.connection -cne 'disconnected' -or $first.selectedTestKind -cne 'dc' -or $null -ne $first.activeRun){throw 'Wrong initial current-test projection'}
  $bad=Rpc 4 'tools/call' @{name='dkts_connection_status';arguments=@{}}
  if($bad.error.code -ne -32601){throw 'Previous status tool unexpectedly accepted'}
  $bad=Rpc 5 'tools/list' @{}
  if($bad.error.code -ne -32601){throw 'Generic tools/list unexpectedly accepted'}
  $bad=Rpc 6 'resources/read' @{uri='dkts://paired/forbidden'}
  if($bad.error.code -ne -32002){throw 'Unauthorized URI not blocked'}
  $bad=Rpc 7 'resources/read' @{uri='dkts://paired/current-test';extra='synthetic'}
  if($bad.error.code -ne -32602){throw 'Extra params not blocked'}
  Set-Content -LiteralPath (Join-Path $provider.Root 'scoped-connected') -NoNewline -Encoding ascii -Value 'true'
  $deadline=[DateTime]::UtcNow.AddSeconds(10)
  do{$last=Context-Value (Rpc 8 'resources/read' $call);if($last.connection -ceq 'connected'){break};Start-Sleep -Milliseconds 250}while([DateTime]::UtcNow -lt $deadline)
  if($last.connection -cne 'connected' -or $last.selectedTestKind -cne 'pmu-smu-corun' -or $last.activeRun.state -cne 'running' -or $last.activeRun.kind -cne 'test' -or $last.activeRun.rows -ne 7 -or $last.activeRun.points -ne 13 -or (@($last.activeRun.PSObject.Properties.Name|Sort-Object) -join ',') -cne 'kind,points,rows,state'){throw 'Live native current-test projection did not update exactly'}
  # Current-test authorization must belong to the original native tab/mount.
  # Signal a synthetic real new project action in the renderer fixture; await
  # a native scratch witness emitted only after its actual owner has changed.
  Set-Content -LiteralPath (Join-Path $provider.Root 'scoped-project-switch') -NoNewline -Encoding ascii -Value 'true'
  Wait-File $provider.Process (Join-Path $provider.Root 'scoped-project-switched') 25
  $after=$null
  try{$after=Rpc 9 'resources/read' $call}catch{# Either revoked endpoint or bounded denial is expected.
  }
  if($after -and $after.result){throw 'Consumed current-test grant released data after project switch'}
  Port-Closed $port;Port-Closed $localPort
  $copy=Button $receiver '复制 MCP 配置' $false
  $deadline=[DateTime]::UtcNow.AddSeconds(6)
  while($copy.Current.IsEnabled){if([DateTime]::UtcNow -gt $deadline){throw 'Receiver UI did not reflect remote stop'};Start-Sleep -Milliseconds 250;$copy=Button $receiver '复制 MCP 配置' $false}
  # Finish both synthetic renderer harnesses; actual UI roles were closed.
  Set-Content -LiteralPath (Join-Path $provider.Root 'scoped-finish') -NoNewline -Encoding ascii -Value 'done'
  Set-Content -LiteralPath (Join-Path $receiver.Root 'scoped-finish') -NoNewline -Encoding ascii -Value 'done'
  foreach($app in @($provider,$receiver)){Finish-ProductProcess $app.Process $app.Out $app.Err ("PASS native paired context "+$app.Role+": explicit independent purposes")}
  Write-Host 'PAIRED CONTEXT TWO-APP PASS: independent DPAPI cards and native OK/Cancel purpose dialogs; actual settings controls, local-only standard HTTP to pinned peer, one fixed resource, exact context change, owner switch revokes both endpoints.'
}catch{
 foreach($app in @($provider,$receiver)){if($app){foreach($log in @($app.Out,$app.Err)){if(Test-Path -LiteralPath $log){foreach($line in (Get-Content -LiteralPath $log -Tail 30)){if($line -match '^(FAIL|PASS native paired scope|DKDS_PAIRED_PROOF)'){$safe=($line -replace '[0-9a-f]{32,}','<redacted>' -replace '[\x00-\x1F]','');Write-Host ($safe.Substring(0,[Math]::Min(240,$safe.Length)))}}}}}}
 throw
}finally{
 Set-Clipboard -Value 'empty synthetic clipboard'
 foreach($app in @($provider,$receiver)){
  if($app){if(!$app.Process.HasExited){$app.Process.Kill($true);$app.Process.WaitForExit()};$app.Process.Dispose()}
 }
}
