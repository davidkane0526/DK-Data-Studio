param([Parameter(Mandatory)][string]$ExecutablePath,[switch]$UnsignedDenial)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_ACTIONS -cne 'true' -or !$env:RUNNER_TEMP) {throw 'Disposable hosted Windows only.'}
$exe=[IO.Path]::GetFullPath($ExecutablePath)
$family=(& node -e "const p=require('./desktop/main-modules/paired-native-product').forPackage(require('./package.json'),require('./src/core/host/product-profile'));if(!p)process.exit(1);console.log(JSON.stringify(p));"|Out-String)|ConvertFrom-Json
if($LASTEXITCODE -ne 0 -or !$family){throw 'Exact packaged test product required.'}
$expected=[IO.Path]::GetFullPath((Join-Path $PWD ('dist\win-unpacked\'+$family.parentExe)))
if($exe -ine $expected -or !(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Exact normal packaged runtime required.'}
$helper=Join-Path ([IO.Path]::GetDirectoryName($exe)) 'resources\dkds-native\dkds-smb-picker-host.exe'
if(!(Test-Path -LiteralPath $helper -PathType Leaf) -or ((Get-Item -LiteralPath $helper).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Exact second staged helper required.'}
$status=(Get-AuthenticodeSignature -LiteralPath $helper).Status
if($UnsignedDenial){if($status -ne 'NotSigned'){throw 'Ordinary proof requires unsigned separate helper.'}}
elseif($status -eq 'NotSigned'){throw 'Actual product picker proof requires the existing signed helper.'}
$runner=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
$profile=Join-Path $runner ('dkds-smb-owner-profile-'+[Guid]::NewGuid().ToString('N'))
if(Test-Path -LiteralPath $profile){throw 'Fresh disposable profile required.'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DkdsSmbProofInput {
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder text,int cap);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int cap);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] static extern void mouse_event(uint f,uint dx,uint dy,uint data,UIntPtr info);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr l);
 delegate bool EnumProc(IntPtr h,IntPtr l);
 [StructLayout(LayoutKind.Sequential)] struct RECT {public int left,top,right,bottom;}
 [StructLayout(LayoutKind.Sequential)] struct POINT {public int x,y;public POINT(int a,int b){x=a;y=b;}}
 static bool Exact(IntPtr h,uint pid) { uint p; return h!=IntPtr.Zero&&IsWindow(h)&&IsWindowVisible(h)&&GetWindowThreadProcessId(h,out p)!=0&&p==pid; }
 static string Text(IntPtr h) {var s=new StringBuilder(260);GetWindowText(h,s,s.Capacity);return s.ToString();}
 static string Class(IntPtr h) {var s=new StringBuilder(64);GetClassName(h,s,s.Capacity);return s.ToString();}

 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsChild(IntPtr p,IntPtr c);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread,ref GUIINFO info);
 [DllImport("user32.dll")] static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
 [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint count,INPUT[] inputs,int size);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr w,StringBuilder text,uint flags,uint timeout,out UIntPtr result);
 [StructLayout(LayoutKind.Sequential)] struct GUIINFO { public uint size,flags;public IntPtr active,focus,capture,menu,moveSize,caret;public RECT rect; }
 [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int x,y;public uint data,flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Explicit)] struct INPUTDATA {[FieldOffset(0)] public KEYBDINPUT key;[FieldOffset(0)] public MOUSEINPUT mouse;}
 [StructLayout(LayoutKind.Sequential)] struct INPUT {public uint type;public INPUTDATA data;}
 static string SafeChain(IntPtr root,IntPtr h){var a=new List<string>();for(int i=0;i<12&&h!=IntPtr.Zero&&h!=root;i++,h=GetParent(h))a.Add(Class(h));return String.Join("/",a);}
 static string ControlText(IntPtr h){var s=new StringBuilder(32768);UIntPtr result;if(SendMessageTimeout(h,0x000D,(UIntPtr)(uint)s.Capacity,s,2,500,out result)==IntPtr.Zero)throw new Exception("Exact native control text unavailable");return s.ToString();}
 static IntPtr Focused(IntPtr root,uint pid){uint actual;uint t=GetWindowThreadProcessId(root,out actual);if(actual!=pid||t==0)throw new Exception("Exact dialog thread mismatch");var g=new GUIINFO();g.size=(uint)Marshal.SizeOf(typeof(GUIINFO));if(!GetGUIThreadInfo(t,ref g))throw new Exception("Exact dialog focus query failed");return g.focus;}
 static List<IntPtr> ChildRows(IntPtr root,uint pid){var rows=new List<IntPtr>();EnumChildWindows(root,(h,l)=>{if(Exact(h,pid)&&GetAncestor(h,2)==root){if(rows.Count>=180)return false;rows.Add(h);}return true;},IntPtr.Zero);if(rows.Count>=180)throw new Exception("Exact picker native child count exceeded");return rows;}
 public static string[] ChildShape(IntPtr root,uint pid){RequireForeground(root,pid);var rows=new List<string>();foreach(IntPtr h in ChildRows(root,pid)){string cls=Class(h);if(cls.IndexOf("Edit",StringComparison.OrdinalIgnoreCase)<0&&cls.IndexOf("Combo",StringComparison.OrdinalIgnoreCase)<0&&cls.IndexOf("Address",StringComparison.OrdinalIgnoreCase)<0&&cls.IndexOf("Breadcrumb",StringComparison.OrdinalIgnoreCase)<0&&cls!="Button")continue;rows.Add("class="+cls+" id="+GetDlgCtrlID(h)+" enabled="+IsWindowEnabled(h)+" chain="+SafeChain(root,h));}return rows.ToArray();}
 static void ClickExactChild(IntPtr root,IntPtr h,uint pid){RequireForeground(root,pid);if(!Exact(h,pid)||GetAncestor(h,2)!=root||!IsWindowEnabled(h))throw new Exception("Native control owner mismatch");RECT r;if(!GetWindowRect(h,out r)||r.right<=r.left||r.bottom<=r.top)throw new Exception("Native control geometry unavailable");int x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;IntPtr hit=WindowFromPoint(new POINT(x,y));if(hit!=h&&!IsChild(h,hit))throw new Exception("Exact native control covered");Click(x,y);}
 static void Chord(IntPtr root,uint pid,byte modifier,byte letter){RequireForeground(root,pid);keybd_event(modifier,0,0,UIntPtr.Zero);keybd_event(letter,0,0,UIntPtr.Zero);keybd_event(letter,0,2,UIntPtr.Zero);keybd_event(modifier,0,2,UIntPtr.Zero);System.Threading.Thread.Sleep(350);RequireForeground(root,pid);}
 static bool RealEdit(IntPtr root,uint pid,IntPtr h){return Exact(h,pid)&&GetAncestor(h,2)==root&&Class(h)=="Edit"&&IsWindowEnabled(h);}
 static bool AddressEdit(IntPtr root,uint pid,IntPtr h){if(!RealEdit(root,pid,h))return false;string chain=SafeChain(root,h);return chain.IndexOf("Address Band",StringComparison.OrdinalIgnoreCase)>=0||chain.IndexOf("Breadcrumb",StringComparison.OrdinalIgnoreCase)>=0||chain.IndexOf("AddressBand",StringComparison.OrdinalIgnoreCase)>=0;}
 public sealed class NativeField {public IntPtr Hwnd; public string Kind; public int Id;public string Chain;}
 public static NativeField PathField(IntPtr root,uint pid){
  RequireForeground(root,pid);var folder=new List<IntPtr>();
  foreach(IntPtr h in ChildRows(root,pid)){
   int id=GetDlgCtrlID(h);string chain=SafeChain(root,h);
   if(RealEdit(root,pid,h)&&(id==1001||id==1148)&&chain.IndexOf("ComboBox",StringComparison.OrdinalIgnoreCase)>=0&&chain.IndexOf("Search",StringComparison.OrdinalIgnoreCase)<0&&!AddressEdit(root,pid,h))folder.Add(h);
  }
  if(folder.Count>1)throw new Exception("Ambiguous owned native folder edit");
  if(folder.Count==1){
   IntPtr h=folder[0];ClickExactChild(root,h,pid);System.Threading.Thread.Sleep(180);
   if(Focused(root,pid)!=h)throw new Exception("Actual native folder edit is not focused");
   return new NativeField{Hwnd=h,Kind="folder",Id=GetDlgCtrlID(h),Chain=SafeChain(root,h)};
  }
  // Physically activate the actual address bar, not a caller path grant.
  Chord(root,pid,0x12,0x44);IntPtr focus=Focused(root,pid);
  if(!AddressEdit(root,pid,focus)){Chord(root,pid,0x11,0x4C);focus=Focused(root,pid);}
  if(!AddressEdit(root,pid,focus)){bool owned=Exact(focus,pid)&&GetAncestor(focus,2)==root;throw new Exception("Actual native address focus not a verified address Edit; owned="+owned+(owned?(" class="+Class(focus)+" chain="+SafeChain(root,focus)):""));}
  return new NativeField{Hwnd=focus,Kind="address",Id=GetDlgCtrlID(focus),Chain=SafeChain(root,focus)};
 }
 public static void EnterExactText(IntPtr root,uint pid,NativeField field,string value){
  RequireForeground(root,pid);if(value==null||value.Length==0||value.Length>32766||!RealEdit(root,pid,field.Hwnd)||Focused(root,pid)!=field.Hwnd)throw new Exception("Exact native entry focus changed");
  if(field.Kind=="address"&&!AddressEdit(root,pid,field.Hwnd))throw new Exception("Address identity changed");
  Chord(root,pid,0x11,0x41);if(Focused(root,pid)!=field.Hwnd)throw new Exception("Native edit focus changed before input");
  foreach(char unit in value){RequireForeground(root,pid);if(Focused(root,pid)!=field.Hwnd)throw new Exception("Native edit focus changed during input");var inputs=new INPUT[2];inputs[0].type=1;inputs[0].data.key.scan=unit;inputs[0].data.key.flags=4;inputs[1]=inputs[0];inputs[1].data.key.flags=6;if(SendInput(2,inputs,Marshal.SizeOf(typeof(INPUT)))!=2)throw new Exception("Native Unicode input incomplete");}
  System.Threading.Thread.Sleep(150);RequireForeground(root,pid);
  if(Focused(root,pid)!=field.Hwnd||ControlText(field.Hwnd)!=value)throw new Exception("Actual Windows native edit text did not match fixture");
 }
 public static void EnterAddress(IntPtr root,uint pid,NativeField field){RequireForeground(root,pid);if(field.Kind!="address"||Focused(root,pid)!=field.Hwnd||!AddressEdit(root,pid,field.Hwnd))throw new Exception("Native address focus changed");keybd_event(0x0D,0,0,UIntPtr.Zero);keybd_event(0x0D,0,2,UIntPtr.Zero);}
 public static void DialogDouble(IntPtr root,uint pid,double x,double y,double w,double h){
  RequireForeground(root,pid);RECT r;if(w<=0||h<=0||!GetWindowRect(root,out r)||x<r.left||y<r.top||x+w>r.right||y+h>r.bottom)throw new Exception("Exact navigation item outside dialog");
  int cx=(int)(x+w/2),cy=(int)(y+h/2);IntPtr hit=WindowFromPoint(new POINT(cx,cy));
  if(!Exact(hit,pid)||GetAncestor(hit,2)!=root)throw new Exception("Exact navigation item covered");
  Click(cx,cy);System.Threading.Thread.Sleep(80);RequireForeground(root,pid);
  hit=WindowFromPoint(new POINT(cx,cy));if(!Exact(hit,pid)||GetAncestor(hit,2)!=root)throw new Exception("Exact navigation item changed before second click");Click(cx,cy);
 }
 public static void NativeButton(IntPtr root,uint pid,int id,string title){
  RequireForeground(root,pid);var rows=new List<IntPtr>();
  foreach(IntPtr h in ChildRows(root,pid)){if(Class(h)=="Button"&&GetDlgCtrlID(h)==id&&IsWindowEnabled(h)&&ControlText(h)==title)rows.Add(h);}
  if(rows.Count!=1)throw new Exception("Exact owned native dialog button unavailable count="+rows.Count);
  ClickExactChild(root,rows[0],pid);
 }
 public static IntPtr[] Dialogs(uint pid,IntPtr owner){
  var rows=new List<IntPtr>();EnumWindows((h,l)=>{if(Exact(h,pid)&&Text(h)=="DKDS scoped SMB folder picker"&&GetWindow(h,4)==owner&&Class(h)=="#32770")rows.Add(h);return true;},IntPtr.Zero);return rows.ToArray();
 }
 public static void RequireForeground(IntPtr h,uint pid) {if(!Exact(h,pid)||GetForegroundWindow()!=h)throw new Exception("Exact native window not foreground");}
 public static void Focus(IntPtr h,uint pid) {
  if(!Exact(h,pid)||GetAncestor(h,2)!=h)throw new Exception("Wrong native proof window");
  SetForegroundWindow(h);System.Threading.Thread.Sleep(200);
  if(GetForegroundWindow()!=h)throw new Exception("Native proof window not foreground");
 }
 static void Click(int x,int y) {if(!SetCursorPos(x,y))throw new Exception("Cursor unavailable");mouse_event(2,0,0,0,UIntPtr.Zero);System.Threading.Thread.Sleep(70);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static void DialogButton(IntPtr root,uint pid,double x,double y,double w,double h) {
  if(!Exact(root,pid)||GetForegroundWindow()!=root||w<=0||h<=0)throw new Exception("Wrong exact dialog click");
  RECT r;if(!GetWindowRect(root,out r)||x<r.left||y<r.top||x+w>r.right||y+h>r.bottom)throw new Exception("Dialog button outside own bounds");
  int cx=(int)(x+w/2),cy=(int)(y+h/2);IntPtr hit=WindowFromPoint(new POINT(cx,cy));
  if(!Exact(hit,pid)||GetAncestor(hit,2)!=root)throw new Exception("Exact dialog button point is covered");
  Click(cx,cy);
 }
}
'@
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class DkdsSmbAppClick {
 [StructLayout(LayoutKind.Sequential)] public struct RECT {public int L,T,R,B;}
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; public POINT(int x,int y){X=x;Y=y;}}
 [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 public static void Prepare(){SetProcessDPIAware();}
 public static void Click(IntPtr root,uint owner,int x,int y){
  uint pid;RECT r;
  if(root==IntPtr.Zero||GetWindowThreadProcessId(root,out pid)==0||pid!=owner||!IsWindowVisible(root)||!GetWindowRect(root,out r)||x<=r.L||x>=r.R||y<=r.T||y>=r.B)throw new Exception("Exact owned main UI target required.");
  for(int i=0;i<20&&GetForegroundWindow()!=root;i++){SetForegroundWindow(root);Thread.Sleep(100);}
  if(GetForegroundWindow()!=root||GetAncestor(WindowFromPoint(new POINT(x,y)),2)!=root||!SetCursorPos(x,y))throw new Exception("Exact visible owner target required.");
  mouse_event(2,0,0,0,UIntPtr.Zero);Thread.Sleep(55);mouse_event(4,0,0,0,UIntPtr.Zero);
 }
}
'@
[DkdsSmbAppClick]::Prepare()
function Wait-Condition([scriptblock]$Predicate,[int]$Seconds,[string]$Phase){
 $end=[DateTime]::UtcNow.AddSeconds($Seconds)
 do{$result=& $Predicate;if($result){return $result};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $end)
 throw "Timed out waiting for $Phase."
}
function OwnedPicker([int]$OwnerPid){
 $rows=@(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$OwnerPid)|Where-Object{$_.Name -ceq 'dkds-smb-picker-host.exe'})
 if(@($rows|Where-Object{!$_.ExecutablePath -or [IO.Path]::GetFullPath($_.ExecutablePath) -ine $helper}).Count -or $rows.Count -gt 1){throw 'Unexpected native picker process identity.'}
 return @($rows)
}
function Find-Main([System.Diagnostics.Process]$Process,[string[]]$Labels,[bool]$Button=$true,[bool]$Enabled=$true,[bool]$EvidenceOnly=$false){
 $Process.Refresh();if($Process.HasExited -or [IO.Path]::GetFullPath($Process.Path) -ine $exe){throw 'Exact packaged owner exited unexpectedly.'}
 $hwnd=$Process.MainWindowHandle;if($hwnd -eq [IntPtr]::Zero){return $null}
 $root=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
 if(!$root -or $root.Current.ProcessId -ne $Process.Id){return $null}
 $names=[Windows.Automation.Condition[]]@($Labels|ForEach-Object{[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$_)})
 $named=if($names.Count -eq 1){$names[0]}else{[Windows.Automation.OrCondition]::new($names)}
 $condition=if($Button){[Windows.Automation.AndCondition]::new($named,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button))}else{$named}
 $items=@($root.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)|Where-Object{!$_.Current.IsOffscreen -and $_.Current.Name -cin $Labels -and !$_.Current.BoundingRectangle.IsEmpty -and (!$Button -or $_.Current.IsEnabled -eq $Enabled)})
 if($EvidenceOnly -and $items.Count){return $true}
 if($items.Count -gt 1){
  if(!$Button){
   $texts=@($items|Where-Object{$_.Current.ControlType -eq [Windows.Automation.ControlType]::Text})
   if($texts.Count){$items=$texts}
   $first=$items[0].Current.BoundingRectangle
   if(@($items|Where-Object{$_.Current.BoundingRectangle -ne $first}).Count -eq 0){$items=@($items[0])}
  }
  if($items.Count -gt 1){throw ('Ambiguous exact main UI '+($Labels-join '/'))}
 }
 if($items.Count -eq 1){return @{Hwnd=$hwnd;Rect=$items[0].Current.BoundingRectangle;Name=$items[0].Current.Name}}
 return $null
}
function Has-UnsignedRefusal([System.Diagnostics.Process]$Process){
 $Process.Refresh();if($Process.HasExited){throw 'Exact owner exited during unsigned check.'}
 $root=[Windows.Automation.AutomationElement]::FromHandle($Process.MainWindowHandle)
 if(!$root -or $root.Current.ProcessId -ne $Process.Id){return $false}
 $text=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Text)
 return @($root.FindAll([Windows.Automation.TreeScope]::Descendants,$text)|Where-Object{!$_.Current.IsOffscreen -and $_.Current.Name -match 'SMB[：:]' -and $_.Current.Name -match '签名无效|签名验证失败|未签名'}).Count -gt 0
}
function Click-Main([System.Diagnostics.Process]$Process,[string[]]$Labels,[bool]$Button=$true){
 $match=Wait-Condition {
  $a=Find-Main $Process $Labels $Button;if(!$a){return $null};Start-Sleep -Milliseconds 150
  $b=Find-Main $Process $Labels $Button;if(!$b -or $a.Hwnd -ne $b.Hwnd){return $null}
  if([Math]::Abs($a.Rect.X-$b.Rect.X) -gt 1 -or [Math]::Abs($a.Rect.Y-$b.Rect.Y) -gt 1 -or [Math]::Abs($a.Rect.Width-$b.Rect.Width) -gt 1 -or [Math]::Abs($a.Rect.Height-$b.Rect.Height) -gt 1){return $null}
  return $b
 } 25 ('fixed SMB Unit '+($Labels -join '/'))
 $r=$match.Rect;[DkdsSmbAppClick]::Click($match.Hwnd,[uint32]$Process.Id,[int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2))
}
function Open-Browser([System.Diagnostics.Process]$Process){
 $labels=@('打开 SMB 网络文件面板','SMB')
 if(!(Find-Main $Process $labels)){
  try{$null=Wait-Condition {Find-Main $Process $labels} 10 'status SMB browser'}catch{
   if(Find-Main $Process @('更多状态')){Click-Main $Process @('更多状态')}
   else{
    Click-Main $Process @('导入')
    Click-Main $Process @('选择导入来源')
    $labels=@('SMB 网络文件…','SMB 网络文件...')
   }
  }
 }
 Click-Main $Process $labels
 $null=Wait-Condition {Find-Main $Process @('浏览 Windows 网络目录','浏览…')} 20 'exact native Browse'
}
function Wait-Dialog([uint32]$child,[IntPtr]$owner){
 return Wait-Condition {
  $rows=@([DkdsSmbProofInput]::Dialogs($child,$owner))
  if($rows.Count -gt 1){throw 'Ambiguous exact native SMB picker.'}
  if($rows.Count -eq 1){return $rows[0]};return $null
 } 25 'exact parented IFileOpenDialog'
}
function Click-DialogSelect([IntPtr]$dialog,[uint32]$child){
 [DkdsSmbProofInput]::Focus($dialog,$child)
 $ui=[Windows.Automation.AutomationElement]::FromHandle($dialog)
 if($ui.Current.ProcessId -ne $child -or $ui.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Native picker accessibility identity mismatch.'}
 $condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
 $candidate=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)|Where-Object{$_.Current.ProcessId -eq $child -and $_.Current.Name -ceq 'Select scoped folder' -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen})
 if($candidate.Count -eq 0){[DkdsSmbProofInput]::NativeButton($dialog,$child,1,'Select scoped folder');return}
 if($candidate.Count -ne 1){throw 'Ambiguous native Select button.'}
 $r=$candidate[0].Current.BoundingRectangle;[DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
}
function FindPickerItem([IntPtr]$dialog,[uint32]$child,[string]$pattern,[string]$label,[string[]]$kinds){
            $deadline=[DateTime]::UtcNow.AddSeconds(10)
            do {
                [DkdsSmbProofInput]::RequireForeground($dialog,$child)
                $ui=[Windows.Automation.AutomationElement]::FromHandle($dialog)
                if(!$ui -or $ui.Current.ProcessId -ne $child -or $ui.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Exact picker navigation root changed.'}
                $conditions=[Windows.Automation.Condition[]]@(
                    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::TreeItem),
                    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::ListItem),
                    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::DataItem))
                $items=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.OrCondition]::new($conditions)))
                if($items.Count -gt 220){throw 'Native navigation item hierarchy exceeded.'}
                $hits=@($items | Where-Object { $_.Current.ProcessId -eq $child -and !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and $_.Current.Name -match $pattern -and $_.Current.ControlType.ProgrammaticName -in $kinds })
                if($hits.Count -gt 1){throw ('Ambiguous exact native navigation item '+$label)}
                if($hits.Count -eq 1){return $hits[0]}
                Start-Sleep -Milliseconds 200
            }while([DateTime]::UtcNow -lt $deadline)
            throw ('Exact native navigation item unavailable '+$label)
        }
