param([Parameter(Mandatory)][string]$SignatureReceipt)
$ErrorActionPreference='Stop'
trap { Write-Host $_.ScriptStackTrace; throw }
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/installed-et-matched-68' -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Dedicated interactive hosted proof only'}
$repo='davidkane0526/DK-Data-Studio'
$pins=Get-Content -Raw (Join-Path $PSScriptRoot 'pins.json')|ConvertFrom-Json -AsHashtable
$receipt=Get-Content -Raw -LiteralPath $SignatureReceipt|ConvertFrom-Json
if($receipt.run -ne $env:GITHUB_RUN_ID -or $receipt.attempt -ne $env:GITHUB_RUN_ATTEMPT -or $receipt.head -cne $env:GITHUB_SHA -or $receipt.repo -cne $env:GITHUB_REPOSITORY -or $receipt.sha -cne $pins.electron.sha -or $receipt.asset -ne $pins.electron.asset -or $receipt.size -ne $pins.electron.size -or $receipt.tag -cne $pins.electron.tag -or $receipt.commit -cne $pins.electron.commit -or $receipt.leaf -cne 'f994cce2843dfa53a5cf1b60eb5a0067960a412fde3d2a9008bab7bb08c66ed1'){throw 'No exact independent Electron signature receipt'}
if($pins.electron.version -cne '3.72.126' -or $pins.tauri.version -cne '0.1.68' -or $pins.tauri.coreVersion -cne $pins.electron.version){throw 'Wrong current official host pair'}
$root=Join-Path $env:RUNNER_TEMP ('dkds-host-pair-'+[guid]::NewGuid().ToString('N'))
if($root -match '\s'){throw 'NSIS destination must not contain spaces'}
New-Item -ItemType Directory $root|Out-Null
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
function Download-Pin($meta,$asset,[string]$name,[long]$size,[string]$hash){
    $a=@($meta.assets|Where-Object {$_.id -eq $asset -and $_.name -ceq $name})
    $url="https://github.com/$repo/releases/download/$($meta.tag_name)/$name"
    if($a.Count -ne 1 -or $a[0].size -ne $size -or $a[0].digest -cne "sha256:$hash" -or $a[0].browser_download_url -cne $url){throw 'Release asset identity mismatch'}
    $file=Join-Path $root $name
    Invoke-WebRequest -Uri $url -OutFile $file -TimeoutSec 180 -MaximumRedirection 4
    if((Get-Item -LiteralPath $file).Length -ne $size -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -cne $hash){throw 'Pinned installer bytes differ'}
    return $file
}
function Install-Exact([string]$file,[string]$dest){
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $p=Start-Process -FilePath $file -ArgumentList @('/S',"/D=$dest") -PassThru
    try{if(!$p.WaitForExit(150000) -or $p.ExitCode -ne 0){throw 'Silent install did not complete'}}finally{if(!$p.HasExited){$p.Kill($true)};$p.Dispose()}
    return [pscustomobject]@{milliseconds=$clock.ElapsedMilliseconds;completedUnixMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
}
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
function Scope-Tree([int]$id,[datetime]$since,[datetime]$rootCreated,[string]$profile,[string]$exe,[Collections.Generic.HashSet[string]]$known){
    $rows=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,ExecutablePath,CommandLine|Where-Object {$_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $since})
    # Every live PID is paired with creation time. A detached WebView2 can be
    # acquired only by the exact scratch user-data-dir, not a path substring.
    $owners=@{}
    do{$changed=$false
        foreach($r in $rows){
            $created=$r.CreationDate.ToUniversalTime();$key="$($r.ProcessId):$($created.Ticks)"
            $rootOwner=[int]$r.ProcessId -eq $id -and [Math]::Abs(($created-$rootCreated).TotalSeconds) -le 1 -and $r.ExecutablePath -ieq $exe
            $edgeOwner=$r.ExecutablePath -and $r.ExecutablePath.EndsWith('\msedgewebview2.exe',[StringComparison]::OrdinalIgnoreCase) -and [BenchmarkWindow]::ExactWebViewProfile($r.CommandLine,$profile)
            $parentOwner=$owners.ContainsKey([int]$r.ParentProcessId) -and $owners[[int]$r.ParentProcessId] -le $created
            if($known.Contains($key) -or $rootOwner -or $edgeOwner -or $parentOwner){
                $null=$known.Add($key);if(!$owners.ContainsKey([int]$r.ProcessId)){$owners[[int]$r.ProcessId]=$created;$changed=$true}
            }
        }
    }while($changed)
    return @($rows|Where-Object {$known.Contains("$($_.ProcessId):$($_.CreationDate.ToUniversalTime().Ticks)")})
}
function Snapshot([object[]]$rows){
    if($rows.Count -lt 2){throw 'Incomplete owned process tree'}
    # The real Windows performance provider distinguishes Private Working Set
    # (resident private pages) from PrivateMemorySize64 (private commit).
    $perf=@(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess,WorkingSetPrivate -OperationTimeoutSec 8)
    $ws=0L;$priv=0L;$pws=0L;$count=0
    foreach($r in $rows){
        $p=Get-Process -Id $r.ProcessId -ErrorAction Stop
        try{
            if([Math]::Abs(($p.StartTime.ToUniversalTime()-$r.CreationDate.ToUniversalTime()).TotalSeconds) -gt 1){throw 'Owned process generation changed in memory sample'}
            $exact=@($perf|Where-Object IDProcess -eq $r.ProcessId)
            if($exact.Count -ne 1 -or $null -eq $exact[0].WorkingSetPrivate){throw 'Actual private working set unavailable for an owned process'}
            $pws+=[long]$exact[0].WorkingSetPrivate;$ws+=$p.WorkingSet64;$priv+=$p.PrivateMemorySize64;$count++
            if($p.HasExited){throw 'Owned process exited during memory sample'}
        }finally{$p.Dispose()}
    }
    if($pws -le 0 -or $ws -le 0){throw 'Invalid owned tree resident memory'}
    return [pscustomobject]@{WorkingSetBytes=$ws;PrivateWorkingSetBytes=$pws;PrivateCommitBytes=$priv;Processes=$count}
}
$tauriKnown=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object {Join-Path $_ 'com.dk.datastudio.tauripreview'}|Select-Object -Unique
$electronKnown=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object{Join-Path $_ 'DK Data Studio';Join-Path $_ 'dk-data-studio'}|Select-Object -Unique
foreach($profile in @($tauriKnown)+@($electronKnown)){if(Test-Path -LiteralPath $profile){throw 'An existing non-benchmark application profile exists; refuse to move it'}}
if(@(Get-Process -Name 'dkds-tauri-desktop','DK Data Studio' -ErrorAction SilentlyContinue).Count){throw 'A DKDS process already exists'}
$bins=@{};$assets=@{};$installs=@{};$signature=@{}
foreach($side in @('electron','tauri')){
    $p=$pins[$side];$meta=Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/$($p.release)" -TimeoutSec 40
    if($meta.id -ne $p.release -or $meta.draft -or !$meta.prerelease -or $meta.tag_name -cne $p.tag -or $meta.target_commitish -cne $p.commit){throw 'Official release mismatch'}
    $asset=Download-Pin $meta $p.asset $p.name $p.size $p.sha
    if($side -eq 'tauri'){
        $sig=Download-Pin $meta $p.sigAsset ($p.name+'.sig') $p.sigSize $p.sigSha
        $key=(Get-Content -Raw -LiteralPath updates/tauri-preview/signing-public-key.pub).Trim()
        if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($key))).ToLowerInvariant() -cne $p.keySha){throw 'Tauri fixed public updater key changed'}
        & cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- updates/tauri-preview/signing-public-key.pub $sig $asset $p.version
        if($LASTEXITCODE -ne 0){throw 'Exact Tauri updater signature/version could not be verified'}
        $signature[$side]='Pinned minisign/Ed25519 updater signature verified'
    }else{
        $sign=Get-AuthenticodeSignature -LiteralPath $asset
        if(!$sign.SignerCertificate -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($sign.SignerCertificate.RawData)).ToLowerInvariant() -cne $receipt.leaf -or $sign.SignerCertificate.Thumbprint -cne '1A4C0243E07E5F26E19E2ACACD2589A855D683B6'){throw 'Actual Windows Electron publisher differs from independently verified receipt'}
        if([string]$sign.Status -eq 'Valid'){$signature[$side]='Valid Authenticode; independent timestamp proof'}
        elseif([string]$sign.Status -eq 'UnknownError' -and [BenchmarkWindow]::OnlyUntrustedRoot($asset)){$signature[$side]='Untrusted-root only; independent pinned Authenticode and timestamp proof'}
        else{throw ('Electron Windows signature refused: '+$sign.Status)}
    }
    $assets[$side]=$asset
}
function Install-SignedHost([string]$side){
    $dest=Join-Path $root ("installed-"+$side);$timing=Install-Exact $assets[$side] $dest
    $exe=Join-Path $dest $pins[$side].exe;if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw "Missing $side payload EXE"}
    $owned=@(Get-CimInstance Win32_Process -Property ProcessId,ExecutablePath|Where-Object ExecutablePath -ieq $exe)
    if($owned.Count){throw 'Silent installer launched the application; cannot claim first installed launch'}
    $bins[$side]=$exe;$installs[$side]=$timing
    $knownForHost=if($side -eq 'tauri'){$tauriKnown}else{$electronKnown}
    $profilesAfterSetup=@($knownForHost|Where-Object {Test-Path -LiteralPath $_})
    $timing|Add-Member -NotePropertyName installerCreatedKnownProfileCount -NotePropertyValue $profilesAfterSetup.Count
    Write-Host ("SIGNED INSTALL COST: "+([pscustomobject]@{host=$side;milliseconds=$timing.milliseconds;version=$pins[$side].version;size=$pins[$side].size;sha=$pins[$side].sha;signature=$signature[$side]}|ConvertTo-Json -Compress))
}
function Read-LiveTrace([string]$file){
    $stream=[IO.File]::Open($file,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete));$reader=[IO.StreamReader]::new($stream)
    try{return $reader.ReadToEnd()}finally{$reader.Dispose();$stream.Dispose()}
}
function Sample([string]$kind,[int]$index,[string]$phase,[string]$profileKey,[bool]$reuse,[bool]$traceTauri=$false,[int]$pair=0){
    $exe=$bins[$kind];$scratch=Join-Path $root ("profile-"+$profileKey)
    if((Test-Path -LiteralPath $scratch) -ne $reuse){throw 'Requested profile freshness did not match actual directory state'}
    if(!$reuse){New-Item -ItemType Directory -Path $scratch|Out-Null}
    $browser=Join-Path $scratch 'browser';$tmp=Join-Path $root ("temp-"+$index)
    if($reuse -and (!(Test-Path -LiteralPath $browser) -or @(Get-ChildItem -LiteralPath $browser -Force).Count -eq 0)){throw 'Reused browser profile is not populated'}
    $orig=@{};$child=$null;$observer=$null;$known=[Collections.Generic.HashSet[string]]::new()
    foreach($key in @('APPDATA','LOCALAPPDATA','TEMP','TMP','WEBVIEW2_USER_DATA_FOLDER')){
        $orig[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
        $dir=switch($key){'WEBVIEW2_USER_DATA_FOLDER'{$browser}'TEMP'{$tmp}'TMP'{$tmp}default{Join-Path $scratch $key}}
        if(!(Test-Path -LiteralPath $dir)){New-Item -ItemType Directory -Path $dir|Out-Null}
        [Environment]::SetEnvironmentVariable($key,$dir,'Process')
    }
    try{
        $knownForHost=if($kind -eq 'tauri'){$tauriKnown}else{$electronKnown}
        if(!$reuse){foreach($profile in $knownForHost){
            if(Test-Path -LiteralPath $profile){Move-Item -LiteralPath $profile -Destination (Join-Path $root ('prior-owned-benchmark-profile-'+[guid]::NewGuid()))}
        }}
        if($traceTauri){if($kind -ne 'tauri'){throw 'Trace-only sample must be Tauri'};$observer=[TauriFirstShowObserver]::new($exe);$observer.Start()}
        $since=[DateTime]::UtcNow.AddSeconds(-1);$launchUnixMs=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();$clock=[Diagnostics.Stopwatch]::StartNew()
        $child=if($kind -eq 'electron'){Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -ArgumentList "--user-data-dir=$browser" -PassThru}else{
            if($traceTauri){Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -ArgumentList '--diagnose-startup' -PassThru}
            else{Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -PassThru}
        }
        $rootCreated=$child.StartTime.ToUniversalTime();$hwnd=[IntPtr]::Zero;$firstVisible=$null;$interactive=$null;$clicked=$null;$attempts=0
        $firstOpener=$null;$firstClick=$null;$leafQueryBegan=$null;$clickMs=0.0
        $script:queryCount=0;$script:queryMs=0.0;$script:maxQueryMs=0.0
        while($clock.Elapsed.TotalSeconds -lt 75){
            $child.Refresh();if($child.HasExited){throw "$kind exited before usable workspace"}
            $h=$child.MainWindowHandle
            if([BenchmarkWindow]::IsMain($h,[uint32]$child.Id)){
                if($hwnd -ne $h){$hwnd=$h;$firstVisible=$clock.ElapsedMilliseconds;$clicked=$null}
                if($clicked -ne $null){
                    $lookupStart=$clock.ElapsedMilliseconds
                    if(Find-Button $h '截屏和录屏'){$leafQueryBegan=$lookupStart;$interactive=$clock.ElapsedMilliseconds;break}
                }
                if($clicked -eq $null -or $clock.ElapsedMilliseconds-$clicked -gt 1200){
                    $control=Find-Button $h '工具'
                    if(!$control){$control=Find-Button $h '工具 ▾'}
                    if($control){
                        if($null -eq $firstOpener){$firstOpener=$clock.ElapsedMilliseconds;if(Find-Button $h '截屏和录屏'){throw 'Tools leaf already visible without an explicit physical click'}}
                        $ct=[Diagnostics.Stopwatch]::StartNew();$ok=Click-Tool $h $control;$ct.Stop();$clickMs+=$ct.Elapsed.TotalMilliseconds
                        if($ok){$clicked=$clock.ElapsedMilliseconds;$attempts++;if($null -eq $firstClick){$firstClick=$clicked}}
                    }
                }
            }
            Start-Sleep -Milliseconds 50
        }
        if($null -eq $interactive -or $null -eq $firstVisible -or !$child.Path -or $child.Path -ine $exe -or !(Test-Path -LiteralPath $browser) -or @(Get-ChildItem -LiteralPath $browser -Force).Count -eq 0){throw "$kind interactive Tools/menu or used profile witness missing"}
        $mainRow=@(Get-CimInstance Win32_Process -Filter "ProcessId=$($child.Id)" -Property ProcessId,CreationDate,ExecutablePath,CommandLine)
        if($mainRow.Count -ne 1 -or $mainRow[0].ExecutablePath -ine $exe -or [Math]::Abs(($mainRow[0].CreationDate.ToUniversalTime()-$rootCreated).TotalSeconds) -gt 1){throw 'Exact installed main process generation unavailable'}
        if($kind -eq 'electron' -and ![BenchmarkWindow]::ExactProfile($mainRow[0].CommandLine,$browser)){throw 'Actual Electron did not have the exact isolated browser argument'}
        $version=(Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
        if(!$version -or $version -notmatch ('^'+[regex]::Escape($pins[$kind].version)+'(?:$|[.+-])')){throw "$kind installed payload version mismatch: $version"}
        Start-Sleep -Seconds 5
        $memory=@()
        for($n=0;$n -lt 3;$n++){
            $snap=$null
            for($retry=0;$retry -lt 3;$retry++){
                try{$related=@(Scope-Tree $child.Id $since $rootCreated $browser $exe $known);$snap=Snapshot $related;break}catch{if($retry -eq 2){throw};Start-Sleep -Milliseconds 200}
            }
            $memory+=$snap;Start-Sleep -Milliseconds 1000
        }
        if($memory.Count -ne 3 -or @($memory|Where-Object {$_.Processes -lt 2 -or $_.PrivateWorkingSetBytes -le 0}).Count){throw 'Incomplete multi-process resident memory accounting'}
        if($kind -eq 'tauri'){
            $webOwner=@((Scope-Tree $child.Id $since $rootCreated $browser $exe $known)|Where-Object {$_.ExecutablePath -and $_.ExecutablePath.EndsWith('\msedgewebview2.exe',[StringComparison]::OrdinalIgnoreCase) -and [BenchmarkWindow]::ExactWebViewProfile($_.CommandLine,$browser)})
            if(!$webOwner.Count){throw 'Actual WebView2 did not own the exact isolated browser profile'}
        }
        $median=($memory|Sort-Object WorkingSetBytes)[1]
        $medianPrivateWS=($memory|Sort-Object PrivateWorkingSetBytes)[1].PrivateWorkingSetBytes
        $medianCommit=($memory|Sort-Object PrivateCommitBytes)[1].PrivateCommitBytes
        $track=[BenchmarkWindow]::CompactTrack($hwnd,[uint32]$child.Id,($kind -eq 'tauri'))
        if(!$track.passed){throw ("Compact current 860x640 target mismatch: "+($track|ConvertTo-Json -Compress))}
        $diagnostics=$null
        if($traceTauri -and $kind -eq 'tauri'){
            $traceName="dkds-startup-"+$child.Id+".tsv"
            $traces=@(@($env:TMP,$env:TEMP,[IO.Path]::GetTempPath(),$orig['TMP'],$orig['TEMP'])|Where-Object {$_}|ForEach-Object {Join-Path $_ $traceName}|Select-Object -Unique|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf})
            if($traces.Count -ne 1){throw 'Expected unique exact native startup trace missing'}
            $trace=$traces[0]
            $native=@{};$web=@{};$epoch=$null
            $nativeNames=@('rust-entry','before-tauri-run','host-setup','entry-navigation','custom-frame-shown','fallback-frame-shown','workspace-ready','native-cover-shown','native-cover-cleared','tauri-builder-returned')
            $webNames=@('web-js-entry','web-builtin-start','web-builtin-end','web-external-start','web-external-end','web-critical-activation-end','web-super-selection-end','web-activation-end','web-snapshot-end','web-project-mounted','web-first-render-start','web-first-render-end','web-workspace-ready')
            foreach($rowText in ((Read-LiveTrace $trace) -split "\r?\n")){
                $f=$rowText -split "`t"
                if($f.Count -ne 3 -or $f[1] -notmatch '^\d+$' -or $f[2] -notmatch '^\d+$'){continue}
                if($null -eq $epoch){$epoch=[long]$f[2]}elseif($epoch -ne [long]$f[2]){throw 'Trace epoch changed'}
                if($f[0] -in $nativeNames){$native[$f[0]]=[long]$f[1]}
                elseif($f[0] -in $webNames){$web[$f[0]]=[long]$f[1]}
            }
            if($null -eq $epoch -or !$native.ContainsKey('rust-entry') -or !$native.ContainsKey('before-tauri-run') -or !$native.ContainsKey('host-setup') -or !$native.ContainsKey('entry-navigation') -or !$native.ContainsKey('custom-frame-shown') -or !$native.ContainsKey('workspace-ready') -or !$web.ContainsKey('web-workspace-ready') -or !$web.ContainsKey('web-js-entry')){throw 'Startup trace phases incomplete'}
            $observer.Finish();if($observer.Error -or $observer.FirstVisibleOwner -ne $child.Id -or $observer.FirstVisibleMs -lt 0){throw 'Independent exact Tauri observer absent'}
            $diagnostics=[pscustomobject]@{sample=$index;cohort='later fresh profile on already installed binary, diagnostics enabled';osProcessStartMs=$observer.ProcessOsStartMs;firstImageObservedMs=$observer.ImageSeenMs;rustEntryWallMs=$epoch-$observer.StartUnixMs;firstWebViewOsMs=$observer.WebViewOsFirstMs;firstWebViewObservedMs=$observer.WebViewFirstMs;firstWindowMs=$observer.FirstVisibleMs;windowsObserverGapMs=$observer.MaxPollGapMs;nativeProcessRelativeMs=$native;rendererDocumentRelativeMs=$web;interactiveMs=$interactive}
            Write-Host ("SIGNED TAURI STARTUP PHASES: "+($diagnostics|ConvertTo-Json -Depth 6 -Compress))
        }
        if(!$child.CloseMainWindow() -or !$child.WaitForExit(15000) -or $child.ExitCode -ne 0){throw 'Normal close failed'}
        $cleanup=[Diagnostics.Stopwatch]::StartNew();$empty=0
        do{$remain=@(Scope-Tree $child.Id $since $rootCreated $browser $exe $known);if(!$remain.Count){$empty++}else{$empty=0};if($empty -lt 2){Start-Sleep -Milliseconds 300}}while($empty -lt 2 -and $cleanup.Elapsed.TotalSeconds -lt 45)
        if($empty -lt 2){throw 'Benchmark app descendants remained after normal close'}
        $row=[pscustomobject]@{sample=$index;host=$kind;version=$pins[$kind].version;visibleMs=$firstVisible;interactiveMs=$interactive;nativeClicks=$attempts;firstOpenerMs=$firstOpener;firstClickMs=$firstClick;leafLookupBeganMs=$leafQueryBegan;uiaQueries=$script:queryCount;uiaTotalMs=[math]::Round($script:queryMs,1);uiaMaxMs=[math]::Round($script:maxQueryMs,1);mouseDispatchMs=[math]::Round($clickMs,1);workingSetMiB=[math]::Round($median.WorkingSetBytes/1MB,1);privateWorkingSetMiB=[math]::Round($medianPrivateWS/1MB,1);privateCommitMiB=[math]::Round($medianCommit/1MB,1);processes=$median.Processes;memoryObservations=$memory;compactTrack=$track;normalClose=$true;phase=$phase;pair=$pair;profile=$(if($reuse){'reused'}else{'new'});msFromInstallToLaunch=$launchUnixMs-$installs[$kind].completedUnixMs;diagnostics=$diagnostics;image="$env:ImageOS/$env:ImageVersion"}
        Write-Host ("SIGNED HOST MATCHED: "+($row|ConvertTo-Json -Compress));return $row
    }finally{
        if($observer){$observer.Dispose()}
        if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
        foreach($key in $orig.Keys){[Environment]::SetEnvironmentVariable($key,$orig[$key],'Process')}
    }
}
# One disposable hosted machine; no reboot/cache flush/AV changes. First setup
# and first/second launch are distinct cohorts; the balanced normal fresh
# comparisons are made only after both installations and prior launches.
$cpu=Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
$machine=Get-CimInstance -ClassName Win32_ComputerSystem
$environment=[pscustomobject]@{image="$env:ImageOS/$env:ImageVersion";os=[Environment]::OSVersion.Version.ToString();cpu=$cpu.Name;logicalCpus=[Environment]::ProcessorCount;ramGiB=[math]::Round($machine.TotalPhysicalMemory/1GB,1);installationOrder='ET';freshLaunchOrder='ETTEET';osCacheFlushed=$false;normalDiagnostics=$false;workload='owned visible main then actual physical Tools click with visible enabled screenshot/recording leaf, then idle memory with menu open'}
Write-Host ("MATCHED BENCHMARK ENVIRONMENT: "+($environment|ConvertTo-Json -Compress))
$rows=@();$medians=@();$index=0
function Save-Report{
    [pscustomobject]@{schema=2;environment=$environment;pins=$pins;signature=$signature;installations=$installs;samples=$rows;freshMedians=$medians}|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $env:RUNNER_TEMP 'signed-host-matched.json')
}
foreach($kind in @('electron','tauri')){
    Install-SignedHost $kind;Save-Report
    $index++;$key=$kind+'-first';$rows+=Sample $kind $index 'first-installed-launch' $key $false;Save-Report
    $index++;$rows+=Sample $kind $index 'ordinary-second-launch' $key $true;Save-Report
}
$pairIndex=0
foreach($kind in @('electron','tauri','tauri','electron','electron','tauri')){
    $index++;$pairIndex++;$rows+=Sample $kind $index 'matched-fresh-profile' ("fresh-"+$index) $false $false ([int][Math]::Ceiling($pairIndex/2));Save-Report
}
foreach($name in @('electron','tauri')){
    $group=@($rows|Where-Object {$_.host -eq $name -and $_.phase -eq 'matched-fresh-profile'})
    if($group.Count -ne 3){throw 'Missing normal fresh-profile pair observations'}
    $median=[pscustomobject]@{host=$name;visibleMs=($group|Sort-Object visibleMs)[1].visibleMs;interactiveMs=($group|Sort-Object interactiveMs)[1].interactiveMs;workingSetMiB=($group|Sort-Object workingSetMiB)[1].workingSetMiB;privateWorkingSetMiB=($group|Sort-Object privateWorkingSetMiB)[1].privateWorkingSetMiB;privateCommitMiB=($group|Sort-Object privateCommitMiB)[1].privateCommitMiB}
    $medians+=$median;Write-Host ("NORMAL FRESH HOST MEDIAN: "+($median|ConvertTo-Json -Compress))
}
Save-Report
$index++;$rows+=Sample 'tauri' $index 'separate-optional-startup-trace' 'tauri-diagnostic' $false $true;Save-Report
