#requires -Version 7
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP){throw 'Native paired product proof requires isolated hosted Windows runner.'}
$exe=(Resolve-Path 'src-tauri/target/release/dkds-tauri-desktop.exe').Path
$base=Join-Path ([IO.Path]::GetFullPath($env:RUNNER_TEMP)) ('dkds-peer-product-'+[Guid]::NewGuid().ToString('N'))
$qa=Join-Path $base 'native-zip-fixture';$profile=Join-Path $base 'webview';New-Item -ItemType Directory -Path $qa,$profile|Out-Null
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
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
   Start-Sleep -Milliseconds 500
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
   if($isPair){
    $fp=[regex]::Match($body,'指纹[：:]\s*([0-9a-f]{64})(?![0-9a-f])')
    $device=[regex]::Match($body,'设备[：:]\s*(dkds-[0-9a-f]{64})(?![0-9a-f])')
    $comparison=$body.Contains('请对照另一台电脑配对卡显示的完整指纹。')
    $scope=$body.Contains('此步骤建立设备身份信任，状态查询范围不变；工程共享需另行确认。')
    $shape+=';phase=pair;fingerprint='+$fp.Success+';device='+$device.Success+';comparison='+$comparison+';scope='+$scope
    if($fp.Success -and $device.Success -and $comparison -and $scope){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=0;Yes=$yr;No=$nr}}
   }
   else{
    $fp=[regex]::Match($body,'Fingerprint:\s*([0-9a-f]{64})(?![0-9a-f])')
    $device=[regex]::Match($body,'Device:\s*(dkds-[0-9a-f]{64})(?![0-9a-f])')
    $port=[regex]::Match($body,'127\.0\.0\.1:(\d{1,5})(?!\d)')
    $scope=$body.Contains('DKTS connection status only')
    $shape+=';phase=start;fingerprint='+$fp.Success+';device='+$device.Success+';port='+$port.Success+';scope='+$scope
    if($fp.Success -and $device.Success -and $port.Success -and $scope){$n=[int]$port.Groups[1].Value;if($n -ge 1024 -and $n -le 65535 -and $n -ne 8766){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=$n;Yes=$yr;No=$nr}}}
   }
  }catch{# No arbitrary window or missing identity fallback.
  }}Start-Sleep -Milliseconds 75
 }throw ('Exact owned framework consent not observed; '+$shape)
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
$p=$null
try{
 $env:WEBVIEW2_USER_DATA_FOLDER=$profile;$env:DKDS_TOP_QA_DIR=$qa;$env:DKDS_TOP_QA_PHASE='mcp-peer-product';$out=Join-Path $base 'pair.stdout.txt';$err=Join-Path $base 'pair.stderr.txt'
 $p=Start-Process -FilePath $exe -ArgumentList '--paired-peer-product-proof' -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
 $pairTitle='确认设备配对';$startTitle='启用配对连接'
 $a=Wait-Prompt $p $pairTitle $true;Click-Prompt $p $pairTitle $a $false;Wait-Gone $p $pairTitle $a.Handle
 $b=Wait-Prompt $p $pairTitle $true;if($b.Fingerprint -cne $a.Fingerprint -or $b.Device -cne $a.Device){throw 'Pair identity changed after Cancel.'};Click-Prompt $p $pairTitle $b $true;Wait-Gone $p $pairTitle $b.Handle
 $s=Wait-Prompt $p $startTitle $false;if($s.Fingerprint -cne $b.Fingerprint -or $s.Device -cne $b.Device){throw 'Start is not same locally approved peer.'};Click-Prompt $p $startTitle $s $false;Wait-Gone $p $startTitle $s.Handle
 $t=Wait-Prompt $p $startTitle $false;if($t.Port -ne $s.Port -or $t.Fingerprint -cne $s.Fingerprint -or $t.Device -cne $s.Device){throw 'Start exact route changed after Cancel.'};Click-Prompt $p $startTitle $t $true;Wait-Gone $p $startTitle $t.Handle
 $changed=Wait-Prompt $p $startTitle $false;if($changed.Port -eq $t.Port -or $changed.Fingerprint -cne $t.Fingerprint -or $changed.Device -cne $t.Device){throw 'Unexpected repeated approval prompt or changed peer.'};Click-Prompt $p $startTitle $changed $false;Wait-Gone $p $startTitle $changed.Handle
 Finish-ProductProcess $p $out $err 'PASS native paired product: actual Pair Cancel/OK, Start Cancel/OK, same-route no repeated dialog, changed-port dialog, real pinned TLS status, Stop and revoke.'
 $p.Dispose();$p=$null;$env:DKDS_TOP_QA_PHASE='mcp-peer-product-reopen';$out=Join-Path $base 'reopen.stdout.txt';$err=Join-Path $base 'reopen.stderr.txt';$p=Start-Process -FilePath $exe -ArgumentList '--paired-peer-product-proof' -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
 Finish-ProductProcess $p $out $err 'PASS native paired product: revoked trust persisted and listener stayed off after restart.'
 Write-Host 'PASS actual Windows paired product UI consent, TLS status, stop/revoke and restart; loopback fixture only.'
}catch{
 # Fixture stdout/stderr are disposable; report only bounded known diagnostic classification, never card or fingerprints.
 foreach($log in @($out,$err)){if($log -and (Test-Path -LiteralPath $log)){
  $lines=@(Get-Content -LiteralPath $log -Tail 24);foreach($line in $lines){
   if($line -match '^(FAIL|PASS native paired product:|DKDS_PAIRED_PROOF)'){
    $safe=($line -replace '[0-9a-f]{32,}','<redacted>' -replace '[\x00-\x1F]','');Write-Host ($safe.Substring(0,[Math]::Min(240,$safe.Length)))
   }
  }
 }}
 throw
}finally{if($null -ne $p){if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()};Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER,Env:DKDS_TOP_QA_DIR,Env:DKDS_TOP_QA_PHASE -ErrorAction SilentlyContinue;Remove-Item -LiteralPath $base -Recurse -Force -ErrorAction SilentlyContinue}
