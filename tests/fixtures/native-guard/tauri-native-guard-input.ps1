param([Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][ValidateSet('StartMcp','StopMcp','Close')][string]$Action)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/feat/tauri-dormant-acquisition-native-proof'){throw 'Disposable hosted Windows only.'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
public static class GuardProofInput {
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
 [StructLayout(LayoutKind.Sequential)] struct RECT { public int L,T,R,B; }
 [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int dx,dy; public uint data,flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public MOUSE mouse; }
 delegate bool EnumProc(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr p);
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
 public static IntPtr[] Roots(uint pid,string title){
  var rows=new List<IntPtr>();EnumWindows((h,_)=>{
   if(Owned(h,pid)&&IsWindowVisible(h)&&Caption(h,false)==title&&GetWindow(h,4)==IntPtr.Zero)rows.Add(h);
   return true;
  },IntPtr.Zero);return rows.ToArray();
 }
 public static void Focus(IntPtr root,uint pid){
  for(int i=0;i<20;i++){Require(Live(root,pid),"Exact input owner changed.");if(GetForegroundWindow()==root)return;
   if(i%5==0){if(i>0)BringWindowToTop(root);SetForegroundWindow(root);}Thread.Sleep(100);}
  Require(Live(root,pid)&&GetForegroundWindow()==root,"Exact owner did not focus.");
 }
 static bool Hit(IntPtr root,uint pid,POINT p){return Live(root,pid)&&GetForegroundWindow()==root&&GetAncestor(WindowFromPoint(p),2)==root;}
 public static POINT Hover(IntPtr root,uint pid,double l,double t,double w,double h){
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
  try{RECT r;Require(Live(root,pid)&&GetForegroundWindow()==root&&GetWindowRect(root,out r),"Exact native root changed.");
   Require(w>=8&&h>=8&&l>=r.L&&t>=r.T&&l+w<=r.R&&t+h<=r.B,"Unsafe UIA geometry.");
   var p=new POINT{X=(int)Math.Round(l+w/2),Y=(int)Math.Round(t+h/2)};
   Require(Hit(root,pid,p)&&SetCursorPos(p.X,p.Y),"Exact hit unavailable.");return p;
  }finally{SetThreadDpiAwarenessContext(old);}
 }
 public static void Click(IntPtr root,uint pid,POINT p){
  var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Physical DPI mapping unavailable.");
  try{
   Require(Hit(root,pid,p),"Exact foreground hit changed.");
   Require(SetCursorPos(p.X,p.Y)&&Hit(root,pid,p),"Exact input hit changed.");
   var input=new INPUT[]{new INPUT{mouse=new MOUSE{flags=2}},new INPUT{mouse=new MOUSE{flags=4}}};
   Require(SendInput(2,input,Marshal.SizeOf(typeof(INPUT)))==2,"Physical click not sent.");
  }finally{SetThreadDpiAwarenessContext(old);}
 }
}
'@
$ownerEntry=Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerPid"
if(!$ownerEntry -or !$ownerEntry.ExecutablePath -or $ownerEntry.Name -ine 'dkds-tauri-desktop.exe'){throw 'Exact disposable Tauri process unavailable.'}
$binary=[IO.Path]::GetFullPath($ownerEntry.ExecutablePath)
$cache=@{}
function Is-Owned([int]$id){
 if($id -eq $OwnerPid){return $true}
 if($id -le 0){return $false}
 if($cache.ContainsKey($id)){return $cache[$id]}
 $cursor=$id
 for($i=0;$i -lt 8;$i++){
  $entry=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
  if(!$entry -or !$entry.ExecutablePath -or $entry.Name -ine 'msedgewebview2.exe' -or !$entry.ParentProcessId){break}
  $cursor=[int]$entry.ParentProcessId
  if($cursor -eq $OwnerPid){$cache[$id]=$true;return $true}
 }
 $cache[$id]=$false;return $false
}
function Wait-Exact([scriptblock]$probe,[int]$seconds=30){
 $end=[DateTime]::UtcNow.AddSeconds($seconds)
 do{try{$result=& $probe;if($result){return $result}}catch [Windows.Automation.ElementNotAvailableException]{};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $end)
 throw 'Exact visible proof evidence timed out.'
}
$root=Wait-Exact {
 $roots=@([GuardProofInput]::Roots([uint32]$OwnerPid,'DKDS Disposable Native Guard'))
 if($roots.Count -gt 1){throw 'Ambiguous main roots.'};if($roots.Count -eq 1){return $roots[0]}
} 40
function RootElement([IntPtr]$h){
 $el=[Windows.Automation.AutomationElement]::FromHandle($h)
 if($el.Current.ProcessId -ne $OwnerPid -or $el.Current.NativeWindowHandle -ne $h.ToInt64()){throw 'Exact UIA root changed.'}
 return $el
}
function Nodes($el,[int]$limit=8000){
 $rows=@($el.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
 if($rows.Count -gt $limit){throw 'Proof UI inventory exceeded bound.'}
 foreach($node in $rows){try{$c=$node.Current;if((Is-Owned $c.ProcessId) -and !$c.IsOffscreen){$node}}catch [Windows.Automation.ElementNotAvailableException]{}}
}
function Controls($nodes,[string[]]$names){
 @($nodes | Where-Object {$_.Current.IsEnabled -and $_.Current.Name.Trim() -cin $names -and
  ($_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -or $_.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem)})
}
function Unique($rows){$rows=@($rows);if($rows.Count -gt 1){throw 'Ambiguous exact control.'};if($rows.Count -eq 1){return $rows[0]}}
function MainButton([string[]]$names){Unique (Controls (Nodes (RootElement $root)) $names)}
function Hit($target,$point){
 $rid=$target.GetRuntimeId()-join ','
 if(!$rid){return $false}
 $node=[Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($point.X,$point.Y))
 for($i=0;$i -lt 8 -and $node;$i++){
  if(($node.GetRuntimeId()-join ',') -ceq $rid){return (Is-Owned $node.Current.ProcessId)}
  $node=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
 }
 return $false
}
function Click([IntPtr]$h,[scriptblock]$find){
 [GuardProofInput]::Focus($h,[uint32]$OwnerPid)
 $end=[DateTime]::UtcNow.AddSeconds(18)
 do{
  try{
   $el=& $find
   if($el){
    $rect=$el.Current.BoundingRectangle
    if(!$rect.IsEmpty){
     $pt=[GuardProofInput]::Hover($h,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
     Start-Sleep -Milliseconds 220
     $fresh=& $find
     if($fresh){
      $r=$fresh.Current.BoundingRectangle
      if(!$r.IsEmpty -and [Math]::Abs(($r.Left+$r.Width/2)-$pt.X) -le .5 -and [Math]::Abs(($r.Top+$r.Height/2)-$pt.Y) -le .5 -and (Hit $fresh $pt)){
       [GuardProofInput]::Click($h,[uint32]$OwnerPid,$pt);return
      }
     }
    }
   }
  }catch [Windows.Automation.ElementNotAvailableException]{}
  Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $end)
 throw 'Exact visual target not physically hittable.'
}
function OpenMcp {
 if(MainButton @('启动 MCP','Start MCP')){return}
 Click $root {MainButton @('软件管理 ▾','软件管理')}
 Click $root {MainButton @('AI Agent / MCP…','AI Agent / MCP...')}
 $null=Wait-Exact {MainButton @('启动 MCP','Start MCP')} 30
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
function CloseMcpSettings {Click $root {McpCloseControl}}
$phase=$Action
try{
 switch -CaseSensitive ($Action){
  'StartMcp' {
   OpenMcp
   $null=Wait-Exact {if(@(Nodes (RootElement $root)|Where-Object {([string]$_.Current.Name).Trim() -ceq '未启动'}).Count -ge 1){return $true}} 30
   $field=Wait-Exact {Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -ceq '访问 Token' -and $_.Current.IsPassword -and $_.Current.IsEnabled})}
   if($env:DKDS_NATIVE_GUARD_TOKEN -cnotmatch '^[a-f0-9]{64}$'){throw 'Missing disposable proof token.'}
   $pattern=$null
   if(!$field.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){throw 'Token edit unavailable.'}
   $remote=Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.AutomationId -ceq 'dkaiMcpPrivateUrl' -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit})
   if($remote){
    $remoteValue=$null
    if(!$remote.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$remoteValue) -or $remoteValue.Current.Value){throw 'Remote MCP must not be configured.'}
   }
   $pattern.SetValue($env:DKDS_NATIVE_GUARD_TOKEN)
   Click $root {MainButton @('启动 MCP','Start MCP')}
   $null=Wait-Exact {MainButton @('停止','Stop')}
   CloseMcpSettings
  }
  'StopMcp' {OpenMcp;Click $root {MainButton @('停止','Stop')};CloseMcpSettings}
  'Close' {Click $root {MainButton @('关闭窗口')}}
 }
 Write-Output ('NATIVE_GUARD_INPUT='+$Action+':pass')
}catch{
 Write-Output ('NATIVE_GUARD_INPUT='+$phase+':failed')
 exit 1
}
