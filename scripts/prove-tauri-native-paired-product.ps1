#requires -Version 7
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$env:RUNNER_TEMP){throw 'Native paired product proof requires isolated hosted Windows runner.'}
$exe=(Resolve-Path 'src-tauri/target/release/dkds-tauri-desktop.exe').Path
$base=Join-Path ([IO.Path]::GetFullPath($env:RUNNER_TEMP)) ('dkds-peer-product-'+[Guid]::NewGuid().ToString('N'))
$qa=Join-Path $base 'native-pair-qa';$profile=Join-Path $base 'webview';New-Item -ItemType Directory -Path $qa,$profile|Out-Null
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
 public static IntPtr Dialog(uint pid,string title){var h=GetForegroundWindow();if(h==IntPtr.Zero||Pid(h)!=pid||!IsWindowVisible(h)||Text(h,true)!="#32770"||Text(h)!=title)return IntPtr.Zero;var owner=GetWindow(h,4);if(owner==IntPtr.Zero||Pid(owner)!=pid||!IsWindowVisible(owner)||Text(owner)!="DK Data Studio (Tauri preview)")return IntPtr.Zero;return h;}
 static readonly HashSet<string> Yes=new HashSet<string>(StringComparer.Ordinal){"OK","&OK","确定","确定(O)","确定(&O)"};
 static readonly HashSet<string> No=new HashSet<string>(StringComparer.Ordinal){"Cancel","&Cancel","取消","取消(C)","取消(&C)"};
 static IntPtr[] Choices(uint pid,IntPtr dialog){
  var rows=new List<IntPtr>();EnumChildWindows(dialog,(h,_)=>{if(Text(h,true)=="Button"&&IsWindowVisible(h)&&IsWindowEnabled(h))rows.Add(h);return true;},IntPtr.Zero);
  if(rows.Count!=2||rows[0]==rows[1])throw new Exception("Expected exact two enabled owned consent buttons.");
  IntPtr yes=IntPtr.Zero,no=IntPtr.Zero;
  foreach(var b in rows){if(Pid(b)!=pid||!IsChild(dialog,b))throw new Exception("Button owner invalid.");var label=Text(b);if(Yes.Contains(label)&&yes==IntPtr.Zero)yes=b;else if(No.Contains(label)&&no==IntPtr.Zero)no=b;else throw new Exception("Unexpected consent button label.");}
  if(yes==IntPtr.Zero||no==IntPtr.Zero)throw new Exception("Exact consent buttons missing.");return new[]{yes,no};
 }
 public static bool StillVisible(IntPtr h){return IsWindow(h)&&IsWindowVisible(h);}
 public static void Click(uint pid,string title,IntPtr dialog,bool approve){
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));if(old==IntPtr.Zero)throw new Exception("Physical DPI mapping unavailable.");
  try{if(Dialog(pid,title)!=dialog)throw new Exception("Consent dialog identity changed.");var choices=Choices(pid,dialog);var b=choices[approve?0:1];RECT r;
   if(!GetWindowRect(b,out r)||r.right<=r.left||r.bottom<=r.top)throw new Exception("Consent button bounds unavailable.");
   var p=new POINT{x=r.left+(r.right-r.left)/2,y=r.top+(r.bottom-r.top)/2};if(!SetCursorPos(p.x,p.y))throw new Exception("Consent pointer move failed.");
   var hit=WindowFromPoint(p);if(Dialog(pid,title)!=dialog||(hit!=b&&!IsChild(b,hit)))throw new Exception("Consent exact hit changed.");var next=Choices(pid,dialog);
   if(next[0]!=choices[0]||next[1]!=choices[1])throw new Exception("Consent control identity changed.");
   var eventRows=new INPUT[]{new INPUT{mi=new MOUSEINPUT{dwFlags=2}},new INPUT{mi=new MOUSEINPUT{dwFlags=4}}};if(SendInput(2,eventRows,Marshal.SizeOf<INPUT>())!=2)throw new Exception("Consent native mouse input failed.");
  }finally{SetThreadDpiAwarenessContext(old);}
 }
}
'@
function Wait-Prompt($p,[string]$title,[bool]$isPair){
 $deadline=[DateTime]::UtcNow.AddSeconds(60)
 while([DateTime]::UtcNow -lt $deadline){
  if($p.HasExited){throw 'Fixture exited before exact native product consent dialog.'}
  $h=[PairedProductDialogProof]::Dialog([uint32]$p.Id,$title)
  if($h -ne [IntPtr]::Zero){try{
   $e=[System.Windows.Automation.AutomationElement]::FromHandle($h)
   if($e.Current.ProcessId -ne $p.Id -or $e.Current.Name -cne $title){throw 'Native consent UIA owner changed.'}
   $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Text)
   $nodes=$e.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition);$body=(@($nodes|ForEach-Object{$_.Current.Name})-join "`n")
   if($isPair){$fp=[regex]::Match($body,'指纹[：:]\s*([0-9a-f]{64})(?![0-9a-f])');$device=[regex]::Match($body,'设备[：:]\s*(dkds-[0-9a-f]{64})(?![0-9a-f])');if($fp.Success -and $device.Success -and $body.Contains('仅 DKTS 连接状态')){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=0}}}
   else{$fp=[regex]::Match($body,'Fingerprint:\s*([0-9a-f]{64})(?![0-9a-f])');$device=[regex]::Match($body,'Device:\s*(dkds-[0-9a-f]{64})(?![0-9a-f])');$port=[regex]::Match($body,'127\.0\.0\.1:(\d{1,5})(?!\d)');if($fp.Success -and $device.Success -and $port.Success -and $body.Contains('DKTS connection status only')){$n=[int]$port.Groups[1].Value;if($n -ge 1024 -and $n -le 65535 -and $n -ne 8766){return @{Handle=$h;Fingerprint=$fp.Groups[1].Value;Device=$device.Groups[1].Value;Port=$n}}}}
  }catch{# No arbitrary dialog or missing fingerprint fallback.
  }}Start-Sleep -Milliseconds 75
 }throw 'Exact owned native product dialog text/identity not observed.'
}
function Wait-Gone($p,[string]$title,[IntPtr]$h){
 $deadline=[DateTime]::UtcNow.AddSeconds(5)
 while([DateTime]::UtcNow -lt $deadline){if($p.HasExited -or ![PairedProductDialogProof]::StillVisible($h)){Start-Sleep -Milliseconds 400;return};Start-Sleep -Milliseconds 25}
 throw 'Native modal did not close.'
}
function Finish-ProductProcess($p,[string]$stdout,[string]$stderr,[string]$marker){if(!$p.WaitForExit(45000)){throw 'Paired product fixture timed out.'};$p.WaitForExit();$out=[IO.File]::ReadAllText($stdout);$err=[IO.File]::ReadAllText($stderr);if($p.ExitCode -ne 0 -or !$out.Contains($marker)){Write-Host $out;Write-Host $err;throw 'Paired product fixture did not emit exact marker.'};Write-Host $marker}
$p=$null
try{
 $env:WEBVIEW2_USER_DATA_FOLDER=$profile;$env:DKDS_TOP_QA_DIR=$qa;$env:DKDS_TOP_QA_PHASE='mcp-peer-product';$out=Join-Path $base 'pair.stdout.txt';$err=Join-Path $base 'pair.stderr.txt'
 $p=Start-Process -FilePath $exe -ArgumentList '--paired-peer-product-proof' -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
 $pairTitle='确认设备配对';$startTitle='启用配对连接'
 $a=Wait-Prompt $p $pairTitle $true;[PairedProductDialogProof]::Click([uint32]$p.Id,$pairTitle,$a.Handle,$false);Wait-Gone $p $pairTitle $a.Handle
 $b=Wait-Prompt $p $pairTitle $true;if($b.Fingerprint -cne $a.Fingerprint -or $b.Device -cne $a.Device){throw 'Pair identity changed after Cancel.'};[PairedProductDialogProof]::Click([uint32]$p.Id,$pairTitle,$b.Handle,$true);Wait-Gone $p $pairTitle $b.Handle
 $s=Wait-Prompt $p $startTitle $false;if($s.Fingerprint -cne $b.Fingerprint -or $s.Device -cne $b.Device){throw 'Start is not same locally approved peer.'};[PairedProductDialogProof]::Click([uint32]$p.Id,$startTitle,$s.Handle,$false);Wait-Gone $p $startTitle $s.Handle
 $t=Wait-Prompt $p $startTitle $false;if($t.Port -ne $s.Port -or $t.Fingerprint -cne $s.Fingerprint -or $t.Device -cne $s.Device){throw 'Start exact route changed after Cancel.'};[PairedProductDialogProof]::Click([uint32]$p.Id,$startTitle,$t.Handle,$true);Wait-Gone $p $startTitle $t.Handle
 $changed=Wait-Prompt $p $startTitle $false;if($changed.Port -eq $t.Port -or $changed.Fingerprint -cne $t.Fingerprint -or $changed.Device -cne $t.Device){throw 'Unexpected repeated approval prompt or changed peer.'};[PairedProductDialogProof]::Click([uint32]$p.Id,$startTitle,$changed.Handle,$false);Wait-Gone $p $startTitle $changed.Handle
 Finish-ProductProcess $p $out $err 'PASS native paired product: actual Pair Cancel/OK, Start Cancel/OK, same-route no repeated dialog, changed-port dialog, real pinned TLS status, Stop and revoke.'
 $p.Dispose();$p=$null;$env:DKDS_TOP_QA_PHASE='mcp-peer-product-reopen';$out=Join-Path $base 'reopen.stdout.txt';$err=Join-Path $base 'reopen.stderr.txt';$p=Start-Process -FilePath $exe -ArgumentList '--paired-peer-product-proof' -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
 Finish-ProductProcess $p $out $err 'PASS native paired product: revoked trust persisted and listener stayed off after restart.'
 Write-Host 'PASS actual Windows paired product UI consent, TLS status, stop/revoke and restart; loopback fixture only.'
}finally{if($null -ne $p){if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()};Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER,Env:DKDS_TOP_QA_DIR,Env:DKDS_TOP_QA_PHASE -ErrorAction SilentlyContinue;Remove-Item -LiteralPath $base -Recurse -Force -ErrorAction SilentlyContinue}