function NavigateMapped([IntPtr]$dialog,[uint32]$child){
            # Scope stays on the actual helper dialog and the independently
            # created unique fixture drive. No generic desktop navigation.
            $thisPc=FindPickerItem $dialog $child '^(?i:This PC|Computer)$' 'This PC' @('ControlType.TreeItem')
            $r=$thisPc.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            Start-Sleep -Milliseconds 550
            $driveItem=FindPickerItem $dialog $child ('\('+[regex]::Escape($drive)+'\)$') 'unique fixture mapped drive' @('ControlType.ListItem','ControlType.DataItem')
            $r=$driveItem.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogDouble($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            Start-Sleep -Milliseconds 550
            $folder=FindPickerItem $dialog $child '^OrdinalSample$' 'exact fixture selected folder' @('ControlType.ListItem','ControlType.DataItem')
            $r=$folder.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogDouble($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            Start-Sleep -Milliseconds 600
            Click-DialogSelect $dialog $child
            Write-Host 'ACTUAL native navigation selected unique mapped fixture.'
        }
$process=$null;$ownedPid=$null;$drive=$null;$name=$null;$fixture=$null;$unc=$null
try {
 if(!$UnsignedDenial){
  if((Get-Service -Name LanmanServer).Status -ne 'Running' -or !(Get-SmbServerConfiguration).EnableSMB2Protocol){throw 'Disposable SMB2 fixture unavailable.'}
  $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
  $principal=[Security.Principal.WindowsPrincipal]::new($identity)
  if(!$identity.Name -or !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Disposable fixture identity unavailable.'}
  $name='dkds-smb-product-'+[Guid]::NewGuid().ToString('N')
  $fixture=Join-Path $runner $name
  $unc='\\127.0.0.1\'+$name
  foreach($letter in ('ZYXWVUTSRQP'-split ''|Where-Object{$_})){
   $candidate=$letter+':'
   if(!(Get-PSDrive -Name $letter -ErrorAction SilentlyContinue) -and !(Get-SmbMapping -LocalPath $candidate -ErrorAction SilentlyContinue) -and ![IO.Directory]::Exists($candidate+'\')){$drive=$candidate;break}
  }
  if(!$drive -or (Get-SmbShare -Name $name -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $fixture)){throw 'No unique disposable share/mapping.'}
  New-Item -Path (Join-Path $fixture 'OrdinalSample') -ItemType Directory -Force|Out-Null
  [IO.File]::WriteAllText((Join-Path $fixture 'OrdinalSample\sample.csv'),('x,y'+[char]10+'1,2'+[char]10),[Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText((Join-Path $fixture 'outside.csv'),('outside'+[char]10),[Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText((Join-Path $fixture 'OrdinalSample\secret.exe'),('unsupported'+[char]10),[Text.UTF8Encoding]::new($false))
  $hashes=@{};foreach($file in @('outside.csv','OrdinalSample\sample.csv','OrdinalSample\secret.exe')){$hashes[$file]=(Get-FileHash -LiteralPath (Join-Path $fixture $file) -Algorithm SHA256).Hash}
  New-SmbShare -Name $name -Path $fixture -ReadAccess $identity.Name -CachingMode None -Temporary|Out-Null
  $share=Get-SmbShare -Name $name
  $rights=@(Get-SmbShareAccess -Name $name|Where-Object{$_.AccessControlType -eq 'Allow'})
  if($share.Path -cne $fixture -or $rights.Count -ne 1 -or $rights[0].AccountName -ne $identity.Name -or $rights[0].AccessRight -ne 'Read'){throw 'Exact read-only fixture ACL mismatch.'}
  New-SmbMapping -LocalPath $drive -RemotePath $unc -Persistent $false|Out-Null
  $mapped=Get-SmbMapping -LocalPath $drive;if($mapped.RemotePath -cne $unc -or $mapped.Status -ne 'OK'){throw 'Exact fixture mapping unavailable.'}
 }
 $process=Start-Process -FilePath $exe -ArgumentList @('--force-renderer-accessibility',('"--user-data-dir='+$profile+'"')) -WorkingDirectory ([IO.Path]::GetDirectoryName($exe)) -PassThru
 $null=Wait-Condition {$process.Refresh();if($process.HasExited){throw 'Main exited before normal window.'};return ($process.MainWindowHandle -ne [IntPtr]::Zero)} 40 'ordinary packaged main window'
 if(@(OwnedPicker $process.Id).Count){throw 'Native picker started before explicit Browse.'}
 Open-Browser $process
 if(@(OwnedPicker $process.Id).Count){throw 'SMB panel open or availability started native picker.'}
 Click-Main $process @('浏览 Windows 网络目录','浏览…')
 if($UnsignedDenial){
  $null=Wait-Condition {
   if(@(OwnedPicker $process.Id).Count){throw 'Unsigned SMB picker was launched.'}
   return ((Find-Main $process @('浏览 Windows 网络目录','浏览…') $true $false) -or (Has-UnsignedRefusal $process))
  } 8 'actual explicit Browse pending signature check'
  $null=Wait-Condition {
   if(@(OwnedPicker $process.Id).Count){throw 'Unsigned SMB picker was launched.'}
   return Find-Main $process @('浏览 Windows 网络目录','浏览…')
  } 25 'unsigned picker refusal settled'
  Write-Host 'PASS actual regular Electron UI native Browse rejects unsigned exact second helper; no native process or SMB session.'
 }else{
  $owned=Wait-Condition {$rows=@(OwnedPicker $process.Id);if($rows.Count -eq 1){return $rows[0]};return $null} 25 'one exact signed SMB picker direct child'
  $ownedPid=[uint32]$owned.ProcessId;$rootHwnd=$process.MainWindowHandle
  $dialog=Wait-Dialog $ownedPid $rootHwnd
  [DkdsSmbProofInput]::Focus($dialog,$ownedPid)
  $field=$null
  try{$field=[DkdsSmbProofInput]::PathField($dialog,$ownedPid)}catch{
   if($_.Exception.Message -notmatch 'Actual native address focus not a verified address Edit'){throw}
   NavigateMapped $dialog $ownedPid
  }
  if($field){
   Write-Host ('ACTUAL native picker verified field kind='+$field.Kind+' id='+$field.Id)
   [DkdsSmbProofInput]::EnterExactText($dialog,$ownedPid,$field,($drive+'\OrdinalSample'))
   if($field.Kind -eq 'address'){[DkdsSmbProofInput]::EnterAddress($dialog,$ownedPid,$field);Start-Sleep -Milliseconds 900}
   if([DkdsSmbProofInput]::IsWindow($dialog)){Click-DialogSelect $dialog $ownedPid}
  }
  $expectedPath=$unc+'\OrdinalSample'
  $null=Wait-Condition {Find-Main $process @($expectedPath) $false $true $true} 25 'actual canonical selected SMB directory'
  $null=Wait-Condition {Find-Main $process @('· sample.csv','sample.csv') $false $true $true} 25 'actual scoped SMB file shown'
  if(Find-Main $process @('· outside.csv','outside.csv','· secret.exe','secret.exe') $false $true $true){throw 'Unselected/unsupported file visible.'}
  Click-Main $process @('· sample.csv','sample.csv') $false
  Click-Main $process @('打开所选文件 (1)','导入所选文件 (1)')
  $null=Wait-Condition {Find-Main $process @('数据导入工作台') $false $true $true} 25 'actual import workbench'
  $null=Wait-Condition {Find-Main $process @('sample.csv','· sample.csv') $false $true $true} 25 'actual imported SMB file'
  foreach($file in $hashes.Keys){if((Get-FileHash -LiteralPath (Join-Path $fixture $file) -Algorithm SHA256).Hash -cne $hashes[$file]){throw 'Read-only synthetic fixture changed.'}}
  Write-Host 'PASS real packaged signed SMB picker, actual mapped directory canonical UNC, scoped file read into import workbench; fixture files unchanged.'
 }
 $process.Refresh();if(!$process.CloseMainWindow()){throw 'Normal owner close request failed.'}
 if(!$process.WaitForExit(18000)){throw 'Normal owner did not exit.'}
 if($ownedPid){$null=Wait-Condition {!(Get-Process -Id $ownedPid -ErrorAction SilentlyContinue)} 8 'exact owned SMB picker exit'}
 Write-Host 'PASS normal application exit leaves no exact SMB picker process.'
}finally{
 if($process -and !$process.HasExited){$process.CloseMainWindow()|Out-Null;if(!$process.WaitForExit(6000)){$process.Kill();$null=$process.WaitForExit(5000)}}
 # Only our exact freshly-created loopback map/share; no other sessions.
 if($drive -and $name){
  $closed=$true
  try{
   $mapped=Get-SmbMapping -LocalPath $drive -ErrorAction SilentlyContinue
   if($mapped -and $mapped.RemotePath -ceq $unc){Remove-SmbMapping -LocalPath $drive -Force -Confirm:$false}elseif($mapped){$closed=$false}
   $share=Get-SmbShare -Name $name -ErrorAction SilentlyContinue
   if($share -and $share.Path -ceq $fixture){Remove-SmbShare -Name $name -Force -Confirm:$false}elseif($share){$closed=$false}
   if($closed -and (Test-Path -LiteralPath $fixture)){Remove-Item -LiteralPath $fixture -Recurse -Force}
  }catch{$closed=$false}
  if(!$closed){throw 'Disposable fixture cleanup not fully verified.'}
 }
}
