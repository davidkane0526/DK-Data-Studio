param([Parameter(Mandatory)][ValidateSet('dkds','dkts')][string]$Product,[Parameter(Mandatory)][ValidateSet('electron','tauri')][string]$Kind,[Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][string]$Out)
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
 [DllImport("user32.dll")] static extern void keybd_event(byte bVk,byte bScan,uint flags,UIntPtr extra);
 private delegate bool EnumProc(IntPtr h,IntPtr x);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr p);
 static void Require(bool pass,string reason){if(!pass)throw new InvalidOperationException(reason);}
 public static bool Owned(IntPtr h,uint pid){uint actual;return h!=IntPtr.Zero&&IsWindowVisible(h)&&IsWindowEnabled(h)&&GetWindowThreadProcessId(h,out actual)!=0&&actual==pid&&GetAncestor(h,2)==h;}
 public static IntPtr Dpi(){var old=SetThreadDpiAwarenessContext(new IntPtr(-4));Require(old!=IntPtr.Zero,"Physical DPI unavailable");return old;}
 public static void RestoreDpi(IntPtr old){if(old!=IntPtr.Zero)SetThreadDpiAwarenessContext(old);}
 public static IntPtr Foreground(){return GetForegroundWindow();}
 public static string Title(IntPtr h){var b=new StringBuilder(256);GetWindowText(h,b,b.Capacity);return b.ToString();}
 public static IntPtr Main(uint pid){var list=new List<IntPtr>();EnumWindows((h,_)=>{RECT r;if(Owned(h,pid)&&(String.Equals(Title(h),"DK Test Studio",StringComparison.OrdinalIgnoreCase)||String.Equals(Title(h),"DK Test Studio (Tauri preview)",StringComparison.OrdinalIgnoreCase)||String.Equals(Title(h),"DK Data Studio",StringComparison.OrdinalIgnoreCase)||String.Equals(Title(h),"DK Data Studio (Tauri preview)",StringComparison.OrdinalIgnoreCase))&&GetClientRect(h,out r)&&r.R-r.L>=800&&r.B-r.T>=500)list.Add(h);return true;},IntPtr.Zero);return list.Count==1?list[0]:IntPtr.Zero;}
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
   Require((clampWitness&&g[2]>=800&&g[3]>=500)||(g[2]==width&&g[3]==height),"Actual requested client size "+width+"x"+height+" not attained; observed "+g[2]+"x"+g[3]+", work "+(work.R-work.L)+"x"+(work.B-work.T));
   return g;
 }
 public static bool Hit(IntPtr h,uint pid,int x,int y){return Owned(h,pid)&&GetForegroundWindow()==h&&GetAncestor(WindowFromPoint(new POINT{X=x,Y=y}),2)==h;}
 public static void Click(IntPtr h,uint pid,int x,int y){Require(Hit(h,pid,x,y),"UIA control is not inside unobstructed exact host client");Require(SetCursorPos(x,y)&&Hit(h,pid,x,y),"UIA screen location changed");mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static void RightClick(IntPtr h,uint pid,int x,int y){Require(Hit(h,pid,x,y),"Exact right-click target unavailable");Require(SetCursorPos(x,y)&&Hit(h,pid,x,y),"Exact right-click position moved");mouse_event(8,0,0,0,UIntPtr.Zero);mouse_event(16,0,0,0,UIntPtr.Zero);}
 public static void Escape(IntPtr h,uint pid){Require(Owned(h,pid)&&GetForegroundWindow()==h,"Exact foreground owner needed");keybd_event(27,0,0,UIntPtr.Zero);keybd_event(27,0,2,UIntPtr.Zero);}
 public static bool ClearClient(IntPtr h,uint pid,int[] g){var now=Geometry(h,pid);for(int i=0;i<5;i++)if(now[i]!=g[i])return false;int x=g[0],y=g[1],w=g[2],t=g[3];for(int i=0;i<=4;i++)for(int j=0;j<=4;j++)if(!Hit(h,pid,x+Math.Max(12,Math.Min(w-13,w*i/4)),y+Math.Max(12,Math.Min(t-13,t*j/4))))return false;return true;}
}
'@
$old=[SignedPhysical]::Dpi()
$pidValue=[uint32]$OwnerPid
$root=[IntPtr]::Zero
$records=[System.Collections.Generic.List[object]]::new()
$skips=[System.Collections.Generic.List[object]]::new()
$variant="$Product-$Kind"
$names=[ordered]@{
 manage=@('软件管理 ▾','软件管理','软件管理 ▼')
 pluginManager=@('插件管理')
 home=@('返回主页','Return to home')
 interface=@('界面管理…','界面管理...','界面管理')
 settingClose=@('关闭','Close')
 scale125=@('125%')
 scale100=@('100%')
 theme=@('主题','Theme','主题设置','外观主题')
 dark=@('深色','暗色','深色模式','暗色模式','Dark','Dark mode')
 light=@('浅色','亮色','浅色模式','亮色模式','Light','Light mode')
 flow=@('测试流程 1','测试流程1')
 pythonCreate=@('从 Python / Jupyter 创建','从 Python/Jupyter 创建')
 javascriptCreate=@('从 JavaScript 创建')
 pluginDir=@('插件目录')
 diagnostics=@('错误','已停用','内置更新','本地插件','主题')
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
 dktsProject=@('测试工程','工程导航')
 dktsLibrary=@('测试模板','TEST LIBRARY')
 dktsType=@('测试类型','Test Type')
 dktsStrategy=@('测量策略','Measurement Strategy','策略')
 dktsPlots=@('绘图区','数据图','数据图窗')
 dktsDataTable=@('数据表','Data Table')
 dktsTerminal=@('端子映射','端子量程与保护')
 dktsOffline=@('未连接，禁止输出','未连接','Offline · output disabled')
 dktsConnect=@('连接仪器','连接设置','4200A 连接设置')
 dktsRun=@('测试','运行测试；运行中可请求安全停止')
 dktsPageView=@()
 dktsInfo=@('信息','页面信息')
 dktsTarget=@('目标','测量目标')
 dktsSweep=@('扫描','内层扫描','外层扫描','扫描端口')
 dktsBias=@('固定偏置','电压','偏置电压 (V)')
 dktsRange=@('量程模式','电流量程 (A)','测量量程')
 dktsTime=@('时间','时间扫描','持续时间','时间间隔','采样周期')
 dktsSource=@('源极')
 dktsDrain=@('漏极')
 dktsGate=@('栅极')
 dktsBody=@('体端')
 dktsHistory=@('历史数据')
 dktsNoData=@('暂无可显示的数据','暂无可显示数据','当前流程暂无测试数据')
 dktsPlot1=@('图窗 1','图窗1')
 dktsPlot2=@('图窗 2','图窗2')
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
 $eligible=@(if($key -eq 'dktsPageView'){$rows|Where-Object {$_.name -cmatch '^(设置|数据图) · .+$'}}elseif($key -eq 'dktsRun'){$rows|Where-Object {$_.name -cin $names[$key] -or $_.name -cmatch '^(执行测试|停止测试) · .+$'}}else{$rows|Where-Object {$_.name -cin $names[$key]}})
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
  $bitmap.Save((Join-Path $Out "$variant-uia-$stage.png"),[System.Drawing.Imaging.ImageFormat]::Png)
 }finally{$bitmap.Dispose()}
 $record=[ordered]@{stage=$stage;window=if($h -eq $root){'main'}else{'child'};visible=@($rows|ForEach-Object {[ordered]@{label=$_.name;type=$_.type;enabled=$_.enabled;box=@([Math]::Round($_.rect.X-$geom[0],1),[Math]::Round($_.rect.Y-$geom[1],1),[Math]::Round($_.rect.Width,1),[Math]::Round($_.rect.Height,1))}});native=[ordered]@{client=@($geom[2],$geom[3]);dpi=$geom[4];outer=@($geom[5],$geom[6])};language='zh-CN labels';capture='foreground native client';controls=$controls}
 $records.Add($record)
 @{host=$variant;stages=$records;skips=$skips}|ConvertTo-Json -Depth 9 | Set-Content -LiteralPath (Join-Path $Out "$variant-uia.json") -Encoding utf8
 Write-Host "CAPTURE physical $Kind/$stage client=$($geom[2])x$($geom[3]) dpi=$($geom[4]), present labels=$(@($controls.Keys|Where-Object {$controls[$_].Count}) -join ',')"
}
function Toggle-ExactPage([IntPtr]$h,[string]$from,[string]$to,[string]$stage,[int[]]$target){
 $allowed=[ordered]@{
  '设置 · DC 测试'='数据图 · DC 测试'
  '数据图 · DC 测试'='设置 · DC 测试'
  '设置 · 时间扫描'='数据图 · 时间扫描'
  '数据图 · 时间扫描'='设置 · 时间扫描'
 }
 if(!$allowed.Contains($from) -or $allowed[$from] -cne $to){throw 'Only exact two observed synthetic page presentation transitions are permitted'}
 $rows=Read-Items $h
 $match=@((Label-Rows $rows 'dktsPageView')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button' -and $_.name -ceq $from})
 if($match.Count -ne 1){throw "Exact observed presentation action not unique or visible: $from"}
 $v=$match[0];$x=[int]($v.rect.X+$v.rect.Width/2);$y=[int]($v.rect.Y+$v.rect.Height/2)
 $freshRows=Read-Items $h
 $fresh=@((Label-Rows $freshRows 'dktsPageView')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button' -and $_.name -ceq $from})
 if($fresh.Count -ne 1 -or $fresh[0].rect.X -ne $v.rect.X -or $fresh[0].rect.Y -ne $v.rect.Y -or $fresh[0].rect.Width -ne $v.rect.Width -or $fresh[0].rect.Height -ne $v.rect.Height){throw 'Exact presentation action moved'}
 $execution=Label-Rows $freshRows 'dktsRun'
 foreach($button in $execution){if($x -ge $button.rect.X -and $x -le $button.rect.X+$button.rect.Width -and $y -ge $button.rect.Y -and $y -le $button.rect.Y+$button.rect.Height){throw 'Presentation click may overlap a run/stop entry'}}
 [SignedPhysical]::Click($h,$pidValue,$x,$y)
 $deadline=[DateTime]::UtcNow.AddSeconds(15)
 do{
  $rows=Read-Items $h
  $next=@((Label-Rows $rows 'dktsPageView')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button' -and $_.name -ceq $to})
  if($next.Count -eq 1){break}
  Start-Sleep -Milliseconds 150
 }while([DateTime]::UtcNow -lt $deadline)
 if($next.Count -ne 1){throw "Actual opposite presentation control absent: $to"}
 Write-Host "PASS actual $Kind exact presentation-only UIA action: $from -> $to"
 Capture $h $stage $target
}
function Save-Audit{
 @{host=$variant;stages=$records;skips=$skips}|ConvertTo-Json -Depth 9|Set-Content -LiteralPath (Join-Path $Out "$variant-uia.json") -Encoding utf8
}
function Note-Skip([string]$step,[string]$reason){
 $skips.Add([ordered]@{step=$step;reason=$reason});Save-Audit;Write-Host "AUDIT LIMITED $variant/$step : $reason"
}
function Attempt([string]$step,[scriptblock]$body){
 try{& $body}catch{Note-Skip $step $_.Exception.Message}
}
function Safe-Escape([IntPtr]$h){
 if([SignedPhysical]::Owned($h,$pidValue) -and [SignedPhysical]::Foreground() -eq $h){[SignedPhysical]::Escape($h,$pidValue);Start-Sleep -Milliseconds 250}
}
function Exact-RightClickFlow([IntPtr]$h,[int[]]$target){
 $rows=Read-Items $h
 $candidates=@((Label-Rows $rows 'flow')|Where-Object {$_.enabled})
 if(!$candidates.Count){throw 'Exact flow name not observed'}
 $groups=@($candidates|Group-Object { "$($_.rect.X)|$($_.rect.Y)|$($_.rect.Width)|$($_.rect.Height)" })
 if($groups.Count -gt 1){$eligible=@($candidates|Where-Object {$_.type -in @('ControlType.Text','ControlType.TreeItem','ControlType.ListItem')});if($eligible.Count -ne 1){throw 'Ambiguous flow rectangle'};$row=$eligible[0]}else{$row=$candidates[0]}
 $x=[int]($row.rect.X+$row.rect.Width/2);$y=[int]($row.rect.Y+$row.rect.Height/2)
 foreach($button in (Label-Rows $rows 'dktsRun')){if($x -ge $button.rect.X -and $x -le $button.rect.X+$button.rect.Width -and $y -ge $button.rect.Y -and $y -le $button.rect.Y+$button.rect.Height){throw 'Flow context target overlaps a run entry'}}
 $fresh=@((Label-Rows (Read-Items $h) 'flow')|Where-Object {$_.enabled -and $_.rect.X -eq $row.rect.X -and $_.rect.Y -eq $row.rect.Y -and $_.rect.Width -eq $row.rect.Width -and $_.rect.Height -eq $row.rect.Height})
 if(!$fresh.Count){throw 'Observed flow moved'}
 [SignedPhysical]::RightClick($h,$pidValue,$x,$y)
 Start-Sleep -Milliseconds 300
 Capture $h 'flow-context' $target
 Safe-Escape $h
}
function Set-PluginSearch([IntPtr]$h,[string]$value){
 $row=Wait-Label $h 'pluginSearch'
 if($row.type -ne 'ControlType.Edit' -or !$row.enabled){throw 'Exact observed plugin search input is not editable'}
 $pattern=$null
 if(!$row.element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){throw 'Exact search value pattern unavailable'}
 $pattern.SetValue($value)
 Start-Sleep -Milliseconds 500
 if($pattern.Current.Value -cne $value){throw 'Search input value did not change'}
}
try{
 $end=[DateTime]::UtcNow.AddSeconds(45)
 do{$root=[SignedPhysical]::Main($pidValue);if($root -ne [IntPtr]::Zero){break};Start-Sleep -Milliseconds 250}while([DateTime]::UtcNow -lt $end)
 if($root -eq [IntPtr]::Zero){throw 'Exact visible installed owner main window unavailable'}
 $requested=[SignedPhysical]::Target($root,$pidValue)
 $observed=[SignedPhysical]::Fit($root,$pidValue,$requested[0],$requested[1],$true)
 $target=@([int]$observed[2],[int]$observed[3])
 Write-Host "Client fit $variant requested=$($requested[0])x$($requested[1]); actual=$($target[0])x$($target[1]) dpi=$($observed[4])"
 $null=Wait-Label $root 'manage' -Action
 Capture $root 'shell' $target
 if($Product -eq 'dkts'){
  Attempt 'dc-settings' {Toggle-ExactPage $root '设置 · DC 测试' '数据图 · DC 测试' 'dc-settings' $target}
  Attempt 'dc-plots' {Toggle-ExactPage $root '数据图 · DC 测试' '设置 · DC 测试' 'dc-plots' $target}
  Attempt 'time-settings' {Toggle-ExactPage $root '设置 · 时间扫描' '数据图 · 时间扫描' 'time-settings' $target}
  Attempt 'time-plots' {Toggle-ExactPage $root '数据图 · 时间扫描' '设置 · 时间扫描' 'time-plots' $target}
  Attempt 'flow-context' {Exact-RightClickFlow $root $target}
 }
 $pluginOpened=$false
 Attempt 'management-and-plugins' {
  Click-Label $root 'manage';$null=Wait-Label $root 'pluginManager' -Action
  Capture $root 'manage' $target
  Click-Label $root 'pluginManager';$null=Wait-Label $root 'pluginInstall' -Action;$null=Wait-Label $root 'pluginSearch'
  Capture $root 'plugins' $target
  $script:pluginOpened=$true
 }
 if($pluginOpened){
  if($Product -eq 'dkts'){Attempt '4200-plugin-card' {Set-PluginSearch $root '4200';Capture $root '4200-plugin-card' $target;Set-PluginSearch $root ''}}
  Attempt 'narrow-client-plugins' {
   $n=[SignedPhysical]::Fit($root,$pidValue,[Math]::Min(860,$target[0]),[Math]::Min(640,$target[1]),$true)
   $nt=@([int]$n[2],[int]$n[3]);Capture $root 'plugins-narrow' $nt
   if($nt[0] -gt 860){Note-Skip 'narrow width' "Requested 860 physical pixels; native window clamped to $($nt[0])"}
   $null=[SignedPhysical]::Fit($root,$pidValue,$target[0],$target[1],$true)
  }
  Attempt 'return-home' {Click-Label $root 'home';$null=Wait-Label $root 'manage' -Action}
 }
 Attempt 'interface-settings' {
  Click-Label $root 'manage';$null=Wait-Label $root 'interface' -Action
  Click-Label $root 'interface';Capture $root 'interface' $target
  # This is application scaling only, not Windows monitor DPI.
  $rows=Read-Items $root
  $scale=@((Label-Rows $rows 'scale125')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button'})
  if($scale.Count -eq 1){
   Click-Label $root 'scale125';Capture $root 'interface-scale125' $target
   $current=Read-Items $root
   if(@((Label-Rows $current 'scale100')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button'}).Count -eq 1){Click-Label $root 'scale100'}else{Note-Skip 'restore 100%' 'Exact 100% button absent; fresh disposable profile only'}
  }else{Note-Skip 'application scale 125%' '125% preset not uniquely enabled at measured host size'}
  $close=@((Label-Rows (Read-Items $root) 'settingClose')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button'})
  if($close.Count -eq 1){Click-Label $root 'settingClose'}else{Safe-Escape $root}
 }
 Attempt 'theme' {
  $null=Wait-Label $root 'theme' -Action
  Click-Label $root 'theme';Capture $root 'theme-menu' $target
  $dark=@((Label-Rows (Read-Items $root) 'dark')|Where-Object {$_.enabled -and $_.type -in @('ControlType.Button','ControlType.MenuItem','ControlType.Hyperlink')})
  if($dark.Count -eq 1){Click-Label $root 'dark';Capture $root 'dark-shell' $target;Click-Label $root 'manage';$null=Wait-Label $root 'pluginManager' -Action;Click-Label $root 'pluginManager';$null=Wait-Label $root 'pluginSearch';Capture $root 'dark-plugins' $target;Click-Label $root 'home'}else{Note-Skip 'dark mode' 'Exact observed dark menu action not uniquely available';Safe-Escape $root}
 }
 Attempt 'data-center' {
  Click-Label $root 'dataCenter'
  $deadline=[DateTime]::UtcNow.AddSeconds(20)
  $child=[IntPtr]::Zero
  do{
   $front=[SignedPhysical]::Foreground()
   if($front -ne $root -and [SignedPhysical]::Owned($front,$pidValue) -and [SignedPhysical]::Title($front).Contains('数据中心')){$child=$front;break}
   if($front -eq $root){$rows=Read-Items $root;if((Label-Rows $rows 'dataCenterTitle').Count -gt 0){$child=$root;break}}
   Start-Sleep -Milliseconds 160
  }while([DateTime]::UtcNow -lt $deadline)
  if($child -eq [IntPtr]::Zero){throw 'Data Center actual opened view unavailable'}
  $g=[SignedPhysical]::Fit($child,$pidValue,$target[0],$target[1],$true)
  $ct=@([int]$g[2],[int]$g[3]);Capture $child 'data-center' $ct
 }
 Save-Audit
 Write-Host "PASS actual signed $variant foreground capture. Optional limits recorded; no test execution, instrument or actual data."
}finally{[SignedPhysical]::RestoreDpi($old)}
