param([Parameter(Mandatory)][ValidateSet('dkds','dkts')][string]$Product,[Parameter(Mandatory)][ValidateSet('electron','tauri')][string]$Kind,[Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][string]$Out,[Parameter(Mandatory)][string]$ThemePlugin)
$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
$prefix=[IO.Path]::GetFullPath($env:RUNNER_TEMP)+[IO.Path]::DirectorySeparatorChar
$p=Get-Process -Id $OwnerPid
$ThemePlugin=[IO.Path]::GetFullPath($ThemePlugin)
if(!$ThemePlugin.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or (Get-Item -LiteralPath $ThemePlugin).Length -ne 86437 -or (Get-FileHash -LiteralPath $ThemePlugin -Algorithm SHA256).Hash.ToLowerInvariant() -cne '55f6a846a684aacaf84dd8ff21cb94514bfb10592fb029acad146095cb34a80d'){throw 'Exact reviewed diagnostic ZIP required in fresh hosted temp.'}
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
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int cap);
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
 public static IntPtr ConfirmChild(IntPtr root,uint pid){var h=GetForegroundWindow();return h!=root&&Owned(h,pid)&&Title(h)=="安装插件"&&(GetWindow(h,4)==root||GetAncestor(h,3)==root)?h:IntPtr.Zero;}
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent,IntPtr child);
 [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread,ref GUIINFO info);
 [DllImport("user32.dll",SetLastError=true)] static extern uint SendInput(uint count,INPUT[] inputs,int size);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr w,StringBuilder text,uint flags,uint timeout,out UIntPtr result);
 [StructLayout(LayoutKind.Sequential)] struct GUIINFO {public uint size,flags;public IntPtr active,focus,capture,menu,moveSize,caret;public RECT rect;}
 [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int x,y;public uint data,flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Explicit)] struct INPUTDATA {[FieldOffset(0)] public KEYBDINPUT key;[FieldOffset(0)] public MOUSEINPUT mouse;}
 [StructLayout(LayoutKind.Sequential)] struct INPUT {public uint type;public INPUTDATA data;}
 static string ClassOf(IntPtr h){var b=new StringBuilder(128);GetClassName(h,b,b.Capacity);return b.ToString();}
 static string Chain(IntPtr dialog,IntPtr h){var a=new List<string>();for(int i=0;i<12&&h!=IntPtr.Zero&&h!=dialog;i++,h=GetParent(h))a.Add(ClassOf(h));return String.Join("/",a);}
 static string ControlText(IntPtr h){var b=new StringBuilder(2048);UIntPtr n;Require(SendMessageTimeout(h,0x000D,(UIntPtr)(uint)b.Capacity,b,2,500,out n)!=IntPtr.Zero,"Exact native control text unavailable");return b.ToString();}
 static IntPtr DialogFocus(IntPtr dialog){uint actual;uint t=GetWindowThreadProcessId(dialog,out actual);var g=new GUIINFO();g.size=(uint)Marshal.SizeOf(typeof(GUIINFO));Require(t!=0&&GetGUIThreadInfo(t,ref g),"Native dialog focus unavailable");return g.focus;}
 static void ClickDialogChild(IntPtr app,uint pid,IntPtr dialog,IntPtr child){
  Require(FileDialog(app,pid)==dialog&&child!=IntPtr.Zero&&IsWindowVisible(child)&&IsWindowEnabled(child)&&GetAncestor(child,2)==dialog,"Exact visible owned file dialog child unavailable");RECT r;Require(GetWindowRect(child,out r)&&r.R>r.L&&r.B>r.T,"Exact control rectangle unavailable");int x=(r.L+r.R)/2,y=(r.T+r.B)/2;var hit=WindowFromPoint(new POINT{X=x,Y=y});Require(hit==child||IsChild(child,hit),"Exact control covered");Require(SetCursorPos(x,y)&&FileDialog(app,pid)==dialog,"Native file dialog focus changed");mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static string NativeFileSelect(IntPtr app,uint pid,IntPtr dialog,string value){
  Require(FileDialog(app,pid)==dialog&&!String.IsNullOrWhiteSpace(value)&&value.Length<1024,"Exact reviewed native file path required");
  var fields=new List<IntPtr>();var buttons=new List<IntPtr>();var shape=new List<string>();int count=0;
  EnumChildWindows(dialog,(h,_)=>{if(++count>250)return false;if(!IsWindowVisible(h)||!IsWindowEnabled(h)||GetAncestor(h,2)!=dialog)return true;string cls=ClassOf(h),chain=Chain(dialog,h);int id=GetDlgCtrlID(h);
   if(cls=="Edit"||cls=="Button")shape.Add(cls+":"+id+":"+chain);
   if(cls=="Edit"&&(id==1148||(id==1001&&chain.IndexOf("ComboBox",StringComparison.OrdinalIgnoreCase)>=0))&&chain.IndexOf("Search",StringComparison.OrdinalIgnoreCase)<0&&chain.IndexOf("Address",StringComparison.OrdinalIgnoreCase)<0&&chain.IndexOf("Breadcrumb",StringComparison.OrdinalIgnoreCase)<0)fields.Add(h);
   if(cls=="Button"&&id==1){string n=ControlText(h).Replace("&","");if(n=="Open"||n=="打开"||n=="打开(O)")buttons.Add(h);}
   return true;},IntPtr.Zero);
  Require(count<=250&&fields.Count==1&&buttons.Count==1,"Exact native filename/Open not unique: "+fields.Count+"/"+buttons.Count+" shape="+String.Join(";",shape));
  IntPtr field=fields[0];ClickDialogChild(app,pid,dialog,field);Thread.Sleep(180);Require(DialogFocus(dialog)==field,"Actual filename edit not focused");
  keybd_event(0x11,0,0,UIntPtr.Zero);keybd_event(0x41,0,0,UIntPtr.Zero);keybd_event(0x41,0,2,UIntPtr.Zero);keybd_event(0x11,0,2,UIntPtr.Zero);
  foreach(char unit in value){Require(FileDialog(app,pid)==dialog&&DialogFocus(dialog)==field,"Actual filename focus changed");var inputs=new INPUT[2];inputs[0].type=1;inputs[0].data.key.scan=unit;inputs[0].data.key.flags=4;inputs[1]=inputs[0];inputs[1].data.key.flags=6;Require(SendInput(2,inputs,Marshal.SizeOf(typeof(INPUT)))==2,"Exact Unicode input incomplete");}
  Thread.Sleep(180);Require(DialogFocus(dialog)==field&&ControlText(field)==value,"Exact actual filename text mismatch");
  string witness="filename id="+GetDlgCtrlID(field)+" chain="+Chain(dialog,field);ClickDialogChild(app,pid,dialog,buttons[0]);return witness;
 }
 public static IntPtr FileDialog(IntPtr root,uint pid){var h=GetForegroundWindow();uint hp,rp;var b=new StringBuilder(128);if(h==IntPtr.Zero||h==root||!IsWindowVisible(h)||GetWindowThreadProcessId(root,out rp)==0||rp!=pid||GetWindowThreadProcessId(h,out hp)==0||GetClassName(h,b,b.Capacity)<=0||b.ToString()!="#32770"||GetAncestor(h,2)!=h)return IntPtr.Zero;var owner=GetWindow(h,4);return (hp==pid&&(owner==root||owner==IntPtr.Zero)||owner==root)?h:IntPtr.Zero;}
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
 home=@('返回主图','返回主页','Return to home')
 interface=@('界面管理…','界面管理...','界面管理')
 settingClose=@('关闭','Close')
 scale125=@('125%')
 scale100=@('100%')
 theme=@('主题：DK Data Studio · 亮色','主题：DK Data Studio · 暗色','主题：Control Inspector · 控件诊断 · 亮色','主题：Control Inspector · 控件诊断 · 暗色')
 diagnosticLight=@('主题：Control Inspector · 控件诊断 · 亮色')
 diagnosticDark=@('主题：Control Inspector · 控件诊断 · 暗色')
 confirmInstall=@('安装插件')
 confirmNative=@('安装')
 cancel=@('取消')
 applyTheme=@('应用主题')
 activeTheme=@('当前主题')
 themeTest=@('主题测试','Theme Test')
 dark=@('深色','暗色','深色模式','暗色模式','Dark','Dark mode')
 light=@('浅色','亮色','浅色模式','亮色模式','Light','Light mode')
 flow=@('⁠ 测试流程 1','测试流程 1','测试流程1')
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
function Exact-RightClickFlow([IntPtr]$h,[int[]]$target,[string]$stage){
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
 Capture $h $stage $target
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
function Choose-ExactPluginFile([IntPtr]$h,[int[]]$target){
 Click-Label $h 'pluginInstall'
 $deadline=[DateTime]::UtcNow.AddSeconds(18);$dialog=[IntPtr]::Zero
 do{$dialog=[SignedPhysical]::FileDialog($h,$pidValue);if($dialog -ne [IntPtr]::Zero){break};Start-Sleep -Milliseconds 160}while([DateTime]::UtcNow -lt $deadline)
 if($dialog -eq [IntPtr]::Zero){throw 'Exact app-owned standard native file chooser not observed'}
 $edits=@();$buttons=@();$summary=@()
 $uiaDeadline=[DateTime]::UtcNow.AddSeconds(8)
 do{
  if([SignedPhysical]::FileDialog($h,$pidValue) -ne $dialog){throw 'Exact native file chooser foreground changed'}
  $base=[System.Windows.Automation.AutomationElement]::FromHandle($dialog)
  if(!$base -or $base.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Native file chooser accessibility root mismatch'}
  try{$all=$base.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)}catch{Write-Host 'Native chooser UIA provider unavailable; use exact Win32 control witness.';break}
  if($all.Count -gt 500){throw 'Unexpected native file chooser hierarchy'}
  $edits=@();$buttons=@();$summary=@()
  foreach($item in $all){
   try{$c=$item.Current;if($c.ControlType -eq [System.Windows.Automation.ControlType]::Edit -or $c.ControlType -eq [System.Windows.Automation.ControlType]::Button){$summary+= @("$($c.ControlType.ProgrammaticName):$($c.AutomationId):$($c.Name):off=$($c.IsOffscreen)")};if($c.IsOffscreen -or !$c.IsEnabled){continue};if($c.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and ($c.AutomationId -eq '1148' -or $c.Name -in @('File name:','File name','文件名:','文件名：','文件名'))){$edits+= $item};if($c.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $c.Name -in @('Open','打开','打开(O)')){$buttons+= $item}}catch [System.Windows.Automation.ElementNotAvailableException]{}
  }
  if($edits.Count -eq 1 -and $buttons.Count -eq 1){break}
  Start-Sleep -Milliseconds 400
 }while([DateTime]::UtcNow -lt $uiaDeadline)
 if($edits.Count -eq 1 -and $buttons.Count -eq 1){
  $value=$null;$invoke=$null
  if(!$edits[0].TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly -or !$buttons[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){throw 'Exact file chooser UIA actions unavailable'}
  if([SignedPhysical]::FileDialog($h,$pidValue) -ne $dialog){throw 'File chooser foreground changed'}
  $value.SetValue($ThemePlugin)
  if($value.Current.Value -cne $ThemePlugin -or [SignedPhysical]::FileDialog($h,$pidValue) -ne $dialog){throw 'Exact selected diagnostic path or owner changed'}
  Write-Host "PASS actual native file chooser selected reviewed 86437-byte diagnostic ZIP via UIA, title=$([SignedPhysical]::Title($dialog))"
  $invoke.Invoke()
 }else{
  Write-Host ('Actual native file chooser UIA limited; diagnostic bounded shape: '+(@($summary|Select-Object -First 24)-join ';'))
  $witness=[SignedPhysical]::NativeFileSelect($h,$pidValue,$dialog,$ThemePlugin)
  Write-Host "PASS actual native file chooser selected reviewed diagnostic ZIP by exact owned Win32 filename edit, $witness"
 }
 $deadline=[DateTime]::UtcNow.AddSeconds(25)
 do{
  $confirmation=if($Kind -eq 'tauri'){[SignedPhysical]::ConfirmChild($h,$pidValue)}elseif([SignedPhysical]::Foreground() -eq $h){$h}else{[IntPtr]::Zero}
  if($confirmation -ne [IntPtr]::Zero){
   $rows=Read-Items $confirmation
   $id=@($rows|Where-Object {$_.name -ceq 'com.dkds.theme.control-inspector'})
   $version=@($rows|Where-Object {$_.name -ceq 'Control Inspector · 控件诊断 v1.0.0'})
   $api=@($rows|Where-Object {$_.name -ceq '1.19.0'})
   # Tauri's separate host-owned confirmation presents name/version, ID and API; Electron dialog also presents type.
   $type=@($rows|Where-Object {$_.name -ceq 'theme'})
   if($id.Count -and $version.Count -and $api.Count -and ($Kind -eq 'tauri' -or $type.Count)){return $confirmation}
  }
  Start-Sleep -Milliseconds 180
 }while([DateTime]::UtcNow -lt $deadline)
 if([SignedPhysical]::Foreground() -eq $h){Capture $h 'diagnostic-confirm-unverified' $target}
 elseif($Kind -eq 'tauri' -and [SignedPhysical]::ConfirmChild($h,$pidValue) -ne [IntPtr]::Zero){$child=[SignedPhysical]::ConfirmChild($h,$pidValue);$g=[SignedPhysical]::Geometry($child,$pidValue);Capture $child 'diagnostic-confirm-unverified' @([int]$g[2],[int]$g[3])}
 throw 'Exact diagnostic install confirmation identity/version/API not observed'
}
function Confirm-ExactElectronInstall([IntPtr]$h){
 $rows=Read-Items $h
 $id=@($rows|Where-Object {$_.name -ceq 'com.dkds.theme.control-inspector' -and $_.type -eq 'ControlType.Text'})
 $version=@($rows|Where-Object {$_.name -ceq 'Control Inspector · 控件诊断 v1.0.0' -and $_.type -eq 'ControlType.Text'})
 $cancel=@((Label-Rows $rows 'cancel')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button'})
 if($id.Count -ne 1 -or $version.Count -ne 1 -or $cancel.Count -ne 1){throw 'Exact Electron confirmation meta/CANCEL not unique'}
 $c=$cancel[0].rect
 $match=@((Label-Rows $rows 'confirmInstall')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button' -and [Math]::Abs($_.rect.Y-$c.Y) -le 2 -and [Math]::Abs($_.rect.Height-$c.Height) -le 2 -and $_.rect.X -ge ($c.X+$c.Width) -and $_.rect.X-($c.X+$c.Width) -le 30 -and $_.rect.Y -gt ($id[0].rect.Y+$id[0].rect.Height)})
 if($match.Count -ne 1){throw 'No exact Install peer beside the modal Cancel below plugin meta'}
 $r=$match[0].rect
 $fresh=Read-Items $h
 if(!@($fresh|Where-Object {$_.name -ceq 'com.dkds.theme.control-inspector'}).Count -or !@($fresh|Where-Object {$_.name -ceq 'Control Inspector · 控件诊断 v1.0.0'}).Count -or !@((Label-Rows $fresh 'cancel')|Where-Object {$_.enabled -and $_.rect.X -eq $c.X -and $_.rect.Y -eq $c.Y}).Count -or !@((Label-Rows $fresh 'confirmInstall')|Where-Object {$_.enabled -and $_.rect.X -eq $r.X -and $_.rect.Y -eq $r.Y -and $_.rect.Width -eq $r.Width -and $_.rect.Height -eq $r.Height}).Count){throw 'Exact modal Install and reviewed meta changed'}
 [SignedPhysical]::Click($h,$pidValue,[int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2));Start-Sleep -Milliseconds 300
}
function Apply-ExactDiagnostic([IntPtr]$h,[int[]]$target){
 Click-Label $h 'manage';$null=Wait-Label $h 'pluginManager' -Action
 Click-Label $h 'pluginManager';$null=Wait-Label $h 'pluginInstall' -Action
 $confirmation=Choose-ExactPluginFile $h $target
 if($Kind -eq 'tauri'){
  $g=[SignedPhysical]::Geometry($confirmation,$pidValue);Capture $confirmation 'diagnostic-confirm' @([int]$g[2],[int]$g[3])
  if([SignedPhysical]::ConfirmChild($h,$pidValue) -ne $confirmation){throw 'Exact Tauri host-owned installation confirmation changed'}
  Click-Label $confirmation 'confirmNative'
 }else{
  if($confirmation -ne $h){throw 'Unexpected Electron confirmation host'}
  Capture $h 'diagnostic-confirm' $target
  Confirm-ExactElectronInstall $h
 }
 $deadline=[DateTime]::UtcNow.AddSeconds(20)
 do{if([SignedPhysical]::Foreground() -eq $h){break};Start-Sleep -Milliseconds 180}while([DateTime]::UtcNow -lt $deadline)
 if([SignedPhysical]::Foreground() -ne $h){throw 'Main owner did not resume after reviewed diagnostic installation'}
 $null=Wait-Label $h 'pluginSearch'
 Set-PluginSearch $h 'Control Inspector'
 $deadline=[DateTime]::UtcNow.AddSeconds(25)
 do{
  $rows=Read-Items $h
  $id=@($rows|Where-Object {$_.name -ceq 'com.dkds.theme.control-inspector · v1.0.0'})
  $apply=@((Label-Rows $rows 'applyTheme')|Where-Object {$_.enabled -and $_.type -eq 'ControlType.Button'})
  if($id.Count -and $apply.Count -eq 1){break};Start-Sleep -Milliseconds 250
 }while([DateTime]::UtcNow -lt $deadline)
 if(!$id.Count -or $apply.Count -ne 1){throw 'Exact installed diagnostic card/version and unique apply action not visible'}
 Capture $h 'diagnostic-card-before' $target
 Click-Label $h 'applyTheme'
 $null=Wait-Label $h 'diagnosticLight'
 $null=Wait-Label $h 'activeTheme'
 Capture $h 'diagnostic-plugins' $target
 Write-Host 'PASS actual installed Control Inspector 1.0.0 and active diagnostic light profile via normal plugin manager'
 Set-PluginSearch $h ''
 Capture $h 'diagnostic-plugins-all' $target
 Click-Label $h 'home'
}
try{
 $end=[DateTime]::UtcNow.AddSeconds(45)
 do{$root=[SignedPhysical]::Main($pidValue);if($root -ne [IntPtr]::Zero){break};Start-Sleep -Milliseconds 250}while([DateTime]::UtcNow -lt $end)
 if($root -eq [IntPtr]::Zero){throw 'Exact visible installed owner main window unavailable'}
 $requested=[SignedPhysical]::Target($root,$pidValue)
 $observed=[SignedPhysical]::Fit($root,$pidValue,$requested[0],$requested[1],$true)
 $target=@([int]$observed[2],[int]$observed[3])
 $null=Wait-Label $root 'manage' -Action
 Capture $root 'default-light' $target
 if($Product -eq 'dkts'){Attempt 'default-flow-context' {Exact-RightClickFlow $root $target 'default-flow-context'}}
 Attempt 'default-dark' {
  Click-Label $root 'theme';Capture $root 'default-theme-menu' $target;Click-Label $root 'dark';Capture $root 'default-dark' $target
  Click-Label $root 'light';Click-Label $root 'theme';Capture $root 'default-restored-light' $target
 }
 Apply-ExactDiagnostic $root $target
 Capture $root 'diagnostic-light-shell' $target
 if($Product -eq 'dkts'){
  Attempt 'diagnostic-flow-context' {Exact-RightClickFlow $root $target 'diagnostic-flow-context'}
  Attempt 'diagnostic-dc-settings' {Toggle-ExactPage $root '设置 · DC 测试' '数据图 · DC 测试' 'diagnostic-dc-settings' $target}
  Attempt 'diagnostic-dc-plots' {Toggle-ExactPage $root '数据图 · DC 测试' '设置 · DC 测试' 'diagnostic-dc-plots' $target}
  Attempt 'diagnostic-time-settings' {Toggle-ExactPage $root '设置 · 时间扫描' '数据图 · 时间扫描' 'diagnostic-time-settings' $target}
  Attempt 'diagnostic-time-plots' {Toggle-ExactPage $root '数据图 · 时间扫描' '设置 · 时间扫描' 'diagnostic-time-plots' $target}
 }
 Attempt 'diagnostic-settings' {Click-Label $root 'manage';Capture $root 'diagnostic-manage' $target;Click-Label $root 'interface';Capture $root 'diagnostic-interface' $target;Click-Label $root 'settingClose'}
 Attempt 'diagnostic-dark' {
  Click-Label $root 'theme';Capture $root 'diagnostic-theme-menu' $target;Click-Label $root 'dark';$null=Wait-Label $root 'diagnosticDark';Click-Label $root 'theme'
  Capture $root 'diagnostic-dark-shell' $target
  if($Product -eq 'dkts'){Attempt 'diagnostic-dark-dc-settings' {Toggle-ExactPage $root '设置 · DC 测试' '数据图 · DC 测试' 'diagnostic-dark-dc-settings' $target}}
  Click-Label $root 'manage';Click-Label $root 'pluginManager';$null=Wait-Label $root 'pluginSearch';Capture $root 'diagnostic-dark-plugins' $target;Click-Label $root 'home'
 }
 Attempt 'diagnostic-theme-test' {
  Click-Label $root 'manage'
  $rows=Read-Items $root
  if(!@((Label-Rows $rows 'themeTest')|Where-Object {$_.enabled -and $_.type -in @('ControlType.Button','ControlType.MenuItem')}).Count){Safe-Escape $root;throw 'No exact Theme Test menu in this official app profile'}
  Click-Label $root 'themeTest';Capture $root 'diagnostic-theme-test' $target
 }
 Attempt 'diagnostic-data-center' {
  Click-Label $root 'dataCenter'
  $deadline=[DateTime]::UtcNow.AddSeconds(20);$child=[IntPtr]::Zero
  do{$front=[SignedPhysical]::Foreground();if($front -ne $root -and [SignedPhysical]::Owned($front,$pidValue) -and [SignedPhysical]::Title($front).Contains('数据中心')){$child=$front;break};if($front -eq $root){$rows=Read-Items $root;if((Label-Rows $rows 'dataCenterTitle').Count -gt 0){$child=$root;break}};Start-Sleep -Milliseconds 160}while([DateTime]::UtcNow -lt $deadline)
  if($child -eq [IntPtr]::Zero){throw 'Data Center actual opened view unavailable'}
  $g=[SignedPhysical]::Fit($child,$pidValue,$target[0],$target[1],$true);$ct=@([int]$g[2],[int]$g[3]);Capture $child 'diagnostic-data-center' $ct
 }
 Save-Audit
 Write-Host "PASS actual signed $variant installed exact diagnostic theme control audit; optional steps recorded."
}finally{[SignedPhysical]::RestoreDpi($old)}
