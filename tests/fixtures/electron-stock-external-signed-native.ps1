param(
 [Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('OpenPicker','PickBaseline','ConfirmBaseline','Card','ChooseSuper','Workspace','CheckUpdate','CancelUpdate','ApproveUpdate','NoReview','Acknowledge','Save','SavePicker','Saved','Close','OpenSaved','OpenSavedPicker','Reopened','SaveReopened','SaveReopenedPicker','ReopenedCopy')][string]$Action,
 [Parameter(Mandatory)][string]$Profile,
 [string]$PackagePath,[string]$Digest,[ValidateSet('0.8.272','0.8.273')][string]$ExpectedVersion='0.8.272'
)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/feat/electron-stock-external-signed-ui-proof'){throw 'Disposable hosted Windows only.'}
if(Test-Path -LiteralPath 'C:\S4200'){throw 'Unexpected instrument installation.'}
$profilePath=[IO.Path]::GetFullPath($Profile)
$fixtureRoot=[IO.Path]::GetDirectoryName($profilePath)
if([IO.Path]::GetFileName($profilePath) -cne 'profile' -or [IO.Path]::GetDirectoryName($fixtureRoot) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or [IO.Path]::GetFileName($fixtureRoot) -cnotmatch '^dkds-electron-stock-[a-f0-9]{32}$'){throw 'Wrong disposable profile.'}
foreach($p in @($profilePath,$fixtureRoot)){
 $item=Get-Item -LiteralPath $p
 if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Not a local fixture directory.'}
}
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
 if($phase -cnotin @('setup-assembly','setup-csharp','setup-owner','setup-root','dispatch','manage-menu','settings-menu','settings-ready','settings-stopped','token-field','token-pattern','remote-field','token-value','start-click','stop-ready','settings-close','stop-click','window-close','manual-manager','manual-picker','manual-confirm','generated-review','no-generated','settings-hidden','manual-manager-overlay','manual-manage-trigger','manual-manager-item','manual-install-cta','mcp-visual-idle','manual-picker-root','manual-picker-file-edit','manual-picker-value','manual-picker-open','manual-picker-cancel','manual-picker-cancel-await','manual-picker-native-file')){$phase='unknown'}
 $bits=@(foreach($key in $script:ProofFacts.Keys){$key+'='+[int][bool]$script:ProofFacts[$key]})
 Write-Output ('STOCK_ELECTRON_DIAGNOSTIC='+$Action+':phase='+$phase+':'+($bits -join ','))
}
Write-Output ('STOCK_ELECTRON_INPUT='+$Action+':begin')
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
 // Exact ordinary project-import picker is intentionally unparented by main
 // files:openData. Require only this single same-PID foreground native common
 // dialog after the previously proven ordinary Import/Choose click; no other
 // process or arbitrary path is accepted.
 public static IntPtr[] ProjectOpenRoots(IntPtr root,uint pid){
  Require(Owned(root,pid)&&IsWindowVisible(root)&&GetWindow(root,4)==IntPtr.Zero&&Caption(root,true)=="Chrome_WidgetWin_1"&&Caption(root,false)=="DK Data Studio","Exact stock project owner changed.");
  var rows=new List<IntPtr>();EnumWindows((h,_)=>{
   if(!Owned(h,pid)||!IsWindowVisible(h)||Caption(h,true)!="#32770"||Caption(h,false)!="选择数据 / 项目文件")return true;
   var own=GetWindow(h,4);
   if((own==root||own==IntPtr.Zero)&&GetForegroundWindow()==h)rows.Add(h);
   return true;
  },IntPtr.Zero);return rows.ToArray();
 }
 static bool ExactPickerIdentity(IntPtr root,IntPtr dialog,uint pid){
  if(Caption(dialog,false)=="选择数据 / 项目文件"){
   var rows=ProjectOpenRoots(root,pid);return rows.Length==1&&rows[0]==dialog&&Live(dialog,pid);
  }
  return OwnerDisabled(root,pid)&&Live(dialog,pid)&&GetWindow(dialog,4)==root&&
   Caption(dialog,true)=="#32770"&&(Caption(dialog,false)=="选择 DK Data Studio 插件"||Caption(dialog,false)=="项目另存为"||Caption(dialog,false)=="Save As"||Caption(dialog,false)=="另存为");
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
    Require(IntPtr.Size==8&&fixture.Length>=1&&fixture.Length<=1024&&((Caption(dialog,false)=="选择 DK Data Studio 插件"&&fixture.EndsWith(".dkplugin",StringComparison.OrdinalIgnoreCase))||(Caption(dialog,false)!="选择 DK Data Studio 插件"&&fixture.EndsWith(".dkds.json",StringComparison.OrdinalIgnoreCase)))&&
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

  // Hosted stock proof only: same exact common-dialog Save As native
  // filename layout used by the existing actual TOP IO proof.
  [StructLayout(LayoutKind.Sequential)] private struct STOCK_SAVE_COMBOBOXINFO {
    public uint Size;public RECT Item,Button;public uint StateButton;
    public IntPtr Combo,Edit,List;
  }
  [DllImport("user32.dll",EntryPoint="GetComboBoxInfo")] private static extern bool StockSaveComboInfo(IntPtr combo,ref STOCK_SAVE_COMBOBOXINFO info);
  [DllImport("user32.dll",EntryPoint="GetAsyncKeyState")] private static extern short StockSaveKeyState(int key);
  private static bool ExactStockSavePicker(IntPtr root,IntPtr dialog,uint pid){
    string title=Caption(dialog,false);
    return Owned(root,pid)&&IsWindowVisible(root)&&!IsWindowEnabled(root)&&Live(dialog,pid)&&GetWindow(dialog,4)==root&&
      Caption(dialog,true)=="#32770"&&(title=="项目另存为"||title=="Save As"||title=="另存为");
  }
  public static string StockSaveShape(IntPtr root,uint pid){
    int parented=0,modal=0,saveTitle=0,expected=0,edit=0,button=0;
    EnumWindows((h,_)=>{
      if(!Owned(h,pid)||!IsWindowVisible(h)||GetWindow(h,4)!=root)return true;
      parented++;if(Caption(h,true)=="#32770")modal++;
      string t=Caption(h,false);if(t=="项目另存为"||t=="Save As"||t=="另存为")saveTitle++;
      if(ExactStockSavePicker(root,h,pid)){expected++;if(StockSaveFilenameEdit(root,h,pid)!=IntPtr.Zero)edit++;if(StockSaveButton(root,h,pid)!=IntPtr.Zero)button++;}
      return true;
    },IntPtr.Zero);
    return "parented="+Math.Min(parented,2)+",modal="+Math.Min(modal,2)+",saveTitle="+Math.Min(saveTitle,2)+",expected="+Math.Min(expected,2)+",edit="+Math.Min(edit,2)+",button="+Math.Min(button,2);
  }
  public static IntPtr StockSaveFilenameEdit(IntPtr root,IntPtr dialog,uint pid){
    if(!ExactStockSavePicker(root,dialog,pid))return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!Live(h,pid)||Caption(h,true)!="Edit"||GetDlgCtrlID(h)!=1001||GetAncestor(h,2)!=dialog)return true;
      var combo=GetAncestor(h,1);
      if(!Live(combo,pid)||GetAncestor(combo,2)!=dialog||Caption(combo,true)!="ComboBox"||GetDlgCtrlID(combo)!=0)return true;
      var info=new STOCK_SAVE_COMBOBOXINFO{Size=(uint)Marshal.SizeOf<STOCK_SAVE_COMBOBOXINFO>()};
      if(StockSaveComboInfo(combo,ref info)&&info.Combo==combo&&info.Edit==h)answers.Add(h);
      return true;
    },IntPtr.Zero);
    return !limited&&answers.Count==1?answers[0]:IntPtr.Zero;
  }
  private static IntPtr StockSaveButton(IntPtr root,IntPtr dialog,uint pid){
    if(!ExactStockSavePicker(root,dialog,pid))return IntPtr.Zero;
    var answers=new List<IntPtr>();int total=0;bool limited=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(++total>512){limited=true;return false;}
      if(!Live(h,pid)||GetAncestor(h,2)!=dialog||Caption(h,true)!="Button"||GetDlgCtrlID(h)!=1)return true;
      var text=Caption(h,false).Replace("&","");
      if(text=="Save"||text=="保存"||text=="Save(S)"||text=="保存(S)")answers.Add(h);
      return true;
    },IntPtr.Zero);
    return !limited&&answers.Count==1?answers[0]:IntPtr.Zero;
  }
  private static bool StockSaveFocus(IntPtr root,IntPtr dialog,IntPtr edit,uint pid){
    uint actual;var thread=GetWindowThreadProcessId(edit,out actual);
    var info=new LOCAL_GUI_THREAD{Size=(uint)Marshal.SizeOf<LOCAL_GUI_THREAD>()};
    return actual==pid&&thread!=0&&GetForegroundWindow()==dialog&&StockSaveFilenameEdit(root,dialog,pid)==edit&&
      GetGUIThreadInfo(thread,ref info)&&info.Focus==edit;
  }
  private static bool StockSaveTextMatches(IntPtr edit,string fixture){
    var observed=new StringBuilder(1025);UIntPtr result;
    return SendMessageTimeout(edit,0x000D,(UIntPtr)1025,observed,2,250,out result)!=IntPtr.Zero&&observed.ToString()==fixture;
  }
  public static void StockSaveExactNewProject(IntPtr root,IntPtr dialog,IntPtr edit,uint pid,string fixture){
    string name=System.IO.Path.GetFileName(fixture);
    Require(IntPtr.Size==8&&fixture.Length>=1&&fixture.Length<=1024&&!fixture.Contains("\r")&&!fixture.Contains("\n")&&
      (name=="stock-before-restart.dkds.json"||name=="stock-after-restart.dkds.json")&&!System.IO.File.Exists(fixture)&&
      StockSaveFilenameEdit(root,dialog,pid)==edit&&edit!=IntPtr.Zero,"Unexpected disposable Save As path or control.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    Require(old!=IntPtr.Zero,"Save As DPI unavailable.");
    try{
      Focus(dialog,pid);
      var button=StockSaveButton(root,dialog,pid);
      Require(button!=IntPtr.Zero,"Exact Save As action absent.");
      RECT area=new RECT();Require(GetWindowRect(edit,out area)&&area.R-area.L>=4&&area.B-area.T>=4,"Save As filename geometry unavailable.");
      var point=new POINT{X=area.L+(area.R-area.L)/2,Y=area.T+(area.B-area.T)/2};
      Require(WindowFromPoint(point)==edit&&StockSaveFilenameEdit(root,dialog,pid)==edit,"Exact Save As filename not at input point.");
      ClickExactPickerChild(root,dialog,edit,pid,point,()=>WindowFromPoint(point)==edit&&StockSaveFilenameEdit(root,dialog,pid)==edit);
      for(int i=0;i<8&&!StockSaveFocus(root,dialog,edit,pid);i++)Thread.Sleep(35);
      Require(StockSaveFocus(root,dialog,edit,pid),"Exact Save As filename focus unavailable.");
      foreach(int key in new[]{0x10,0x11,0x12,0x5B,0x5C})Require((StockSaveKeyState(key)&0x8000)==0,"Unexpected keyboard modifier.");
      var keys=new List<LOCAL_KEY_INPUT>{LocalKey(0x11,0,0),LocalKey(0x41,0,0),LocalKey(0x41,0,2),LocalKey(0x11,0,2)};
      foreach(char c in fixture){keys.Add(LocalKey(0,c,4));keys.Add(LocalKey(0,c,6));}
      Require(StockSaveFocus(root,dialog,edit,pid),"Save As filename focus changed.");
      Require(SendLocalKeys((uint)keys.Count,keys.ToArray(),Marshal.SizeOf<LOCAL_KEY_INPUT>())==(uint)keys.Count,"Save As filename input incomplete.");
      bool exact=false;
      for(int i=0;i<100;i++){
        Require(StockSaveFocus(root,dialog,edit,pid),"Save As filename focus changed before readback.");
        if(StockSaveTextMatches(edit,fixture)){exact=true;break;}
        Thread.Sleep(20);
      }
      Require(exact&&!System.IO.File.Exists(fixture)&&StockSaveButton(root,dialog,pid)==button,"Disposable Save As readback or action changed.");
      RECT r=new RECT();Require(GetWindowRect(button,out r)&&r.R-r.L>=4&&r.B-r.T>=4,"Save As button geometry unavailable.");
      var p=new POINT{X=r.L+(r.R-r.L)/2,Y=r.T+(r.B-r.T)/2};
      Require(WindowFromPoint(p)==button,"Exact Save As button not at input point.");
      ClickExactPickerChild(root,dialog,button,pid,p,()=>WindowFromPoint(p)==button&&StockSaveButton(root,dialog,pid)==button&&
        StockSaveFilenameEdit(root,dialog,pid)==edit&&StockSaveTextMatches(edit,fixture)&&!System.IO.File.Exists(fixture));
    }finally{SetThreadDpiAwarenessContext(old);}
  }


}
'@
$script:ProofPhase='setup-owner'
$ownerEntry=Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerPid"
if(!$ownerEntry -or !$ownerEntry.ExecutablePath -or $ownerEntry.Name -ine 'DK Data Studio.exe'){throw 'Exact disposable Electron process unavailable.'}
$exe=[IO.Path]::GetFullPath((Join-Path $env:GITHUB_WORKSPACE 'dist/win-unpacked/DK Data Studio.exe'))
if($ownerEntry.ExecutablePath -ine $exe -or $ownerEntry.CommandLine -inotlike ('*--user-data-dir='+$profilePath+'*')){throw 'Wrong exact packaged owner.'}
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
 $end=[DateTime]::UtcNow.AddSeconds(45)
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
function MainNamedControl([string]$id,[string[]]$names){
 # Browser accessibility may omit the DOM id. Prefer the exact id if
 # present; otherwise one exact label/role with an empty id is required.
 $matches=@(Controls (Nodes (RootElement $root)) $names)
 $identity=@($matches|Where-Object {$_.Current.AutomationId -ceq $id})
 if($identity.Count){Fact 'idMatch' $true;return (Unique $identity)}
 $unidentified=@($matches|Where-Object {!$_.Current.AutomationId})
 return (Unique $unidentified)
}
$script:PickerControlFacts=[ordered]@{editSeen=0;editLabel=0;editKnownId=0;editNested=0;editCandidate=0;openCandidate=0;cancelCandidate=0}
function PickerDiagnostic{
 # No captions, UIA names, edit values, paths, or tokens enter output.
 $shape=[GeneratedProofInput]::PickerShape([uint32]$OwnerPid,$root,'选择 DK Data Studio 插件')
 $controls=@(foreach($key in $script:PickerControlFacts.Keys){$key+'='+[Math]::Min([int]$script:PickerControlFacts[$key],2)})
 Write-Output ('STOCK_ELECTRON_PICKER='+$Action+':'+$shape+','+($controls -join ','))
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
 if((ExactPicker) -ne $dlg -and (SavePickerRoot) -ne $dlg){return}
 $wantedId=if($choice -ceq 'open'){'1'}else{'2'}
 $names=if($choice -ceq 'open'){@('Open','打开','打开(O)','Open(O)','Save','保存','保存(S)','Save(S)')}else{@('Cancel','取消','Cancel(C)','取消(C)')}
 $matches=@(Nodes (RootElement $dlg) 400|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and
  $_.Current.AutomationId -ceq $wantedId -and ([string]$_.Current.Name).Replace('&','') -cin $names})
 if($choice -ceq 'open'){$script:PickerControlFacts.openCandidate=$matches.Count}else{$script:PickerControlFacts.cancelCandidate=$matches.Count}
 Unique $matches
}

