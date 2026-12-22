# Actual UI and dialog proof. No arbitrary paths, no generic input command and
# no existing profile; the synthetic fixture is the only executable plugin.
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:DKDS_JS_AUTHORING_RUNNER -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/feat/tauri-rust-desktop' -or
    -not [IO.Path]::IsPathFullyQualified([string]$env:RUNNER_TEMP)) {
  throw 'Native JS authoring proof requires the isolated hosted runner and exact feature branch.'
}
$root=Join-Path $env:RUNNER_TEMP ('dkds-js-native-'+[Guid]::NewGuid())
if(Test-Path -LiteralPath $root){throw 'Fixture root already exists.'}
$app=Join-Path $root 'app'
$inputs=Join-Path $root 'source'
$outputs=Join-Path $root 'output'
$env:DKDS_TOP_QA_DIR=Join-Path $root 'native-zip-fixture'
$env:DKDS_TOP_QA_PHASE='authoring-js-native'
$env:APPDATA=Join-Path $root 'roaming'
$env:LOCALAPPDATA=Join-Path $root 'local'
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $root 'webview'
New-Item -ItemType Directory -Path @($app,$inputs,$outputs,$env:DKDS_TOP_QA_DIR,$env:APPDATA,$env:LOCALAPPDATA,$env:WEBVIEW2_USER_DATA_FOLDER) | Out-Null
$exe=Join-Path $app 'dkds-tauri-desktop.exe'
Copy-Item -LiteralPath src-tauri/target/debug/dkds-tauri-desktop.exe -Destination $exe
$manifest='{"id":"generated.js.fixture","name":"Generated JS","version":"1.0.0","apiVersion":"1.19.0","entry":"plugin.js","pluginType":"extension","requiresCore":["capabilities"],"scripts":["plugin.js"],"enabled":true}'
$script="DKDSPlugins.define($manifest,async ctx=>{ctx.capabilities.register(ctx.manifest.id,{kind:'generated.draft.fixture',title:'Example',methods:{double:({value})=>value*2}});});"
$manifestFile=Join-Path $inputs 'plugin.json'
$sourceFile=Join-Path $inputs 'plugin.js'
[IO.File]::WriteAllText($manifestFile,$manifest)
[IO.File]::WriteAllText($sourceFile,$script)
$target=Join-Path $outputs 'generated.js.fixture.dkplugin'
$expected=[Convert]::FromBase64String((Get-Content -LiteralPath tests/fixtures/tauri-js-draft-format2.b64 -Raw).Trim())
$expectedHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($expected))
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Text;
public static class JsNativeProof {
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x,y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int left,top,right,bottom; }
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
  [DllImport("user32.dll")] static extern uint SendInput(uint n,INPUT[] input,int size);
  [DllImport("user32.dll",EntryPoint="SendInput")] static extern uint SendKeyboardInput(uint n,KEYINPUT[] input,int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder t,int n);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder t,int n);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int GetWindowLong(IntPtr h,int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT rect);
  [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr SendEditSet(IntPtr h,uint msg,UIntPtr w,string text,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode)] static extern IntPtr SendTextGet(IntPtr h,uint msg,UIntPtr w,[Out] StringBuilder text,uint flags,uint timeout,out UIntPtr result);
  public static uint Pid(IntPtr h){uint p;return GetWindowThreadProcessId(h,out p)==0?0:p;}
  static string Text(IntPtr h,bool cls){var s=new StringBuilder(256);if(cls)GetClassName(h,s,s.Capacity);else GetWindowText(h,s,s.Capacity);return s.ToString();}
  public static IntPtr[] Main(uint pid){
    var r=new List<IntPtr>();EnumWindows((h,_)=>{
      if(Pid(h)==pid&&GetWindow(h,4)==IntPtr.Zero&&IsWindowVisible(h)&&Text(h,false)=="DK Data Studio (Tauri preview)")r.Add(h);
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
    if((saveAs&&(ownerPid!=pid||!IsSaveAsDialog(dialog)))||Pid(owner)!=ownerPid||!IsWindowVisible(owner)||Text(owner,false)!="DK Data Studio (Tauri preview)"||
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
       Text(owner,false)!="DK Data Studio (Tauri preview)"||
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
  public static void Click(IntPtr root,uint pid,int x,int y){
    var old=SetThreadDpiAwarenessContext(new IntPtr(-4));
    if(old==IntPtr.Zero)throw new InvalidOperationException("Physical DPI mapping unavailable.");
    try {
      if(Pid(root)!=pid||!IsWindowVisible(root))throw new InvalidOperationException("Owned main root changed.");
      SetForegroundWindow(root);
      var p=new POINT{x=x,y=y};
      if(GetForegroundWindow()!=root||GetAncestor(WindowFromPoint(p),2)!=root||!SetCursorPos(x,y))
        throw new InvalidOperationException("Foreground input is not the exact owned main root.");
      if(Pid(root)!=pid||GetForegroundWindow()!=root||GetAncestor(WindowFromPoint(p),2)!=root)
        throw new InvalidOperationException("Owned input root changed.");
      if(SendInput(2,new[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}},Marshal.SizeOf<INPUT>())!=2)
        throw new InvalidOperationException("Native click was incomplete.");
    } finally {SetThreadDpiAwarenessContext(old);}
  }
}
'@
$stdout=Join-Path $root 'app.out'
$stderr=Join-Path $root 'app.err'
$process=Start-Process -FilePath $exe -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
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
    if($i -eq 0 -and $rec.Name -ine 'msedgewebview2.exe'){return $false}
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
  $label=@('File name:','File name','&File name:','&File name','文件名:','文件名：','文件名','文件名(&N):','文件名(&N)：')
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
  # No generic filename input: these exact paths were created by this run.
  switch -CaseSensitive ($script:phase) {
    'actual multi-source chooser' {
      if($value -cne ('"'+$manifestFile+'" "'+$sourceFile+'"')){throw 'Unexpected synthetic source filenames.'}
      foreach($file in @($manifestFile,$sourceFile)){
        $item=Get-Item -LiteralPath $file
        if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected synthetic source file.'}
      }
    }
    'actual native Save As' {
      if($value -cne $target -or (Test-Path -LiteralPath $target)){throw 'Unexpected or existing synthetic Save As destination.'}
    }
    'actual native ZIP chooser' {
      if($value -cne $target -or -not (ExactArchive $target)){throw 'Unexpected synthetic install archive.'}
    }
    default {throw 'No fixture filename input is permitted in this phase.'}
  }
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
function ExactArchive([string]$file) {
  if(-not (Test-Path -LiteralPath $file -PathType Leaf)){return $null}
  $row=Get-Item -LiteralPath $file
  if(($row.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $row.Length -ne $expected.Length -or
     (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -cne $expectedHash){
    throw 'The exported/installed archive did not equal the canonical SDK fixture bytes.'
  }
  return $true
}
try {
  TestFileNameIdentity
  $main=Await { Main } 45
  $script:phase='source CTA'
  ClickButton $main '从 JavaScript 创建'
  $script:phase='actual multi-source chooser'
  Choose $main @('Open','打开') $false ('"'+$manifestFile+'" "'+$sourceFile+'"') @('Open','&Open','打开','打开(O)')
  $script:phase='native stage and export CTA'
  ClickButton $main '导出 JS 插件'
  $script:phase='actual native Save As'
  if(Test-Path -LiteralPath $target){throw 'Refusing an existing export destination.'}
  Choose $main @('导出 JS 插件草稿') $true $target @('Save','&Save','保存','保存(S)')
  $script:phase='canonical exported archive'
  $null=Await { ExactArchive $target } 20
  $registry=Join-Path $env:DKDS_TOP_QA_DIR 'plugin-installed/generated.js.fixture'
  if(Test-Path -LiteralPath $registry){throw 'Export unexpectedly created a registry entry.'}
  Write-Output 'PASS actual native Save As wrote only the exact canonical SDK fixture.'
  # Allow main-window async export completion to settle before normal install.
  Start-Sleep -Milliseconds 700
  $script:phase='normal native install CTA'
  ClickButton $main '安装 / 更新 ZIP'
  $script:phase='actual native ZIP chooser'
  Choose $main @('安装本地 DKDS 插件 ZIP') $true $target @('Open','&Open','打开','打开(O)')
  $script:phase='normal reviewed install confirmation'
  $titles=@('安装插件 ZIP')
  $dialog=Await { FindDialog $main $titles $true } 25
  $lines=@(DialogControls $dialog ([Windows.Automation.ControlType]::Text) | ForEach-Object {$_.Current.Name})
  if(-not (($lines -join ' ') -cmatch 'Generated JS' -and ($lines -join ' ') -cmatch 'generated\.js\.fixture')){
    throw 'Native consent did not identify the exact synthetic plugin.'
  }
  if(Test-Path -LiteralPath $registry){throw 'Plugin persisted before reviewed confirmation.'}
  if((FindDialog $main $titles $true) -ne $dialog){throw 'Reviewed native install dialog changed.'}
  $script:consentProbe=(@([JsNativeProof]::InstallConsentProbe($main,[uint32]$process.Id,$dialog)) -join ',')
  [JsNativeProof]::ConfirmReviewedInstall($main,[uint32]$process.Id,$dialog)
  $script:consentProbe=''
  $script:phase='original registry activation and native install bytes'
  if(-not $process.WaitForExit(45000)){throw 'Original registry activation proof timed out.'}
  $process.Refresh()
  $proof=@(Get-Content -LiteralPath $stdout | Where-Object {$_ -ceq 'PASS native JS authoring: trusted source and Save As, export inert, normal ZIP install active'})
  if($process.ExitCode -ne 0 -or $proof.Count -ne 1){throw 'Actual original registry activation was not verified.'}
  $files=@(Get-ChildItem -LiteralPath $registry -File -Filter '*.dkplugin')
  if($files.Count -ne 1 -or -not (ExactArchive $files[0].FullName)){throw 'Unexpected persisted archive.'}
  $proof | Write-Output
} catch {
  Write-Output "Native JS authoring fixture failed at $script:phase."
  if($script:chooserProbe){Write-Output ("Native chooser evidence: "+$script:chooserProbe)}
  if($script:consentProbe){Write-Output ("Native install consent evidence: "+$script:consentProbe)}
  if($script:phase -ceq 'canonical exported archive'){
    $owned=@([JsNativeProof]::Dialogs($main,@('导出 JS 插件草稿')) | Where-Object {[JsNativeProof]::Pid($_) -eq $process.Id})
    Write-Output ('Native export evidence: '+(ConvertTo-Json -Compress -InputObject ([ordered]@{
      saveDialogOpen=($owned.Count -eq 1);saveDialogForeground=($owned.Count -eq 1 -and [JsNativeProof]::IsForeground($owned[0]));
      focusBefore=$script:saveAsFocusBefore;focusAfter=$(if($owned.Count -eq 1){[JsNativeProof]::SaveAsFocus($owned[0])}else{'unavailable'});
      expectedFile=(Test-Path -LiteralPath $target -PathType Leaf);
      doubleExtension=(Test-Path -LiteralPath ($target+'.dkplugin') -PathType Leaf)
    })))
    if(Test-Path -LiteralPath $stdout){
      Get-Content -LiteralPath $stdout | Where-Object {$_ -cmatch '^JS_EXPORT_PROOF (dialog_requested|dialog_cancelled|dialog_accepted|not_local_path|name_expected|name_double_extension|name_other|path_unexpected|path_expected|path_lexical_expected|path_lexical_other|parent_canonical_expected|parent_canonical_other|parent_canonical_unavailable|lease_rejected|persist_failed|persist_succeeded)$'} | Select-Object -Last 12
    }
  }
  # Only bounded fixed proof labels; not dialog paths or UI text.
  if(Test-Path -LiteralPath $stderr){
    Get-Content -LiteralPath $stderr -Tail 8 | Where-Object {$_ -cmatch '^(JS native proof phase timed out: [A-Za-z ]+|Unexpected draft or registry entry in fresh profile|Draft stage did not arise from the original trusted CTA, or activated a plugin|Export unexpectedly installed the plugin|Export CTA was not actually trusted|Install was not from original trusted CTA)$'}
  }
  throw
} finally {
  if(-not $process.HasExited){$null=$process.CloseMainWindow();if(-not $process.WaitForExit(5000)){$process.Kill();$process.WaitForExit()}}
  $process.Dispose()
  # Only the GUID fixture owned by this process, never a user installation.
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
