$ErrorActionPreference='Stop';trap {Write-Host ('STUDY ERROR: '+$_.Exception.Message);Write-Host $_.ScriptStackTrace;throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/tauri-first-install-stages-68' -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Disposable hosted interactive fixture only'}
$p=(Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'pins.json')|ConvertFrom-Json).tauri
if($p.version -cne '0.1.68' -or $p.commit -cne '2d5e2dff7afcf7eb2297b14265c7061dba9baf54'){throw 'Only exact public .68'}
$repo='davidkane0526/DK-Data-Studio';$root=Join-Path $env:RUNNER_TEMP ('dkds-firstshow-'+[guid]::NewGuid().ToString('N'))
if($root -match '\s'){throw 'NSIS /D fixture directory may not contain spaces'}
New-Item -ItemType Directory -Path $root|Out-Null
$possible=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object {Join-Path $_ 'com.dk.datastudio.tauripreview'}|Select-Object -Unique
foreach($path in $possible){if(Test-Path -LiteralPath $path){throw 'Existing non-study app profile; refusing to move it'}}
if(@(Get-Process -Name 'dkds-tauri-desktop' -ErrorAction SilentlyContinue).Count){throw 'DKDS already running'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BenchmarkWindow {
 [StructLayout(LayoutKind.Sequential)]public struct Point{public int X,Y;public Point(int x,int y){X=x;Y=y;}}
 [StructLayout(LayoutKind.Sequential)]struct R{public int L,T,Rt,B;public int Width{get{return Rt-L;}}public int Height{get{return B-T;}}}
 [StructLayout(LayoutKind.Sequential)]struct P{public int x,y;}
 [StructLayout(LayoutKind.Sequential)]struct MinMax {public P reserved,maxSize,maxPos,minTrack,maxTrack;}
 [StructLayout(LayoutKind.Sequential)]struct Monitor {public uint cbSize;public R monitor,work;public uint flags;}
 [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr h,out R r);
 [DllImport("user32.dll")]static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")]static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")]static extern IntPtr MonitorFromWindow(IntPtr h,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern bool GetMonitorInfo(IntPtr m,ref Monitor info);
 [DllImport("user32.dll",SetLastError=true)]static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr w,ref MinMax mm,uint flags,uint timeout,out UIntPtr result);
 [DllImport("shell32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr CommandLineToArgvW(string command,out int count);
 [DllImport("kernel32.dll")]static extern IntPtr LocalFree(IntPtr p);
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]struct WinTrustFile{public uint size;[MarshalAs(UnmanagedType.LPWStr)]public string path;public IntPtr file,subject;}
 [StructLayout(LayoutKind.Sequential)]struct WinTrustData{public uint size;public IntPtr policy,client;public uint ui,revocation,choice;public IntPtr file;public uint action;public IntPtr state,url;public uint flags,context;public IntPtr signature;}
 [DllImport("wintrust.dll",ExactSpelling=true,PreserveSig=true)]static extern int WinVerifyTrust(IntPtr hwnd,ref Guid policy,ref WinTrustData data);
 public static bool OnlyUntrustedRoot(string path){var wf=new WinTrustFile{size=(uint)Marshal.SizeOf(typeof(WinTrustFile)),path=path};var ptr=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(WinTrustFile)));bool ok=false;
   try{Marshal.StructureToPtr(wf,ptr,false);ok=true;var policy=new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");var data=new WinTrustData{size=(uint)Marshal.SizeOf(typeof(WinTrustData)),ui=2,choice=1,file=ptr,flags=0x1000};return unchecked((uint)WinVerifyTrust(new IntPtr(-1),ref policy,ref data))==0x800B0109;}
   finally{if(ok)Marshal.DestroyStructure(ptr,typeof(WinTrustFile));Marshal.FreeHGlobal(ptr);}}
 public static bool ExactProfile(string command,string expected){return MatchProfile(command,expected,false);}
 public static bool ExactWebViewProfile(string command,string expected){return MatchProfile(command,expected,true);}
 static bool MatchProfile(string command,string expected,bool webView){if(String.IsNullOrEmpty(command)||String.IsNullOrEmpty(expected))return false;int count;IntPtr argv=CommandLineToArgvW(command,out count);if(argv==IntPtr.Zero)return false;
   try{int seen=0;bool after=false;for(int i=1;i<count;i++){string arg=Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv,i*IntPtr.Size));if(arg==null)continue;if(arg=="--"){after=true;continue;}if(arg.Equals("--user-data-dir",StringComparison.OrdinalIgnoreCase))return false;if(!arg.StartsWith("--user-data-dir=",StringComparison.OrdinalIgnoreCase))continue;if(after||++seen!=1)return false;string actual=arg.Substring("--user-data-dir=".Length);bool exact=webView?(actual.Equals(expected,StringComparison.OrdinalIgnoreCase)||actual.Equals(System.IO.Path.Combine(expected,"EBWebView"),StringComparison.OrdinalIgnoreCase)):actual.Equals(expected,StringComparison.Ordinal);if(!exact)return false;}return seen==1;}finally{LocalFree(argv);}}
 public sealed class Track {public int dpi{get;set;}public int outerWidth{get;set;}public int outerHeight{get;set;}public int clientWidth{get;set;}public int clientHeight{get;set;}public int workWidth{get;set;}public int workHeight{get;set;}public int expectedWidth{get;set;}public int expectedHeight{get;set;}public int actualWidth{get;set;}public int actualHeight{get;set;}public int tolerance{get;set;}public bool passed{get;set;}public string basis{get;set;}}
 static int Scale(int dip,uint dpi){return (int)(((long)dip*dpi+48)/96);}
 static int Floor(int area,int frame,int current,int desired,uint dpi){int d=Scale(desired,dpi);int usable=d+frame<=area?d:Math.Max(1,area-frame-Scale(16,dpi));return Math.Min(usable,current);}
 public static Track CompactTrack(IntPtr h,uint owner,bool tauri){
   if(!IsMain(h,owner)||IsZoomed(h)||GetAncestor(h,2)!=h)throw new InvalidOperationException("Exact ordinary main HWND missing at compact check");
   R outer,client;uint dpi=GetDpiForWindow(h);var info=new Monitor();info.cbSize=(uint)Marshal.SizeOf(typeof(Monitor));
   if(dpi==0||dpi>960||!GetWindowRect(h,out outer)||!GetClientRect(h,out client)||!GetMonitorInfo(MonitorFromWindow(h,2),ref info)||outer.Width<=0||outer.Height<=0||client.Width<=0||client.Height<=0||info.work.Width<=0||info.work.Height<=0)throw new InvalidOperationException("Compact physical geometry unavailable");
   int frameW=tauri?Math.Max(0,outer.Width-client.Width):0,frameH=tauri?Math.Max(0,outer.Height-client.Height):0;
   int width=Floor(info.work.Width,frameW,tauri?client.Width:outer.Width,860,dpi)+frameW,height=Floor(info.work.Height,frameH,tauri?client.Height:outer.Height,640,dpi)+frameH;
   MinMax mm=new MinMax();UIntPtr result;if(SendMessageTimeout(h,0x0024,UIntPtr.Zero,ref mm,3,1000,out result)==IntPtr.Zero||mm.minTrack.x<=0||mm.minTrack.y<=0)throw new InvalidOperationException("No actual OS min-track result");
   System.Threading.Thread.Sleep(100);MinMax again=new MinMax();if(!IsMain(h,owner)||SendMessageTimeout(h,0x0024,UIntPtr.Zero,ref again,3,1000,out result)==IntPtr.Zero||again.minTrack.x!=mm.minTrack.x||again.minTrack.y!=mm.minTrack.y)throw new InvalidOperationException("Actual OS min-track was not stable");
   int tolerance=Math.Max(8,Scale(16,dpi));return new Track{dpi=(int)dpi,outerWidth=outer.Width,outerHeight=outer.Height,clientWidth=client.Width,clientHeight=client.Height,workWidth=info.work.Width,workHeight=info.work.Height,expectedWidth=width,expectedHeight=height,actualWidth=mm.minTrack.x,actualHeight=mm.minTrack.y,tolerance=tolerance,passed=Math.Abs(mm.minTrack.x-width)<=tolerance&&Math.Abs(mm.minTrack.y-height)<=tolerance,basis=tauri?"client DIPs plus actual native frame":"Electron outer BrowserWindow DIPs"};
 }
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")]static extern bool GetClientRect(IntPtr h,out R r);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")]static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("dwmapi.dll")]static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int value,int count);
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
 [DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint flag);
 [DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]public static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 public static bool IsMain(IntPtr h,uint owner) {uint pid;int cloaked;R r;
   return h!=IntPtr.Zero&&GetWindowThreadProcessId(h,out pid)!=0&&pid==owner&&GetWindow(h,4)==IntPtr.Zero&&IsWindowVisible(h)&&!IsIconic(h)&&DwmGetWindowAttribute(h,14,out cloaked,4)==0&&cloaked==0&&GetClientRect(h,out r)&&r.Rt-r.L>=650&&r.B-r.T>=450;
 }
}
'@
if([BenchmarkWindow]::SetThreadDpiAwarenessContext([IntPtr](-4)) -eq [IntPtr]::Zero){throw 'Cannot attest hosted DPI coordinates'}
Add-Type -Path (Join-Path $PSScriptRoot 'TauriFirstShowObserver.cs')
function Find-Button([IntPtr]$hwnd,[string]$name){
    $search=[Diagnostics.Stopwatch]::StartNew()
    $script:queryCount++
    try{
        $ui=[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
        $cond=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$name)
        $rows=$ui.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)
        $valid=@($rows|Where-Object {$_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen -and !$_.Current.BoundingRectangle.IsEmpty})
        if($valid.Count -gt 1){throw "Ambiguous control: $name"}
        if($valid.Count -eq 1){return $valid[0]}
    }catch [System.Windows.Automation.ElementNotAvailableException]{}finally{
        $search.Stop()
        $script:queryMs+=$search.Elapsed.TotalMilliseconds
        $script:maxQueryMs=[Math]::Max($script:maxQueryMs,$search.Elapsed.TotalMilliseconds)
    }
    return $null
}
function Click-Tool([IntPtr]$hwnd,$node){
    if([BenchmarkWindow]::GetForegroundWindow() -ne $hwnd){$null=[BenchmarkWindow]::SetForegroundWindow($hwnd);Start-Sleep -Milliseconds 50}
    if([BenchmarkWindow]::GetForegroundWindow() -ne $hwnd){return $false}
    $point=[System.Windows.Point]::new(0.0,0.0)
    if(!$node.TryGetClickablePoint([ref]$point) -or [double]::IsNaN($point.X) -or [double]::IsNaN($point.Y) -or [double]::IsInfinity($point.X) -or [double]::IsInfinity($point.Y)){return $false}
    $x=[int][Math]::Round($point.X);$y=[int][Math]::Round($point.Y)
    $hit=[BenchmarkWindow]::WindowFromPoint([BenchmarkWindow+Point]::new($x,$y))
    if($hit -eq [IntPtr]::Zero -or [BenchmarkWindow]::GetAncestor($hit,2) -ne $hwnd){return $false}
    if(![BenchmarkWindow]::SetCursorPos($x,$y)){return $false}
    [BenchmarkWindow]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[BenchmarkWindow]::mouse_event(4,0,0,0,[UIntPtr]::Zero);return $true
}
# Run only after the independent observer saw a visible window AND the
# native trace published workspace-ready; our UIA queries cannot delay those marks.
function Measure-ReadyTools($child,$observer,$readyObserved){
    $clock=[Diagnostics.Stopwatch]::StartNew();$startAfterReady=$observer.AtMs-$readyObserved
    $script:queryCount=0;$script:queryMs=0.0;$script:maxQueryMs=0.0
    $firstOpener=$null;$firstClick=$null;$leafReady=$null;$clicked=$null;$attempts=0;$mouseMs=0.0
    while($clock.Elapsed.TotalSeconds -lt 20){
        $child.Refresh();if($child.HasExited){throw 'App exited after native ready'}
        $h=$child.MainWindowHandle
        if([BenchmarkWindow]::IsMain($h,[uint32]$child.Id)){
            if($null -ne $clicked -and (Find-Button $h '截屏和录屏')){$leafReady=$clock.ElapsedMilliseconds;break}
            if($null -eq $clicked -or $clock.ElapsedMilliseconds-$clicked -gt 1200){
                $control=Find-Button $h '工具';if(!$control){$control=Find-Button $h '工具 ▾'}
                if($control){
                    if($null -eq $firstOpener){$firstOpener=$clock.ElapsedMilliseconds;if(Find-Button $h '截屏和录屏'){throw 'Tools leaf already visible without a physical click'}}
                    $ct=[Diagnostics.Stopwatch]::StartNew();$ok=Click-Tool $h $control;$ct.Stop();$mouseMs+=$ct.Elapsed.TotalMilliseconds
                    if($ok){$clicked=$clock.ElapsedMilliseconds;$attempts++;if($null -eq $firstClick){$firstClick=$clicked}}
                }
            }
        }
        Start-Sleep -Milliseconds 50
    }
    if($null -eq $leafReady -or $attempts -lt 1){throw 'No actual post-ready Tools interaction'}
    return [pscustomobject]@{startAfterNativeReadyObservationMs=$startAfterReady;openerMs=$firstOpener;firstClickMs=$firstClick;leafReadyMs=$leafReady;nativeClicks=$attempts;uiaQueries=$script:queryCount;uiaTotalMs=[math]::Round($script:queryMs,1);uiaMaxMs=[math]::Round($script:maxQueryMs,1);mouseDispatchMs=[math]::Round($mouseMs,1)}
}

