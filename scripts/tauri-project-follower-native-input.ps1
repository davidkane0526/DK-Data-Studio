param(
 [Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('FocusOwner','Click','CancelShare','ConfirmShare','VerifyDebugListener')][string]$Action,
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
using System.Threading;
public static class FollowerNativeInput {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] private struct MOUSE { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] private struct INPUT { public uint type; public MOUSE mouse; }
  private delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc cb,IntPtr x);
  [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr h,EnumProc cb,IntPtr x);
  [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr h,uint cmd);
  [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr h,uint flags);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr h,out RECT r);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr h,StringBuilder s,int n);
  [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr h,out RECT r);
  [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr h,ref POINT p);
  [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr h);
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
  private static bool LiveRoot(IntPtr root,uint pid){
    return Owned(root,pid)&&IsWindowVisible(root)&&IsWindowEnabled(root);
  }
  // Activation is asynchronous on Windows, and the owned Edge window can have
  // just taken focus. Only request foreground for this exact disposable root.
  // Never attach to another thread or change global foreground policy.
  public static void FocusOwned(IntPtr root,uint pid){
    for(var i=0;i<20;i++){
      Require(LiveRoot(root,pid),"Input root changed.");
      if(GetForegroundWindow()==root)return;
      if(i%5==0){
        if(i>0)BringWindowToTop(root);
        SetForegroundWindow(root);
      }
      Thread.Sleep(100);
    }
    Require(LiveRoot(root,pid)&&GetForegroundWindow()==root,"Focus not acquired for exact owned root.");
  }
  private static bool OwnedHit(IntPtr root,uint pid,POINT pt){
    return LiveRoot(root,pid)&&GetForegroundWindow()==root&&GetAncestor(WindowFromPoint(pt),2)==root;
  }
  private static void ClickPoint(IntPtr root,uint pid,POINT pt,IntPtr exactChild=default(IntPtr),IntPtr pane=default(IntPtr),IntPtr owner=default(IntPtr),Func<bool> stillMapped=null){
    // Wait only for the exact existing native root's verified hit to settle;
    // never send a retry or any click to a non-foreground/covered root.
    for(var i=0;i<10&&!OwnedHit(root,pid,pt);i++){
      Require(LiveRoot(root,pid)&&GetForegroundWindow()==root,"Foreground owned root lost before input.");
      Thread.Sleep(50);
    }
    Require(OwnedHit(root,pid,pt),"Foreground owned root does not cover requested point.");
    Require(stillMapped==null||stillMapped(),"Owned CSS location changed before input.");
    Require(SetCursorPos(pt.X,pt.Y),"Cursor move failed.");
    var hit=WindowFromPoint(pt);
    Require(OwnedHit(root,pid,pt)&&(stillMapped==null||stillMapped()),"Owned input root or CSS location moved.");
    if(exactChild!=IntPtr.Zero)
      Require(Owned(owner,pid)&&GetWindow(root,4)==owner&&Caption(root,true)=="#32770"&&
        hit==exactChild&&ResolvePane(root,pid,pane)==exactChild,"Input did not hit the requested native button.");
    var inputs=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
    Require(SendInput(2,inputs,Marshal.SizeOf<INPUT>())==2,"Native input was not fully sent.");
  }
  private static POINT MapCss(IntPtr root,double x,double y,double width,double height,double scale){
    RECT r;Require(GetClientRect(root,out r),"No client rectangle.");
    Require(scale>=0.8&&scale<=3&&x>=0&&x<width&&y>=0&&y<height,"Unsafe viewport bounds.");
    Require(Math.Abs(GetDpiForWindow(root)/96.0-scale)<0.02&&
      Math.Abs((r.R-r.L)-width*scale)<8&&Math.Abs((r.B-r.T)-height*scale)<8,"CSS viewport is not the exact native client/DPI.");
    var p=new POINT{X=(int)Math.Round(x*scale),Y=(int)Math.Round(y*scale)};
    Require(ClientToScreen(root,ref p),"DOM location not mapped to screen.");
    return p;
  }
  public static void ClickCss(IntPtr root,uint pid,double x,double y,double width,double height,double scale){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try {
      // Geometry was freshly attested after explicit focus in the driver.
      // A new foreground loss must fail closed, not reactivate on stale CSS.
      Require(LiveRoot(root,pid)&&GetForegroundWindow()==root,"Foreground owned root changed after geometry.");
      var point=MapCss(root,x,y,width,height,scale);
      ClickPoint(root,pid,point,stillMapped:()=>{
        var now=MapCss(root,x,y,width,height,scale);
        return now.X==point.X&&now.Y==point.Y;
      });
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  private const int MaxDepth=5,MaxRows=32;
  private static int Depth(IntPtr child,IntPtr dialog,uint pid){
    for(var step=1;step<=MaxDepth;step++){
      if(!Owned(child,pid))return 0;
      child=GetAncestor(child,1);
      if(child==dialog)return step;
    }
    return 0;
  }
  private static string ClassBucket(IntPtr child){
    var actual=Caption(child,true);
    foreach(var cls in new[]{"Button","Static","DirectUIHWND","CtrlNotifySink","DUIViewWndClassName","SysLink","Edit","#32770"})
      if(String.Equals(actual,cls,StringComparison.OrdinalIgnoreCase))return cls=="#32770"?"Dialog":cls;
    return "Other";
  }
  private static List<IntPtr> Descendants(IntPtr dialog,uint pid,out bool limited){
    var found=new List<IntPtr>();var count=0;var depthLimited=false;
    EnumChildWindows(dialog,(child,_)=>{
      if(++count>MaxRows)return false;
      if(Depth(child,dialog,pid)>0)found.Add(child);
      else if(Owned(child,pid))depthLimited=true;
      return true;
    },IntPtr.Zero);
    limited=count>MaxRows||depthLimited;
    return found;
  }
  public static string NativeShape(IntPtr dialog,uint pid){
    if(!Owned(dialog,pid)||Caption(dialog,true)!="#32770")return "N:unavailable";
    bool limited;var found=Descendants(dialog,pid,out limited);var shape=new StringBuilder("N:");
    foreach(var child in found){
      var control=GetDlgCtrlID(child);
      var id=(control>=-1&&control<=65535)?control.ToString(System.Globalization.CultureInfo.InvariantCulture):"other";
      if(shape.Length>2)shape.Append(';');
      shape.Append(Depth(child,dialog,pid)).Append(',').Append(ClassBucket(child)).Append(',').Append(id)
        .Append(',').Append(IsWindowVisible(child)?1:0).Append(',').Append(IsWindowEnabled(child)?1:0);
    }
    if(limited)shape.Append(";limit");
    return shape.ToString();
  }
  private static bool IsLive(IntPtr hwnd,uint pid){
    return Owned(hwnd,pid)&&IsWindowVisible(hwnd)&&IsWindowEnabled(hwnd);
  }
  private static bool VerifiedTaskDialogButton(IntPtr dialog,uint pid,IntPtr button){
    if(!IsLive(button,pid)||Depth(button,dialog,pid)!=3||ClassBucket(button)!="Button"||GetDlgCtrlID(button)!=0)return false;
    var sink=GetAncestor(button,1);
    var directUi=GetAncestor(sink,1);
    return IsLive(sink,pid)&&ClassBucket(sink)=="CtrlNotifySink"&&IsLive(directUi,pid)&&
        ClassBucket(directUi)=="DirectUIHWND"&&GetAncestor(directUi,1)==dialog;
  }
  private static IntPtr ResolvePane(IntPtr dialog,uint pid,IntPtr pane){
    if(!IsLive(pane,pid))return IntPtr.Zero;
    if(VerifiedTaskDialogButton(dialog,pid,pane))return pane;
    if(ClassBucket(pane)!="CtrlNotifySink"||Depth(pane,dialog,pid)!=2)return IntPtr.Zero;
    bool limited;var children=Descendants(pane,pid,out limited);
    if(limited)return IntPtr.Zero;
    IntPtr answer=IntPtr.Zero;
    foreach(var node in children){
      if(ClassBucket(node)!="Button")continue;
      if(answer!=IntPtr.Zero||GetAncestor(node,1)!=pane||!VerifiedTaskDialogButton(dialog,pid,node))return IntPtr.Zero;
      answer=node;
    }
    return answer;
  }
  // Windows TaskDialog exposes localized UIA panes over native ID=0 buttons.
  // Only the observed owned DirectUIHWND/Sink/Button mapping is actionable.
  public static void ClickShareButton(IntPtr root,IntPtr dialog,uint pid,IntPtr okPane,IntPtr cancelPane,bool confirm){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      var candidates=Roots(pid,"共享当前工程",root);
      Require(Owned(root,pid)&&candidates.Length==1&&candidates[0]==dialog,"Share confirmation changed.");
      FocusOwned(dialog,pid);
      candidates=Roots(pid,"共享当前工程",root);
      Require(Owned(root,pid)&&candidates.Length==1&&candidates[0]==dialog,"Share confirmation changed after focus.");
      Require(okPane!=IntPtr.Zero&&cancelPane!=IntPtr.Zero&&okPane!=cancelPane,"Distinct owned UIA confirmation panes required.");
      var yes=ResolvePane(dialog,pid,okPane);
      var no=ResolvePane(dialog,pid,cancelPane);
      Require(yes!=IntPtr.Zero&&no!=IntPtr.Zero&&yes!=no,
        "Owned confirmation mapping unavailable. OK="+ClassBucket(okPane)+"/"+(yes!=IntPtr.Zero)+
        " Cancel="+ClassBucket(cancelPane)+"/"+(no!=IntPtr.Zero));
      var button=confirm?yes:no;
      RECT area,bounds;
      Require(GetWindowRect(button,out area)&&GetWindowRect(dialog,out bounds)&&
        area.R-area.L>=12&&area.B-area.T>=10&&area.L>=bounds.L&&area.T>=bounds.T&&area.R<=bounds.R&&area.B<=bounds.B,
        "Unsafe native confirmation button bounds.");
      var pt=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
      ClickPoint(dialog,pid,pt,button,confirm?okPane:cancelPane,root);
    }finally{SetThreadDpiAwarenessContext(old);}
  }
}
'@
$roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DKDS Disposable LAN Witness',[IntPtr]::Zero))
if($roots.Count -ne 1){throw 'Expected exact fixture app root.'}
$root=$roots[0]
if($Action -eq 'FocusOwner'){
 [FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid)
 exit 0
}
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
try{
 $walk=[System.Windows.Automation.TreeWalker]::RawViewWalker
 function Get-OwnedSharePane([string[]]$Captions){
  $eligible=@($items | Where-Object {
   if($_.Current.ProcessId -ne $OwnerPid -or $_.Current.ControlType -ne [System.Windows.Automation.ControlType]::Pane){return $false}
   $caption=([string]$_.Current.Name).Trim().Replace('&','')
   if($caption -cnotin $Captions){return $false}
   $parent=$walk.GetParent($_)
   if(!$parent -or $parent.Current.ProcessId -ne $OwnerPid -or $parent.Current.ControlType -ne [System.Windows.Automation.ControlType]::Pane){return $false}
   $grandparent=$walk.GetParent($parent)
   return $null -ne $grandparent -and $grandparent.Current.ProcessId -eq $OwnerPid -and $grandparent.Current.NativeWindowHandle -eq $dialog.ToInt64()
  })
  if($eligible.Count -ne 1){throw 'Expected uniquely labeled owned TaskDialog pane.'}
  $row=$eligible[0].Current
  if(!$row.NativeWindowHandle -or $row.IsOffscreen -or !$row.IsEnabled){throw 'Owned TaskDialog pane is not actionable.'}
  return [IntPtr]::new([long]$row.NativeWindowHandle)
 }
 $ok=Get-OwnedSharePane @('OK','确定','確定')
 $cancel=Get-OwnedSharePane @('Cancel','取消')
 [FollowerNativeInput]::ClickShareButton($root,$dialog,[uint32]$OwnerPid,$ok,$cancel,($Action -eq 'ConfirmShare'))
}catch{
 # Only the already authenticated modal hierarchy; emit classification, not captions,
 # HWNDs, desktop positions, raw UIA IDs/labels, user data, or another process's elements.
 Write-Output ('DKDS_MODAL_SHAPE '+[FollowerNativeInput]::NativeShape($dialog,[uint32]$OwnerPid))
 $walk=[System.Windows.Automation.TreeWalker]::RawViewWalker
 $queue=[System.Collections.Queue]::new()
 $first=$walk.GetFirstChild($uia)
 if($first){$queue.Enqueue(@($first,1))}
 $shape=[System.Collections.Generic.List[string]]::new()
 $visited=0
 while($queue.Count -gt 0 -and $visited -lt 32){
  $entry=$queue.Dequeue();$el=$entry[0];$level=[int]$entry[1];$visited++
  if($el.Current.ProcessId -ne $OwnerPid){continue}
  $role= switch($el.Current.ControlType.ProgrammaticName){
   'ControlType.Button' {'Button'}
   'ControlType.Text' {'Text'}
   'ControlType.Pane' {'Pane'}
   'ControlType.Group' {'Group'}
   'ControlType.Window' {'Window'}
   default {'Other'}
  }
  $name=([string]$el.Current.Name).Trim().Replace('&','')
  $category=if($name -cin @('OK','确定','確定')){'ok'}
   elseif($name -cin @('Cancel','取消')){'cancel'}
   elseif($name -like '*已识别公开科学数值表*' -and $name -like '*其他工程*'){'scope'}
   elseif(!$name){'empty'}else{'other'}
  $shape.Add(('{0},{1},{2},{3},{4},{5}' -f $level,$role,$category,[int]($el.Current.NativeWindowHandle -ne 0),
   [int](!$el.Current.IsOffscreen),[int]($el.Current.IsEnabled)))
  $next=$walk.GetNextSibling($el)
  if($next){$queue.Enqueue(@($next,$level))}
  if($level -lt 5){
   $nested=$walk.GetFirstChild($el)
   if($nested){$queue.Enqueue(@($nested,($level+1)))}
  }
 }
 if($queue.Count -gt 0){$shape.Add('limit')}
 Write-Output ('DKDS_MODAL_SHAPE U:'+($shape -join ';'))
 throw
}
