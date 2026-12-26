# Actual physical native picker/owner proof on a disposable hosted Windows runner.
# Creates only its own temporary read-only loopback fixture, never real user sessions.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:DKDS_SMB_PROOF_RUNNER -cne 'github-hosted' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:DKDS_SMB_PICKER_PROOF -cne '1') {
    throw 'Disposable hosted Windows only.'
}
if ((Get-Service -Name LanmanServer).Status -ne 'Running') {
    Write-Output 'UNVERIFIED loopback SMB: existing Windows Server service is not running.'
    exit 2
}
if (!(Get-SmbServerConfiguration).EnableSMB2Protocol) {
    Write-Output 'UNVERIFIED loopback SMB: existing SMB2 server is unavailable.'
    exit 2
}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if (!$identity -or !$identity.User -or !$identity.Name) { throw 'Hosted token unavailable.' }
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'UNVERIFIED loopback SMB: hosted identity cannot create a temporary read-only share.'
    exit 2
}
$runner=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
if (!(Test-Path -LiteralPath $runner -PathType Container)) { throw 'Missing hosted runner root.' }
$name='dkds-smb-proof-'+[Guid]::NewGuid().ToString('N')
$root=Join-Path $runner $name
$unc='\\127.0.0.1\'+$name
$drive=$null
foreach ($letter in ('ZYXWVUTSRQP' -split '' | Where-Object { $_ })) {
    $candidate=$letter+':'
    if (!(Get-PSDrive -Name $letter -ErrorAction SilentlyContinue) -and
        !(Get-SmbMapping -LocalPath $candidate -ErrorAction SilentlyContinue) -and
        ![IO.Directory]::Exists($candidate+'\')) {
        $drive=$candidate
        break
    }
}
if (!$drive -or (Get-SmbShare -Name $name -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $root)) {
    throw 'No fresh isolated mapping or share name.'
}
$exitCode=-1
try {
    New-Item -Path (Join-Path $root 'OrdinalSample') -ItemType Directory -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $root 'OrdinalSample\sample.csv'),"x,y`n1,2`n",[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $root 'outside.csv'),"outside`n",[Text.UTF8Encoding]::new($false))
    [IO.File]::WriteAllText((Join-Path $root 'OrdinalSample\secret.exe'),"unsupported`n",[Text.UTF8Encoding]::new($false))
    New-SmbShare -Name $name -Path $root -ReadAccess $identity.Name -CachingMode None -Temporary | Out-Null
    $share=Get-SmbShare -Name $name
    $rights=@(Get-SmbShareAccess -Name $name | Where-Object {$_.AccessControlType -eq 'Allow'})
    if ($share.Path -cne $root -or $rights.Count -ne 1 -or $rights[0].AccountName -ne $identity.Name -or $rights[0].AccessRight -ne 'Read') {
        throw 'Fixture read-only ACL mismatch.'
    }
    # Loopback only. Reuse the already logged-on Windows identity, no password.
    New-SmbMapping -LocalPath $drive -RemotePath $unc -Persistent $false | Out-Null
    $owned=Get-SmbMapping -LocalPath $drive
    if ($owned.RemotePath -cne $unc -or $owned.Status -ne 'OK') { throw 'Loopback map did not reach the exact temporary share.' }
    $env:DKDS_SMB_PROOF_UNC=$unc
    $env:DKDS_SMB_PROOF_DRIVE=$drive

    try {
        # The shared core and four actual native picker paths have already
        # passed with the independent prototype. Here the DIFFERENT production
        # boundary is a synthetic but exact embedded packaged parent/asar seal.
        $env:DKDS_SMB_PROOF_LOCAL=Join-Path $root 'OrdinalSample'
        $exe=[IO.Path]::GetFullPath($env:DKDS_SMB_FIXTURE_PARENT)
        $install=[IO.Path]::GetDirectoryName($exe)
        $expect=$env:DKDS_SMB_FIXTURE_PARENT_SHA
        if ([IO.Path]::GetDirectoryName($install) -cne $runner -or [IO.Path]::GetFileName($install) -cnotmatch '^dkds-smb-seal-proof-[a-f0-9]{32}$' -or [IO.Path]::GetFileName($exe) -cne 'DK Data Studio.exe' -or $expect -cnotmatch '^[a-f0-9]{64}$') {throw 'Exact disposable sealed parent required.'}
        if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or ((Get-Item -LiteralPath $exe).Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expect) {throw 'Exact sealed native fixture parent changed.'}
        $log=Join-Path $root 'owner.out'
        $err=Join-Path $root 'owner.err'
        $hashes=@{}
        foreach($file in @('outside.csv','OrdinalSample\sample.csv','OrdinalSample\secret.exe')){
            $hashes[$file]=(Get-FileHash -LiteralPath (Join-Path $root $file) -Algorithm SHA256).Hash
        }
        Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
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
 public static int OwnerRootCount(uint pid){int count=0;EnumWindows((h,l)=>{if(Exact(h,pid)&&Text(h)=="DKDS scoped SMB picker proof owner"&&GetAncestor(h,2)==h)count++;return true;},IntPtr.Zero);return count;}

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
 public static void ParentButton(IntPtr root,IntPtr button,uint pid) {
  if(!Exact(root,pid)||Text(root)!="DKDS scoped SMB picker proof owner"||!Exact(button,pid)||GetAncestor(button,2)!=root||Class(button)!="Button"||Text(button)!="Open native SMB folder picker")throw new Exception("Wrong exact fixture button");
  RECT r;if(!GetWindowRect(button,out r)||r.right<=r.left||r.bottom<=r.top)throw new Exception("Invalid native button bounds");
  SetForegroundWindow(root);System.Threading.Thread.Sleep(100);RequireForeground(root,pid);
  int x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
  if(WindowFromPoint(new POINT(x,y))!=button)throw new Exception("Exact fixture button point is covered");
  Click(x,y);
 }
 public static void DialogButton(IntPtr root,uint pid,double x,double y,double w,double h) {
  if(!Exact(root,pid)||GetForegroundWindow()!=root||w<=0||h<=0)throw new Exception("Wrong exact dialog click");
  RECT r;if(!GetWindowRect(root,out r)||x<r.left||y<r.top||x+w>r.right||y+h>r.bottom)throw new Exception("Dialog button outside own bounds");
  int cx=(int)(x+w/2),cy=(int)(y+h/2);IntPtr hit=WindowFromPoint(new POINT(cx,cy));
  if(!Exact(hit,pid)||GetAncestor(hit,2)!=root)throw new Exception("Exact dialog button point is covered");
  Click(cx,cy);
 }
}
'@
        function ReadLog {
            # Parent stdout is still open. Share its ongoing writes explicitly,
            # never wait for the foreign process to close its log file.
            try {
                if(Test-Path -LiteralPath $log){
                    $stream=[IO.File]::Open($log,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
                    try {
                        if($stream.Length -gt 65536){throw 'Unexpected proof log size.'}
                        $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::UTF8,$true,1024,$true)
                        try{return $reader.ReadToEnd()}finally{$reader.Dispose()}
                    } finally {$stream.Dispose()}
                }
            } catch { }
            return ''
        }
        function WaitLine([string]$pattern,[int]$seconds=25){
            Write-Host ('WAIT native proof phase='+$stageLabel)
            $deadline=[DateTime]::UtcNow.AddSeconds($seconds)
            do{
                $match=[regex]::Match((ReadLog),$pattern,[Text.RegularExpressions.RegexOptions]::Multiline)
                if($match.Success){return $match}
                $proc.Refresh()
                if($proc.HasExited){throw 'Exact native test owner exited before expected stage.'}
                Start-Sleep -Milliseconds 100
            }while([DateTime]::UtcNow -lt $deadline)
            throw ('Timed out waiting for exact native proof phase '+$stageLabel+'; logchars='+(ReadLog).Length)
        }
        function WaitDialog([uint32]$child,[IntPtr]$owner){
            $deadline=[DateTime]::UtcNow.AddSeconds(15)
            do {
                $roots=@([DkdsSmbProofInput]::Dialogs($child,$owner))
                if($roots.Count -gt 1){throw 'Ambiguous exact picker dialog.'}
                if($roots.Count -eq 1){return $roots[0]}
                Start-Sleep -Milliseconds 120
            } while([DateTime]::UtcNow -lt $deadline)
            throw 'Actual parented native picker not found.'
        }
        function ClickDialogButton([IntPtr]$dialog,[uint32]$child,[string]$caption){
            [DkdsSmbProofInput]::Focus($dialog,$child)
            $ui=[Windows.Automation.AutomationElement]::FromHandle($dialog)
            if($ui.Current.ProcessId -ne $child -or $ui.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Native dialog accessibility identity mismatch.'}
            $condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
            $items=@($ui.FindAll([Windows.Automation.TreeScope]::Descendants,$condition))
            if($items.Count -gt 140){throw 'Unexpected picker control hierarchy.'}
            $candidate=@($items | Where-Object { $_.Current.ProcessId -eq $child -and $_.Current.Name -ceq $caption -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen })
            if($candidate.Count -eq 0){
                $id=if($caption -ceq 'Cancel'){2}elseif($caption -ceq 'Select scoped folder'){1}else{throw 'Unknown exact native button'}
                [DkdsSmbProofInput]::NativeButton($dialog,$child,$id,$caption)
                return
            }
            if($candidate.Count -ne 1){throw ('Ambiguous native picker button: '+$caption+' count='+$candidate.Count)}
            $r=$candidate[0].Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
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
        function NavigateMapped([IntPtr]$dialog,[uint32]$child,[string]$stage){
            # Scope stays on the actual helper dialog and the independently
            # created unique fixture drive. No generic desktop navigation.
            $thisPc=FindPickerItem $dialog $child '^(?i:This PC|Computer)$' 'This PC' @('ControlType.TreeItem')
            $r=$thisPc.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            Start-Sleep -Milliseconds 550
            if($stage -eq 'local'){
                # Only a real local OS location is selected for rejection.
                # The helper cannot read it, even if the native dialog allows it.
                $local=FindPickerItem $dialog $child '\(C:\)$' 'local C drive' @('ControlType.ListItem','ControlType.DataItem')
                $r=$local.Current.BoundingRectangle
                [DkdsSmbProofInput]::DialogButton($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
                ClickDialogButton $dialog $child 'Select scoped folder'
                Write-Host 'ACTUAL native picker local negative selected local drive'
                return
            }
            $driveItem=FindPickerItem $dialog $child ('\('+[regex]::Escape($drive)+'\)$') 'unique fixture mapped drive' @('ControlType.ListItem','ControlType.DataItem')
            $r=$driveItem.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogDouble($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            Start-Sleep -Milliseconds 550
            $folder=FindPickerItem $dialog $child '^OrdinalSample$' 'exact fixture selected folder' @('ControlType.ListItem','ControlType.DataItem')
            $r=$folder.Current.BoundingRectangle
            [DkdsSmbProofInput]::DialogDouble($dialog,$child,$r.X,$r.Y,$r.Width,$r.Height)
            Start-Sleep -Milliseconds 600
            ClickDialogButton $dialog $child 'Select scoped folder'
            Write-Host ('ACTUAL native navigation mapped drive selected; stage='+$stage+'; direct UNC separately verified via retained WNet test')
        }
        function EnterPickedPath([IntPtr]$dialog,[uint32]$child,[string]$path,[string]$stage){
            [DkdsSmbProofInput]::RequireForeground($dialog,$child)
            [DkdsSmbProofInput]::ChildShape($dialog,$child) | ForEach-Object { Write-Host ('Owned native picker child '+$_) }
            try{$field=[DkdsSmbProofInput]::PathField($dialog,$child)}catch{
                if($_.Exception.Message -notmatch 'Actual native address focus not a verified address Edit'){throw}
                NavigateMapped $dialog $child $stage
                return
            }
            Write-Host ('ACTUAL owned native picker field kind='+$field.Kind+' id='+$field.Id+' chain='+$field.Chain)
            [DkdsSmbProofInput]::EnterExactText($dialog,$child,$field,$path)
            Write-Host ('ACTUAL owned native picker Unicode text exact=true')
            if($field.Kind -eq 'address'){
                [DkdsSmbProofInput]::EnterAddress($dialog,$child,$field)
                Start-Sleep -Milliseconds 900
            }
            if([DkdsSmbProofInput]::IsWindow($dialog)){
                ClickDialogButton $dialog $child 'Select scoped folder'
            }
        }
        $proc=Start-Process -FilePath $exe -ArgumentList '--dkds-smb-picker-proof-parent-v1' -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
        try {
            $stageLabel='owner-root';$ownerLine=WaitLine '^PICK_OWNER pid=(\d+) hwnd=(\d+) button=(\d+)\r?$'
            if([int]$ownerLine.Groups[1].Value -ne $proc.Id){throw 'Native owner PID mismatch.'}
            $owner=[IntPtr]::new([long]$ownerLine.Groups[2].Value)
            $button=[IntPtr]::new([long]$ownerLine.Groups[3].Value)
            foreach($stage in @('mapped','unc','cancel','local')){
                $stageLabel=$stage+'-ready';$stageLine=WaitLine ('^PICK_READY '+$stage+' owner=(\d+) child=(\d+) hwnd=(\d+)\r?$')
                if([int]$stageLine.Groups[1].Value -ne $proc.Id -or [long]$stageLine.Groups[3].Value -ne $owner.ToInt64()){throw 'Native picker owner changed.'}
                $child=[uint32]$stageLine.Groups[2].Value
                [DkdsSmbProofInput]::ParentButton($owner,$button,[uint32]$proc.Id)
                Write-Host ('ACTUAL native proof phase='+$stage+'-owner-click')
                $dialog=WaitDialog $child $owner
                Write-Host ('ACTUAL native proof phase='+$stage+'-dialog-owned')
                if($stage -eq 'cancel'){
                    ClickDialogButton $dialog $child 'Cancel'
                } else {
                    $path=switch($stage){ 'mapped'{$drive+'\OrdinalSample'} 'unc'{$unc+'\OrdinalSample'} 'local'{$env:DKDS_SMB_PROOF_LOCAL} }
                    [DkdsSmbProofInput]::Focus($dialog,$child)
                    EnterPickedPath $dialog $child $path $stage
                }
                $stageLabel=$stage+'-result';$null=WaitLine ('^PICK_PASS '+$stage+': [^\r\n]+\r?$') 35
                Write-Output ('PASS actual native Windows picker '+$stage+' (exact owner, native selection)')
            }
            $stageLabel='complete';$null=WaitLine '^PICK_PROOF_COMPLETE\r?$' 20
            if(!$proc.WaitForExit(7000) -or $proc.ExitCode -ne 0){throw 'Native owner did not close normally.'}
            $out=ReadLog
            if($out -notmatch '(?m)^PICK_PASS lifecycle: one grant, revoke, old/foreign/replay/EOF denied, close=0\r?$'){throw 'Owner lifecycle proof absent.'}
            foreach($file in $hashes.Keys){if((Get-FileHash -LiteralPath (Join-Path $root $file) -Algorithm SHA256).Hash -cne $hashes[$file]){throw 'Fixture file changed.'}}
            $out -split '\r?\n' | Where-Object { $_ -match '^PICK_PASS|^PICK_PROOF_COMPLETE' } | Write-Output
        } finally {
            $proc.Refresh()
            Write-Host ('Exact fixture owner prior to cleanup exited='+$proc.HasExited+' ownerroots='+[DkdsSmbProofInput]::OwnerRootCount([uint32]$proc.Id))
            if(!$proc.HasExited){$proc.Kill();$null=$proc.WaitForExit(5000)}
            else { Write-Host ('Exact fixture owner terminal exit='+$proc.ExitCode) }
            $finalLog=ReadLog
            Write-Host ('Exact fixture owner stdout chars='+$finalLog.Length)
            $finalLog -split '\r?\n' | Where-Object { $_ -match '^PICK_(OWNER|READY|PASS|PROOF_COMPLETE)' } | Write-Output
            if(Test-Path -LiteralPath $err){Get-Content -LiteralPath $err | Where-Object { $_ -match '^PICK_PROOF_FAILED' } | Write-Output}
            Start-Sleep -Milliseconds 600
        }
    } finally {
        Remove-Item Env:DKDS_SMB_PROOF_UNC,Env:DKDS_SMB_PROOF_DRIVE,Env:DKDS_SMB_PROOF_LOCAL -ErrorAction SilentlyContinue
    }
    $exitCode=0
} finally {
    $closed=$true
    try {
        $owned=Get-SmbMapping -LocalPath $drive -ErrorAction SilentlyContinue
        if ($owned -and $owned.RemotePath -ceq $unc) { Remove-SmbMapping -LocalPath $drive -Force -Confirm:$false }
        elseif ($owned) { $closed=$false }
        $share=Get-SmbShare -Name $name -ErrorAction SilentlyContinue
        if ($share -and $share.Path -ceq $root) { Remove-SmbShare -Name $name -Force -Confirm:$false }
        elseif ($share) { $closed=$false }
        if ($closed -and (Test-Path -LiteralPath $root)) { Remove-Item -LiteralPath $root -Recurse -Force }
    } catch {$closed=$false}
    if ($closed) { Write-Output 'Temporary SMB fixture cleanup completed.' }
    else { Write-Output 'Temporary SMB fixture left to disposable runner; other mappings and shares were not touched.' }
}
exit $exitCode