function InstallButton{MainNamedControl 'pluginManagerInstallBtn' @('安装插件','安装本地插件 ZIP')}
function OpenManager{
 if(InstallButton){return}
 if(!(MainNamedControl 'pluginManagerBtn' @('插件管理'))){
  Click $root {MainNamedControl 'manageMenuBtn' @('软件管理 ▾','软件管理')}
 }
 Click $root {MainNamedControl 'pluginManagerBtn' @('插件管理')}
 $null=Wait-Exact {InstallButton} 60
}
function OpenPicker{
 OpenManager;Click $root {InstallButton}
 $script:ProofPhase='manual-picker-root'
 $null=Wait-Exact {ExactPicker} 30
 PickerDiagnostic
}
function BaselineConfirm{
 $rows=@(Nodes (RootElement $root))
 foreach($head in @($rows|Where-Object {([string]$_.Current.Name).Trim() -ceq 'com.dkts.keithley-4200'})){
  $scope=$head
  for($i=0;$i -lt 8 -and $scope;$i++){
   $desc=@($scope.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 160){break}
   $owned=@($desc|Where-Object {(Is-Owned $_.Current.ProcessId) -and !$_.Current.IsOffscreen})
   $names=@($owned|ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -ccontains 'DK Test Studio - Keithley 4200A v0.8.272' -and $names -ccontains 'com.dkts.keithley-4200' -and @($names|Where-Object {$_ -clike '*插件包含可执行 JavaScript，并可访问其声明的 DKDS 能力和工作区数据。*'}).Count -gt 0){
    $yes=Unique (Controls $owned @('安装插件','安装'));$no=Unique (Controls $owned @('取消'))
    if($yes -and $no -and !$yes.Current.BoundingRectangle.IntersectsWith($no.Current.BoundingRectangle)){return $yes}
   }
   $scope=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($scope)
  }
 }
}
function CardOnce{
 $ui=RootElement $root
 $all=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
 if($all.Count -gt 8000){throw 'Card inventory exceeds bound.'}
 $heads=@($all|Where-Object {(Is-Owned $_.Current.ProcessId) -and ([string]$_.Current.Name).Trim() -ceq 'DK Test Studio - Keithley 4200A' -and $_.Current.ControlType -ne [Windows.Automation.ControlType]::Button})
 $answers=@()
 foreach($head in $heads){
  $scope=$head
  for($i=0;$i -lt 7 -and $scope;$i++){
   $desc=@($scope.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 180){break}
   $owned=@($desc|Where-Object {Is-Owned $_.Current.ProcessId})
   $names=@($owned|ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -ccontains ('com.dkts.keithley-4200 · v'+$ExpectedVersion)){
    $super=@($owned|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
     ($_.Current.AutomationId -cmatch '^plugin-manager-title-[0-9]+-super$' -or ([string]$_.Current.Name).Trim() -cmatch '^(设为主界面（SUPER）|当前主界面（SUPER）)( DK Test Studio - Keithley 4200A)?$')})
    if($super.Count -eq 1 -and $names -ccontains '已启用' -and $names -ccontains '本地安装' -and $names -ccontains 'TOP'){
     $answers+=,[pscustomobject]@{Root=$scope;Button=$super[0];Super=($names -ccontains 'SUPER')};break
    }
   }
   $scope=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($scope)
  }
 }
 if($answers.Count -gt 1 -and @($answers|ForEach-Object {($_.Button.GetRuntimeId()-join ',')}|Select-Object -Unique).Count -ne 1){throw 'Ambiguous exact stock card.'}
 if($answers.Count){return $answers[0]}
}
function CardSearch{
 $search=Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.IsEnabled -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and
   ($_.Current.AutomationId -ceq 'pluginManagerSearch' -or ([string]$_.Current.Name).Trim() -ceq '搜索插件名称、ID、能力…')})
 if(!$search){return}
 $value=$null
 if(!$search.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly){throw 'Cannot search exact plugin card.'}
 $value.SetValue('com.dkts.keithley-4200')
 if($value.Current.Value -cne 'com.dkts.keithley-4200'){throw 'Wrong card search value.'}
}
function Card{
 OpenManager
 if(!(CardOnce)){CardSearch}
 $card=Wait-Exact {CardOnce} 80
 if($card.Button.Current.IsOffscreen){
  $scroll=$null
  if($card.Button.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView()}else{CardSearch}
 }
 return $card
}
function ChooseSuper{
 $card=Card
 if(!$card.Super){
  Click $root { $c=CardOnce;if($c -and !$c.Super -and !$c.Button.Current.IsOffscreen){return $c.Button} }
  $deadline=[DateTime]::UtcNow.AddSeconds(60);$opened=$false
  do{
   if(InstallButton){$c=CardOnce;if($c -and $c.Super){return}}
   elseif(!$opened -and (MainButton @('软件管理 ▾','软件管理'))){$opened=$true;OpenManager}
   Start-Sleep -Milliseconds 300
  }while([DateTime]::UtcNow -lt $deadline)
  throw 'Exact stock SUPER not established.'
 }
}

