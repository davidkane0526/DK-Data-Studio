param([Parameter(Mandatory=$true)][int]$ProcessId,[Parameter(Mandatory=$true)][string]$Exe,[int]$ExpectedDialogs=1)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted'){throw 'Hosted disposable product modal witness only'}
if($ExpectedDialogs -notin @(1,2)){throw 'Unexpected approval dialog count'}
Write-Output 'Native approval witness process started'
$actual=Get-Process -Id $ProcessId -ErrorAction Stop
if([IO.Path]::GetFullPath($actual.Path) -ne [IO.Path]::GetFullPath($Exe) -or [IO.Path]::GetFileName($Exe) -ne 'dkds-tauri-desktop.exe'){throw 'Actual disposable executable identity mismatch'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ExactProductApproval {
 delegate bool Enumerator(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Enumerator proc,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr root,Enumerator proc,IntPtr p);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder t,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder t,int n);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr h);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool PostMessage(IntPtr h,uint msg,IntPtr wp,IntPtr lp);
 const string Title="\u5b89\u88c5\u5b98\u65b9 DKTS \u63d2\u4ef6\u66f4\u65b0";
 static string Text(IntPtr h,bool cls){var s=new StringBuilder(512);if(cls)GetClassName(h,s,s.Capacity);else GetWindowText(h,s,s.Capacity);return s.ToString();}
 static string Codepoints(string s){return String.Join("-",Array.ConvertAll(s.ToCharArray(),c=>((int)c).ToString("x4")));}
 static bool OwnerPid(IntPtr h,int pid){uint actual;GetWindowThreadProcessId(h,out actual);return actual==(uint)pid;}
 static bool ExactDialog(IntPtr d,int pid){
   if(d==IntPtr.Zero||!OwnerPid(d,pid)||!IsWindowVisible(d)||Text(d,true)!="#32770"||Text(d,false)!=Title)return false;
   var owner=GetWindow(d,4);return owner!=IntPtr.Zero&&OwnerPid(owner,pid)&&IsWindowVisible(owner);
 }
 public static IntPtr Dialog(int pid){
   var hits=new List<IntPtr>();EnumWindows((h,p)=>{if(OwnerPid(h,pid)&&IsWindowVisible(h)&&Text(h,true)=="#32770"&&Text(h,false)==Title)hits.Add(h);return true;},IntPtr.Zero);
   if(hits.Count==0)return IntPtr.Zero;if(hits.Count!=1||!ExactDialog(hits[0],pid))throw new Exception("Ambiguous or unowned exact signed product dialog");
   return hits[0];
 }
 public static bool Focus(IntPtr d,int pid){if(!ExactDialog(d,pid))return false;SetForegroundWindow(d);return GetForegroundWindow()==d;}
 public static bool NativeChild(IntPtr d,IntPtr h,int pid,int id){
   return ExactDialog(d,pid)&&h!=IntPtr.Zero&&IsChild(d,h)&&OwnerPid(h,pid)&&IsWindowVisible(h)&&IsWindowEnabled(h)&&GetDlgCtrlID(h)==id&&Text(h,true)=="Button";
 }
 public static bool UiaDescendant(IntPtr d,IntPtr h,int pid){
   return ExactDialog(d,pid)&&(h==IntPtr.Zero||OwnerPid(h,pid)&&(h==d||IsChild(d,h)));
 }
 static bool ProxyChild(IntPtr d,IntPtr h,int pid,bool approve){
   if(!ExactDialog(d,pid)||h==IntPtr.Zero||!IsChild(d,h)||!OwnerPid(h,pid)||!IsWindowVisible(h)||!IsWindowEnabled(h)||GetDlgCtrlID(h)!=0||Text(h,true)!="Button")return false;
   string name=Text(h,false).Replace("&","").Trim();
   if(approve?name!="OK"&&name!="\u786e\u5b9a":name!="Cancel"&&name!="\u53d6\u6d88")return false;
   var sink=GetParent(h);if(sink==IntPtr.Zero||!OwnerPid(sink,pid)||Text(sink,true)!="CtrlNotifySink")return false;
   // Observed actual Windows TaskDialog DirectUI common button proxies:
   // Button ID 0 -> CtrlNotifySink -> DirectUIHWND -> exact owned dialog.
   bool directUi=false;var parent=GetParent(sink);
   for(int depth=0;depth<8&&parent!=IntPtr.Zero;depth++,parent=GetParent(parent)){
     if(parent==d)return directUi;
     if(!OwnerPid(parent,pid)||!IsChild(d,parent)||!IsWindowVisible(parent))return false;
     if(Text(parent,true)=="DirectUIHWND")directUi=true;
   }
   return false;
 }
 public static bool ApproveNative(IntPtr d,int pid){
   if(!ExactDialog(d,pid))return false;
   var ok=new List<IntPtr>();var cancel=new List<IntPtr>();var proxyOk=new List<IntPtr>();var proxyCancel=new List<IntPtr>();
   EnumChildWindows(d,(h,p)=>{if(NativeChild(d,h,pid,1))ok.Add(h);if(NativeChild(d,h,pid,2))cancel.Add(h);
     if(ProxyChild(d,h,pid,true))proxyOk.Add(h);if(ProxyChild(d,h,pid,false))proxyCancel.Add(h);return true;},IntPtr.Zero);
   if(ok.Count+proxyOk.Count>1||cancel.Count+proxyCancel.Count>1)throw new Exception("Ambiguous native TaskDialog common buttons");
   if(ok.Count==1&&cancel.Count==1){
     if(!Focus(d,pid))return false;
     if(!NativeChild(d,ok[0],pid,1)||!NativeChild(d,cancel[0],pid,2)||!PostMessage(ok[0],0x00f5,IntPtr.Zero,IntPtr.Zero))throw new Exception("Exact native TaskDialog approval changed");
     return true;
   }
   if(proxyOk.Count!=1||proxyCancel.Count!=1||ok.Count!=0||cancel.Count!=0||!Focus(d,pid))return false;
   if(!ProxyChild(d,proxyOk[0],pid,true)||!ProxyChild(d,proxyCancel[0],pid,false))throw new Exception("Exact native DirectUI common button proxy changed");
   // windows-sys TDM_CLICK_BUTTON = 1126 (WM_USER+102), RFD system
   // TDCBF_OK_BUTTON maps to IDOK=1. Button HWND IDs are actual 0 for
   // DirectUI proxies, so send native TaskDialog's own semantic button
   // message to the exact verified modal, never arbitrary WM_COMMAND.
   if(!PostMessage(d,1126,new IntPtr(1),IntPtr.Zero))throw new Exception("Exact owned native TaskDialog IDOK delivery failed");
   return true;
 }
 public static string Describe(IntPtr d,int pid){
   if(!ExactDialog(d,pid))return "exact dialog unavailable";
   var found=new List<string>();EnumChildWindows(d,(h,p)=>{if(OwnerPid(h,pid)&&IsWindowVisible(h))found.Add(Text(h,true)+":"+GetDlgCtrlID(h)+":"+Text(GetParent(h),true)+":"+IsWindowEnabled(h)+":"+Codepoints(Text(h,false)));return true;},IntPtr.Zero);return String.Join(";",found.ToArray());
 }
}
'@
$okNames=@('OK',(-join @([char]0x786e,[char]0x5b9a)))
$cancelNames=@('Cancel',(-join @([char]0x53d6,[char]0x6d88)))
$condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)
function Get-UiaPair([IntPtr]$dialog){
 $root=[System.Windows.Automation.AutomationElement]::FromHandle($dialog)
 if(!$root -or $root.Current.ProcessId -ne $ProcessId -or $root.Current.NativeWindowHandle -ne $dialog.ToInt32()){return $null}
 $rows=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition)
 if($rows.Count -gt 160){throw 'Unexpected TaskDialog accessibility button count'}
 $ok=@();$cancel=@();$diagnostic=@()
 foreach($button in $rows){
   $c=$button.Current
   if($c.ProcessId -ne $ProcessId -or $c.IsOffscreen -or !$c.IsEnabled){continue}
   $name=$c.Name.Replace('&','').Trim()
   $runtime=($button.GetRuntimeId() -join ',')
   if(!$runtime){continue}
   $diagnostic+=("$($c.AutomationId):$name")
   $hwnd=[IntPtr]$c.NativeWindowHandle
   # RFD uses system common buttons IDOK=1 and IDCANCEL=2. Native
   # descendants carry Win32 IDs. DirectUI virtual buttons can expose a
   # shared container HWND and no independent Win32 ID; still require one
   # exact approval/cancel role/name pair from this exact owned dialog,
   # current PID, visible+enabled, distinct immutable UIA runtime IDs and
   # an immediate fresh runtime ID comparison before invoking that element.
   if(![ExactProductApproval]::UiaDescendant($dialog,$hwnd,$ProcessId)){continue}
   if($okNames -ccontains $name -and $c.AutomationId -notin @('2','CommandButton_2','Cancel')){$ok+=@($button)}
   if($cancelNames -ccontains $name -and $c.AutomationId -notin @('1','CommandButton_1','OK')){$cancel+=@($button)}
 }
 $script:uiaSeen=$diagnostic -join ';'
 if($ok.Count -gt 1 -or $cancel.Count -gt 1){throw 'Ambiguous UIA TaskDialog common buttons'}
 if($ok.Count -ne 1 -or $cancel.Count -ne 1){return $null}
 if(($ok[0].GetRuntimeId() -join ',') -eq ($cancel[0].GetRuntimeId() -join ',')){throw 'UIA approval/cancel identities equal'}
 return @{Ok=$ok[0];Cancel=$cancel[0];OkId=($ok[0].GetRuntimeId() -join ',');CancelId=($cancel[0].GetRuntimeId() -join ',')}
}
Write-Output 'Native approval witness executable identity confirmed and compiled'
$deadline=[DateTime]::UtcNow.AddSeconds($(if($ExpectedDialogs -eq 2){180}else{95}))
$approved=0;$last=[IntPtr]::Zero;$seen=[IntPtr]::Zero;$uiaSeen=''
do {
 if(-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)){throw 'Actual product process exited before native approval dialog'}
 $dialog=[ExactProductApproval]::Dialog($ProcessId)
 if($dialog -eq [IntPtr]::Zero){$last=[IntPtr]::Zero;Start-Sleep -Milliseconds 150;continue}
 $seen=$dialog
 if($dialog -eq $last){Start-Sleep -Milliseconds 150;continue}
 $clicked=[ExactProductApproval]::ApproveNative($dialog,$ProcessId)
 if(!$clicked){
   try{$pair=Get-UiaPair $dialog}catch [System.Windows.Automation.ElementNotAvailableException]{$pair=$null}
   if($pair -and [ExactProductApproval]::Focus($dialog,$ProcessId)){
     $now=Get-UiaPair $dialog
     if($now -and $now.OkId -eq $pair.OkId -and $now.CancelId -eq $pair.CancelId -and [ExactProductApproval]::Dialog($ProcessId) -eq $dialog){
       $pattern=$null
       if($now.Ok.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){
         $pattern.Invoke();$clicked=$true;Write-Output 'Exact owned TaskDialog common button invoked via UIA'
       }
     }
   }
 }else{Write-Output 'Exact owned TaskDialog native common button approved (Win32 or DirectUI semantic IDOK)'}
 if($clicked){
   $closure=[DateTime]::UtcNow.AddSeconds(8)
   do{
     if([ExactProductApproval]::Dialog($ProcessId) -eq [IntPtr]::Zero){break}
     Start-Sleep -Milliseconds 100
   }while([DateTime]::UtcNow -lt $closure)
   if([ExactProductApproval]::Dialog($ProcessId) -ne [IntPtr]::Zero){throw 'Exact owned signed TaskDialog remained visible after IDOK'}
   Write-Output 'Exact owned native TaskDialog closed after verified approval; awaiting native signed install result'
   $last=$dialog;$approved++;Write-Output 'PASS actual exact owned signed product native approval dialog';if($approved -eq $ExpectedDialogs){exit 0}
 }
 Start-Sleep -Milliseconds 150
} while([DateTime]::UtcNow -lt $deadline)
throw ('Actual native product approval dialog timed out; exact descendants: '+[ExactProductApproval]::Describe($seen,$ProcessId)+'; UIA '+$uiaSeen)
