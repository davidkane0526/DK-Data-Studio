param([Parameter(Mandatory=$true)][int]$ProcessId,[Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted'){throw 'Hosted disposable product modal witness only'}
Write-Output 'Native approval witness process started'
$actual=Get-Process -Id $ProcessId -ErrorAction Stop
if([IO.Path]::GetFullPath($actual.Path) -ne [IO.Path]::GetFullPath($Exe)-or [IO.Path]::GetFileName($Exe) -ne 'dkds-tauri-desktop.exe'){throw 'Actual disposable executable identity mismatch'}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ExactProductApproval {
 delegate bool Enumerator(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Enumerator proc,IntPtr p);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder t,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder t,int n);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 public static string Describe(int pid){
 var found=new List<string>();EnumWindows((h,p)=>{uint actual;GetWindowThreadProcessId(h,out actual);
 if(actual==(uint)pid&&IsWindowVisible(h))found.Add(Text(h,true)+":"+String.Join("-",Array.ConvertAll(Text(h,false).ToCharArray(),c=>((int)c).ToString("x4"))));return true;},IntPtr.Zero);
 return String.Join(";",found.ToArray());}
 static string Text(IntPtr h,bool cls){var s=new StringBuilder(512);if(cls)GetClassName(h,s,s.Capacity);else GetWindowText(h,s,s.Capacity);return s.ToString();}
 public static bool Approve(int pid){
  var hits=new List<IntPtr>();EnumWindows((h,p)=>{uint actual;GetWindowThreadProcessId(h,out actual);
    if(actual==(uint)pid&&IsWindowVisible(h)&&Text(h,true)=="#32770"&&Text(h,false)=="\u5b89\u88c5\u5b98\u65b9 DKTS \u63d2\u4ef6\u66f4\u65b0")hits.Add(h);return true;},IntPtr.Zero);
  if(hits.Count==0)return false;if(hits.Count!=1)throw new Exception("Ambiguous signed product native dialog");
  var dialog=hits[0];var owner=GetWindow(dialog,4);uint ownerPid;GetWindowThreadProcessId(owner,out ownerPid);
  if(owner==IntPtr.Zero||ownerPid!=(uint)pid||!IsWindowVisible(owner))throw new Exception("Native product dialog owner mismatch");
  var ok=GetDlgItem(dialog,1);var cancel=GetDlgItem(dialog,2);
  if(ok==IntPtr.Zero||cancel==IntPtr.Zero||GetParent(ok)!=dialog||!IsWindowVisible(ok)||!IsWindowEnabled(ok)||Text(ok,true)!="Button")throw new Exception("Exact native approval button missing");
  SetForegroundWindow(dialog);if(GetForegroundWindow()!=dialog)throw new Exception("Native approval dialog not focused");
  if(!PostMessage(ok,0x00f5,IntPtr.Zero,IntPtr.Zero))throw new Exception("Native approval click failed");
  return true;
 }
}
'@
Write-Output 'Native approval witness executable identity confirmed and compiled'
$deadline=[DateTime]::UtcNow.AddSeconds(95)
do {
  if(-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)){throw 'Actual product process exited before native approval dialog'}
  if([ExactProductApproval]::Approve($ProcessId)){Write-Output 'PASS actual exact owned signed product native approval dialog';exit 0}
  Start-Sleep -Milliseconds 150
} while([DateTime]::UtcNow -lt $deadline)
throw ('Actual native product approval dialog timed out; visible owned windows: '+[ExactProductApproval]::Describe($ProcessId))
