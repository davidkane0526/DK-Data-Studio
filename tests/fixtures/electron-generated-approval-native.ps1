param(
 [Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('OpenMcp','StartMcp','StopMcp','OpenManager','PickBaseline','CancelPicker','ConfirmBaseline','CancelGenerated','AcceptGenerated','NoGenerated','Close')][string]$Action,
 [string]$PackagePath,[string]$Digest
)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/feat/electron-generated-approval-proof'){throw 'Disposable hosted Windows only.'}
$script:ProofPhase='setup-assembly'
$script:ProofFacts=[ordered]@{owner=0;root=0;candidate=0;geometry=0;refreshed=0;stable=0;pointOwned=0;runtimeMatch=0;hit=0;clicked=0;presenceVisible=0;settings=0;statusStopped=0;statusError=0;fieldId=0;fieldName=0;maskedEdit=0;fieldEnabled=0;pattern=0;readOnly=0;remote=0;remotePattern=0;remoteBlank=0;valueSet=0;start=0;stop=0;close=0;overlayVisible=0;managerVisible=0;menuVisible=0;idMatch=0}
function Fact([string]$name,$value){
 if(!$script:ProofFacts.Contains($name)){throw 'Invalid closed proof fact.'}
 $script:ProofFacts[$name]=[int][bool]$value
}
function NativeTransient($record){
 $err=$record.Exception
 for($i=0;$i -lt 5 -and $err;$i++){
  if($err.GetType().FullName -ceq 'System.Windows.Automation.ElementNotAvailableException'){return $true}
  $err=$err.InnerException
 }
 return $false
}
function NativeDiagnostic{
 $phase=$script:ProofPhase
 if($phase -cnotin @('setup-assembly','setup-csharp','setup-owner','setup-root','dispatch','manage-menu','settings-menu','settings-ready','settings-stopped','token-field','token-pattern','remote-field','token-value','start-click','stop-ready','settings-close','stop-click','window-close','manual-manager','manual-picker','manual-confirm','generated-review','no-generated','settings-hidden','manual-manager-overlay','manual-manage-trigger','manual-manager-item','manual-install-cta','mcp-visual-idle','manual-picker-root','manual-picker-file-edit','manual-picker-value','manual-picker-open','manual-picker-cancel','manual-picker-cancel-await','manual-picker-native-file','manual-picker-native-cancel')){$phase='unknown'}
 $bits=@(foreach($key in $script:ProofFacts.Keys){$key+'='+[int][bool]$script:ProofFacts[$key]})
 Write-Output ('GENERATED_NATIVE_DIAGNOSTIC='+$Action+':phase='+$phase+':'+($bits -join ','))
}
Write-Output ('GENERATED_NATIVE_INPUT='+$Action+':begin')
try{
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$script:ProofPhase='setup-csharp'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
public static class GeneratedProofInput {
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
 [StructLayout(LayoutKind.Sequential)] struct RECT { public int L,T,R,B; }
 [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSE mouse; }
 delegate bool EnumProc(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumProc cb,IntPtr p);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint n,INPUT[] input,int size);
 [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
 static bool Owned(IntPtr h,uint pid){uint actual;return h!=IntPtr.Zero&&GetWindowThreadProcessId(h,out actual)!=0&&actual==pid;}
 static bool Live(IntPtr h,uint pid){return Owned(h,pid)&&IsWindowVisible(h)&&IsWindowEnabled(h);}
 static string Caption(IntPtr h,bool cls){var s=new StringBuilder(256);if(cls)GetClassName(h,s,s.Capacity);else GetWindowText(h,s,s.Capacity);return s.ToString();}
 static void Require(bool ok,string why){if(!ok)throw new InvalidOperationException(why);}
 public static IntPtr[] Roots(uint pid,string title,IntPtr owner,string mode){
  var rows=new List<IntPtr>();EnumWindows((h,_)=>{
   if(!Owned(h,pid)||!IsWindowVisible(h)||Caption(h,false)!=title)return true;
   var o=GetWindow(h,4);var c=Caption(h,true);
   if((mode=="main"&&o==IntPtr.Zero&&c=="Chrome_WidgetWin_1")||
      (mode=="review"&&o==owner&&c=="Chrome_WidgetWin_1")||
      (mode=="picker"&&o==owner&&c=="#32770"))rows.Add(h);
   return true;
  },IntPtr.Zero);return rows.ToArray();
 }
 // Only closed classifications for windows belonging to this PID or having
 // the exact main HWND as direct owner. Never return captions or strangers.
 static int Bucket(int count){return Math.Min(count,2);}
 public static string PickerShape(uint pid,IntPtr owner,string title){
  int same=0,sameDialog=0,parented=0,parentedDialog=0,exactTitle=0,openTitle=0,exactParentTitle=0,foreignParented=0,expected=0,fg=0;
  EnumWindows((h,_)=>{
   if(!IsWindowVisible(h))return true;
   bool samePid=Owned(h,pid),parent=GetWindow(h,4)==owner;
   if(!samePid&&!parent)return true;
   bool dlg=Caption(h,true)=="#32770";string caption=Caption(h,false);
   if(samePid){same++;if(dlg)sameDialog++;}
   if(parent){parented++;if(dlg)parentedDialog++;if(!samePid)foreignParented++;}
   if(caption==title){exactTitle++;if(parent)exactParentTitle++;}
   if(caption=="Open"||caption=="打开")openTitle++;
   if(samePid&&parent&&dlg&&caption==title){expected++;if(GetForegroundWindow()==h)fg++;}
   return true;
  },IntPtr.Zero);
  return "samePid="+Bucket(same)+",sameDialog="+Bucket(sameDialog)+",parented="+Bucket(parented)+",parentedDialog="+Bucket(parentedDialog)+
   ",exactTitle="+Bucket(exactTitle)+",openTitle="+Bucket(openTitle)+",exactParentTitle="+Bucket(exactParentTitle)+",foreignParented="+Bucket(foreignParented)+
   ",expected="+Bucket(expected)+",foregroundExpected="+Bucket(fg)+",ownerDisabled="+(OwnerDisabled(owner,pid)?1:0);
 }
 public static int ReviewCount(uint pid,string title){int n=0;EnumWindows((h,_)=>{if(Owned(h,pid)&&IsWindowVisible(h)&&Caption(h,false)==title)n++;return true;},IntPtr.Zero);return n;}
 public static bool OwnerDisabled(IntPtr owner,uint pid){return Owned(owner,pid)&&IsWindowVisible(owner)&&!IsWindowEnabled(owner);}
 public static void Focus(IntPtr root,uint pid){
  for(int i=0;i<20;i++){Require(Live(root,pid),"Exact input owner changed.");if(GetForegroundWindow()==root)return;
   if(i%5==0){if(i>0)BringWindowToTop(root);SetForegroundWindow(root);}Thread.Sleep(100);}
  Require(Live(root,pid)&&GetForegroundWindow()==root,"Exact owner did not focus.");
 }
 static bool Hit(IntPtr root,uint pid,POINT p){return Live(root,pid)&&GetForegroundWindow()==root&&GetAncestor(WindowFromPoint(p),2)==root;}
 public static POINT Hover(IntPtr root,uint pid,double l,double t,double w,double h){
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
  try{RECT r=new RECT();Require(Live(root,pid)&&GetForegroundWindow()==root&&GetWindowRect(root,out r),"Exact native root changed.");
   Require(w>=8&&h>=8&&l>=r.L&&t>=r.T&&l+w<=r.R&&t+h<=r.B,"Unsafe UIA geometry.");
   var p=new POINT{X=(int)Math.Round(l+w/2),Y=(int)Math.Round(t+h/2)};
   Require(Hit(root,pid,p)&&SetCursorPos(p.X,p.Y),"Exact hit unavailable.");return p;
  }finally{SetThreadDpiAwarenessContext(old);}
 }
 public static void Click(IntPtr root,uint pid,POINT p,IntPtr owner,bool review){
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
  try{
   Require(Hit(root,pid,p),"Exact foreground hit changed.");
   if(review)Require(Owned(owner,pid)&&GetWindow(root,4)==owner&&Caption(root,true)=="Chrome_WidgetWin_1"&&!IsWindowEnabled(owner),"Native review no longer parented.");
   Require(SetCursorPos(p.X,p.Y)&&Hit(root,pid,p),"Exact input hit changed.");
   var input=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
   Require(SendInput(2,input,Marshal.SizeOf(typeof(INPUT)))==2,"Physical click not sent.");
  }finally{SetThreadDpiAwarenessContext(old);}
 }
 // Same exact common-dialog filename control witness used by the proven
 // stock native picker, with the Electron configured parent/title scope.
 static bool ExactPickerIdentity(IntPtr root,IntPtr dialog,uint pid){
  return OwnerDisabled(root,pid)&&Live(dialog,pid)&&GetWindow(dialog,4)==root&&
   Caption(dialog,true)=="#32770"&&Caption(dialog,false)=="选择 DK Data Studio 插件";
 }
 static void ClickExactPickerChild(IntPtr root,IntPtr dialog,IntPtr target,uint pid,POINT point,Func<bool> stillExact){
  Require(ExactPickerIdentity(root,dialog,pid)&&stillExact()&&WindowFromPoint(point)==target&&Hit(dialog,pid,point),"Exact native picker child hit changed.");
  Require(SetCursorPos(point.X,point.Y)&&ExactPickerIdentity(root,dialog,pid)&&stillExact()&&WindowFromPoint(point)==target&&Hit(dialog,pid,point),"Exact native picker input target moved.");
  var input=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
  Require(SendInput(2,input,Marshal.SizeOf(typeof(INPUT)))==2,"Physical picker click not sent.");
 }
 public static IntPtr OwnedPickerCancel(IntPtr root,IntPtr dialog,uint pid){
  if(!ExactPickerIdentity(root,dialog,pid))return IntPtr.Zero;
  var matches=new List<IntPtr>();int total=0;bool limited=false;
  EnumChildWindows(dialog,(h,_)=>{
   if(++total>512){limited=true;return false;}
   if(!Live(h,pid)||Caption(h,true)!="Button"||GetDlgCtrlID(h)!=2)return true;
   string name=Caption(h,false).Replace("&","");
   if(name=="Cancel"||name=="取消"||name=="Cancel(C)"||name=="取消(C)")matches.Add(h);
   return true;
  },IntPtr.Zero);
  return !limited&&matches.Count==1?matches[0]:IntPtr.Zero;
 }
 public static void ClickOwnedPickerCancel(IntPtr root,IntPtr dialog,IntPtr button,uint pid){
  Require(OwnedPickerCancel(root,dialog,pid)==button&&button!=IntPtr.Zero,"Exact native cancel control unavailable.");
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Native cancel DPI unavailable.");
  try{
   Focus(dialog,pid);RECT area=new RECT();
   Require(GetWindowRect(button,out area)&&area.R-area.L>=4&&area.B-area.T>=4,"Native cancel bounds unavailable.");
   var point=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
   ClickExactPickerChild(root,dialog,button,pid,point,()=>OwnedPickerCancel(root,dialog,pid)==button);
  }finally{SetThreadDpiAwarenessContext(old);}
 }
  public static IntPtr OwnedFileNameEdit(IntPtr root,IntPtr dialog,uint pid){
    if(!ExactPickerIdentity(root,dialog,pid))return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!Live(h,pid)||Caption(h,true)!="Edit")return true;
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
      Focus(dialog,pid);
      RECT area=new RECT();Require(GetWindowRect(edit,out area)&&area.R-area.L>=4&&area.B-area.T>=4,"Native filename edit unavailable.");
      var point=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
      Require(WindowFromPoint(point)==edit&&OwnedFileNameEdit(root,dialog,pid)==edit,"Native filename edit not at input point.");
      ClickExactPickerChild(root,dialog,edit,pid,point,()=>OwnedFileNameEdit(root,dialog,pid)==edit);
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

}
'@
$script:ProofPhase='setup-owner'
$ownerEntry=Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerPid"
if(!$ownerEntry -or !$ownerEntry.ExecutablePath -or $ownerEntry.Name -ine 'electron.exe'){throw 'Exact disposable Electron process unavailable.'}
Fact 'owner' $true
$binary=[IO.Path]::GetFullPath($ownerEntry.ExecutablePath)
$ownerStart=$ownerEntry.CreationDate
$cache=@{}
function Is-Owned([int]$id){
 if($id -eq $OwnerPid){return $true}
 if($id -le 0){return $false}
 if($cache.ContainsKey($id)){return $cache[$id]}
 $cursor=$id
 for($i=0;$i -lt 8;$i++){
  $entry=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
  if(!$entry -or !$entry.ExecutablePath -or $entry.ExecutablePath -ine $binary -or !$entry.ParentProcessId){break}
  $cursor=[int]$entry.ParentProcessId
  if($cursor -eq $OwnerPid){$cache[$id]=$true;return $true}
 }
 $cache[$id]=$false;return $false
}
function Wait-Exact([scriptblock]$probe,[int]$seconds=30){
 $end=[DateTime]::UtcNow.AddSeconds($seconds)
 do{try{$result=& $probe;if($result){return $result}}catch{if(!(NativeTransient $_)){throw}};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $end)
 throw 'Exact visible proof evidence timed out.'
}
$script:ProofPhase='setup-root'
$root=Wait-Exact {
 $roots=@([GeneratedProofInput]::Roots([uint32]$OwnerPid,'DK Data Studio',[IntPtr]::Zero,'main'))
 if($roots.Count -gt 1){throw 'Ambiguous main roots.'};if($roots.Count -eq 1){return $roots[0]}
} 40
Fact 'root' $true
function RootElement([IntPtr]$h){
 $el=[Windows.Automation.AutomationElement]::FromHandle($h)
 if($el.Current.ProcessId -ne $OwnerPid -or $el.Current.NativeWindowHandle -ne $h.ToInt64()){throw 'Exact UIA root changed.'}
 return $el
}
function Nodes($el,[int]$limit=8000){
 $rows=@($el.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
 if($rows.Count -gt $limit){throw 'Proof UI inventory exceeded bound.'}
 foreach($node in $rows){try{$c=$node.Current;if((Is-Owned $c.ProcessId) -and !$c.IsOffscreen){$node}}catch{if(!(NativeTransient $_)){throw}}}
}
function Controls($nodes,[string[]]$names){
 @($nodes | Where-Object {$_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -cin $names -and
  ($_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -or $_.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem)})
}
function Unique($rows){$rows=@($rows);if($rows.Count -gt 1){throw 'Ambiguous exact control.'};if($rows.Count -eq 1){return $rows[0]}}
function MainButton([string[]]$names){Unique (Controls (Nodes (RootElement $root)) $names)}
function Hit($target,$point){
 $rid=$target.GetRuntimeId()-join ','
 if(!$rid){return $false}
 $node=[Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($point.X,$point.Y))
 for($i=0;$i -lt 8 -and $node;$i++){
  $owned=Is-Owned $node.Current.ProcessId
  if($owned){Fact 'pointOwned' $true}
  if(($node.GetRuntimeId()-join ',') -ceq $rid){Fact 'runtimeMatch' $true;return $owned}
  $node=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
 }
 return $false
}
function Click([IntPtr]$h,[scriptblock]$find,[bool]$review=$false){
 [GeneratedProofInput]::Focus($h,[uint32]$OwnerPid)
 Fact 'candidate' $false;Fact 'geometry' $false;Fact 'hit' $false;Fact 'clicked' $false
 Fact 'refreshed' $false;Fact 'stable' $false;Fact 'pointOwned' $false;Fact 'runtimeMatch' $false;Fact 'idMatch' $false
 $end=[DateTime]::UtcNow.AddSeconds(18)
 do{
  try{
   $el=& $find
   if($el){
    Fact 'candidate' $true
    $rect=$el.Current.BoundingRectangle
    if(!$rect.IsEmpty){
     Fact 'geometry' $true
     $pt=[GeneratedProofInput]::Hover($h,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
     Start-Sleep -Milliseconds 220
     $fresh=& $find
     if($fresh){
      Fact 'refreshed' $true
      $r=$fresh.Current.BoundingRectangle
      $stable=(!$r.IsEmpty -and [Math]::Abs(($r.Left+$r.Width/2)-$pt.X) -le .5 -and [Math]::Abs(($r.Top+$r.Height/2)-$pt.Y) -le .5)
      if($stable){Fact 'stable' $true}
      if($stable -and (Hit $fresh $pt)){
       Fact 'hit' $true
       [GeneratedProofInput]::Click($h,[uint32]$OwnerPid,$pt,$root,$review);Fact 'clicked' $true;return
      }
     }
    }
   }
  }catch{if(!(NativeTransient $_)){throw}}
  Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 throw 'Exact visual target not physically hittable.'
}
# Existing AI/MCP presentation is full-window for 20s idle + 700ms fade.
# UIA can report the accessible drawing instead of the toolbar underneath.
# No command is sent while this pure observation remains visibly active.
function McpPresenceVisible{
 $names=@(Nodes (RootElement $root)|ForEach-Object {([string]$_.Current.Name).Trim()})
 $visible=(@($names|Where-Object {$_ -cmatch '^MCP · [A-Za-z0-9_.:-]{1,100} · '}).Count -gt 0)
 Fact 'presenceVisible' $visible
 return $visible
}
function AwaitMcpVisualIdle{
 $script:ProofPhase='mcp-visual-idle'
 $null=Wait-Exact {if(!(McpPresenceVisible)){return $true}} 5
}
function OpenMcp {
 if($Action -ceq 'StopMcp'){AwaitMcpVisualIdle}
 if(MainButton @('启动 MCP','Start MCP')){Fact 'settings' $true;return}
 $script:ProofPhase='manage-menu'
 Click $root {MainButton @('软件管理 ▾','软件管理')}
 $script:ProofPhase='settings-menu'
 Click $root {MainButton @('AI Agent / MCP…','AI Agent / MCP...')}
 $script:ProofPhase='settings-ready'
 $null=Wait-Exact {MainButton @('启动 MCP','Start MCP')} 30
 Fact 'settings' $true
}
function McpCloseControl {
 $heads=@(Nodes (RootElement $root)|Where-Object {([string]$_.Current.Name).Trim() -ceq 'AI Agent / MCP'})
 foreach($head in $heads){
  $node=$head
  for($i=0;$i -lt 8 -and $node;$i++){
   $desc=@($node.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 250){break}
   $owned=@($desc|Where-Object {(Is-Owned $_.Current.ProcessId) -and !$_.Current.IsOffscreen})
   $names=@($owned|ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -ccontains '访问 Token' -and $names -ccontains '启动 MCP'){
    $close=Unique (Controls $owned @('关闭'))
    if($close){return $close}
   }
   $node=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
  }
 }
}
function McpOverlayPresent{
 $names=@(Nodes (RootElement $root)|ForEach-Object {([string]$_.Current.Name).Trim()})
 $visible=($names -ccontains 'AI Agent / MCP' -or $names -ccontains '访问 Token' -or $names -ccontains '启动 MCP' -or $names -ccontains 'Start MCP')
 Fact 'overlayVisible' $visible
 return $visible
}
function CloseMcpSettings {
 $script:ProofPhase='settings-close'
 Click $root { $control=McpCloseControl;if($control){Fact 'close' $true;return $control} }
 $script:ProofPhase='settings-hidden'
 $null=Wait-Exact {if(!(McpOverlayPresent)){return $true}} 10
}
function StoppedSettings{
 $names=@(Nodes (RootElement $root)|ForEach-Object {([string]$_.Current.Name).Trim()})
 $stopped=$names -ccontains '未启动'
 Fact 'statusStopped' $stopped
 Fact 'statusError' (@($names|Where-Object {$_ -clike '未启动 ·*' -or $_ -clike '状态不可用：*'}).Count -gt 0)
 return $stopped
}
function TokenField{
 $nodes=@(Nodes (RootElement $root))
 Fact 'fieldId' (@($nodes|Where-Object {$_.Current.AutomationId -ceq 'dkaiMcpToken'}).Count -eq 1)
 $field=Unique @($nodes|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -ceq '访问 Token'})
 Fact 'fieldName' ([bool]$field)
 if(!$field){return}
 Fact 'maskedEdit' $field.Current.IsPassword
 Fact 'fieldEnabled' $field.Current.IsEnabled
 if($field.Current.IsPassword -and $field.Current.IsEnabled){return $field}
}
function MainNamedControl([string]$id,[string[]]$names){
 # Browser accessibility may omit the DOM id. Prefer the exact id if
 # present; otherwise one exact label/role with an empty id is required.
 $matches=@(Controls (Nodes (RootElement $root)) $names)
 $identity=@($matches|Where-Object {$_.Current.AutomationId -ceq $id})
 if($identity.Count){Fact 'idMatch' $true;return (Unique $identity)}
 $unidentified=@($matches|Where-Object {!$_.Current.AutomationId})
 return (Unique $unidentified)
}
function OpenManager {
 AwaitMcpVisualIdle
 $script:ProofPhase='manual-manager-overlay'
 $null=Wait-Exact {if(!(McpOverlayPresent)){return $true}} 10
 $install=MainNamedControl 'pluginManagerInstallBtn' @('安装插件')
 Fact 'managerVisible' ([bool]$install)
 if($install){return}
 $item=MainNamedControl 'pluginManagerBtn' @('插件管理')
 Fact 'menuVisible' ([bool]$item)
 if(!$item){
  $script:ProofPhase='manual-manage-trigger'
  Click $root {MainNamedControl 'manageMenuBtn' @('软件管理 ▾','软件管理')}
 }
 $script:ProofPhase='manual-manager-item'
 Click $root { $item=MainNamedControl 'pluginManagerBtn' @('插件管理');if($item){Fact 'menuVisible' $true;return $item} }
 $null=Wait-Exact {MainNamedControl 'pluginManagerInstallBtn' @('安装插件')} 30
 Fact 'managerVisible' $true
}
function ReviewRoot {
 $all=[GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,'确认安装生成插件')
 if($all -gt 1){throw 'Multiple native generated reviews.'}
 $rs=@([GeneratedProofInput]::Roots([uint32]$OwnerPid,'确认安装生成插件',$root,'review'))
 if($all -eq 1 -and $rs.Count -ne 1){throw 'Generated review not parented to exact main owner.'}
 if($rs.Count -eq 1 -and [GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){return $rs[0]}
}
function ReviewButton([IntPtr]$h,[string]$choice){
 if((ReviewRoot) -ne $h){return}
 $rows=@(Nodes (RootElement $h) 160)
 $names=@($rows | ForEach-Object {([string]$_.Current.Name).Trim()})
 # The exact shared confirm-window renders each metadata label/value in
 # separate accessible elements. No main-page button can answer this modal.
 foreach($expected in @('确认安装生成插件','插件','Generated Approval Proof v1.0.1','ID','org.example.generated-approval-proof','当前版本','1.0.0','SHA-256',$Digest,'该插件包含可执行 JavaScript，可访问工作区。仅安装你信任的代码。')){
  if($names -cnotcontains $expected){return}
 }
 $yes=Unique @(Controls $rows @('安装')|Where-Object {!$_.Current.AutomationId -or $_.Current.AutomationId -ceq 'confirmAccept'})
 $no=Unique @(Controls $rows @('取消')|Where-Object {!$_.Current.AutomationId -or $_.Current.AutomationId -ceq 'confirmCancel'})
 if(!$yes -or !$no){return}
 if($yes.Current.BoundingRectangle.IntersectsWith($no.Current.BoundingRectangle)){throw 'Framework review controls overlap.'}
 if($choice -ceq '安装'){return $yes};return $no
}
$script:PickerControlFacts=[ordered]@{editSeen=0;editLabel=0;editKnownId=0;editNested=0;editCandidate=0;openCandidate=0;cancelCandidate=0;nativeEdit=0;nativeCancel=0}
function PickerDiagnostic{
 # No captions, UIA names, edit values, paths, or tokens enter output.
 $shape=[GeneratedProofInput]::PickerShape([uint32]$OwnerPid,$root,'选择 DK Data Studio 插件')
 $controls=@(foreach($key in $script:PickerControlFacts.Keys){$key+'='+[Math]::Min([int]$script:PickerControlFacts[$key],2)})
 Write-Output ('GENERATED_PICKER_DIAGNOSTIC='+$Action+':'+$shape+','+($controls -join ','))
}
function ExactPicker{
 $rs=@([GeneratedProofInput]::Roots([uint32]$OwnerPid,'选择 DK Data Studio 插件',$root,'picker'))
 if($rs.Count -gt 1){throw 'Ambiguous native picker.'}
 if($rs.Count -eq 1){return $rs[0]}
}
function PickerFilenameEdit([IntPtr]$dlg){
 $rows=@(Nodes (RootElement $dlg) 400)
 $answer=@()
 foreach($key in @('editSeen','editLabel','editKnownId','editNested','editCandidate')){$script:PickerControlFacts[$key]=0}
 foreach($el in $rows){
  $current=$el.Current
  if(!$current.IsEnabled -or $current.ControlType -ne [Windows.Automation.ControlType]::Edit){continue}
  $script:PickerControlFacts.editSeen++
  $known=$current.AutomationId -cin @('1001','1148','1000')
  $label=$current.Name -cin @('File name:','File name','文件名:','文件名：','文件名')
  if($known){$script:PickerControlFacts.editKnownId++}
  if($label){$script:PickerControlFacts.editLabel++}
  $nested=$false;$parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($el)
  for($i=0;$i -lt 5 -and $parent;$i++){
   if($parent.Current.ProcessId -ne $OwnerPid -or $parent.Current.NativeWindowHandle -eq $dlg.ToInt64()){break}
   if($parent.Current.AutomationId -ceq '1148' -and $parent.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox){$nested=$true;break}
   $parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($parent)
  }
  if($nested){$script:PickerControlFacts.editNested++}
  if($label -or ($known -and ($nested -or $current.AutomationId -ceq '1148'))){$answer+=,$el}
 }
 $script:PickerControlFacts.editCandidate=$answer.Count
 Unique $answer
}
function PickerButton([IntPtr]$dlg,[string]$choice){
 if((ExactPicker) -ne $dlg){return}
 $wantedId=if($choice -ceq 'open'){'1'}else{'2'}
 $names=if($choice -ceq 'open'){@('Open','打开','打开(O)','Open(O)')}else{@('Cancel','取消','Cancel(C)','取消(C)')}
 $matches=@(Nodes (RootElement $dlg) 400|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and
  $_.Current.AutomationId -ceq $wantedId -and ([string]$_.Current.Name).Replace('&','') -cin $names})
 if($choice -ceq 'open'){$script:PickerControlFacts.openCandidate=$matches.Count}else{$script:PickerControlFacts.cancelCandidate=$matches.Count}
 Unique $matches
}
function BaselineConfirm {
 $rows=@(Nodes (RootElement $root))
 $heads=@($rows|Where-Object {([string]$_.Current.Name).Trim() -ceq 'org.example.generated-approval-proof'})
 foreach($head in $heads){
  $node=$head
  for($i=0;$i -lt 8 -and $node;$i++){
   $desc=@($node.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 160){break}
   $owned=@($desc|Where-Object {(Is-Owned $_.Current.ProcessId) -and !$_.Current.IsOffscreen})
   $names=@($owned|ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -ccontains 'Generated Approval Proof v1.0.0' -and $names -ccontains 'org.example.generated-approval-proof' -and
      @($names|Where-Object {$_ -clike '*插件包含可执行 JavaScript，并可访问其声明的 DKDS 能力和工作区数据。*'}).Count -gt 0){
    $yes=Unique (Controls $owned @('安装插件'));$no=Unique (Controls $owned @('取消'))
    if($yes -and $no){return $yes}
   }
   $node=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
  }
 }
}
$script:ProofPhase='dispatch'
 switch -CaseSensitive ($Action){
  'OpenMcp' {OpenMcp}
  'StartMcp' {
   OpenMcp
   $script:ProofPhase='settings-stopped'
   $null=Wait-Exact {StoppedSettings} 30
   $script:ProofPhase='token-field'
   $field=Wait-Exact {TokenField}
   if($env:DKDS_GENERATED_PROOF_TOKEN -cnotmatch '^[a-f0-9]{64}$'){throw 'Missing disposable proof token.'}
   $script:ProofPhase='token-pattern'
   $pattern=$null
   $supports=$field.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)
   Fact 'pattern' $supports
   if(!$supports){throw 'Token edit unavailable.'}
   Fact 'readOnly' $pattern.Current.IsReadOnly
   if($pattern.Current.IsReadOnly){throw 'Token edit unavailable.'}
   $script:ProofPhase='token-value'
   $pattern.SetValue($env:DKDS_GENERATED_PROOF_TOKEN)
   Fact 'valueSet' $true
   $script:ProofPhase='start-click'
   Click $root {MainButton @('启动 MCP','Start MCP')}
   Fact 'start' $true
   $script:ProofPhase='stop-ready'
   $null=Wait-Exact {MainButton @('停止','Stop')}
   Fact 'stop' $true
   CloseMcpSettings
  }
  'StopMcp' {OpenMcp;$script:ProofPhase='stop-click';Click $root {MainButton @('停止','Stop')};Fact 'stop' $true;CloseMcpSettings}
  'OpenManager' {OpenManager;$script:ProofPhase='manual-install-cta';Click $root {MainNamedControl 'pluginManagerInstallBtn' @('安装插件')}}
  'PickBaseline' {
   $script:ProofPhase='manual-picker'
   $fixture=[IO.Path]::GetFullPath($PackagePath);$dir=[IO.Path]::GetDirectoryName($fixture)
   if([IO.Path]::GetDirectoryName($dir) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or [IO.Path]::GetFileName($dir) -cnotmatch '^dkds-generated-approval-[a-f0-9]{32}$' -or [IO.Path]::GetFileName($fixture) -cne 'baseline.dkplugin'){throw 'Invalid disposable baseline ZIP path.'}
   $file=Get-Item -LiteralPath $fixture
   if(($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or (Get-FileHash -LiteralPath $fixture -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Digest){throw 'Baseline ZIP identity changed.'}
   $script:ProofPhase='manual-picker-root'
   $dlg=Wait-Exact {ExactPicker}
   if(![GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){throw 'Exact parented picker did not disable main owner.'}
   [GeneratedProofInput]::Focus($dlg,[uint32]$OwnerPid)
   $script:ProofPhase='manual-picker-file-edit'
   $selection=Wait-Exact {
    if((ExactPicker) -ne $dlg){throw 'Exact picker changed before filename selection.'}
    $nativeEdit=[GeneratedProofInput]::OwnedFileNameEdit($root,$dlg,[uint32]$OwnerPid)
    if($nativeEdit -ne [IntPtr]::Zero){$script:PickerControlFacts.nativeEdit=1;return [pscustomobject]@{native=$nativeEdit;uia=$null}}
    $edit=PickerFilenameEdit $dlg
    if($edit){return [pscustomobject]@{native=[IntPtr]::Zero;uia=$edit}}
   }
   if($selection.native -ne [IntPtr]::Zero){
    $script:ProofPhase='manual-picker-native-file'
    [GeneratedProofInput]::TypeOwnedFileAndOpen($root,$dlg,$selection.native,[uint32]$OwnerPid,$fixture)
   }else{
    $edit=$selection.uia
    $script:ProofPhase='manual-picker-value'
    $value=$null
    if(!$edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly){throw 'Native filename edit unavailable.'}
    $value.SetValue($fixture);if($value.Current.Value -cne $fixture){throw 'Wrong native filename value.'}
    $script:ProofPhase='manual-picker-open'
    Click $dlg {PickerButton $dlg 'open'}
   }
  }
  'CancelPicker' {
   # Cleanup only the exact parented picker opened by this disposable proof.
   # A mismatched dialog is never clicked, even if it blocks stopping MCP.
   $script:ProofPhase='manual-picker-cancel'
   $dlg=ExactPicker
   if($dlg){
    if(![GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){throw 'Exact picker parent not disabled.'}
    $nativeCancel=[GeneratedProofInput]::OwnedPickerCancel($root,$dlg,[uint32]$OwnerPid)
    if($nativeCancel -ne [IntPtr]::Zero){
     $script:ProofPhase='manual-picker-native-cancel'
     $script:PickerControlFacts.nativeCancel=1
     [GeneratedProofInput]::ClickOwnedPickerCancel($root,$dlg,$nativeCancel,[uint32]$OwnerPid)
    }else{Click $dlg {PickerButton $dlg 'cancel'}}
    $script:ProofPhase='manual-picker-cancel-await'
    $null=Wait-Exact {if(!(ExactPicker) -and ![GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){return $true}} 8
   }elseif([GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){throw 'Other modal blocks exact picker cleanup.'}
  }
  'ConfirmBaseline' {
   $script:ProofPhase='manual-confirm'
   if([GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,'确认安装生成插件') -ne 0){throw 'Manual picker unexpectedly used generated approval.'}
   Click $root {BaselineConfirm}
  }
  'CancelGenerated' {
   $script:ProofPhase='generated-review'
   if($Digest -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid expected canonical digest.'}
   $dlg=Wait-Exact {ReviewRoot} 30
   # Shared confirm input arms after 350ms from actual window readiness.
   Start-Sleep -Milliseconds 500
   Click $dlg {ReviewButton $dlg '取消'} $true
  }
  'AcceptGenerated' {
   $script:ProofPhase='generated-review'
   if($Digest -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid expected canonical digest.'}
   $dlg=Wait-Exact {ReviewRoot} 30
   # Shared confirm input arms after 350ms from actual window readiness.
   Start-Sleep -Milliseconds 500
   Click $dlg {ReviewButton $dlg '安装'} $true
  }
  'NoGenerated' {
   $script:ProofPhase='no-generated'
   $end=[DateTime]::UtcNow.AddMilliseconds(1200)
   do{if([GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,'确认安装生成插件') -ne 0){throw 'Unexpected extra native review.'};Start-Sleep -Milliseconds 100}while([DateTime]::UtcNow -lt $end)
  }
  'Close' {$script:ProofPhase='window-close';Click $root {MainButton @('关闭窗口')}}
 }
 if($Action -cin @('PickBaseline','CancelPicker')){PickerDiagnostic}
 NativeDiagnostic
 Write-Output ('GENERATED_NATIVE_INPUT='+$Action+':pass')
}catch{
 $kind='other'
 if(NativeTransient $_){$kind='uia-stale'}
 elseif($script:ProofPhase -ceq 'setup-csharp'){$kind='csharp'}
 elseif($_.Exception -is [System.Management.Automation.MethodInvocationException]){$kind='method-invocation'}
 elseif($_.Exception -is [System.InvalidOperationException]){$kind='invalid-operation'}
 elseif($_.Exception -is [System.ArgumentException]){$kind='argument'}
 elseif($_.Exception -is [System.Management.Automation.RuntimeException]){$kind='runtime'}
 $phase=$script:ProofPhase
 if($phase -cnotin @('setup-assembly','setup-csharp','setup-owner','setup-root','dispatch','manage-menu','settings-menu','settings-ready','settings-stopped','token-field','token-pattern','remote-field','token-value','start-click','stop-ready','settings-close','stop-click','window-close','manual-manager','manual-picker','manual-confirm','generated-review','no-generated','settings-hidden','manual-manager-overlay','manual-manage-trigger','manual-manager-item','manual-install-cta','mcp-visual-idle','manual-picker-root','manual-picker-file-edit','manual-picker-value','manual-picker-open','manual-picker-cancel','manual-picker-cancel-await','manual-picker-native-file','manual-picker-native-cancel')){$phase='unknown'}
 $line=[int]$_.InvocationInfo.ScriptLineNumber
 if($line -lt 0 -or $line -gt 10000){$line=0}
 if($Action -cin @('PickBaseline','CancelPicker') -and $root){try{PickerDiagnostic}catch{}}
 NativeDiagnostic
 Write-Output ('GENERATED_NATIVE_INPUT='+$Action+':failed:phase='+$phase+':kind='+$kind+':line='+$line)
 exit 1
}