function WorkspaceEvidenceOnce{
 $nodes=@(Nodes (RootElement $root))
 $names=@($nodes|ForEach-Object {([string]$_.Current.Name).Trim()})
 $buttons=@($nodes|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
 $buttonNames=@($buttons|ForEach-Object {([string]$_.Current.Name).Trim()})
 return [pscustomobject]@{
  manager=[bool](InstallButton)
  nav=($names -ccontains '导航' -or $names -ccontains '工程导航' -or $names -ccontains 'Project Explorer' -or $buttonNames -ccontains '打开或收起工程导航' -or $names -ccontains '调整工程导航宽度' -or $names -ccontains 'Resize project navigation')
  port=($buttonNames -ccontains '端口' -or $buttonNames -ccontains 'Ports' -or $buttonNames -ccontains '扫描并查看 4200A 实装端口' -or $buttonNames -ccontains 'Scan and view installed 4200A ports')
  connect=($buttonNames -ccontains '连接' -or $buttonNames -ccontains 'Connect')
  identified=($names -ccontains '已识别' -or $names -ccontains 'Identified')
  offline=($names -ccontains 'DK Test Studio · 4200A 离线' -or $names -ccontains 'DK Test Studio · 4200A offline' -or $names -ccontains '未连接，禁止输出')
  overflow=($buttonNames -ccontains '更多功能 ▾' -or $buttonNames -ccontains '更多功能' -or $buttonNames -ccontains 'More functions')
  failure=[bool](@($names|Where-Object {$_ -cmatch '^设置主界面失败：'}).Count)
  menuPort=$false;menuConnect=$false;menuVisible=$false;menuIdentified=$false
 }
}
function WorkspaceEvidence{
 try{return WorkspaceEvidenceOnce}catch{if(!(NativeTransient $_)){throw}}
}
function WorkspaceDiagnostic([string]$phase,$e){
 if(!$e){Write-Output ('STOCK_ELECTRON_WORKSPACE='+$phase+':unavailable');return}
 $parts=@(foreach($k in @('manager','nav','port','connect','identified','offline','overflow','failure','menuPort','menuConnect','menuVisible','menuIdentified')){$k+'='+[int][bool]$e.$k})
 Write-Output ('STOCK_ELECTRON_WORKSPACE='+$phase+':'+($parts -join ','))
}
# A user/collapse/layout transition may hide the navigation header after manager
# return; actual .273 proved its specific navigation/port/connect controls on
# initial restart. When navigation is folded the exact plugin offline label
# plus both exact live workspace controls still proves this mounted SUPER.
function WorkspaceBase($e){return ($e -and ($e.nav -or $e.offline) -and !$e.manager -and !$e.identified -and !$e.failure)}
function WorkspaceReady($e){return ((WorkspaceBase $e) -and ($e.port -or $e.menuPort) -and ($e.connect -or $e.menuConnect) -and !$e.menuIdentified)}
function OverflowButton{MainButton @('更多功能 ▾','更多功能','More functions')}
function OverflowEvidence{
 try{
  $menus=@(Nodes (RootElement $root)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Menu})
  if($menus.Count -gt 1){throw 'Ambiguous visible context menu.'}
  if(!$menus.Count){return [pscustomobject]@{visible=$false;port=$false;connect=$false;identified=$false}}
  $names=@(Nodes $menus[0] 160|Where-Object {$_.Current.IsEnabled -and ($_.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem -or $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button)}|ForEach-Object {([string]$_.Current.Name).Trim()})
  $ports=@($names|Where-Object {$_ -cin @('端口','Ports','扫描并查看 4200A 实装端口','Scan and view installed 4200A ports')})
  $connect=@($names|Where-Object {$_ -cin @('连接','Connect')})
  if($ports.Count -gt 1 -or $connect.Count -gt 1){throw 'Ambiguous exact presentation commands.'}
  return [pscustomobject]@{visible=$true;port=($ports.Count -eq 1);connect=($connect.Count -eq 1);identified=($names -ccontains '已识别' -or $names -ccontains 'Identified')}
 }catch{if(!(NativeTransient $_)){throw}}
}
function InspectOverflow($e){
 # Presentation only. Never invoke a port/connection or measurement control.
 Click $root {OverflowButton}
 $menu=Wait-Exact {$m=OverflowEvidence;if($m -and $m.visible){return $m}} 15
 $e.menuVisible=$true;$e.menuPort=$menu.port;$e.menuConnect=$menu.connect;$e.menuIdentified=$menu.identified
 WorkspaceDiagnostic 'overflow' $e
 Click $root {OverflowButton}
 $null=Wait-Exact {$m=OverflowEvidence;if($m -and !$m.visible){return $true}} 10
 if(!(WorkspaceReady $e)){throw 'Expected stock workspace controls absent from visible menu.'}
}
function Workspace{
 if(InstallButton){$card=Card;if(!$card.Super){throw 'Wrong SUPER.'};Click $root {MainButton @('返回主图','Back to main plot')}}
 $deadline=[DateTime]::UtcNow.AddSeconds(65);$stable=0
 do{
  $e=WorkspaceEvidence
  if(!$e){Start-Sleep -Milliseconds 200;continue}
  if($e.failure -or $e.identified){WorkspaceDiagnostic 'failure' $e;throw 'Unexpected workspace state.'}
  if(WorkspaceReady $e){WorkspaceDiagnostic 'ready' $e;return}
  if((WorkspaceBase $e) -and $e.overflow){$stable++}else{$stable=0}
  if($stable -ge 2){InspectOverflow $e;return}
  Start-Sleep -Milliseconds 250
 }while([DateTime]::UtcNow -lt $deadline)
 WorkspaceDiagnostic 'timeout' (WorkspaceEvidence)
 throw 'Exact visible stock workspace evidence missing.'
}
function UpdateAction{
 $c=CardOnce
 if(!$c -or !$c.Super -or $ExpectedVersion -cne '0.8.272'){return}
 $rows=@($c.Root.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
 if($rows.Count -gt 180){throw 'Unexpected update card hierarchy.'}
 Unique @(Controls @($rows|Where-Object {(Is-Owned $_.Current.ProcessId) -and !$_.Current.IsOffscreen}) @('检查更新'))
}
function UpdateRoot{
 $rows=@()
 foreach($title in @('更新 DKTS 插件','更新签名插件')){
  $count=[GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,$title)
  $pending=@([GeneratedProofInput]::Roots([uint32]$OwnerPid,$title,$root,'review'))
  if($count -ne $pending.Count -or $count -gt 1){throw 'Wrong signed review owner.'}
  $rows+=@($pending)
 }
 if($rows.Count -gt 1){throw 'Multiple signed reviews.'}
 if($rows.Count -eq 1 -and [GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){return $rows[0]}
}
function UpdateChoice([IntPtr]$h,[string]$choice){
 if((UpdateRoot) -ne $h){return}
 $rows=@(Nodes (RootElement $h) 160)
 $names=@($rows|ForEach-Object {([string]$_.Current.Name).Trim()})
 $atoms=($names -join ' ') -replace '\s+',' '
 $wanted='v0.8.272 → v0.8.273 SHA-256: 22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3 下次正常启动时启用，现有项目和数据不变。'
 if(!$atoms.Contains($wanted)){
  # Chromium may split/deduplicate or expose each fixed row independently.
  if(!$atoms.Contains('v0.8.272 → v0.8.273') -or !$atoms.Contains('SHA-256: 22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3') -or !$atoms.Contains('下次正常启动时启用，现有项目和数据不变。')){return}
 }
 $yes=Unique @(Controls $rows @('更新')|Where-Object {!$_.Current.AutomationId -or $_.Current.AutomationId -ceq 'confirmAccept'})
 $no=Unique @(Controls $rows @('取消')|Where-Object {!$_.Current.AutomationId -or $_.Current.AutomationId -ceq 'confirmCancel'})
 if(!$yes -or !$no -or $yes.Current.BoundingRectangle.IntersectsWith($no.Current.BoundingRectangle)){return}
 if($choice -ceq '更新'){return $yes};return $no
}
function NoReview{
 $end=[DateTime]::UtcNow.AddMilliseconds(1800)
 do{
  foreach($title in @('更新 DKTS 插件','更新签名插件','确认安装生成插件')){
   if([GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,$title) -ne 0){throw 'Unexpected approval.'}
  }
  $names=@(Nodes (RootElement $root)|ForEach-Object {([string]$_.Current.Name).Trim()})
  if($names -ccontains '发现 DKTS 插件更新' -or $names -ccontains '插件更新失败'){throw 'Legacy or failed dialog observed.'}
  Start-Sleep -Milliseconds 120
 }while([DateTime]::UtcNow -lt $end)
}
function Acknowledge{
 $null=Wait-Exact {if(@(Nodes (RootElement $root)|Where-Object {([string]$_.Current.Name).Trim() -ceq '插件更新已安装'}).Count -gt 0){return $true}} 130
 Click $root {
  $rows=@(Nodes (RootElement $root))
  $names=@($rows|ForEach-Object {([string]$_.Current.Name).Trim()})
  if($names -ccontains '插件更新已安装' -and $names -ccontains '请重启 DKTS，v0.8.273 将在重启后启用。'){Unique (Controls $rows @('知道了'))}
 }
}
function ProjectTab([string]$wanted){
 $tabs=Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Tab -and ($_.Current.AutomationId -ceq 'projectTabs' -or $_.Current.Name -ceq '项目')})
 if(!$tabs){return $false}
 $rows=@(Nodes $tabs 80|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem})
 return ($rows.Count -eq 1 -and ([string]$rows[0].Current.Name).Trim() -ceq $wanted)
}

