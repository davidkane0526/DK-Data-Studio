param(
 [Parameter(Mandatory)][int]$OwnerPid,
 [Parameter(Mandatory)][ValidateSet('OpenMcp','StartMcp','StopMcp','OpenManager','PickBaseline','ConfirmBaseline','CancelGenerated','AcceptGenerated','NoGenerated','Close')][string]$Action,
 [string]$PackagePath,[string]$Digest
)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/feat/electron-generated-approval-proof'){throw 'Disposable hosted Windows only.'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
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
      (mode=="picker"&&(o==owner||o==IntPtr.Zero)&&c=="#32770"))rows.Add(h);
   return true;
  },IntPtr.Zero);return rows.ToArray();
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
  try{RECT r;Require(Live(root,pid)&&GetForegroundWindow()==root&&GetWindowRect(root,out r),"Exact native root changed.");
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
}
'@
$ownerEntry=Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerPid"
if(!$ownerEntry -or !$ownerEntry.ExecutablePath -or $ownerEntry.Name -ine 'electron.exe'){throw 'Exact disposable Electron process unavailable.'}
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
 do{try{$result=& $probe;if($result){return $result}}catch [Windows.Automation.ElementNotAvailableException]{};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $end)
 throw 'Exact visible proof evidence timed out.'
}
$root=Wait-Exact {
 $roots=@([GeneratedProofInput]::Roots([uint32]$OwnerPid,'DK Data Studio',[IntPtr]::Zero,'main'))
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
function Click([IntPtr]$h,[scriptblock]$find,[bool]$review=$false){
 [GeneratedProofInput]::Focus($h,[uint32]$OwnerPid)
 $end=[DateTime]::UtcNow.AddSeconds(18)
 do{
  try{
   $el=& $find
   if($el){
    $rect=$el.Current.BoundingRectangle
    if(!$rect.IsEmpty){
     $pt=[GeneratedProofInput]::Hover($h,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
     Start-Sleep -Milliseconds 220
     $fresh=& $find
     if($fresh){
      $r=$fresh.Current.BoundingRectangle
      if(!$r.IsEmpty -and [Math]::Abs(($r.Left+$r.Width/2)-$pt.X) -le .5 -and [Math]::Abs(($r.Top+$r.Height/2)-$pt.Y) -le .5 -and (Hit $fresh $pt)){
       [GeneratedProofInput]::Click($h,[uint32]$OwnerPid,$pt,$root,$review);return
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
function OpenManager {
 Click $root {MainButton @('软件管理 ▾','软件管理')}
 Click $root {MainButton @('插件管理')}
 $null=Wait-Exact {MainButton @('安装插件')} 30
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
function PickerFilenameEdit([IntPtr]$dlg){
 $rows=@(Nodes (RootElement $dlg) 400)
 $answer=@()
 foreach($el in $rows){
  $current=$el.Current
  if(!$current.IsEnabled -or $current.ControlType -ne [Windows.Automation.ControlType]::Edit){continue}
  $known=$current.AutomationId -cin @('1001','1148','1000')
  $label=$current.Name -cin @('File name:','File name','文件名:','文件名：','文件名')
  $nested=$false;$parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($el)
  for($i=0;$i -lt 5 -and $parent;$i++){
   if($parent.Current.ProcessId -ne $OwnerPid -or $parent.Current.NativeWindowHandle -eq $dlg.ToInt64()){break}
   if($parent.Current.AutomationId -ceq '1148' -and $parent.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox){$nested=$true;break}
   $parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($parent)
  }
  if($label -or ($known -and ($nested -or $current.AutomationId -ceq '1148'))){$answer+=,$el}
 }
 Unique $answer
}
function BaselineConfirm {
 $rows=@(Nodes (RootElement $root))
 $heads=@($rows|Where-Object {$_.Current.Name.Trim() -ceq 'org.example.generated-approval-proof'})
 foreach($head in $heads){
  $node=$head
  for($i=0;$i -lt 8 -and $node;$i++){
   $desc=@($node.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 160){break}
   $owned=@($desc|Where-Object {(Is-Owned $_.Current.ProcessId) -and !$_.Current.IsOffscreen})
   $names=@($owned|ForEach-Object {$_.Current.Name.Trim()})
   if($names -ccontains 'Generated Approval Proof v1.0.0' -and $names -ccontains 'org.example.generated-approval-proof' -and
      @($names|Where-Object {$_ -clike '*插件包含可执行 JavaScript，并可访问其声明的 DKDS 能力和工作区数据。*'}).Count -gt 0){
    $yes=Unique (Controls $owned @('安装插件'));$no=Unique (Controls $owned @('取消'))
    if($yes -and $no){return $yes}
   }
   $node=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($node)
  }
 }
}
$phase=$Action
try{
 switch -CaseSensitive ($Action){
  'OpenMcp' {OpenMcp}
  'StartMcp' {
   OpenMcp
   $null=Wait-Exact {if(@(Nodes (RootElement $root)|Where-Object {([string]$_.Current.Name).Trim() -ceq '未启动'}).Count -ge 1){return $true}} 30
   $field=Wait-Exact {Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -ceq '访问 Token' -and $_.Current.IsPassword -and $_.Current.IsEnabled})}
   if($env:DKDS_GENERATED_PROOF_TOKEN -cnotmatch '^[a-f0-9]{64}$'){throw 'Missing disposable proof token.'}
   $pattern=$null
   if(!$field.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){throw 'Token edit unavailable.'}
   $pattern.SetValue($env:DKDS_GENERATED_PROOF_TOKEN)
   Click $root {MainButton @('启动 MCP','Start MCP')}
   # Close only the open settings overlay, not the window.
   $null=Wait-Exact {MainButton @('停止','Stop')}
   CloseMcpSettings
  }
  'StopMcp' {OpenMcp;Click $root {MainButton @('停止','Stop')};CloseMcpSettings}
  'OpenManager' {OpenManager;Click $root {MainButton @('安装插件')}}
  'PickBaseline' {
   $fixture=[IO.Path]::GetFullPath($PackagePath);$dir=[IO.Path]::GetDirectoryName($fixture)
   if([IO.Path]::GetDirectoryName($dir) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or [IO.Path]::GetFileName($dir) -cnotmatch '^dkds-generated-approval-[a-f0-9]{32}$' -or [IO.Path]::GetFileName($fixture) -cne 'baseline.dkplugin'){throw 'Invalid disposable baseline ZIP path.'}
   $file=Get-Item -LiteralPath $fixture
   if(($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or (Get-FileHash -LiteralPath $fixture -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Digest){throw 'Baseline ZIP identity changed.'}
   $dlg=Wait-Exact {
    $rs=@([GeneratedProofInput]::Roots([uint32]$OwnerPid,'选择 DK Data Studio 插件',$root,'picker'))
    if($rs.Count -gt 1){throw 'Ambiguous native picker.'};if($rs.Count -eq 1){return $rs[0]}
   }
   [GeneratedProofInput]::Focus($dlg,[uint32]$OwnerPid)
   $edit=Wait-Exact {PickerFilenameEdit $dlg}
   $value=$null
   if(!$edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly){throw 'Native filename edit unavailable.'}
   $value.SetValue($fixture);if($value.Current.Value -cne $fixture){throw 'Wrong native filename value.'}
   Click $dlg {Unique @(Nodes (RootElement $dlg) 400|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and $_.Current.AutomationId -ceq '1' -and $_.Current.Name.Replace('&','') -cin @('Open','打开','打开(O)','Open(O)')})}
  }
  'ConfirmBaseline' {
   if([GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,'确认安装生成插件') -ne 0){throw 'Manual picker unexpectedly used generated approval.'}
   Click $root {BaselineConfirm}
  }
  'CancelGenerated' {
   if($Digest -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid expected canonical digest.'}
   $dlg=Wait-Exact {ReviewRoot} 30
   # Shared confirm input arms after 350ms from actual window readiness.
   Start-Sleep -Milliseconds 500
   Click $dlg {ReviewButton $dlg '取消'} $true
  }
  'AcceptGenerated' {
   if($Digest -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid expected canonical digest.'}
   $dlg=Wait-Exact {ReviewRoot} 30
   # Shared confirm input arms after 350ms from actual window readiness.
   Start-Sleep -Milliseconds 500
   Click $dlg {ReviewButton $dlg '安装'} $true
  }
  'NoGenerated' {
   $end=[DateTime]::UtcNow.AddMilliseconds(1200)
   do{if([GeneratedProofInput]::ReviewCount([uint32]$OwnerPid,'确认安装生成插件') -ne 0){throw 'Unexpected extra native review.'};Start-Sleep -Milliseconds 100}while([DateTime]::UtcNow -lt $end)
  }
  'Close' {Click $root {MainButton @('关闭窗口')}}
 }
 Write-Output ('GENERATED_NATIVE_INPUT='+$Action+':pass')
}catch{
 $line=[int]$_.InvocationInfo.ScriptLineNumber
 if($line -lt 0 -or $line -gt 10000){$line=0}
 $kind=if($_.Exception -is [Windows.Automation.ElementNotAvailableException]){'uia-stale'}elseif($_.Exception -is [System.Management.Automation.MethodInvocationException]){'method-invocation'}elseif($_.Exception -is [System.InvalidOperationException]){'invalid-operation'}else{'other'}
 Write-Output ('GENERATED_NATIVE_INPUT='+$phase+':failed:'+ $kind +':line='+$line)
 exit 1
}
