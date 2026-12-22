param(
 [Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('Click','CancelShare','ConfirmShare','VerifyDebugListener')][string]$Action,
 [double]$X,[double]$Y,[double]$Width,[double]$Height,[double]$Scale,[int]$Port,[string]$Profile
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$IsWindows){ throw 'Hosted Windows only.' }
if($Action -eq 'VerifyDebugListener'){
 if($Port -lt 49152 -or $Port -gt 65535){throw 'Expected disposable debugging port.'}
 $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $Port)
 if($listeners.Count -eq 0){throw 'Missing debug listener.'}
 foreach($listener in $listeners){
  if($listener.LocalAddress -notin @('127.0.0.1','::1')){throw 'Debug listener is not loopback only.'}
  $cursor=[int]$listener.OwningProcess
  $process=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor"
  if($process.Name -notin @('msedge.exe','msedgewebview2.exe')){throw 'Unexpected debug listener executable.'}
  if ($Profile) {
   $wanted=[IO.Path]::GetFullPath($Profile)
   if(!$wanted.StartsWith(([IO.Path]::GetFullPath($env:RUNNER_TEMP)+[IO.Path]::DirectorySeparatorChar),[StringComparison]::OrdinalIgnoreCase)){
    throw 'Expected isolated native WebView2 profile beneath runner temp.'
   }
   $m=[regex]::Match([string]$process.CommandLine,'(?i)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))')
   $observed=@($m.Groups | Select-Object -Skip 1 | Where-Object Success | ForEach-Object Value)[0]
   if(!$m.Success -or [IO.Path]::GetFullPath($observed) -ine $wanted){throw 'Native WebView2 debug process profile is not the exact isolated fixture.'}
  }

  for($i=0;$cursor -ne $OwnerPid -and $i -lt 8 -and $cursor -gt 0;$i++){
   $entry=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor"
   if(!$entry -or !$entry.ParentProcessId){throw 'No debug listener ancestry evidence.'}
   $cursor=[int]$entry.ParentProcessId
  }
  if($cursor -ne $OwnerPid){throw 'Debug listener not owned by the exact launched process tree.'}
 }
 exit 0
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class FollowerNativeInput {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] private struct MOUSE { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] private struct INPUT { public uint type; public MOUSE mouse; }
  private delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc cb,IntPtr x);
  [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr h,uint cmd);
  [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr h,uint flags);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr h,out RECT r);
  [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr h,ref POINT p);
  [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] private static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll",SetLastError=true)] private static extern uint SendInput(uint n,INPUT[] input,int size);
  [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr x);
  private static bool Owned(IntPtr h,uint pid){
    uint actual;return h!=IntPtr.Zero&&GetWindowThreadProcessId(h,out actual)!=0&&actual==pid;
  }
  private static string Caption(IntPtr h,bool cls){
    var s=new StringBuilder(160);
    if(cls)GetClassName(h,s,s.Capacity);else GetWindowText(h,s,s.Capacity);
    return s.ToString();
  }
  public static IntPtr[] Roots(uint pid,string title,IntPtr owner){
    var found=new List<IntPtr>();
    EnumWindows((h,_)=>{
      if(Owned(h,pid)&&IsWindowVisible(h)&&Caption(h,false)==title&&
         (owner==IntPtr.Zero?GetWindow(h,4)==IntPtr.Zero:GetWindow(h,4)==owner&&Caption(h,true)=="#32770"))
        found.Add(h);
      return true;
    },IntPtr.Zero);
    return found.ToArray();
  }
  private static void Require(bool pass,string reason){if(!pass)throw new InvalidOperationException(reason);}
  private static void ClickPoint(IntPtr root,uint pid,POINT pt){
    Require(Owned(root,pid)&&IsWindowVisible(root),"Input root changed.");
    SetForegroundWindow(root);
    Require(GetForegroundWindow()==root&&GetAncestor(WindowFromPoint(pt),2)==root,"Input is not hitting foreground owned root.");
    Require(SetCursorPos(pt.X,pt.Y),"Cursor move failed.");
    Require(Owned(root,pid)&&GetForegroundWindow()==root&&GetAncestor(WindowFromPoint(pt),2)==root,"Owned input root moved.");
    var inputs=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
    Require(SendInput(2,inputs,Marshal.SizeOf<INPUT>())==2,"Native input was not fully sent.");
  }
  public static void ClickCss(IntPtr root,uint pid,double x,double y,double width,double height,double scale){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try {
      RECT r;Require(GetClientRect(root,out r),"No client rectangle.");
      Require(scale>=0.8&&scale<=3&&x>=0&&x<width&&y>=0&&y<height,"Unsafe viewport bounds.");
      Require(Math.Abs((r.R-r.L)-width*scale)<8&&Math.Abs((r.B-r.T)-height*scale)<8,"CSS viewport is not the exact native client.");
      var point=new POINT{X=(int)Math.Round(x*scale),Y=(int)Math.Round(y*scale)};
      Require(ClientToScreen(root,ref point),"DOM location not mapped to screen.");
      ClickPoint(root,pid,point);
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  public static void ClickScreen(IntPtr root,uint pid,double x,double y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{ClickPoint(root,pid,new POINT{X=(int)Math.Round(x),Y=(int)Math.Round(y)});}
    finally{SetThreadDpiAwarenessContext(old);}
  }
}
'@
$roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DKDS Disposable LAN Witness',[IntPtr]::Zero))
if($roots.Count -ne 1){throw 'Expected exact fixture app root.'}
$root=$roots[0]
if($Action -eq 'Click'){
 [FollowerNativeInput]::ClickCss($root,[uint32]$OwnerPid,$X,$Y,$Width,$Height,$Scale)
 exit 0
}
$deadline=[DateTime]::UtcNow.AddSeconds(10)
do {
 $dialogs=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'共享当前工程',$root))
 if($dialogs.Count -eq 1){break}
 Start-Sleep -Milliseconds 120
}while([DateTime]::UtcNow -lt $deadline)
if($dialogs.Count -ne 1){throw 'Expected exactly one native parented share confirmation.'}
$dialog=$dialogs[0]
$uia=[System.Windows.Automation.AutomationElement]::FromHandle($dialog)
if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'UIA did not identify owned native dialog.'}
$items=$uia.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
if($items.Count -gt 100){throw 'Unexpected confirmation hierarchy.'}
$body=@($items | Where-Object { $_.Current.Name -like '*已识别公开科学数值表*' -and $_.Current.Name -like '*其他工程*' })
if($body.Count -lt 1){throw 'Native dialog does not cover project-wide consent scope.'}
$caption=if($Action -eq 'CancelShare'){@('Cancel','取消')}else{@('OK','确定')}
$button=@($items | Where-Object {
 $_.Current.ProcessId -eq $OwnerPid -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and
 $_.Current.Name -in $caption -and !$_.Current.IsOffscreen -and $_.Current.IsEnabled
})
if($button.Count -ne 1){throw 'Expected exactly one requested native confirmation button.'}
$r=$button[0].Current.BoundingRectangle
if($r.IsEmpty -or $r.Width -lt 12 -or $r.Height -lt 10){throw 'Unsafe confirmation button geometry.'}
[FollowerNativeInput]::ClickScreen($dialog,[uint32]$OwnerPid,($r.Left+$r.Width/2),($r.Top+$r.Height/2))
