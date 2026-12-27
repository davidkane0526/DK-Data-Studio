$ErrorActionPreference='Stop'
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
Remove-Item Env:ELECTRON_OVERRIDE_DIST_PATH -ErrorAction SilentlyContinue
$expected=(& node -p "require('electron/package.json').version").Trim()
$version=@(& .\node_modules\.bin\electron.cmd --version)
if($LASTEXITCODE -ne 0 -or -not ($version -contains "v$expected")){throw 'Exact installed Electron runtime unavailable'}
$exe=[IO.Path]::GetFullPath((& node -p "require('electron')").Trim())
if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Resolved exact Electron dependency absent'}
$base=Join-Path $env:RUNNER_TEMP ('dkds-js-proof-'+[Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($base)|Out-Null
$env:DKDS_JS_FIXTURE_DIR=$base
node -e "const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),bytes=Buffer.from(fs.readFileSync('tests/fixtures/js-draft-format2.b64','utf8'),'base64');if(bytes.length!==1180||crypto.createHash('sha256').update(bytes).digest('hex')!=='b33e85452714bdcdc110f7595a5950111273d2ced908341a1e4b767867715891')throw Error('Fixture changed');const m=require('./desktop/plugin-package-reader').readPluginPackageBytes(bytes),d=process.env.DKDS_JS_FIXTURE_DIR;fs.writeFileSync(path.join(d,'plugin.json'),JSON.stringify(m.manifest),{flag:'wx'});fs.writeFileSync(path.join(d,'plugin.js'),m.files['plugin.js'],{flag:'wx'});"
if($LASTEXITCODE -ne 0){throw 'Fixture generation failed'}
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
 public static string NativeFileSelect(IntPtr app,uint pid,IntPtr dialog,string value,bool saving){
  Require(FileDialog(app,pid)==dialog&&!String.IsNullOrWhiteSpace(value)&&value.Length<1024,"Exact reviewed native file path required");
  var fields=new List<IntPtr>();var buttons=new List<IntPtr>();var shape=new List<string>();int count=0;
  EnumChildWindows(dialog,(h,_)=>{if(++count>250)return false;if(!IsWindowVisible(h)||!IsWindowEnabled(h)||GetAncestor(h,2)!=dialog)return true;string cls=ClassOf(h),chain=Chain(dialog,h);int id=GetDlgCtrlID(h);
   if(cls=="Edit"||cls=="Button")shape.Add(cls+":"+id+":"+chain);
   if(cls=="Edit"&&(id==1148||(id==1001&&chain.IndexOf("ComboBox",StringComparison.OrdinalIgnoreCase)>=0))&&chain.IndexOf("Search",StringComparison.OrdinalIgnoreCase)<0&&chain.IndexOf("Address",StringComparison.OrdinalIgnoreCase)<0&&chain.IndexOf("Breadcrumb",StringComparison.OrdinalIgnoreCase)<0)fields.Add(h);
   if(cls=="Button"&&id==1){string n=ControlText(h).Replace("&","");if(saving?(n=="Save"||n=="保存"||n=="保存(S)"):(n=="Open"||n=="打开"||n=="打开(O)"))buttons.Add(h);}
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
$proc=$null
function Await-Main {
 $end=[DateTime]::UtcNow.AddSeconds(60)
 do {$h=[SignedPhysical]::Main($pidValue);if($h -ne [IntPtr]::Zero){return $h};Start-Sleep -Milliseconds 250} while([DateTime]::UtcNow -lt $end)
 throw 'Normal Electron main window unavailable'
}
function Find-Button([IntPtr]$h,[string[]]$labels){
 $end=[DateTime]::UtcNow.AddSeconds(30)
 do{
  if(![SignedPhysical]::Owned($h,$pidValue) -or [SignedPhysical]::Foreground() -ne $h){Start-Sleep -Milliseconds 250;continue}
  $root=[System.Windows.Automation.AutomationElement]::FromHandle($h)
  $rows=@();$items=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  if($items.Count -gt 5000){throw 'Unbounded UIA tree'}
  foreach($item in $items){try{$c=$item.Current;$r=$c.BoundingRectangle;if(!$c.IsOffscreen -and $c.IsEnabled -and $c.Name.Trim() -cin $labels -and $c.ControlType.ProgrammaticName -in @('ControlType.Button','ControlType.MenuItem','ControlType.Hyperlink') -and $r.Width -gt 2 -and $r.Height -gt 2){$rows+=$r}}catch [System.Windows.Automation.ElementNotAvailableException]{}}
  if($rows.Count -eq 1){return $rows[0]}
  Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 throw "Exact action unavailable: $($labels -join '|')"
}
function Click([IntPtr]$h,[string[]]$labels){
 $r=Find-Button $h $labels
 [SignedPhysical]::Click($h,$pidValue,[int]($r.X+$r.Width/2),[int]($r.Y+$r.Height/2))
 Start-Sleep -Milliseconds 250
}
function Choose([IntPtr]$h,[string]$title,[string]$value,[bool]$saving){
 $end=[DateTime]::UtcNow.AddSeconds(20)
 do{$d=[SignedPhysical]::FileDialog($h,$pidValue);if($d -ne [IntPtr]::Zero){break};Start-Sleep -Milliseconds 150}while([DateTime]::UtcNow -lt $end)
 if($d -eq [IntPtr]::Zero -or [SignedPhysical]::Title($d) -cne $title){throw 'Exact owned chooser title unavailable'}
 $witness=[SignedPhysical]::NativeFileSelect($h,$pidValue,$d,$value,$saving)
 Write-Host "ACTUAL owned chooser $title $witness"
}
try{
 $profile=Join-Path $base 'profile'
 $proc=Start-Process -FilePath $exe -WorkingDirectory $PWD -ArgumentList @('--force-renderer-accessibility',("--user-data-dir="+$profile),'.') -PassThru
 $pidValue=[uint32]$proc.Id
 if([IO.Path]::GetFullPath((Get-Process -Id $proc.Id).Path) -ine $exe){throw 'Unexpected owner executable'}
 $h=Await-Main
 $target=[SignedPhysical]::Target($h,$pidValue)
 $null=[SignedPhysical]::Fit($h,$pidValue,$target[0],$target[1],$true)
 Click $h @('软件管理 ▾','软件管理')
 Click $h @('插件管理')
 Click $h @('从 JavaScript 创建')
 $m=Join-Path $base 'plugin.json';$j=Join-Path $base 'plugin.js'
 Choose $h '选择 plugin.json 和 JavaScript 入口' ('"'+$m+'" "'+$j+'"') $false
 $r=Find-Button $h @('导出 JS 插件')
 $g=[SignedPhysical]::Geometry($h,$pidValue)
 if(![SignedPhysical]::ClearClient($h,$pidValue,$g)){throw 'App obscured before export'}
 $bmp=[System.Drawing.Bitmap]::new($g[2],$g[3]);try{$graphics=[System.Drawing.Graphics]::FromImage($bmp);try{$graphics.CopyFromScreen($g[0],$g[1],0,0,$bmp.Size)}finally{$graphics.Dispose()};$bmp.Save((Join-Path $base 'js-draft-ready.png'),[System.Drawing.Imaging.ImageFormat]::Png)}finally{$bmp.Dispose()}
 Click $h @('导出 JS 插件')
 $output=Join-Path $base 'generated.js.fixture.dkplugin'
 Choose $h '导出 JS 插件草稿' $output $true
 $limit=[DateTime]::UtcNow.AddSeconds(20)
 do{if(Test-Path -LiteralPath $output -PathType Leaf){break};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $limit)
 if(!(Test-Path -LiteralPath $output -PathType Leaf) -or (Get-Item -LiteralPath $output).Length -ne 1180 -or (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'b33e85452714bdcdc110f7595a5950111273d2ced908341a1e4b767867715891'){throw 'Actual export does not match exact SDK fixture'}
 if(Get-ChildItem -LiteralPath $base -Directory -Filter '.dkds-js-draft-*'){throw 'Unexpected staging left'}
 Write-Host 'PASS normal Electron native two-file selection, exact trusted export, byte-identical SDK/Tauri ZIP; no install or execution.'
 Copy-Item -LiteralPath (Join-Path $base 'js-draft-ready.png') -Destination (Join-Path $env:RUNNER_TEMP 'js-draft-ready.png')
}finally{
 if($proc -and !$proc.HasExited){$null=$proc.CloseMainWindow();if(!$proc.WaitForExit(10000)){Stop-Process -Id $proc.Id -Force}}
 [SignedPhysical]::RestoreDpi($old)
}