function ActiveFixtureTab([string]$wanted,[bool]$allowFresh=$false){
 $tabs=Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Tab -and ($_.Current.AutomationId -ceq 'projectTabs' -or $_.Current.Name -ceq '项目')})
 if(!$tabs){return $false}
 $rows=@(Nodes $tabs 80|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem})
 $names=@($rows|ForEach-Object {([string]$_.Current.Name).Trim()})
 if(@($rows|Where-Object {([string]$_.Current.Name).Trim() -ceq $wanted}).Count -ne 1){return $false}
 if($names.Count -gt 2 -or @($names|Where-Object {$_ -cne $wanted -and (!$allowFresh -or $_ -cne '项目 1')}).Count -gt 0){return $false}
 $status=@(Nodes (RootElement $root)|ForEach-Object {([string]$_.Current.Name).Trim()})
 return ($status -ccontains ('项目：'+$wanted))
}
function ProjectOpenRoot{
 $rows=@([GeneratedProofInput]::ProjectOpenRoots($root,[uint32]$OwnerPid))
 if($rows.Count -gt 1){throw 'Ambiguous exact same-owner Import picker.'}
 if($rows.Count -eq 1){return $rows[0]}
}
function OpenSavedProject{
 $null=Wait-Exact {ProjectTab '项目 1'} 15
 Click $root {MainNamedControl 'openBtn' @('导入','Import')}
 $null=Wait-Exact {MainNamedControl 'importChooseFilesBtn' @('导入数据/项目','Import data/project')} 20
 Click $root {MainNamedControl 'importChooseFilesBtn' @('导入数据/项目','Import data/project')}
 $null=Wait-Exact {ProjectOpenRoot} 30
}
function OpenSavedPicker{
 $p=[IO.Path]::GetFullPath($PackagePath)
 if($p -ine (Join-Path $fixtureRoot 'stock-before-restart.dkds.json') -or $Digest -cnotmatch '^[a-f0-9]{64}$'){throw 'Unexpected exact saved original.'}
 $item=Get-Item -LiteralPath $p
 if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Digest){throw 'Original project bytes changed before open.'}
 $dlg=Wait-Exact {ProjectOpenRoot} 30
 $edit=Wait-Exact {
  if((ProjectOpenRoot) -ne $dlg){throw 'Exact project picker changed.'}
  $e=[GeneratedProofInput]::OwnedFileNameEdit($root,$dlg,[uint32]$OwnerPid)
  if($e -ne [IntPtr]::Zero){return $e}
 } 20
 [GeneratedProofInput]::TypeOwnedFileAndOpen($root,$dlg,$edit,[uint32]$OwnerPid,$p)
}
function SaveReopenedProject{
 $null=Wait-Exact {ActiveFixtureTab 'stock-before-restart' $true} 40
 Click $root {MainNamedControl 'saveProjectBtn' @('保存','Save')}
 Click $root {
  $rows=@(Nodes (RootElement $root))
  $names=@($rows|ForEach-Object {([string]$_.Current.Name).Trim()})
  if($names -ccontains '保存项目' -and $names -ccontains 'stock-before-restart' -and (Unique (Controls $rows @('保存当前'))) -and (Unique (Controls $rows @('取消')))){Unique (Controls $rows @('另存为'))}
 }
}
function SaveProject{
 $null=Wait-Exact {ProjectTab '项目 1'} 30
 Click $root {MainNamedControl 'saveProjectBtn' @('保存','Save')}
 Click $root {
  $rows=@(Nodes (RootElement $root))
  $names=@($rows|ForEach-Object {([string]$_.Current.Name).Trim()})
  if($names -ccontains '保存项目' -and $names -ccontains '未命名项目' -and (Unique (Controls $rows @('保存当前'))) -and (Unique (Controls $rows @('取消')))){Unique (Controls $rows @('另存为'))}
 }
}
function SavePickerRoot{
 $dialogs=@(foreach($title in @('项目另存为','Save As','另存为')){[GeneratedProofInput]::Roots([uint32]$OwnerPid,$title,$root,'picker')})
 if($dialogs.Count -gt 1){throw 'Ambiguous Save As.'}
 if($dialogs.Count -eq 1){return $dialogs[0]}
}
function SetFilename([IntPtr]$dlg,[string]$p){
 $script:ProofPhase='manual-picker-file-edit'
 if((ExactPicker) -ne $dlg -and (SavePickerRoot) -ne $dlg){throw 'Exact native picker changed.'}
 $selector=Wait-Exact {
  $native=[GeneratedProofInput]::OwnedFileNameEdit($root,$dlg,[uint32]$OwnerPid)
  if($native -ne [IntPtr]::Zero){return [pscustomobject]@{native=$native;uia=$null}}
  $uia=PickerFilenameEdit $dlg
  if($uia){return [pscustomobject]@{native=[IntPtr]::Zero;uia=$uia}}
 } 15
 if($selector.native -ne [IntPtr]::Zero){
  $script:ProofPhase='manual-picker-native-file'
  [GeneratedProofInput]::TypeOwnedFileAndOpen($root,$dlg,$selector.native,[uint32]$OwnerPid,$p);return
 }
 if(![GeneratedProofInput]::OwnerDisabled($root,[uint32]$OwnerPid)){throw 'Native picker must disable exact parent.'}
 [GeneratedProofInput]::Focus($dlg,[uint32]$OwnerPid)
 $edit=$selector.uia
 $value=$null
 if(!$edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly){throw 'Native filename edit unavailable.'}
 $value.SetValue($p)
 if($value.Current.Value -cne $p){throw 'Exact picker path not retained.'}
 Click $dlg {PickerButton $dlg 'open'}
}
$script:ProofPhase='dispatch'
switch -CaseSensitive ($Action){
 'OpenPicker'{OpenPicker}
 'PickBaseline'{
  $p=[IO.Path]::GetFullPath($PackagePath)
  if($p -ine (Join-Path $fixtureRoot 'baseline.dkplugin') -or $Digest -cne '23e62ffe79ec6d5282fb6b1ee91689ca98f288565f0db92d127a7fd5a5963add'){throw 'Wrong exact old archive.'}
  $file=Get-Item -LiteralPath $p
  if(($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Digest){throw 'Wrong old ZIP bytes.'}
  $script:ProofPhase='manual-picker-root';$dlg=Wait-Exact {ExactPicker} 30;SetFilename $dlg $p;PickerDiagnostic
 }
 'ConfirmBaseline'{Click $root {BaselineConfirm}}
 'Card'{$card=Card;if($card.Super){Write-Output 'STOCK_ELECTRON_CARD=super'}else{Write-Output 'STOCK_ELECTRON_CARD=ordinary'}}
 'ChooseSuper'{ChooseSuper}
 'Workspace'{Workspace}
 'CheckUpdate'{$card=Card;if(!$card.Super){throw 'Wrong old SUPER.'};$null=Wait-Exact {UpdateAction} 90;Click $root {UpdateAction}}
 'CancelUpdate'{$dlg=Wait-Exact {UpdateRoot} 120;Start-Sleep -Milliseconds 500;Click $dlg {UpdateChoice $dlg '取消'} $true}
 'ApproveUpdate'{$dlg=Wait-Exact {UpdateRoot} 120;Start-Sleep -Milliseconds 500;Click $dlg {UpdateChoice $dlg '更新'} $true}
 'NoReview'{NoReview}
 'Acknowledge'{Acknowledge}
 'Save'{Workspace;SaveProject}
 'SavePicker'{
  $p=[IO.Path]::GetFullPath($PackagePath)
  if($p -ine (Join-Path $fixtureRoot 'stock-before-restart.dkds.json') -or (Test-Path -LiteralPath $p)){throw 'Save As must be exact new fixture.'}
  $script:ProofPhase='manual-picker-root'
  $dlg=Wait-Exact {SavePickerRoot} 30
  $script:ProofPhase='manual-picker-file-edit'
  $edit=Wait-Exact {
   if((SavePickerRoot) -ne $dlg){throw 'Exact Save As changed.'}
   $native=[GeneratedProofInput]::StockSaveFilenameEdit($root,$dlg,[uint32]$OwnerPid)
   if($native -ne [IntPtr]::Zero){return $native}
  } 20
  $script:ProofPhase='manual-picker-native-file'
  [GeneratedProofInput]::StockSaveExactNewProject($root,$dlg,$edit,[uint32]$OwnerPid,$p)
  Write-Output 'STOCK_ELECTRON_SAVE_PICKER=exact-native-new-file'
 }
 'Saved'{$null=Wait-Exact {ProjectTab 'stock-before-restart'} 40}
 'OpenSaved'{OpenSavedProject}
 'OpenSavedPicker'{OpenSavedPicker}
 'Reopened'{$null=Wait-Exact {ActiveFixtureTab 'stock-before-restart' $true} 40}
 'SaveReopened'{SaveReopenedProject}
 'SaveReopenedPicker'{
  $p=[IO.Path]::GetFullPath($PackagePath)
  if($p -ine (Join-Path $fixtureRoot 'stock-after-restart.dkds.json') -or (Test-Path -LiteralPath $p)){throw 'Save copy must be exact new fixture.'}
  $dlg=Wait-Exact {SavePickerRoot} 30
  $edit=Wait-Exact {
   if((SavePickerRoot) -ne $dlg){throw 'Exact Save As copy changed.'}
   $native=[GeneratedProofInput]::StockSaveFilenameEdit($root,$dlg,[uint32]$OwnerPid)
   if($native -ne [IntPtr]::Zero){return $native}
  } 20
  [GeneratedProofInput]::StockSaveExactNewProject($root,$dlg,$edit,[uint32]$OwnerPid,$p)
 }
 'ReopenedCopy'{$null=Wait-Exact {ActiveFixtureTab 'stock-after-restart' $true} 40}
 'Close'{Click $root {MainButton @('关闭窗口')}}
}
NativeDiagnostic
Write-Output ('STOCK_ELECTRON_INPUT='+$Action+':pass')
}catch{
 # No arbitrary UI strings are logged.
 if($Action -cin @('OpenPicker','PickBaseline','SavePicker') -and $root){
  try{
   PickerDiagnostic
   if($Action -ceq 'SavePicker'){Write-Output ('STOCK_ELECTRON_SAVE_SHAPE='+[GeneratedProofInput]::StockSaveShape($root,[uint32]$OwnerPid))}
   $names=@(Nodes (RootElement $root)|ForEach-Object {([string]$_.Current.Name).Trim()})
   $read=[bool](@($names|Where-Object {$_ -ccontains '无法读取插件包' -or $_ -clike '*无法读取插件包*'}).Count)
   $fail=[bool](@($names|Where-Object {$_ -clike '*安装插件失败*' -or $_ -ceq '插件安装失败'}).Count)
   $owner=[bool](@($names|Where-Object {$_ -clike '*Plugin selection requires the current main document.*'}).Count)
   $unsupported=[bool](@($names|Where-Object {$_ -clike '*当前运行环境不允许安装可执行插件包*'}).Count)
   Write-Output ('STOCK_ELECTRON_PICKER_UI=read='+[int]$read+';failed='+[int]$fail+';owner='+[int]$owner+';unsupported='+[int]$unsupported)
  }catch{}
 }
 NativeDiagnostic
 Write-Output ('STOCK_ELECTRON_INPUT='+$Action+':failed:line='+[int]$_.InvocationInfo.ScriptLineNumber)
 exit 1
}