$release=Invoke-RestMethod "https://api.github.com/repos/$repo/releases/$($p.release)" -TimeoutSec 45
if($release.draft -or !$release.prerelease -or $release.id -ne $p.release -or $release.tag_name -cne $p.tag -or $release.target_commitish -cne $p.commit){throw 'Official release mismatch'}
function Asset([long]$id,[string]$name,[long]$size,[string]$sha){
    $a=@($release.assets|Where-Object {$_.id -eq $id -and $_.name -ceq $name});$url="https://github.com/$repo/releases/download/$($p.tag)/$name"
    if($a.Count -ne 1 -or $a[0].browser_download_url -cne $url -or $a[0].digest -cne "sha256:$sha" -or $a[0].size -ne $size){throw 'Missing exact released asset'}
    $f=Join-Path $root $name;Invoke-WebRequest $url -OutFile $f -MaximumRedirection 4 -TimeoutSec 180
    if((Get-Item -LiteralPath $f).Length -ne $size -or (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){throw 'Wrong bytes'}
    return $f
}
$installer=Asset $p.asset $p.name $p.size $p.sha
$sig=Asset $p.sigAsset ($p.name+'.sig') $p.sigSize $p.sigSha
$key=(Get-Content -Raw -LiteralPath updates/tauri-preview/signing-public-key.pub).Trim()
if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($key))).ToLowerInvariant() -cne $p.keySha){throw 'Fixed updater public key differs'}
& cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- updates/tauri-preview/signing-public-key.pub $sig $installer $p.version
if($LASTEXITCODE -ne 0){throw 'Wrong app update signature/version'}
$sys=Get-CimInstance Win32_ComputerSystem;$cpu=Get-CimInstance -ClassName Win32_Processor|Select-Object -First 1
Write-Host ("FIRST SHOW MACHINE: "+([pscustomobject]@{image="$env:ImageOS/$env:ImageVersion";os=[Environment]::OSVersion.Version.ToString();cpu=$cpu.Name;cores=[Environment]::ProcessorCount;ramGiB=[math]::Round($sys.TotalPhysicalMemory/1GB,1);diagnostics=$true;pageCacheFlushed=$false;uiProbeStartsAfterNativeReady=$true;appVersion=$p.version;installerSha=$p.sha}|ConvertTo-Json -Compress))
function Install-Exact([string]$label){
    $dest=Join-Path $root ('install-'+$label);$watch=[Diagnostics.Stopwatch]::StartNew()
    $proc=Start-Process -FilePath $installer -ArgumentList @('/S',"/D=$dest") -PassThru
    try{if(!$proc.WaitForExit(120000) -or $proc.ExitCode -ne 0){throw 'Silence installation failed'}}
    finally{if(!$proc.HasExited){$proc.Kill($true)};$proc.Dispose()}
    $ex=Join-Path $dest $p.exe
    # Do not warm the freshly installed payload by hashing or asking Explorer for its version here.
    if(!(Test-Path -LiteralPath $ex -PathType Leaf)){throw 'Missing signed payload'}
    Write-Host ("EXACT INSTALL RECEIPT: "+([pscustomobject]@{label=$label;ms=$watch.ElapsedMilliseconds}|ConvertTo-Json -Compress))
    return [pscustomobject]@{ex=$ex;completed=[DateTimeOffset]::UtcNow}
}
function Read-LiveTrace([string]$path){
    # The signed Rust process holds this TSV open for writing until exit.
    # File.ReadAllText/ReadAllLines uses FileShare.Read on Windows and can
    # therefore keep throwing while a valid running writer owns the file.
    $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    $reader=[IO.StreamReader]::new($stream);try{return $reader.ReadToEnd()}finally{$reader.Dispose();$stream.Dispose()}
}
function TraceFile([int]$processId,[string[]]$dirs){
    $name="dkds-startup-$processId.tsv";$paths=@($dirs|Where-Object {$_}|ForEach-Object {Join-Path $_ $name}|Select-Object -Unique|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf})
    if($paths.Count -gt 1){throw 'Ambiguous startup trace owner'}
    if($paths.Count -eq 1){return $paths[0]};return $null
}
function Trial($installed,[string]$label,[string]$profileName,[bool]$reuse){
    $u=Join-Path $root ("profile-"+$profileName);$tmp=Join-Path $root ("tmp-"+$label);$browser=Join-Path $u 'browser'
    if((Test-Path -LiteralPath $u) -ne $reuse){throw 'Incorrect profile freshness'}
    if(!$reuse -and (Test-Path -LiteralPath $browser)){throw 'Prior new WebView2 data'}
    if($reuse -and (!(Test-Path -LiteralPath $browser) -or @(Get-ChildItem -LiteralPath $browser -Force).Count -eq 0)){throw 'Warm profile missing'}
    if(!$reuse){foreach($path in $possible){if(Test-Path -LiteralPath $path){Move-Item -LiteralPath $path -Destination (Join-Path $root ('completed-profile-'+[guid]::NewGuid().ToString('N')))}}}
    $old=@{};$child=$null;$observer=$null
    foreach($e in @('APPDATA','LOCALAPPDATA','TEMP','TMP','WEBVIEW2_USER_DATA_FOLDER')){
        $old[$e]=[Environment]::GetEnvironmentVariable($e,'Process');$folder=switch($e){'WEBVIEW2_USER_DATA_FOLDER'{$browser}'TEMP'{$tmp}'TMP'{$tmp}default{Join-Path $u $e}}
        if(!(Test-Path -LiteralPath $folder)){New-Item -ItemType Directory $folder|Out-Null}
        [Environment]::SetEnvironmentVariable($e,$folder,'Process')
    }
    try{
        $observer=[TauriFirstShowObserver]::new($installed.ex);$observer.Start()
        $child=Start-Process -FilePath $installed.ex -ArgumentList '--diagnose-startup' -WorkingDirectory (Split-Path $installed.ex) -PassThru
        $startReturned=$observer.AtMs
        $dirs=@($tmp,$env:TMP,$env:TEMP,[IO.Path]::GetTempPath(),$old['TEMP'],$old['TMP'])
        $tracePath=$null;$sawReady=$false;$lastReport=-15000;$readProblem=$null
        while($observer.AtMs -lt 70000){
            if($child.HasExited){throw 'Installed program exited before workspace'}
            if(!$tracePath){$tracePath=TraceFile $child.Id $dirs}
            if($tracePath){try{$text=Read-LiveTrace $tracePath;$sawReady=$text -match '(?m)^workspace-ready\t'}catch [IO.IOException]{$readProblem=$_.Exception.GetType().Name}}
            if($observer.Error){throw ("Independent observer failed: "+$observer.Error)}
            if($observer.AtMs-$lastReport -ge 15000){$lastReport=$observer.AtMs;Write-Host ('FIRST SHOW WATCH: '+([pscustomobject]@{label=$label;elapsed=$observer.AtMs;image=$observer.ImageSeenMs;webView=$observer.WebViewFirstMs;observedWindow=$observer.FirstVisibleMs;owner=$observer.FirstVisibleOwner;expectedOwner=$child.Id;traceFound=[bool]$tracePath;ready=$sawReady;readError=$readProblem;traceChars=([string]$text).Length}|ConvertTo-Json -Compress))}
            if($sawReady -and $observer.FirstVisibleMs -ge 0){break}
            Start-Sleep -Milliseconds 45
        }
        if(!$sawReady -or $observer.FirstVisibleMs -lt 0 -or $observer.FirstVisibleOwner -ne $child.Id -or $observer.Error){throw ('Missing first window/workspace: label={0}, visible={1}, owner={2}, expected={3}, trace={4}, ready={5}, monitorError={6}, readError={7}' -f $label,$observer.FirstVisibleMs,$observer.FirstVisibleOwner,$child.Id,([bool]$tracePath),$sawReady,$observer.Error,$readProblem)}
        $readyObserved=$observer.AtMs;$observer.Finish()
        $postReadyTools=Measure-ReadyTools $child $observer $readyObserved
        if($child.Path -ine $installed.ex -or (Get-Item $installed.ex).VersionInfo.ProductVersion -notmatch '^0\.1\.68(?:$|[.+-])'){throw 'Wrong installed payload identity'}
        $native=@{};$web=@{};$epoch=$null
        $nativeAllow=@('rust-entry','before-tauri-run','host-setup','entry-navigation','custom-frame-shown','fallback-frame-shown','workspace-ready','native-cover-shown','native-cover-cleared','tauri-builder-returned')
        $webAllow=@('web-js-entry','web-builtin-start','web-builtin-end','web-external-start','web-external-end','web-critical-activation-end','web-super-selection-end','web-activation-end','web-snapshot-end','web-project-mounted','web-first-render-start','web-first-render-end','web-workspace-ready')
        foreach($line in ((Read-LiveTrace $tracePath) -split "\r?\n")){
            $f=$line -split "`t";if($f.Count -ne 3 -or $f[1] -notmatch '^\d+$' -or $f[2] -notmatch '^\d+$'){continue}
            if($f[0] -eq 'rust-entry'){$epoch=[long]$f[2]};if($f[0] -in $nativeAllow){$native[$f[0]]=[long]$f[1]}elseif($f[0] -in $webAllow){$web[$f[0]]=[long]$f[1]}
        }
        if($null -eq $epoch -or !$native.ContainsKey('before-tauri-run') -or !$native.ContainsKey('host-setup') -or !$native.ContainsKey('entry-navigation') -or !$native.ContainsKey('workspace-ready') -or (!$native.ContainsKey('custom-frame-shown') -and !$native.ContainsKey('fallback-frame-shown')) -or !$web.ContainsKey('web-workspace-ready')){throw 'Incomplete released-binary stage trace'}
        if(!$native.ContainsKey('tauri-builder-returned') -or !$web.ContainsKey('web-js-entry') -or $native['before-tauri-run'] -gt $native['tauri-builder-returned'] -or $native['tauri-builder-returned'] -gt $native['host-setup'] -or $native['host-setup'] -gt $native['workspace-ready'] -or $native['entry-navigation'] -gt $native['workspace-ready'] -or $web['web-js-entry'] -gt $web['web-workspace-ready']){throw 'Inconsistent native or renderer clock sequence'}
        $version=$null;$webs=@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property ProcessId,ExecutablePath,CommandLine|Where-Object {[BenchmarkWindow]::ExactWebViewProfile($_.CommandLine,$browser)})
        if($webs.Count -gt 0 -and $webs[0].ExecutablePath){$version=(Get-Item $webs[0].ExecutablePath).VersionInfo.ProductVersion}
        if(!$version -or $observer.WebViewOsFirstMs -lt 0 -or $observer.WebViewThreeMs -lt 0 -or $observer.WebViewChildrenAtShow -lt 3){throw 'No exact WebView2 runtime/process witness'}
        if(!(Test-Path -LiteralPath $browser) -or @(Get-ChildItem -LiteralPath $browser -Force).Count -eq 0){throw 'No actual WebView2 profile write'}
        $row=[pscustomobject]@{label=$label;profile=$profileName;reused=$reuse;msFromInstallToLaunch=($observer.StartUnixMs-$installed.completed.ToUnixTimeMilliseconds());osProcessStartMs=$observer.ProcessOsStartMs;firstImageObservedMs=$observer.ImageSeenMs;startProcessReturnedMs=$startReturned;rustEntryWallMs=($epoch-$observer.StartUnixMs);firstWebViewOsMs=$observer.WebViewOsFirstMs;firstWebViewObservedMs=$observer.WebViewFirstMs;threeWebViewChildrenMs=$observer.WebViewThreeMs;webViewProcessesAtWindow=$observer.WebViewChildrenAtShow;webViewVersion=$version;firstWindowMs=$observer.FirstVisibleMs;workspaceObservedMs=$readyObserved;postReadyTools=$postReadyTools;nativeRelativeToRustMs=$native;webDocumentRelativeMs=$web;rootCpuMsAtShow=$observer.RootCpuMsAtShow;rootReadBytesAtShow=$observer.RootReadBytesAtShow;rootWriteBytesAtShow=$observer.RootWriteBytesAtShow;ambientBeforeShow=$observer.OtherUntilShow;sampleCount=$observer.Samples;maxObserverGapMs=$observer.MaxPollGapMs}
        if(!$child.CloseMainWindow() -or !$child.WaitForExit(20000) -or $child.ExitCode -ne 0){throw 'Exact installed app failed to close normally'}
        $edgeDeadline=[Diagnostics.Stopwatch]::StartNew();$left=1
        do{$left=@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property CommandLine|Where-Object {[BenchmarkWindow]::ExactWebViewProfile($_.CommandLine,$browser)}).Count;if($left){Start-Sleep -Milliseconds 200}}while($left -and $edgeDeadline.Elapsed.TotalSeconds -lt 25)
        if($left){throw 'This fixture WebView2 group still present'}
        Write-Host ('FIRST SHOW SAMPLE: '+($row|ConvertTo-Json -Depth 8 -Compress));return $row
    }finally{if($observer){$observer.Dispose()};if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()};foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}}
}
$rows=@()
$initial=Install-Exact 'initial'
foreach($trial in @(@('first-install-fresh','A',$false),@('same-binary-new-profile','B',$false),@('same-binary-reused-profile','B',$true),@('same-binary-new-again','C',$false))){
    $rows+=Trial $initial $trial[0] $trial[1] $trial[2];$rows|ConvertTo-Json -Depth 8 -AsArray|Set-Content (Join-Path $env:RUNNER_TEMP 'tauri-first-show-observations.json')
}
# Re-run the same signed Setup to a new fixture directory after system/runtime caches are warm.
# If Setup reuses the existing path, fail rather than calling it a distinct binary path.
$later=Install-Exact 'reinstall';if($later.ex -ieq $initial.ex){throw 'Duplicate install path'}
$rows+=Trial $later 'warm-system-reinstall-new-profile' 'D' $false
if($rows.Count -ne 5){throw 'Lost study observations'}
$rows|ConvertTo-Json -Depth 8 -AsArray|Set-Content (Join-Path $env:RUNNER_TEMP 'tauri-first-show-observations.json')
