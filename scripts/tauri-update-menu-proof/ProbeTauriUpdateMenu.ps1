param([Parameter(Mandatory)][ValidateSet('enabled','unsupported')][string]$Expected,[Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][string]$Out)
$Kind='tauri'
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
$prefix=[IO.Path]::GetFullPath($env:RUNNER_TEMP)+[IO.Path]::DirectorySeparatorChar
$p=Get-Process -Id $OwnerPid
if(!$p.Path -or !([IO.Path]::GetFullPath($p.Path)).StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or !([IO.Path]::GetFullPath($Out)).StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Fresh disposable app/output required'}
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing.Common
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class SignedPhysical {
 [StructLayout(LayoutKind.Sequential)] public struct RECT {public int L,T,R,B;}
 [StructLayout(LayoutKind.Sequential)] public struct POINT {public int X,Y;}
 [StructLayout(LayoutKind.Sequential)] public struct MI {public uint cbSize;public RECT monitor,work;public uint flags;}
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint a);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
 [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int cmd);
 [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h,ref POINT p);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h,uint d);
 [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr h,ref MI mi);
 [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h,IntPtr z,int x,int y,int w,int t,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int count);
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
 private delegate bool EnumProc(IntPtr h,IntPtr x);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr p);
 static void Require(bool pass,string reason){if(!pass)throw new InvalidOperationException(reason);}
 public static bool Owned(IntPtr h,uint pid){uint actual;return h!=IntPtr.Zero&&IsWindowVisible(h)&&IsWindowEnabled(h)&&GetWindowThreadProcessId(h,out actual)!=0&&actual==pid&&GetAncestor(h,2)==h;}
 public static IntPtr Dpi(){var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Physical DPI unavailable");return old;}
 public static void RestoreDpi(IntPtr old){if(old!=IntPtr.Zero)SetThreadDpiAwarenessContext(old);}
 public static IntPtr Foreground(){return GetForegroundWindow();}
 public static string Title(IntPtr h){var b=new StringBuilder(256);GetWindowText(h,b,b.Capacity);return b.ToString();}
 public static IntPtr Main(uint pid){var list=new List<IntPtr>();EnumWindows((h,_)=>{RECT r;if(Owned(h,pid)&&Title(h).IndexOf("DK Data Studio",StringComparison.OrdinalIgnoreCase)>=0&&GetClientRect(h,out r)&&r.R-r.L>=800&&r.B-r.T>=500)list.Add(h);return true;},IntPtr.Zero);return list.Count==1?list[0]:IntPtr.Zero;}
 static void Focus(IntPtr h,uint pid){Require(Owned(h,pid),"Exact owner is not visible");ShowWindow(h,9);for(int i=0;i<20;i++){Require(Owned(h,pid),"Owner changed");if(GetForegroundWindow()==h)return;if(i%4==0){BringWindowToTop(h);SetForegroundWindow(h);}Thread.Sleep(100);}Require(GetForegroundWindow()==h,"Exact owner never foreground");}
 static RECT Work(IntPtr h){var m=new MI();m.cbSize=(uint)Marshal.SizeOf<MI>();Require(GetMonitorInfo(MonitorFromWindow(h,2),ref m),"Monitor work area unavailable");return m.work;}
 public static int[] Target(IntPtr h,uint pid){Require(Owned(h,pid),"Exact owner required");var r=Work(h);int w=Math.Min(1200,r.R-r.L-16),t=Math.Min(760,r.B-r.T-16);Require(w>=920&&t>=650,"Screen unable to contain comparable app clients");return new[]{w,t};}
 public static int[] Geometry(IntPtr h,uint pid){Require(Owned(h,pid)&&GetForegroundWindow()==h,"Exact foreground owner required");RECT c=new RECT(),o=new RECT();POINT p=new POINT();Require(GetClientRect(h,out c)&&GetWindowRect(h,out o)&&ClientToScreen(h,ref p),"Actual client measurement unavailable");var work=Work(h);Require(p.X>=work.L&&p.Y>=work.T&&p.X+c.R<=work.R&&p.Y+c.B<=work.B,"Client lies outside actual screen work area");return new[]{p.X,p.Y,c.R,c.B,(int)GetDpiForWindow(h),o.R-o.L,o.B-o.T};}
 public static int[] Fit(IntPtr h,uint pid,int width,int height,bool clampWitness=false){
   Focus(h,pid);
   RECT c=new RECT(),o=new RECT();var work=Work(h);
   Require(GetClientRect(h,out c)&&GetWindowRect(h,out o),"No native geometry");
   int w=o.R-o.L+width-c.R,t=o.B-o.T+height-c.B;
   Require(w<=work.R-work.L&&t<=work.B-work.T,"Requested native window cannot fit visible work area");
   Require(SetWindowPos(h,IntPtr.Zero,work.L+(work.R-work.L-w)/2,work.T+(work.B-work.T-t)/2,w,t,0x0004),"Actual window resize refused");
   Thread.Sleep(300);
   Require(GetClientRect(h,out c)&&GetWindowRect(h,out o),"No measured post-resize geometry");
   int aw=o.R-o.L,ah=o.B-o.T;
   Require(aw<=work.R-work.L&&ah<=work.B-work.T,"Actual minimum native window cannot fit visible work area");
   Require(SetWindowPos(h,IntPtr.Zero,work.L+(work.R-work.L-aw)/2,work.T+(work.B-work.T-ah)/2,0,0,0x0001|0x0004),"Actual native recenter refused");
   Thread.Sleep(150);
   var g=Geometry(h,pid);
   Require((clampWitness&&g[2]>=920&&g[3]>=650)||(g[2]==width&&g[3]==height),"Actual requested client size "+width+"x"+height+" not attained; observed "+g[2]+"x"+g[3]+", work "+(work.R-work.L)+"x"+(work.B-work.T));
   return g;
 }
 public static bool Hit(IntPtr h,uint pid,int x,int y){return Owned(h,pid)&&GetForegroundWindow()==h&&GetAncestor(WindowFromPoint(new POINT{X=x,Y=y}),2)==h;}
 public static void Click(IntPtr h,uint pid,int x,int y){Require(Hit(h,pid,x,y),"UIA control is not inside unobstructed exact host client");Require(SetCursorPos(x,y)&&Hit(h,pid,x,y),"UIA screen location changed");mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static bool ClearClient(IntPtr h,uint pid,int[] g){var now=Geometry(h,pid);for(int i=0;i<5;i++)if(now[i]!=g[i])return false;int x=g[0],y=g[1],w=g[2],t=g[3];for(int i=0;i<=4;i++)for(int j=0;j<=4;j++)if(!Hit(h,pid,x+Math.Max(12,Math.Min(w-13,w*i/4)),y+Math.Max(12,Math.Min(t-13,t*j/4))))return false;return true;}
}
'@
$old=[SignedPhysical]::Dpi()
$pidValue=[uint32]$OwnerPid
$root=[IntPtr]::Zero
$records=[System.Collections.Generic.List[object]]::new()
$names=[ordered]@{
 manage=@('软件管理 ▾','软件管理','软件管理 ▼')
 pluginManager=@('插件管理')
 projects=@('项目')
 save=@('保存')
 minimize=@('最小化窗口')
 maximize=@('最大化窗口','还原窗口')
 close=@('关闭窗口')
 dataCenter=@('数据管理')
 history=@('操作历史')
 lanWeb=@('局域网网页版')
 update=@('软件更新')
 autoTest=@('自动化测试')
 pluginInstall=@('安装本地插件 ZIP','安装插件')
 pluginSearch=@('搜索插件名称、ID、能力…')
 dataCenterEmpty=@('未选择数据')
 dataCenterTitle=@('数据中心')
 workflow=@('工作流','数据工作流')
 updatePanel=@('检查更新')
 programCheck=@('检查')
}
function Read-Items([IntPtr]$h){
 if(![SignedPhysical]::Owned($h,$pidValue) -or [SignedPhysical]::Foreground() -ne $h){throw 'UIA exact foreground owner changed'}
 $base=[System.Windows.Automation.AutomationElement]::FromHandle($h)
 if(!$base -or $base.Current.NativeWindowHandle -ne $h.ToInt64() -or $base.Current.ProcessId -ne $OwnerPid){throw 'UIA root does not describe exact owner'}
 $items=$base.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
 if($items.Count -gt 5000){throw 'Unexpected unbounded UIA tree'}
 $rows=@()
 foreach($item in $items){
  try{
   $current=$item.Current
   $n=([string]$current.Name).Trim()
   $r=$current.BoundingRectangle
   if($current.IsOffscreen -or !$n -or $r.IsEmpty -or $r.Width -le 2 -or $r.Height -le 2){continue}
   $rows+= [pscustomobject]@{name=$n;type=$current.ControlType.ProgrammaticName;enabled=[bool]$current.IsEnabled;rect=$r;element=$item}
  }catch [System.Windows.Automation.ElementNotAvailableException]{}
 }
 return ,$rows
}
function Label-Rows($rows,[string]$key){
 $eligible=@($rows|Where-Object {$_.name -cin $names[$key]})
 # Native Window/web accessibility may expose a parent and same text child.
 # Only the unique actionable UIA button/menu item is clickable.
 return ,$eligible
}
function Wait-Label([IntPtr]$h,[string]$key,[switch]$Action){
 $end=[DateTime]::UtcNow.AddSeconds(25)
 do{
  $rows=Read-Items $h
  $list=Label-Rows $rows $key
  if($Action){$list=@($list|Where-Object {$_.enabled -and $_.type -in @('ControlType.Button','ControlType.MenuItem','ControlType.Hyperlink')})}
  if($list.Count -eq 1){return $list[0]}
  if(!$Action -and $list.Count -gt 0){return $list[0]}
  Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 throw "UIA unique known control unavailable: $key"
}
function Click-Label([IntPtr]$h,[string]$key){
 $row=Wait-Label $h $key -Action
 $x=[int]($row.rect.X+$row.rect.Width/2);$y=[int]($row.rect.Y+$row.rect.Height/2)
 $fresh=Wait-Label $h $key -Action
 if($fresh.rect.X -ne $row.rect.X -or $fresh.rect.Y -ne $row.rect.Y -or $fresh.rect.Width -ne $row.rect.Width -or $fresh.rect.Height -ne $row.rect.Height){throw 'UIA action location moved'}
 [SignedPhysical]::Click($h,$pidValue,$x,$y)
 Start-Sleep -Milliseconds 300
}
function Capture([IntPtr]$h,[string]$stage,[int[]]$target){
 Start-Sleep -Milliseconds 350
 $geom=[SignedPhysical]::Geometry($h,$pidValue)
 if($geom[2] -ne $target[0] -or $geom[3] -ne $target[1] -or ![SignedPhysical]::ClearClient($h,$pidValue,$geom)){throw 'Exact foreground host client not fully visible'}
 $rows=Read-Items $h
 $controls=[ordered]@{}
 foreach($key in $names.Keys){
  $list=Label-Rows $rows $key
  $controls[$key]=@($list|ForEach-Object {[ordered]@{label=$_.name;type=$_.type;enabled=$_.enabled;box=@([Math]::Round($_.rect.X-$geom[0],1),[Math]::Round($_.rect.Y-$geom[1],1),[Math]::Round($_.rect.Width,1),[Math]::Round($_.rect.Height,1))}})
 }
 $bitmap=[System.Drawing.Bitmap]::new($geom[2],$geom[3])
 try{
  $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
  try{$graphics.CopyFromScreen($geom[0],$geom[1],0,0,$bitmap.Size,[System.Drawing.CopyPixelOperation]::SourceCopy)}finally{$graphics.Dispose()}
  if(![SignedPhysical]::ClearClient($h,$pidValue,$geom)){throw 'Foreground changed during physical capture'}
  $sample=[Collections.Generic.HashSet[int]]::new()
  for($x=8;$x -lt $geom[2];$x+=23){for($y=8;$y -lt $geom[3];$y+=19){[void]$sample.Add($bitmap.GetPixel($x,$y).ToArgb())}}
  if($sample.Count -lt 10){throw 'Physical screenshot appears empty'}
  $bitmap.Save((Join-Path $Out "$Kind-uia-$stage.png"),[System.Drawing.Imaging.ImageFormat]::Png)
 }finally{$bitmap.Dispose()}
 $record=[ordered]@{stage=$stage;window=if($h -eq $root){'main'}else{'child'};native=[ordered]@{client=@($geom[2],$geom[3]);dpi=$geom[4];outer=@($geom[5],$geom[6])};language='zh-CN labels';capture='foreground native client';controls=$controls}
 $records.Add($record)
 @{host=$Kind;stages=$records}|ConvertTo-Json -Depth 9 | Set-Content -LiteralPath (Join-Path $Out "$Kind-uia.json") -Encoding utf8
 Write-Host "CAPTURE physical $Kind/$stage client=$($geom[2])x$($geom[3]) dpi=$($geom[4]), present labels=$(@($controls.Keys|Where-Object {$controls[$_].Count}) -join ',')"
}
try{
 $end=[DateTime]::UtcNow.AddSeconds(45)
 do{$root=[SignedPhysical]::Main($pidValue);if($root -ne [IntPtr]::Zero){break};Start-Sleep -Milliseconds 250}while([DateTime]::UtcNow -lt $end)
 if($root -eq [IntPtr]::Zero){throw 'Disposable built native owner unavailable'}
 $target=[SignedPhysical]::Target($root,$pidValue)
 $observed=[SignedPhysical]::Fit($root,$pidValue,$target[0],$target[1],$true)
 $target=@([int]$observed[2],[int]$observed[3])
 $null=Wait-Label $root 'manage' -Action
 $null=Wait-Label $root 'dataCenter' -Action
 Start-Sleep -Milliseconds 2800
 Capture $root 'shell' $target
 Click-Label $root 'manage'
 $null=Wait-Label $root 'pluginManager' -Action
 $deadline=[DateTime]::UtcNow.AddSeconds(15)
 $menuRows=@()
 do{
  $geom=[SignedPhysical]::Geometry($root,$pidValue)
  $rows=Read-Items $root
  $updates=Label-Rows $rows 'update'
  $menuRows=@($updates|Where-Object {$_.type -eq 'ControlType.Button' -and $_.rect.Y -gt $geom[1]+52})
  if($Expected -eq 'enabled' -and $menuRows.Count -eq 1 -and $menuRows[0].enabled){break}
  if($Expected -eq 'unsupported' -and $menuRows.Count){throw 'Unsupported native host unexpectedly acquired update action'}
  Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $deadline)
 Capture $root 'manage' $target
 if($Expected -eq 'unsupported'){
  $rows=Read-Items $root
  if((Label-Rows $rows 'updatePanel').Count -ne 0){throw 'Unsupported native host opened update panel'}
  Write-Host 'PASS actual unsupported native host: management menu never advertises software update and no panel opened.'
  exit 0
 }
 if($menuRows.Count -ne 1 -or !$menuRows[0].enabled){throw 'Enabled native host missing exactly one accessible update menu control'}
 $titleRows=@((Label-Rows $rows 'update')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button' -and $_.rect.Y -le $geom[1]+52})
 if($titleRows.Count -ne 1){throw 'Existing title version trigger unexpectedly missing'}
 # Click only the distinct menu entry, not the title control, download or install.
 $row=$menuRows[0];$x=[int]($row.rect.X+$row.rect.Width/2);$y=[int]($row.rect.Y+$row.rect.Height/2)
 $fresh=@((Label-Rows (Read-Items $root) 'update')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button' -and $_.rect.Y -gt $geom[1]+52})
 if($fresh.Count -ne 1 -or $fresh[0].rect.X -ne $row.rect.X -or $fresh[0].rect.Y -ne $row.rect.Y -or $fresh[0].rect.Width -ne $row.rect.Width -or $fresh[0].rect.Height -ne $row.rect.Height){throw 'Exact menu update action moved'}
 [SignedPhysical]::Click($root,$pidValue,$x,$y)
 $null=Wait-Label $root 'updatePanel'
 $null=Wait-Label $root 'programCheck' -Action
 Capture $root 'update-panel' $target
 Write-Host 'PASS actual native configured official public-key channel: management menu opens existing update panel with one ordinary physical click, no download or install action.'
}finally{[SignedPhysical]::RestoreDpi($old)}
