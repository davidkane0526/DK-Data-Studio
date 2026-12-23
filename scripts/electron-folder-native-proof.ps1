# Hosted-only actual Core import CTA / native picker / B-only append proof.
param([Parameter(Mandatory)][string]$ExePath,[Parameter(Mandatory)][string]$AppPath)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REF -cne 'refs/heads/feat/tauri-rust-desktop' -or -not [IO.Path]::IsPathFullyQualified([string]$env:RUNNER_TEMP)){
  throw 'Folder proof requires isolated hosted runner and exact feature branch.'
}
$app=(Get-Item -LiteralPath $AppPath).FullName
$exe=(Get-Item -LiteralPath $ExePath).FullName
$temp=(Get-Item -LiteralPath $env:RUNNER_TEMP).FullName
$workspace=(Get-Item -LiteralPath $env:GITHUB_WORKSPACE).FullName
if((Split-Path $app) -ine $workspace -or (Split-Path $app -Leaf) -cne 'folder-electron-app' -or $exe -ine (Join-Path $app 'node_modules\electron\dist\electron.exe')){throw 'Unexpected disposable Electron executable.'}
$root=Join-Path $temp ('dkds-folder-'+[Guid]::NewGuid().ToString('N'))
if(Test-Path -LiteralPath $root){throw 'Fixture root exists.'}
$env:APPDATA=Join-Path $root 'roaming'
$env:LOCALAPPDATA=Join-Path $root 'local'
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $root 'webview'
$env:DKDS_FOLDER_ROOT=$root
New-Item -ItemType Directory -Path @($env:APPDATA,$env:LOCALAPPDATA,$env:WEBVIEW2_USER_DATA_FOLDER,(Join-Path $root 'profile'),(Join-Path $root 'session')) | Out-Null
$utf8=[Text.UTF8Encoding]::new($false)
foreach($label in @('A','B')){
  $prior=@{artifactVersion=2;id="prior-$label";kind='data.table';name="prior-$label";createdAt='2026-12-22T00:00:00Z';updatedAt='2026-12-22T00:00:00Z';metadata=@{};tags=@();source=@{};provenance=@();lineage=@{parents=@();role='';producer='';operation='';parameters=@{};metadata=@{}};transient=$false;semanticType='science.transport.iv';schemaVersion=1;rowCount=2;columns=@(
    @{id='v';key='Vd';name='Vd';unit='V';dtype='number';role='x';metadata=@{};length=2;values=@(0,2)},
    @{id='i';key='Id';name='Id';unit='A';dtype='number';role='y';metadata=@{};length=2;values=@(-7,-8)}
  )}
  $project=@{format='dk-data-studio-project';schemaVersion=3;version='3.72.89';dataModel=@{schema=2;artifacts=@($prior)};plugins=@{};host=@{projectId=('project-'+($label.ToLower()*32))}}
  [IO.File]::WriteAllText((Join-Path $root "$label.dkds.json"),($project|ConvertTo-Json -Depth 20 -Compress),$utf8)
}
$a=Join-Path $root 'A.dkds.json'
$b=Join-Path $root 'B.dkds.json'
$hashA=(Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash
$hashB=(Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash
$fixtureFolder=Join-Path $root 'folder'
New-Item -ItemType Directory -Path $fixtureFolder | Out-Null
foreach($i in 0..69){[IO.File]::WriteAllText((Join-Path $fixtureFolder ('row-{0:D2}.csv' -f $i)),"Vd,Id`n0,-3`n1,-4`n2,-5",$utf8)}
[IO.File]::WriteAllText((Join-Path $fixtureFolder 'ignored.pdf'),'not data',$utf8)
[IO.File]::WriteAllText((Join-Path $fixtureFolder 'project.dkds.json'),'{}',$utf8)
New-Item -ItemType Directory -Path (Join-Path $fixtureFolder 'nested')|Out-Null
$sourceHashes=@{};Get-ChildItem -LiteralPath $fixtureFolder -File | ForEach-Object {$sourceHashes[$_.Name]=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Text;
public static class JsNativeProof {
  public static string RootTitle="DKDS Disposable Folder Main";
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x,y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int left,top,right,bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public uint cbSize; public RECT monitor,work; public uint flags; }
  [StructLayout(LayoutKind.Sequential)] struct COMBOBOXINFO {
    public uint cbSize; public RECT rcItem,rcButton; public uint stateButton;
    public IntPtr hwndCombo,hwndItem,hwndList;
  }
  [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO {
    public uint cbSize,flags;
    public IntPtr hwndActive,hwndFocus,hwndCapture,hwndMenuOwner,hwndMoveSize,hwndCaret;
    public RECT rcCaret;
  }
  [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSE mouse; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBOARD { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct INPUTVALUE {
    [FieldOffset(0)] public MOUSE mouse;
    [FieldOffset(0)] public KEYBOARD keyboard;
  }
  [StructLayout(LayoutKind.Sequential)] struct KEYINPUT { public uint type; public INPUTVALUE value; }
  private delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr x);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,EnumProc cb,IntPtr x);
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr child);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetComboBoxInfo(IntPtr combo,ref COMBOBOXINFO info);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint c);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint c);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread,ref GUITHREADINFO info);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool GetClipCursor(out RECT rect);
  [DllImport("user32.dll")] static extern uint SendInput(uint n,INPUT[] input,int size);
  [DllImport("user32.dll",EntryPoint="SendInput")] static extern uint SendKeyboardInput(uint n,KEYINPUT[] input,int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder t,int n);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder t,int n);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr h,int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h,uint flags);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor,ref MONITORINFO info);
  [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr SendEditSet(IntPtr h,uint msg,UIntPtr w,string text,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr SendTextGet(IntPtr h,uint msg,UIntPtr w,[Out] StringBuilder text,uint flags,uint timeout,out UIntPtr result);
  public static uint Pid(IntPtr h){uint p;return GetWindowThreadProcessId(h,out p)==0?0:p;}
  static string Text(IntPtr h,bool cls){var s=new StringBuilder(256);if(cls)GetClassName(h,s,s.Capacity);else GetWindowText(h,s,s.Capacity);return s.ToString();}
  public static IntPtr[] Main(uint pid){
    var r=new List<IntPtr>();EnumWindows((h,_)=>{
      if(Pid(h)==pid&&GetWindow(h,4)==IntPtr.Zero&&IsWindowVisible(h)&&Text(h,false)==RootTitle)r.Add(h);
      return true;
    },IntPtr.Zero);return r.ToArray();
  }
  public static bool IsForeground(IntPtr h){return h!=IntPtr.Zero&&GetForegroundWindow()==h;}
  static bool OwnedChild(IntPtr dialog,IntPtr h){
    return h!=IntPtr.Zero&&h!=dialog&&Pid(h)!=0&&Pid(h)==Pid(dialog)&&
      IsChild(dialog,h)&&GetAncestor(h,2)==dialog&&IsWindowVisible(h)&&IsWindowEnabled(h);
  }
  static IntPtr[] Children(IntPtr dialog){
    if(dialog==IntPtr.Zero||Pid(dialog)==0||Text(dialog,true)!="#32770"||!IsForeground(dialog))
      throw new InvalidOperationException("Owned file dialog changed.");
    var rows=new List<IntPtr>();
    bool limit=false;
    EnumChildWindows(dialog,(h,_)=>{
      if(rows.Count>=512){limit=true;return false;}
      if(OwnedChild(dialog,h))rows.Add(h);
      return true;
    },IntPtr.Zero);
    if(limit)throw new InvalidOperationException("Unexpected native dialog control count.");
    return rows.ToArray();
  }
  static bool IsNativeEdit(IntPtr dialog,IntPtr edit){
    return OwnedChild(dialog,edit)&&Text(edit,true)=="Edit";
  }
  static void AddComboEdit(IntPtr dialog,IntPtr combo,HashSet<IntPtr> result){
    if(!OwnedChild(dialog,combo)||Text(combo,true)!="ComboBox")return;
    var info=new COMBOBOXINFO{cbSize=(uint)Marshal.SizeOf<COMBOBOXINFO>()};
    if(GetComboBoxInfo(combo,ref info)&&info.hwndCombo==combo&&
       IsNativeEdit(dialog,info.hwndItem)&&IsChild(combo,info.hwndItem))
      result.Add(info.hwndItem);
  }
  // The actual hosted common dialog exposed Edit:1148, ComboBox:1148 and
  // ComboBoxEx32:1148. Require all three in the exact native parent chain;
  // do not accept an Edit simply because its numeric ID matches cmb13.
  static bool IsExactNestedFileName(IntPtr dialog,IntPtr edit){
    if(!IsNativeEdit(dialog,edit)||GetDlgCtrlID(edit)!=0x47c)return false;
    var combo=GetAncestor(edit,1);
    var host=GetAncestor(combo,1);
    return OwnedChild(dialog,combo)&&Text(combo,true)=="ComboBox"&&GetDlgCtrlID(combo)==0x47c&&
      OwnedChild(dialog,host)&&Text(host,true)=="ComboBoxEx32"&&GetDlgCtrlID(host)==0x47c&&
      IsChild(host,combo)&&IsChild(combo,edit);
  }
  // Save As has a distinct shell layout: Edit:1001 within ComboBox:0.
  // The exact dialog title, same owner PID, immediate native relation and
  // the combo's own item HWND must all agree; not a generic Edit fallback.
  static bool IsSaveAsDialog(IntPtr dialog){return Text(dialog,false)=="导出 JS 插件草稿";}
  static bool IsExactSaveAsFileName(IntPtr dialog,IntPtr edit){
    if(!IsSaveAsDialog(dialog)||!IsNativeEdit(dialog,edit)||GetDlgCtrlID(edit)!=1001)return false;
    var combo=GetAncestor(edit,1);
    if(!OwnedChild(dialog,combo)||Text(combo,true)!="ComboBox"||GetDlgCtrlID(combo)!=0)return false;
    var info=new COMBOBOXINFO{cbSize=(uint)Marshal.SizeOf<COMBOBOXINFO>()};
    return IsChild(combo,edit)&&GetComboBoxInfo(combo,ref info)&&info.hwndCombo==combo&&info.hwndItem==edit;
  }
  // WinSDK dlgs.h: edt1 (0x480) is the file-name edit; cmb13 (0x47c)
  // is the file-name combo. Confirm its exact native nested edit or use
  // GetComboBoxInfo, not generic Edit order or the file's UIA name.
  public static IntPtr[] NativeFileNameEdits(IntPtr dialog,bool saveAs){
    var children=Children(dialog);
    var result=new HashSet<IntPtr>();
    if(saveAs!=IsSaveAsDialog(dialog))throw new InvalidOperationException("Unexpected Save As chooser phase.");
    foreach(var h in children){
      if(saveAs){if(IsExactSaveAsFileName(dialog,h))result.Add(h);continue;}
      int id=GetDlgCtrlID(h);
      string cls=Text(h,true);
      if((id==0x480&&IsNativeEdit(dialog,h))||IsExactNestedFileName(dialog,h))result.Add(h);
      if(id!=0x47c)continue;
      if(cls=="ComboBox")AddComboEdit(dialog,h,result);
      else if(cls=="ComboBoxEx32"||cls=="FileNameControlHost"){
        var combos=new List<IntPtr>();
        foreach(var c in children)if(IsChild(h,c)&&Text(c,true)=="ComboBox")combos.Add(c);
        if(combos.Count>1)throw new InvalidOperationException("Ambiguous native file-name combo.");
        if(combos.Count==1)AddComboEdit(dialog,combos[0],result);
      }
    }
    var output=new IntPtr[result.Count];
    result.CopyTo(output);
    return output;
  }
  // Only numeric child IDs and fixed window-class categories are retained.
  // No HWND, PID, label text, user path or current value is logged.
  static string ProbeControl(IntPtr h){
    string cls=Text(h,true);
    if(Array.IndexOf(new[]{"Edit","ComboBox","ComboBoxEx32","FileNameControlHost",
      "DirectUIHWND","DUIViewWndClassName","Static","Button","CtrlNotifySink",
      "SHELLDLL_DefView","ToolbarWindow32","SysListView32","SysTreeView32"},cls)<0)cls="other";
    int id=GetDlgCtrlID(h);
    if(id<0||id>65535)id=-1;
    return cls+":"+id;
  }
  public static string SaveAsFocus(IntPtr dialog){
    if(!IsForeground(dialog)||!IsSaveAsDialog(dialog))return "unavailable";
    uint pid;
    uint thread=GetWindowThreadProcessId(dialog,out pid);
    var info=new GUITHREADINFO{cbSize=(uint)Marshal.SizeOf<GUITHREADINFO>()};
    if(thread==0||!GetGUIThreadInfo(thread,ref info)||!OwnedChild(dialog,info.hwndFocus))return "unavailable";
    IntPtr[] edits;
    try{edits=NativeFileNameEdits(dialog,true);}catch(InvalidOperationException){return "unavailable";}
    if(edits.Length!=1)return "unavailable";
    if(info.hwndFocus==edits[0])return "edit";
    if(info.hwndFocus==GetAncestor(edits[0],1))return "combo";
    if(Text(info.hwndFocus,true)=="Button"&&GetDlgCtrlID(info.hwndFocus)==1)return "button";
    return "other";
  }
  public static string[] NativeFileNameProbe(IntPtr dialog){
    var result=new List<string>();
    foreach(var h in Children(dialog)){
      if(result.Count>=64)break;
      var row=ProbeControl(h);
      if(Text(h,true)=="Edit"&&GetDlgCtrlID(h)==1001){
        var parent=GetAncestor(h,1);
        for(int depth=0;depth<8&&OwnedChild(dialog,parent);depth++){
          row+=">"+ProbeControl(parent);
          parent=GetAncestor(parent,1);
        }
        row+=parent==dialog?">root":">unverified";
      }
      result.Add(row);
    }
    return result.ToArray();
  }
  public static bool Dialog(IntPtr h,IntPtr owner,string[] titles){
    return h!=IntPtr.Zero&&h!=owner&&IsWindowVisible(h)&&GetAncestor(h,3)==owner
      &&Text(h,true)=="#32770"&&Array.IndexOf(titles,Text(h,false))>=0;
  }
  // Only the exact native filename control of an owned fixture dialog can
  // receive these bounded cross-process WM_SETTEXT / WM_GETTEXT messages.
  static void RequireNativeFileName(IntPtr owner,uint ownerPid,IntPtr dialog,uint pid,string[] titles,IntPtr edit,bool saveAs){
    if((saveAs&&(ownerPid!=pid||!IsSaveAsDialog(dialog)))||Pid(owner)!=ownerPid||!IsWindowVisible(owner)||Text(owner,false)!=RootTitle||
      !Dialog(dialog,owner,titles)||Pid(dialog)!=pid||!IsForeground(dialog))
      throw new InvalidOperationException("Owned file dialog identity changed.");
    var rows=NativeFileNameEdits(dialog,saveAs);
    int style=GetWindowLong(edit,-16);
    if(rows.Length!=1||rows[0]!=edit||!IsNativeEdit(dialog,edit)||
      (style&0x40000000)==0||(style&(0x20|0x800))!=0)
      throw new InvalidOperationException("Exact writable file-name edit changed.");
  }
  static string ReadExactControlText(IntPtr h,int capacity){
    var b=new StringBuilder(capacity);
    UIntPtr count;
    if(SendTextGet(h,0x000D,new UIntPtr((uint)capacity),b,0x23,1500,out count)==IntPtr.Zero||
      count.ToUInt64()>=(ulong)(capacity-1)||count.ToUInt64()!=(ulong)b.Length)
      throw new InvalidOperationException("Native control text query failed.");
    return b.ToString();
  }
  static IntPtr RequireChooserButton(IntPtr dialog,string[] labels){
    var matches=new List<IntPtr>();
    foreach(var h in Children(dialog))
      if(GetDlgCtrlID(h)==1&&Text(h,true)=="Button")matches.Add(h);
    if(matches.Count!=1||Array.IndexOf(labels,ReadExactControlText(matches[0],128))<0)
      throw new InvalidOperationException("Exact native chooser action is not available.");
    return matches[0];
  }
  static KEYINPUT Key(ushort vk,ushort scan,uint flags){
    return new KEYINPUT{type=1,value=new INPUTVALUE{keyboard=new KEYBOARD{vk=vk,scan=scan,flags=flags}}};
  }
  // Save As's shell combo can retain WM_SETTEXT text without updating its
  // native filename model. Use real keyboard input only to the exact owned,
  // focused Save As edit. No activation, generic key or alternate editor.
  static void TypeSaveAsFilename(IntPtr owner,uint ownerPid,IntPtr dialog,uint pid,string[] titles,IntPtr edit,string value){
    RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,true);
    if(SaveAsFocus(dialog)!="edit"||Marshal.SizeOf<KEYINPUT>()!=Marshal.SizeOf<INPUT>())
      throw new InvalidOperationException("Exact Save As edit is not focused.");
    foreach(int key in new[]{0x10,0x11,0x12,0x5B,0x5C})
      if((GetAsyncKeyState(key)&0x8000)!=0)throw new InvalidOperationException("Unexpected keyboard modifier.");
    var keys=new List<KEYINPUT>{Key(0x11,0,0),Key(0x41,0,0),Key(0x41,0,2),Key(0x11,0,2)};
    foreach(char ch in value){keys.Add(Key(0,ch,4));keys.Add(Key(0,ch,6));}
    RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,true);
    if(SaveAsFocus(dialog)!="edit")throw new InvalidOperationException("Save As edit focus changed.");
    if(SendKeyboardInput((uint)keys.Count,keys.ToArray(),Marshal.SizeOf<KEYINPUT>())!=(uint)keys.Count)
      throw new InvalidOperationException("Save As filename keystrokes were incomplete.");
    for(int attempt=0;attempt<100;attempt++){
      RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,true);
      if(SaveAsFocus(dialog)!="edit")throw new InvalidOperationException("Save As edit focus changed while typing.");
      if(ReadExactControlText(edit,2050)==value)return;
      System.Threading.Thread.Sleep(20);
    }
    throw new InvalidOperationException("Typed Save As filename did not match exactly.");
  }
  public static void ChooseNativeFileNames(IntPtr owner,uint ownerPid,IntPtr dialog,uint pid,string[] titles,IntPtr edit,string value,string[] labels,bool saveAs){
    if(String.IsNullOrEmpty(value)||value.Length>2048||value.IndexOfAny(new[]{'\0','\r','\n'})>=0)
      throw new InvalidOperationException("Fixture file-name input rejected.");
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)throw new InvalidOperationException("Physical DPI mapping unavailable.");
    try{
      RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,saveAs);
      var button=RequireChooserButton(dialog,labels);
      RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,saveAs);
      if(saveAs)TypeSaveAsFilename(owner,ownerPid,dialog,pid,titles,edit,value);
      else{
        UIntPtr result;
        if(SendEditSet(edit,0x000C,UIntPtr.Zero,value,0x23,1500,out result)==IntPtr.Zero||result==UIntPtr.Zero)
          throw new InvalidOperationException("Native filename input failed.");
      }
      RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,saveAs);
      if(ReadExactControlText(edit,2050)!=value)
        throw new InvalidOperationException("Native filename input readback mismatch.");
      if(RequireChooserButton(dialog,labels)!=button)
        throw new InvalidOperationException("Native chooser action changed.");
      RECT r;
      if(!GetWindowRect(button,out r)||r.right-r.left<3||r.bottom-r.top<3)
        throw new InvalidOperationException("Native chooser action is not visible.");
      var p=new POINT{x=r.left+(r.right-r.left)/2,y=r.top+(r.bottom-r.top)/2};
      if(WindowFromPoint(p)!=button||!SetCursorPos(p.x,p.y))
        throw new InvalidOperationException("Native chooser action hit changed.");
      RequireNativeFileName(owner,ownerPid,dialog,pid,titles,edit,saveAs);
      if(ReadExactControlText(edit,2050)!=value||RequireChooserButton(dialog,labels)!=button||
        !OwnedChild(dialog,button)||!IsForeground(dialog)||WindowFromPoint(p)!=button)
        throw new InvalidOperationException("Native chooser changed before confirmation.");
      if(SendInput(2,new[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}},Marshal.SizeOf<INPUT>())!=2)
        throw new InvalidOperationException("Native chooser click was incomplete.");
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  // New-plugin installation uses the product's real native OkCancel dialog.
  // Actual hosted proof exposed two owned Buttons without standard IDOK/IDCANCEL IDs.
  static readonly string[] InstallConsentTitle={"安装插件 ZIP"};
  static readonly string[] InstallConsentOk={"OK","&OK","确定","确定(O)","确定(&O)"};
  static readonly string[] InstallConsentCancel={"Cancel","&Cancel","取消","取消(C)","取消(&C)"};
  static string InstallConsentButtonKind(IntPtr h){
    string label=ReadExactControlText(h,128);
    if(Array.IndexOf(InstallConsentOk,label)>=0)return "ok";
    if(Array.IndexOf(InstallConsentCancel,label)>=0)return "cancel";
    return "other";
  }
  static IntPtr[] RequireInstallConsentButtons(IntPtr dialog){
    IntPtr ok=IntPtr.Zero,cancel=IntPtr.Zero;
    int count=0;
    foreach(var h in Children(dialog)){
      if(Text(h,true)!="Button")continue;
      count++;
      string kind=InstallConsentButtonKind(h);
      if(kind=="ok"&&ok==IntPtr.Zero)ok=h;
      else if(kind=="cancel"&&cancel==IntPtr.Zero)cancel=h;
      else throw new InvalidOperationException("Unexpected native install consent button.");
    }
    if(count!=2||ok==IntPtr.Zero||cancel==IntPtr.Zero||ok==cancel)
      throw new InvalidOperationException("Exact native install consent pair is not available.");
    return new[]{ok,cancel};
  }
  static void RequireInstallConsentRoot(IntPtr owner,uint pid,IntPtr dialog){
    if(Pid(owner)!=pid||Pid(dialog)!=pid||!IsWindowVisible(owner)||
       Text(owner,false)!=RootTitle||
       !Dialog(dialog,owner,InstallConsentTitle)||!IsForeground(dialog))
      throw new InvalidOperationException("Owned new-plugin consent dialog changed.");
    var dialogs=Dialogs(owner,InstallConsentTitle);
    if(dialogs.Length!=1||dialogs[0]!=dialog)throw new InvalidOperationException("Ambiguous new-plugin consent dialog.");
  }
  public static string[] InstallConsentProbe(IntPtr owner,uint pid,IntPtr dialog){
    RequireInstallConsentRoot(owner,pid,dialog);
    var rows=new List<string>();
    foreach(var h in Children(dialog)){
      if(rows.Count>=16)break;
      if(Text(h,true)!="Button")continue;
      int id=GetDlgCtrlID(h);
      string code=id==1?"1":id==2?"2":"other";
      string kind="unavailable";
      try{kind=InstallConsentButtonKind(h);}
      catch(InvalidOperationException){}
      rows.Add("Button:"+code+":"+kind);
    }
    return rows.ToArray();
  }
  public static void ConfirmReviewedInstall(IntPtr owner,uint pid,IntPtr dialog){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)throw new InvalidOperationException("Physical DPI mapping unavailable.");
    try{
      RequireInstallConsentRoot(owner,pid,dialog);
      var buttons=RequireInstallConsentButtons(dialog);
      var button=buttons[0];
      RECT r;
      if(!GetWindowRect(button,out r)||r.right-r.left<3||r.bottom-r.top<3)
        throw new InvalidOperationException("Native install consent action is not visible.");
      var p=new POINT{x=r.left+(r.right-r.left)/2,y=r.top+(r.bottom-r.top)/2};
      if(WindowFromPoint(p)!=button||!SetCursorPos(p.x,p.y))
        throw new InvalidOperationException("Native install consent action hit changed.");
      RequireInstallConsentRoot(owner,pid,dialog);
      var fresh=RequireInstallConsentButtons(dialog);
      if(fresh[0]!=button||fresh[1]!=buttons[1]||!OwnedChild(dialog,button)||
         !IsForeground(dialog)||WindowFromPoint(p)!=button)
        throw new InvalidOperationException("Native install consent changed before confirmation.");
      if(SendInput(2,new[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}},Marshal.SizeOf<INPUT>())!=2)
        throw new InvalidOperationException("Native install consent click was incomplete.");
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  public static IntPtr[] Dialogs(IntPtr owner,string[] titles){
    var r=new List<IntPtr>();EnumWindows((h,_)=>{if(Dialog(h,owner,titles))r.Add(h);return true;},IntPtr.Zero);return r.ToArray();
  }
  // Physical click on the one rectangle reported by the original accessible
  // button. Focus and exact root hit must survive positioning. No keyboard injection.
  public static string PhysicalMainBounds(IntPtr root,uint pid){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)throw new InvalidOperationException("Physical DPI mapping unavailable.");
    try{
      if(Pid(root)!=pid||!IsWindowVisible(root)||Text(root,false)!=RootTitle||GetAncestor(root,2)!=root)
        throw new InvalidOperationException("Original main identity changed.");
      RECT bounds;
      var monitor=MonitorFromWindow(root,2);
      var info=new MONITORINFO{cbSize=(uint)Marshal.SizeOf<MONITORINFO>()};
      if(monitor==IntPtr.Zero||!GetMonitorInfo(monitor,ref info)||!GetWindowRect(root,out bounds))
        throw new InvalidOperationException("Physical original window/work area query failed.");
      string record="window="+bounds.left+","+bounds.top+","+bounds.right+","+bounds.bottom+
        " work="+info.work.left+","+info.work.top+","+info.work.right+","+info.work.bottom;
      if(bounds.left<info.work.left||bounds.top<info.work.top||bounds.right>info.work.right||bounds.bottom>info.work.bottom)
        throw new InvalidOperationException("Original main window is not physically within usable display: "+record);
      return record;
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  public static void Focus(IntPtr root,uint pid){
    if(Pid(root)!=pid||!IsWindowVisible(root)||Text(root,false)!=RootTitle||GetAncestor(root,2)!=root)throw new InvalidOperationException("Owned main identity changed.");
    if(GetForegroundWindow()!=root)SetForegroundWindow(root);
    if(GetForegroundWindow()!=root)throw new InvalidOperationException("Owned main could not receive focus.");
  }
  static void RequireMainPoint(IntPtr root,uint pid,POINT p){
    if(Pid(root)!=pid||!IsWindowVisible(root)||Text(root,false)!=RootTitle||GetAncestor(root,2)!=root||
      GetForegroundWindow()!=root||GetAncestor(WindowFromPoint(p),2)!=root)throw new InvalidOperationException("Owned main point changed.");
  }
  static void RequireCursor(POINT p){
    POINT actual;
    if(!GetCursorPos(out actual))throw new InvalidOperationException("Physical cursor query failed.");
    if(actual.x!=p.x||actual.y!=p.y){
      RECT clip;
      var clipText=GetClipCursor(out clip)?clip.left+","+clip.top+","+clip.right+","+clip.bottom:"unavailable";
      throw new InvalidOperationException("Physical cursor changed; requested="+p.x+","+p.y+" actual="+actual.x+","+actual.y+" clip="+clipText);
    }
  }
  public static void Move(IntPtr root,uint pid,int x,int y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)throw new InvalidOperationException("Physical DPI mapping unavailable.");
    try{
      var p=new POINT{x=x,y=y};
      RequireMainPoint(root,pid,p);
      if(!SetCursorPos(x,y))throw new InvalidOperationException("Native cursor move failed.");
      RequireCursor(p);
      RequireMainPoint(root,pid,p);
    }finally{SetThreadDpiAwarenessContext(old);}
  }
  public static void Click(IntPtr root,uint pid,int x,int y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)throw new InvalidOperationException("Physical DPI mapping unavailable.");
    try{
      var p=new POINT{x=x,y=y};
      RequireMainPoint(root,pid,p);
      RequireCursor(p);
      if(SendInput(2,new[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}},Marshal.SizeOf<INPUT>())!=2)
        throw new InvalidOperationException("Native click was incomplete.");
    }finally{SetThreadDpiAwarenessContext(old);}
  }
}
'@
$stdout=Join-Path $root 'app.out'
$stderr=Join-Path $root 'app.err'
$process=Start-Process -FilePath $exe -ArgumentList ('--enable-logging=stderr "'+$app+'"') -WorkingDirectory $app -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
$script:phase='startup'
$script:chooserProbe=''
$script:consentProbe=''
function Alive {
  $process.Refresh()
  if($process.HasExited){throw "Fixture exited before $script:phase."}
}
function Await([scriptblock]$read,[int]$seconds=25) {
  $deadline=[DateTime]::UtcNow.AddSeconds($seconds)
  do {
    Alive
    $result=& $read
    if($null -ne $result){return $result}
    Start-Sleep -Milliseconds 180
  } while([DateTime]::UtcNow -lt $deadline)
  throw "Timed out in $script:phase."
}
function Main {
  $handles=@([JsNativeProof]::Main([uint32]$process.Id))
  if($handles.Count -gt 1){throw 'Duplicate isolated main roots.'}
  if($handles.Count -eq 1){return $handles[0]}
}
function ConfirmProcess([uint32]$id) {
  # Only the launched fixture or WebView2 descendants whose live parent chain
  # reaches it are eligible. Save/install dialogs must be same-process.
  if($id -eq $process.Id){return $true}
  $cursor=$id
  for($i=0;$i -lt 12;$i++){
    $rec=Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$cursor"
    if($null -eq $rec -or $rec.ParentProcessId -eq 0 -or $rec.ParentProcessId -eq $cursor){return $false}
    if($i -eq 0 -and $rec.ExecutablePath -ine $exe){return $false}
    $cursor=[uint32]$rec.ParentProcessId
    if($cursor -eq $process.Id){return $true}
  }
  return $false
}
function Button([IntPtr]$main,[string]$name){
  $rootElement=[Windows.Automation.AutomationElement]::FromHandle($main)
  $query=[Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name))
  $found=@($rootElement.FindAll([Windows.Automation.TreeScope]::Descendants,$query) | Where-Object {
    $_.Current.Name -ceq $name -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen -and -not $_.Current.BoundingRectangle.IsEmpty
  })
  if($found.Count -gt 1){throw 'Ambiguous original CTA.'}
  if($found.Count -eq 1){return $found[0]}
}
function ClickButton([IntPtr]$main,[string]$name) {
  $button=Await { Button $main $name } 30
  if(-not (ConfirmProcess $button.Current.ProcessId)){throw 'CTA does not belong to isolated process tree.'}
  if($script:phase -ceq 'normal native install CTA'){
    # The stage-aware manager renders a different accessible name for the
    # original installation button. Re-resolve the same UIA node before hit.
    if($name -cne '安装 / 更新 ZIP'){throw 'Unexpected normal ZIP CTA name.'}
    $fresh=Button $main $name
    if($null -eq $fresh -or -not [Windows.Automation.Automation]::Compare($button,$fresh) -or
       -not (ConfirmProcess $fresh.Current.ProcessId)){throw 'Original ZIP CTA changed before click.'}
    $button=$fresh
  }
  $r=$button.Current.BoundingRectangle
  if($r.Width -lt 3 -or $r.Height -lt 3){throw 'Original CTA is not visible.'}
  [JsNativeProof]::Click($main,[uint32]$process.Id,[int]($r.Left+$r.Width/2),[int]($r.Top+$r.Height/2))
}
function ClickFixtureButton([IntPtr]$main,[string]$id) {
  $expected = switch -CaseSensitive ($script:phase) {
    'actual Core import CTA' {'openBtn'}
    'import source menu' {'importSourceBtn'}
    'folder chooser CTA' {'importChooseFolderBtn'}
    'actual Core commit CTA' {'importCommitBtn'}
    default {throw 'Unexpected fixture click phase.'}
  }
  if($id -cne $expected -or (Main) -ne $main){throw 'Original fixture target identity changed.'}
  [JsNativeProof]::Focus($main,[uint32]$process.Id)
  $request=Join-Path $root ($id+'.request')
  $geometry=Join-Path $root ($id+'.geometry')
  $hover=Join-Path $root ($id+'.hover')
  $receipt=Join-Path $root ($id+'.trusted')
  if((Test-Path -LiteralPath $request) -or (Test-Path -LiteralPath $geometry) -or (Test-Path -LiteralPath $hover) -or (Test-Path -LiteralPath $receipt)){throw 'Duplicate fixture click request.'}
  [IO.File]::WriteAllText($request,'ok',$utf8)
  $point=Await {
    if(Test-Path -LiteralPath $geometry){return ConvertFrom-Json ([IO.File]::ReadAllText($geometry))}
    return $null
  } 30
  $age=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()-[long]$point.time
  if($point.id -cne $id -or $age -lt 0 -or $age -gt 1500 -or (Main) -ne $main){throw 'Original fixture target geometry is stale or mismatched.'}
  [JsNativeProof]::Move($main,[uint32]$process.Id,[int]$point.x,[int]$point.y)
  Write-Output ('Native physical move: '+$id)
  $null=Await {if(Test-Path -LiteralPath $hover){return $true};return $null} 10
  Write-Output ('Trusted original hover: '+$id)
  if((Main) -ne $main){throw 'Original fixture main changed before click.'}
  [JsNativeProof]::Click($main,[uint32]$process.Id,[int]$point.x,[int]$point.y)
  Write-Output ('Native physical click: '+$id)
  $null=Await {if(Test-Path -LiteralPath $receipt){return $true};return $null} 10
  Write-Output ('Trusted original CTA: '+$id)
}
function FindDialog([IntPtr]$main,[string[]]$titles,[bool]$sameProcess) {
  $rows=@([JsNativeProof]::Dialogs($main,$titles))
  if($rows.Count -gt 1){throw 'Ambiguous owned dialog.'}
  if($rows.Count -eq 1){
    $id=[JsNativeProof]::Pid($rows[0])
    if(($sameProcess -and $id -ne $process.Id) -or -not (ConfirmProcess $id)){throw 'Unexpected dialog process.'}
    return $rows[0]
  }
}
function DialogControls([IntPtr]$dialog,[Windows.Automation.ControlType]$kind) {
  $rootElement=[Windows.Automation.AutomationElement]::FromHandle($dialog)
  $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,$kind)
  $nodes=@($rootElement.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
  if($nodes.Count -gt 160){throw 'Unexpected dialog control count.'}
  $nodes | Where-Object { $_.Current.ProcessId -eq [JsNativeProof]::Pid($dialog) -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen }
}
function InvokeDialogButton([IntPtr]$main,[IntPtr]$dialog,[string[]]$titles,[bool]$sameProcess,[string[]]$labels) {
  if((FindDialog $main $titles $sameProcess) -ne $dialog -or -not [JsNativeProof]::IsForeground($dialog)){throw 'Owned dialog changed before action.'}
  $nodes=@(DialogControls $dialog ([Windows.Automation.ControlType]::Button) | Where-Object {
    $_.Current.AutomationId -ceq '1' -and $_.Current.Name -cin $labels
  })
  if($nodes.Count -ne 1){throw 'Expected a unique native dialog action.'}
  $pattern=$null
  if(-not $nodes[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){throw 'Native dialog action has no Invoke pattern.'}
  if((FindDialog $main $titles $sameProcess) -ne $dialog -or -not [JsNativeProof]::IsForeground($dialog)){throw 'Owned dialog changed immediately before action.'}
  $pattern.Invoke()
}
function HasFileNameLabel($node,[uint32]$dialogPid) {
  $label=@('Folder:','Folder','Folder name:','Folder name','文件夹:','文件夹：','文件夹','File name:','File name','&File name:','&File name','文件名:','文件名：','文件名','文件名(&N):','文件名(&N)：')
  $current=$node.Current
  if($current.Name -cin $label){return $true}
  $labeler=$current.LabeledBy
  return $null -ne $labeler -and $labeler.Current.ProcessId -eq $dialogPid -and $labeler.Current.Name -cin $label
}
function FileNameIdentity([string]$id,[bool]$directLabel,[bool]$hostAnchor,[bool]$hostLabel,[bool]$ownedRoot,[bool]$eligible,[bool]$nativeEdt1=$false) {
  # edt1=1152; cmb13=1148; modern nested Edit also exposes 1001 or blank.
  # Never select by type alone; an unnamed edit needs a specific labelled host.
  if(-not $ownedRoot -or -not $eligible){return $false}
  return $nativeEdt1 -or
    ($id -cin @('1001','1148','1152') -and $directLabel) -or
    ($id -cin @('','1001','1148','1152') -and $hostAnchor -and $hostLabel)
}
function TestFileNameIdentity {
  if(-not (FileNameIdentity '1152' $true $false $false $true $true) -or
     -not (FileNameIdentity '1001' $false $true $true $true $true) -or
     -not (FileNameIdentity '' $false $true $true $true $true) -or
     (FileNameIdentity '1152' $false $false $false $true $true) -or
     (FileNameIdentity 'other' $true $true $true $true $true) -or
     (FileNameIdentity '' $false $false $true $true $true) -or
     (FileNameIdentity '' $false $true $false $true $true) -or
     (FileNameIdentity '1152' $true $true $true $false $true) -or
     (FileNameIdentity '1152' $true $true $true $true $false) -or
     -not (FileNameIdentity '1152' $false $false $false $true $true $true) -or
     -not (FileNameIdentity 'other' $false $false $false $true $true $true) -or
     (FileNameIdentity '1152' $false $false $false $false $true $true)){
    throw 'File name identity policy regression.'
  }
}
function FileNameEditEvidence($node,$dialogRoot,[uint32]$dialogPid,[IntPtr[]]$nativeEdits) {
  $current=$node.Current
  $id=[string]$current.AutomationId
  $label=HasFileNameLabel $node $dialogPid
  $anchor=$false
  $hostLabel=$false
  $root=$false
  $walker=[Windows.Automation.TreeWalker]::RawViewWalker
  $parent=$walker.GetParent($node)
  for($depth=0;$null -ne $parent -and $depth -lt 12;$depth++){
    if([Windows.Automation.Automation]::Compare($parent,$dialogRoot)){$root=$true;break}
    $p=$parent.Current
    if($p.ProcessId -ne $dialogPid){break}
    if($p.AutomationId -cin @('1148','FileNameControlHost') -or $p.ClassName -ceq 'FileNameControlHost'){$anchor=$true}
    if($p.ControlType -eq [Windows.Automation.ControlType]::ComboBox -or $p.ControlType -eq [Windows.Automation.ControlType]::Pane){
      if(HasFileNameLabel $parent $dialogPid){$hostLabel=$true}
    }
    $parent=$walker.GetParent($parent)
  }
  $nativeEdt1=$nativeEdits -ccontains ([IntPtr]$current.NativeWindowHandle)
  $typeId=$current.ControlType.Id
  $eligible=$current.ProcessId -eq $dialogPid -and $current.IsEnabled -and -not $current.IsOffscreen -and
    -not $current.BoundingRectangle.IsEmpty -and -not $current.IsPassword -and
    ($typeId -eq ([Windows.Automation.ControlType]::Edit).Id -or
      ($nativeEdt1 -and $typeId -eq ([Windows.Automation.ControlType]::Document).Id))
  $kind=if($id -cmatch '^[0-9]{1,5}$'){$id}elseif($id -ceq ''){'empty'}else{'other'}
  $cls=if($current.ClassName -cin @('Edit','ComboBox','ComboBoxEx32','FileNameControlHost','DirectUIHWND','DUIViewWndClassName','Static','Button','CtrlNotifySink','SHELLDLL_DefView','ToolbarWindow32','SysListView32','SysTreeView32')){$current.ClassName}else{'other'}
  return [pscustomobject]@{
    Node=$node
    Trace=[ordered]@{id=$kind;class=$cls;controlType=$current.ControlType.Id;directLabel=$label;hostAnchor=$anchor;hostLabel=$hostLabel;ownedRoot=$root;eligible=$eligible;nativeEdt1=$nativeEdt1}
    Match=(FileNameIdentity $id $label $anchor $hostLabel $root $eligible $nativeEdt1)
  }
}
function ReadFileNameEdit([IntPtr]$main,[IntPtr]$dialog,[string[]]$titles,[bool]$sameProcess) {
  if((FindDialog $main $titles $sameProcess) -ne $dialog){throw 'Owned chooser changed before inspecting controls.'}
  $dialogPid=[JsNativeProof]::Pid($dialog)
  if(-not [JsNativeProof]::IsForeground($dialog)){return $null}
  $saveAs=$script:phase -ceq 'actual native Save As'
  if($saveAs -and (-not $sameProcess -or $dialogPid -ne $process.Id -or $titles.Count -ne 1 -or $titles[0] -cne '导出 JS 插件草稿')){throw 'Unexpected Save As identity.'}
  $nativeEdits=@([JsNativeProof]::NativeFileNameEdits($dialog,$saveAs))
  if($nativeEdits.Count -gt 1){throw 'Ambiguous native filename HWND.'}
  if($nativeEdits.Count -eq 1){
    $script:chooserProbe=ConvertTo-Json -Compress -InputObject ([ordered]@{nativeMatches=1;foreground=$true;route='exact-native-edit'})
    return [pscustomobject]@{Native=$nativeEdits[0];Node=$null}
  }
  $dialogRoot=[Windows.Automation.AutomationElement]::FromHandle($dialog)
  $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
  $edits=@($dialogRoot.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
  if($edits.Count -gt 160){throw 'Unexpected chooser edit count.'}
  $ownedEdits=@($edits | Where-Object {$_.Current.ProcessId -eq $dialogPid})
  $rows=@($ownedEdits | ForEach-Object {FileNameEditEvidence $_ $dialogRoot $dialogPid $nativeEdits})
  $candidates=@($rows | Where-Object {$_.Match})
  $foreground=[JsNativeProof]::IsForeground($dialog)
  $probePattern=$null
  $patternReady=$false
  if($candidates.Count -eq 1){$patternReady=$candidates[0].Node.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$probePattern) -and -not $probePattern.Current.IsReadOnly}
  # Diagnostics contain only known ID categories and boolean evidence, no UI text, paths, PIDs, values, or coordinates.
  $script:chooserProbe=ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{
    edits=$edits.Count;ownedEdits=$ownedEdits.Count;matches=$candidates.Count;foreground=$foreground;patternReady=$patternReady;nativeMatches=$nativeEdits.Count
    native=@([JsNativeProof]::NativeFileNameProbe($dialog));rows=@($rows | Select-Object -First 32 | ForEach-Object {$_.Trace})
  })
  if($saveAs){return $null} # The special Save As route never falls back to a UIA editor.
  if($candidates.Count -gt 1){throw 'Ambiguous owned native File name edit.'}
  if($candidates.Count -eq 1 -and $foreground -and $patternReady){return [pscustomobject]@{Native=[IntPtr]::Zero;Node=$candidates[0].Node}}
}
function AssertFixtureFileNames([string]$value) {
  if($script:phase -cne 'actual native folder chooser' -or $value -cne $fixtureFolder -or -not (Test-Path -LiteralPath $value -PathType Container)){throw 'Unexpected fixture source folder.'}
  if((Get-Item -LiteralPath $value).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Fixture source is not a regular folder.'}
}
function Choose([IntPtr]$main,[string[]]$titles,[bool]$sameProcess,[string]$value,[string[]]$labels) {
  $script:chooserProbe=''
  $script:saveAsFocusBefore='unavailable'
  $dialog=Await { FindDialog $main $titles $sameProcess } 25
  # The Win32 #32770 can appear before its asynchronous UIA descendants.
  $candidate=Await {
    try {ReadFileNameEdit $main $dialog $titles $sameProcess}
    catch [Windows.Automation.ElementNotAvailableException] {return $null}
  } 25
  AssertFixtureFileNames $value
  if($candidate.Native -ne [IntPtr]::Zero){
    if((FindDialog $main $titles $sameProcess) -ne $dialog){throw 'Owned chooser changed before native selection.'}
    if($script:phase -ceq 'actual native Save As'){$script:saveAsFocusBefore=[JsNativeProof]::SaveAsFocus($dialog)}
    [JsNativeProof]::ChooseNativeFileNames($main,[uint32]$process.Id,$dialog,[JsNativeProof]::Pid($dialog),$titles,$candidate.Native,$value,$labels,($script:phase -ceq 'actual native Save As'))
    $script:chooserProbe=''
    return
  }
  $node=$candidate.Node
  $pattern=$null
  if(-not $node.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){throw 'Expected writable native File name edit.'}
  $fresh=ReadFileNameEdit $main $dialog $titles $sameProcess
  if($null -eq $fresh -or $fresh.Native -ne [IntPtr]::Zero -or -not [Windows.Automation.Automation]::Compare($node,$fresh.Node)){throw 'Owned File name edit changed before selection.'}
  if((FindDialog $main $titles $sameProcess) -ne $dialog -or -not [JsNativeProof]::IsForeground($dialog)){throw 'Owned chooser changed before selecting synthetic files.'}
  $pattern.SetValue($value)
  if($pattern.Current.Value -cne $value){throw 'Native chooser did not retain the exact owned file names.'}
  InvokeDialogButton $main $dialog $titles $sameProcess $labels
  $script:chooserProbe=''
}
function WaitMarker([string]$stage){
  $null=Await {
    foreach($failure in @('failed-open','failed-stage','failed-append')){
      if(Test-Path -LiteralPath (Join-Path $root ($failure+'.flag'))){throw ('Hosted fixture '+$failure)}
    }
    if(Test-Path -LiteralPath (Join-Path $root ($stage+'.flag'))){return $true}
    return $null
  } 60
}
try {
  TestFileNameIdentity
  $script:phase='owner readiness'
  WaitMarker 'ready'
  [JsNativeProof]::RootTitle='DKDS Disposable Folder Main'
  $main=Await { Main } 30
  $script:phase='original production physical geometry'
  $initialPhysical=[JsNativeProof]::PhysicalMainBounds($main,[uint32]$process.Id)
  Write-Output ('Original production physical geometry: '+$initialPhysical)
  $script:phase='actual Core import CTA'
  ClickFixtureButton $main 'openBtn'
  $script:phase='import source menu'
  ClickFixtureButton $main 'importSourceBtn'
  $script:phase='folder chooser CTA'
  ClickFixtureButton $main 'importChooseFolderBtn'
  $script:phase='actual native folder chooser'
  Choose $main @('选择本地数据文件夹') $true $fixtureFolder @('Select Folder','&Select Folder','Select folder','选择文件夹','选择文件夹(S)','选择文件夹(&S)')
  $script:phase='70 lazy entries staged'
  WaitMarker 'staged'
  $script:phase='actual Core commit CTA'
  ClickFixtureButton $main 'importCommitBtn'
  $script:phase='B-only append 70 source rows'
  WaitMarker 'done'
  $script:phase='unchanged original production geometry'
  if((Main) -ne $main){throw 'Original main window changed.'}
  $finalPhysical=[JsNativeProof]::PhysicalMainBounds($main,[uint32]$process.Id)
  if($initialPhysical -cne $finalPhysical){throw 'Original native window bounds changed during import.'}
  Write-Output ('Unchanged production physical geometry: '+$finalPhysical)
  if((Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash -cne $hashA -or (Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash -cne $hashB){throw 'Import unexpectedly wrote project files.'}
  foreach($name in $sourceHashes.Keys){if((Get-FileHash -LiteralPath (Join-Path $fixtureFolder $name) -Algorithm SHA256).Hash -cne $sourceHashes[$name]){throw 'Import modified source file.'}}
  Write-Output 'PASS Electron production geometry and native Folder Import: actual original window fits usable display with unchanged bounds and minimum, actual picker and Core action, 70 paged items one initial preview, all numeric sources imported only to B; projects and source files unchanged.'
} catch {
  Write-Output "Folder proof failed at $script:phase."
  if($script:chooserProbe){Write-Output ("Native chooser evidence: "+$script:chooserProbe)}
  $stages=@('native-launch','native-ready','window-created','page-loaded','renderer-ready','ready','staged','done','failed-open','failed-stage','failed-append') | Where-Object { Test-Path -LiteralPath (Join-Path $root ($_+'.flag')) }
  Write-Output ('Fixture markers: '+($stages -join ','))
  try{
    $process.Refresh()
    if(-not $process.HasExited){
      if($process.MainModule.FileName -ine $exe){throw 'Unexpected fixture process identity.'}
      $process.Kill($true);[void]$process.WaitForExit(10000)
    }
  }catch{Write-Output 'Fixture process shutdown diagnostics unavailable.'}
  foreach($log in @($stdout,$stderr)){
    try{
      if(Test-Path -LiteralPath $log){
        $share=[IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
        $stream=[IO.File]::Open($log,[IO.FileMode]::Open,[IO.FileAccess]::Read,$share)
        try{
          $offset=[Math]::Max([long]0,$stream.Length-16384);[void]$stream.Seek($offset,[IO.SeekOrigin]::Begin)
          $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::UTF8,$true)
          try{Write-Output $reader.ReadToEnd()}finally{$reader.Dispose()}
        }finally{$stream.Dispose()}
      }
    }catch{Write-Output 'Bounded fixture log unavailable.'}
  }
  throw
} finally {
  if(-not $process.HasExited -and $process.MainModule.FileName -ieq $exe){$process.Kill($true);$process.WaitForExit()}
  $process.Dispose()
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
