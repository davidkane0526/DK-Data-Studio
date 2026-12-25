param(
 [Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('Install','PickHotZip','Confirm','Retry')][string]$Action,
 [Parameter(Mandatory)][ValidateSet('bad','good')][string]$Stage,
 [string]$Profile
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or !$IsWindows){throw 'Disposable hosted Windows only.'}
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
         (owner==IntPtr.Zero?GetWindow(h,4)==IntPtr.Zero:(GetWindow(h,4)==owner||(title=="选择 DK Data Studio 插件"&&GetWindow(h,4)==IntPtr.Zero))&&Caption(h,true)=="#32770"))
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
  public static IntPtr OwnedFileNameEdit(IntPtr root,IntPtr dialog,uint pid){
    if(!Owned(root,pid)||!Owned(dialog,pid)||!IsWindowVisible(dialog)||
       (GetWindow(dialog,4)!=root&&GetWindow(dialog,4)!=IntPtr.Zero)||Caption(dialog,true)!="#32770"||Caption(dialog,false)!="选择 DK Data Studio 插件")return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!IsLive(h,pid)||Caption(h,true)!="Edit")return true;
      var id=GetDlgCtrlID(h);bool matched=id==1148;var ancestor=GetAncestor(h,1);
      for(int i=0;i<6&&!matched&&ancestor!=IntPtr.Zero&&ancestor!=dialog&&Owned(ancestor,pid);i++){
        var cls=Caption(ancestor,true);
        if(GetDlgCtrlID(ancestor)==1148&&(cls=="ComboBox"||cls=="ComboBoxEx32"))matched=true;
        ancestor=GetAncestor(ancestor,1);
      }
      if(matched)answers.Add(h);
      return true;
    },IntPtr.Zero);
    return !limited&&answers.Count==1?answers[0]:IntPtr.Zero;
  }
  [StructLayout(LayoutKind.Sequential)] private struct LOCAL_GUI_THREAD {
    public uint Size,Flags;public IntPtr Active,Focus,Capture,MenuOwner,MoveSize,Caret;public RECT CaretRect;
  }
  [StructLayout(LayoutKind.Sequential)] private struct LOCAL_KEY_DATA {
    public ushort Virtual,Scan;public uint Flags,Time;public UIntPtr Extra;
  }
  // Only x64 hosted Windows runs this witness; native INPUT union size is 40.
  [StructLayout(LayoutKind.Explicit,Size=40)] private struct LOCAL_KEY_INPUT {
    [FieldOffset(0)] public uint Type;
    [FieldOffset(8)] public LOCAL_KEY_DATA Key;
  }
  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread,ref LOCAL_GUI_THREAD info);
  [DllImport("user32.dll",EntryPoint="SendInput",SetLastError=true)] private static extern uint SendLocalKeys(uint n,LOCAL_KEY_INPUT[] input,int size);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] private static extern IntPtr SendMessageTimeout(IntPtr handle,uint message,UIntPtr wParam,StringBuilder buffer,uint flags,uint timeout,out UIntPtr result);
  private static LOCAL_KEY_INPUT LocalKey(ushort v,ushort scan,uint flags){
    return new LOCAL_KEY_INPUT{Type=1,Key=new LOCAL_KEY_DATA{Virtual=v,Scan=scan,Flags=flags}};
  }
  private static bool LocalFocus(IntPtr root,IntPtr dialog,IntPtr edit,uint pid){
    uint actual;var thread=GetWindowThreadProcessId(edit,out actual);
    var info=new LOCAL_GUI_THREAD{Size=(uint)Marshal.SizeOf<LOCAL_GUI_THREAD>()};
    return actual==pid&&thread!=0&&GetForegroundWindow()==dialog&&OwnedFileNameEdit(root,dialog,pid)==edit&&
      GetGUIThreadInfo(thread,ref info)&&info.Focus==edit;
  }
  private static void LocalKeys(IntPtr root,IntPtr dialog,IntPtr edit,uint pid,LOCAL_KEY_INPUT[] keys){
    Require(LocalFocus(root,dialog,edit,pid),"Native filename focus changed.");
    Require(SendLocalKeys((uint)keys.Length,keys,Marshal.SizeOf<LOCAL_KEY_INPUT>())==(uint)keys.Length,"Native key input incomplete.");
  }
  public static void TypeOwnedFileAndOpen(IntPtr root,IntPtr dialog,IntPtr edit,uint pid,string fixture){
    Require(IntPtr.Size==8&&fixture.Length>=1&&fixture.Length<=1024&&fixture.EndsWith(".dkplugin",StringComparison.OrdinalIgnoreCase)&&
      !fixture.Contains("\r")&&!fixture.Contains("\n")&&OwnedFileNameEdit(root,dialog,pid)==edit,
      "Unexpected native local filename scope.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Native filename DPI unavailable.");
    try{
      FocusOwned(dialog,pid);
      RECT area;Require(GetWindowRect(edit,out area)&&area.R-area.L>=4&&area.B-area.T>=4,"Native filename edit unavailable.");
      var point=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
      Require(WindowFromPoint(point)==edit&&OwnedFileNameEdit(root,dialog,pid)==edit,"Native filename edit not at input point.");
      ClickPoint(dialog,pid,point,stillMapped:()=>WindowFromPoint(point)==edit&&OwnedFileNameEdit(root,dialog,pid)==edit);
      for(int i=0;i<8&&!LocalFocus(root,dialog,edit,pid);i++)Thread.Sleep(35);
      LocalKeys(root,dialog,edit,pid,new[]{LocalKey(0x11,0,0),LocalKey(0x41,0,0),LocalKey(0x41,0,2),LocalKey(0x11,0,2)});
      var keys=new List<LOCAL_KEY_INPUT>();
      foreach(char c in fixture){keys.Add(LocalKey(0,c,4));keys.Add(LocalKey(0,c,6));}
      LocalKeys(root,dialog,edit,pid,keys.ToArray());
      bool exact=false;
      for(int attempt=0;attempt<20;attempt++){
        Require(LocalFocus(root,dialog,edit,pid),"Native filename focus changed during text verification.");
        var observed=new StringBuilder(1025);UIntPtr result;
        if(SendMessageTimeout(edit,0x000D,(UIntPtr)1025,observed,2,250,out result)!=IntPtr.Zero&&observed.ToString()==fixture){exact=true;break;}
        Thread.Sleep(50);
      }
      Require(exact,"Native filename does not match selected fixture.");
      // Standard common-dialog Enter submits exactly the confirmed filename.
      LocalKeys(root,dialog,edit,pid,new[]{LocalKey(0x0D,0,0),LocalKey(0x0D,0,2)});
    }finally{SetThreadDpiAwarenessContext(old);}
  }

  // Only an exact owned, foreground native root and its physical client
  // may host the UIA-identified Pulse manager button.
  private static POINT PulseManagerPoint(IntPtr root,uint pid,double l,double t,double w,double h){
    Require(LiveRoot(root,pid)&&GetForegroundWindow()==root,"Pulse manager root changed.");
    RECT area;Require(GetClientRect(root,out area),"Missing Pulse manager client.");
    var origin=new POINT{X=area.L,Y=area.T};
    var end=new POINT{X=area.R,Y=area.B};
    Require(ClientToScreen(root,ref origin)&&ClientToScreen(root,ref end),"Pulse manager client screen mapping unavailable.");
    Require(w>=12&&h>=10&&l>=origin.X&&t>=origin.Y&&l+w<=end.X&&t+h<=end.Y,
      "Pulse manager action outside the live client.");
    var point=new POINT{X=(int)Math.Round(l+w/2),Y=(int)Math.Round(t+h/2)};
    Require(OwnedHit(root,pid,point),"Pulse manager action is covered or outside the owned root.");
    return point;
  }
  public static POINT HoverPulseManager(IntPtr root,uint pid,double l,double t,double w,double h){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      var point=PulseManagerPoint(root,pid,l,t,w,h);
      Require(SetCursorPos(point.X,point.Y),"Pulse manager cursor move failed.");
      return point;
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  public static void ClickPulseManager(IntPtr root,uint pid,double l,double t,double w,double h,int x,int y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
    try{
      var point=PulseManagerPoint(root,pid,l,t,w,h);
      Require(point.X==x&&point.Y==y,"Pulse manager button moved after hover attestation.");
      ClickPoint(root,pid,point,stillMapped:()=>{
        var fresh=PulseManagerPoint(root,pid,l,t,w,h);
        return fresh.X==x&&fresh.Y==y;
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

$roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DKDS Disposable Electron Algorithm Witness',[IntPtr]::Zero))
if($roots.Count -ne 1){throw 'Unique exact disposable Electron main root required.'}
$root=$roots[0]
# Actual native accessibility discovery for the exact ordinary plugin Install CTA,
# never an Invoke pattern, generic caption, or renderer-supplied coordinate.
if($Action -in @('Install','Confirm','Retry')){
  $label=if($Action -ceq 'Confirm'){'更新插件'}elseif($Action -ceq 'Retry'){'应用更新'}else{'安装插件'}
  $cache=@{}
  function Is-InstallFixtureProcess([int]$PidValue){
    if($PidValue -eq $OwnerPid){return $true}
    if($PidValue -le 0){return $false}
    if($cache.ContainsKey($PidValue)){return $cache[$PidValue]}
    $cursor=$PidValue
    for($i=0;$i -lt 8;$i++){
      $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
      if(!$proc -or $proc.Name -ine 'electron.exe' -or !$proc.ParentProcessId){break}
      $cursor=[int]$proc.ParentProcessId
      if($cursor -eq $OwnerPid){$cache[$PidValue]=$true;return $true}
    }
    $cache[$PidValue]=$false;return $false
  }
  $allButtons=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
  $script:actionShape="unread"
  $query=[Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label))
  function Find-InstallAction {
    $uia=[Windows.Automation.AutomationElement]::FromHandle($root)
    if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $root.ToInt64()){throw 'Plugin Install root identity mismatch.'}
    $candidates=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
    $count=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,$allButtons)).Count
    $shape='buttons='+$count+';exact='+$candidates.Count
    if($candidates.Count -eq 1){$row=$candidates[0].Current;$shape+=';owned='+[bool](Is-InstallFixtureProcess $row.ProcessId)+';enabled='+[bool]$row.IsEnabled+';offscreen='+[bool]$row.IsOffscreen}
    $script:actionShape=$shape
    if($candidates.Count -gt 1){throw 'Ambiguous exact ordinary plugin Install CTA.'}
    if($candidates.Count -eq 0){return $null}
    $button=$candidates[0];$row=$button.Current
    if(!(Is-InstallFixtureProcess $row.ProcessId) -or $row.IsOffscreen -or !$row.IsEnabled -or $row.Name -cne $label){return $null}
    return $button
  }
  function Install-OwnsPoint($button,[int]$x,[int]$y){
    $id=($button.GetRuntimeId() -join ',')
    if(!$id){return $false}
    $hit=[Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($x,$y))
    $walker=[Windows.Automation.TreeWalker]::RawViewWalker
    for($i=0;$i -lt 8 -and $null -ne $hit;$i++){
      if(($hit.GetRuntimeId() -join ',') -ceq $id){return (Is-InstallFixtureProcess $hit.Current.ProcessId)}
      $hit=$walker.GetParent($hit)
    }
    return $false
  }
  $phase='manager-focus'
  try{
    [FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid)
    $deadline=[DateTime]::UtcNow.AddSeconds(12)
    do{
      $phase='exact-accessible-manager-button'
      $button=Find-InstallAction
      if($button){
        $rect=$button.Current.BoundingRectangle
        if(!$rect.IsEmpty){
          $phase='manager-hover'
          $point=[FollowerNativeInput]::HoverPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
          Start-Sleep -Milliseconds 250
          # Hover or rendering can replace the node. Re-discover the exact
          # action and prove the live hit is that action before physical click.
          $phase='manager-current-ui-hit'
          $fresh=Find-InstallAction
          if($fresh){
            $now=$fresh.Current.BoundingRectangle
            if(!$now.IsEmpty -and [Math]::Abs(($now.Left+$now.Width/2)-$point.X) -le .5 -and [Math]::Abs(($now.Top+$now.Height/2)-$point.Y) -le .5 -and (Install-OwnsPoint $fresh $point.X $point.Y)){
              $phase='manager-physical-click'
              [FollowerNativeInput]::ClickPulseManager($root,[uint32]$OwnerPid,$now.Left,$now.Top,$now.Width,$now.Height,$point.X,$point.Y)
              Write-Output 'DKDS_ELECTRON_ALGORITHM_ACTION=exact-accessible-physical-click'
              exit 0
            }
          }
        }
      }
      Start-Sleep -Milliseconds 120
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Exact current ordinary plugin Install CTA not physically hittable.'
  }catch{
    Write-Output ('DKDS_ELECTRON_ALGORITHM_FAILURE='+$phase+';'+$script:actionShape+';class='+$_.Exception.GetType().Name)
    exit 1
  }
}


if($Action -eq 'PickHotZip'){
  $phase='start'
  try{
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=start'
  $phase='dialog'
  $title='选择 DK Data Studio 插件'
  $deadline=[DateTime]::UtcNow.AddSeconds(15)
  do{
    $dialogs=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
    if($dialogs.Count -gt 1){throw 'Multiple owned local picker dialogs.'}
    if($dialogs.Count -eq 1){break}
    Start-Sleep -Milliseconds 80
  }while([DateTime]::UtcNow -lt $deadline)
  if($dialogs.Count -ne 1){throw 'Expected exact owned local picker or no-op dialog.'}
  $dialog=$dialogs[0]
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=owned-dialog'
  $phase='uia-root'
  $ae=[Windows.Automation.AutomationElement]::FromHandle($dialog)
  if($ae.Current.ProcessId -ne $OwnerPid){throw 'Owned picker identity changed.'}
  $phase='fixture-path'
  $fixture=[IO.Path]::GetFullPath($Profile)
  $p=[IO.Path]::GetFileName($fixture);$directory=[IO.Path]::GetDirectoryName($fixture)
  if($Stage -cnotin @('bad','good') -or $p -cne ($Stage+'.dkplugin') -or
    [IO.Path]::GetDirectoryName($directory) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or
    [IO.Path]::GetFileName($directory) -cnotmatch '^dkds-hot-proof-[a-f0-9]{32}$' -or
    !(Test-Path -LiteralPath $fixture -PathType Leaf)){throw 'Invalid fixed disposable ZIP path.'}
  $phase='filename-edit'
  $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
  # IFileOpenDialog can appear before accessibility controls initialize.
  # Poll bounded live snapshots; only the File name control in the exact
  # owned dialog is eligible. A native HWND identity is a second narrow
  # verifier when UIA reports an unlabelled nested edit.
  $label=@('File name:','File name','文件名:','文件名：','文件名')
  $until=[DateTime]::UtcNow.AddSeconds(8)
  $edit=@()
  $total=0;$visible=0;$knownId=0;$labelled=0;$combo=0;$nativeFound=0;$snapError=0
  do {
    try {
      $verifyRoot=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
      if($verifyRoot.Count -ne 1 -or $verifyRoot[0] -ne $dialog){throw 'Owned file chooser changed.'}
      $hwnd=[FollowerNativeInput]::OwnedFileNameEdit($root,$dialog,[uint32]$OwnerPid)
      if($hwnd -ne [IntPtr]::Zero){
        $phase='native-keyboard'
        Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=native-filename'
        [FollowerNativeInput]::TypeOwnedFileAndOpen($root,$dialog,$hwnd,[uint32]$OwnerPid,$fixture)
        Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=native-keyboard'
        exit 0
      }
      $nodes=@($ae.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
      if($nodes.Count -gt 160){throw 'Unexpected native edit count.'}
      $total=$nodes.Count;$visible=0;$knownId=0;$labelled=0;$combo=0;$nativeFound=0
      $candidates=@()
      foreach($el in $nodes){
        if($el.Current.ProcessId -ne $OwnerPid -or !$el.Current.IsEnabled -or $el.Current.IsOffscreen){continue}
        $visible++
        $id=[string]$el.Current.AutomationId
        $isKnown=$id -cin @('1001','1148','1000')
        if($isKnown){$knownId++}
        $hasLabel=$el.Current.Name -cin $label
        if($hasLabel){$labelled++}
        $nested=$false
        $parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($el)
        for($i=0;$null -ne $parent -and $i -lt 5;$i++){
          if($parent.Current.ProcessId -ne $OwnerPid -or $parent.Current.NativeWindowHandle -eq $dialog.ToInt64()){break}
          if($parent.Current.AutomationId -ceq '1148' -and
             $parent.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox){$nested=$true;break}
          $parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($parent)
        }
        if($nested){$combo++}
        if($hasLabel -or ($isKnown -and ($nested -or $id -ceq '1148'))){$candidates+=,$el}
      }
      $hwnd=[FollowerNativeInput]::OwnedFileNameEdit($root,$dialog,[uint32]$OwnerPid)
      if($hwnd -ne [IntPtr]::Zero){
        $nativeFound=1
        $nativeEdit=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if($nativeEdit.Current.ProcessId -eq $OwnerPid -and $nativeEdit.Current.IsEnabled -and
           !$nativeEdit.Current.IsOffscreen -and $nativeEdit.Current.ControlType -eq [Windows.Automation.ControlType]::Edit){
          if($candidates.Count -eq 0){$candidates=@($nativeEdit)}
          elseif($candidates.Count -eq 1 -and $candidates[0].Current.NativeWindowHandle -ne 0 -and
            $candidates[0].Current.NativeWindowHandle -ne $hwnd.ToInt64()){throw 'Native and accessibility filename identities differ.'}
        }
      }
      if($candidates.Count -eq 1){$edit=$candidates;break}
    }catch{if($phase -eq 'native-keyboard'){throw};$snapError=1}
    Start-Sleep -Milliseconds 180
  } while([DateTime]::UtcNow -lt $until)
  Write-Output ('DKDS_HOT_PICKER_EDIT_SHAPE='+$total+','+$visible+','+$knownId+','+$labelled+','+$combo+','+$nativeFound+','+$snapError)
  if($edit.Count -ne 1){throw 'Expected unique native file name edit.'}
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=filename-edit'
  $phase='filename-value'
  $pattern=$null
  if(-not $edit[0].TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){throw 'File selector is not writable.'}
  $recheck=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
  if($recheck.Count -ne 1 -or $recheck[0] -ne $dialog){throw 'Owned chooser changed before selecting ZIP.'}
  $pattern.SetValue($fixture)
  if($pattern.Current.Value -cne $fixture){throw 'File selector did not retain exact ZIP path.'}
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=filename-value'
  $phase='open-button'
  $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
  $nodes=@($ae.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
  if($nodes.Count -gt 160){throw 'Unexpected native button count.'}
  $open=@($nodes | Where-Object {$_.Current.ProcessId -eq $OwnerPid -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen -and
      $_.Current.AutomationId -ceq '1' -and
      ([string]$_.Current.Name).Replace('&','') -cin @('Open','打开','打开(O)','Open(O)')})
  if($open.Count -ne 1){throw 'Expected unique native Open button.'}
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=open-button'
  $phase='open-invoke'
  $invoke=$null
  if(!$open[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){throw 'Native Open action unavailable.'}
  $recheck=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
  if($recheck.Count -ne 1 -or $recheck[0] -ne $dialog){throw 'Owned chooser changed before Open.'}
  $invoke.Invoke()
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=open-invoke'
  exit 0
  }catch{
    Write-Output ('DKDS_HOT_PICKER_PICKER_FAILURE='+$phase)
    exit 1
  }
}
