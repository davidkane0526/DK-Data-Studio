param([Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][ValidateSet('StartMcp','StopMcp','Close')][string]$Action)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REF -cne 'refs/heads/feat/tauri-dormant-acquisition-native-proof'){throw 'Disposable hosted Windows only.'}
$script:ProofPhase='setup-assembly'
$script:ProofFacts=[ordered]@{owner=0;root=0;candidate=0;geometry=0;refreshed=0;stable=0;pointOwned=0;runtimeMatch=0;hit=0;clicked=0;presenceVisible=0;settings=0;statusStopped=0;statusError=0;fieldId=0;fieldName=0;maskedEdit=0;fieldEnabled=0;pattern=0;readOnly=0;remote=0;remotePattern=0;remoteBlank=0;valueSet=0;start=0;stop=0;close=0}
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
 if($phase -cnotin @('setup-assembly','setup-csharp','setup-owner','setup-root','dispatch','manage-menu','settings-menu','settings-ready','settings-stopped','token-field','token-pattern','remote-field','token-value','start-click','stop-ready','settings-close','stop-click','window-close','manual-manager','manual-picker','manual-confirm','generated-review','no-generated','mcp-visual-idle')){$phase='unknown'}
 $bits=@(foreach($key in $script:ProofFacts.Keys){$key+'='+[int][bool]$script:ProofFacts[$key]})
 Write-Output ('NATIVE_GUARD_DIAGNOSTIC='+$Action+':phase='+$phase+':'+($bits -join ','))
}
Write-Output ('NATIVE_GUARD_INPUT='+$Action+':begin')
try{
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$script:ProofPhase='setup-csharp'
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
  try{RECT r=new RECT();Require(Live(root,pid)&&GetForegroundWindow()==root&&GetWindowRect(root,out r),"Exact native root changed.");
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
$script:ProofPhase='setup-owner'
$ownerEntry=Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerPid"
if(!$ownerEntry -or !$ownerEntry.ExecutablePath -or $ownerEntry.Name -ine 'dkds-tauri-desktop.exe'){throw 'Exact disposable Tauri process unavailable.'}
Fact 'owner' $true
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
 do{try{$result=& $probe;if($result){return $result}}catch{if(!(NativeTransient $_)){throw}};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $end)
 throw 'Exact visible proof evidence timed out.'
}
$script:ProofPhase='setup-root'
$root=Wait-Exact {
 $roots=@([GuardProofInput]::Roots([uint32]$OwnerPid,'DKDS Disposable Native Guard'))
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
function Click([IntPtr]$h,[scriptblock]$find){
 [GuardProofInput]::Focus($h,[uint32]$OwnerPid)
 Fact 'candidate' $false;Fact 'geometry' $false;Fact 'hit' $false;Fact 'clicked' $false
 Fact 'refreshed' $false;Fact 'stable' $false;Fact 'pointOwned' $false;Fact 'runtimeMatch' $false
 $end=[DateTime]::UtcNow.AddSeconds(18)
 do{
  try{
   $el=& $find
   if($el){
    Fact 'candidate' $true
    $rect=$el.Current.BoundingRectangle
    if(!$rect.IsEmpty){
     Fact 'geometry' $true
     $pt=[GuardProofInput]::Hover($h,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
     Start-Sleep -Milliseconds 220
     $fresh=& $find
     if($fresh){
      Fact 'refreshed' $true
      $r=$fresh.Current.BoundingRectangle
      $stable=(!$r.IsEmpty -and [Math]::Abs(($r.Left+$r.Width/2)-$pt.X) -le .5 -and [Math]::Abs(($r.Top+$r.Height/2)-$pt.Y) -le .5)
      if($stable){Fact 'stable' $true}
      if($stable -and (Hit $fresh $pt)){
       Fact 'hit' $true
       [GuardProofInput]::Click($h,[uint32]$OwnerPid,$pt);Fact 'clicked' $true;return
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
function CloseMcpSettings {
 $script:ProofPhase='settings-close'
 Click $root { $control=McpCloseControl;if($control){Fact 'close' $true;return $control} }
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
$script:ProofPhase='dispatch'
 switch -CaseSensitive ($Action){
  'StartMcp' {
   OpenMcp
   $script:ProofPhase='settings-stopped'
   $null=Wait-Exact {StoppedSettings} 30
   $script:ProofPhase='token-field'
   $field=Wait-Exact {TokenField}
   if($env:DKDS_NATIVE_GUARD_TOKEN -cnotmatch '^[a-f0-9]{64}$'){throw 'Missing disposable proof token.'}
   $script:ProofPhase='token-pattern'
   $pattern=$null
   $supports=$field.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern)
   Fact 'pattern' $supports
   if(!$supports){throw 'Token edit unavailable.'}
   Fact 'readOnly' $pattern.Current.IsReadOnly
   if($pattern.Current.IsReadOnly){throw 'Token edit unavailable.'}
   $script:ProofPhase='remote-field'
   $remote=Unique @(Nodes (RootElement $root)|Where-Object {$_.Current.AutomationId -ceq 'dkaiMcpPrivateUrl' -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit})
   Fact 'remote' ([bool]$remote)
   if($remote){
    $remoteValue=$null
    $supported=$remote.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$remoteValue)
    Fact 'remotePattern' $supported
    if(!$supported){throw 'Remote MCP must not be configured.'}
    Fact 'remoteBlank' (!$remoteValue.Current.Value)
    if($remoteValue.Current.Value){throw 'Remote MCP must not be configured.'}
   }else{Fact 'remoteBlank' $true}
   $script:ProofPhase='token-value'
   $pattern.SetValue($env:DKDS_NATIVE_GUARD_TOKEN)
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
  'Close' {$script:ProofPhase='window-close';Click $root {MainButton @('关闭窗口')}}
 }
 NativeDiagnostic
 Write-Output ('NATIVE_GUARD_INPUT='+$Action+':pass')
}catch{
 $kind='other'
 if(NativeTransient $_){$kind='uia-stale'}
 elseif($script:ProofPhase -ceq 'setup-csharp'){$kind='csharp'}
 elseif($_.Exception -is [System.Management.Automation.MethodInvocationException]){$kind='method-invocation'}
 elseif($_.Exception -is [System.InvalidOperationException]){$kind='invalid-operation'}
 elseif($_.Exception -is [System.ArgumentException]){$kind='argument'}
 elseif($_.Exception -is [System.Management.Automation.RuntimeException]){$kind='runtime'}
 $phase=$script:ProofPhase
 if($phase -cnotin @('setup-assembly','setup-csharp','setup-owner','setup-root','dispatch','manage-menu','settings-menu','settings-ready','settings-stopped','token-field','token-pattern','remote-field','token-value','start-click','stop-ready','settings-close','stop-click','window-close','manual-manager','manual-picker','manual-confirm','generated-review','no-generated','mcp-visual-idle')){$phase='unknown'}
 $line=[int]$_.InvocationInfo.ScriptLineNumber
 if($line -lt 0 -or $line -gt 10000){$line=0}
 NativeDiagnostic
 Write-Output ('NATIVE_GUARD_INPUT='+$Action+':failed:phase='+$phase+':kind='+$kind+':line='+$line)
 exit 1
}
