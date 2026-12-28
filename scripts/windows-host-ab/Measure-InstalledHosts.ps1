param([Parameter(Mandatory)][string]$SignatureReceipt,[switch]$TraceTauri)
$ErrorActionPreference='Stop'
trap { Write-Host $_.ScriptStackTrace; throw }
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/installed-et-matched' -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Dedicated interactive hosted proof only'}
$repo='davidkane0526/DK-Data-Studio'
$pins=Get-Content -Raw (Join-Path $PSScriptRoot 'pins.json')|ConvertFrom-Json -AsHashtable
$receipt=Get-Content -Raw -LiteralPath $SignatureReceipt|ConvertFrom-Json
if($receipt.run -ne $env:GITHUB_RUN_ID -or $receipt.sha -cne $pins.electron.sha -or $receipt.asset -ne $pins.electron.asset -or $receipt.leaf -cne 'f994cce2843dfa53a5cf1b60eb5a0067960a412fde3d2a9008bab7bb08c66ed1'){throw 'No exact independent Electron signature receipt'}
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
 [StructLayout(LayoutKind.Sequential)]struct R{public int L,T,Rt,B;}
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
    $p=Start-Process -FilePath $file -ArgumentList @('/S',"/D=$dest") -PassThru
    try{if(!$p.WaitForExit(150000) -or $p.ExitCode -ne 0){throw 'Silent install did not complete'}}finally{if(!$p.HasExited){$p.Kill($true)};$p.Dispose()}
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
function Scope-Tree([int]$id,[datetime]$since,[string]$profile,[string]$exe,[Collections.Generic.HashSet[string]]$known){
    $rows=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,ExecutablePath,CommandLine|Where-Object {$_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $since})
    $ids=[Collections.Generic.HashSet[int]]::new();$null=$ids.Add($id)
    do{$changed=$false
        foreach($r in $rows){
            $key="$($r.ProcessId):$($r.CreationDate.ToUniversalTime().Ticks)"
            $exactProfile=$r.CommandLine -and $r.CommandLine.IndexOf($profile,[StringComparison]::OrdinalIgnoreCase) -ge 0
            $expectedImage=$r.ExecutablePath -ieq $exe -or ($r.ExecutablePath -and $r.ExecutablePath.EndsWith('\msedgewebview2.exe',[StringComparison]::OrdinalIgnoreCase))
            if($known.Contains($key) -or ($expectedImage -and ($ids.Contains([int]$r.ParentProcessId) -or [int]$r.ProcessId -eq $id -or $exactProfile))){
                $null=$known.Add($key);if($ids.Add([int]$r.ProcessId)){$changed=$true}
            }
        }
    }while($changed)
    return @($rows|Where-Object {$known.Contains("$($_.ProcessId):$($_.CreationDate.ToUniversalTime().Ticks)")})
}
function Snapshot([object[]]$rows){
    $ws=0L;$priv=0L;$count=0
    foreach($r in $rows){
        try{$p=Get-Process -Id $r.ProcessId -ErrorAction Stop
            if([Math]::Abs(($p.StartTime.ToUniversalTime()-$r.CreationDate.ToUniversalTime()).TotalSeconds) -gt 1){continue}
            $ws+=$p.WorkingSet64;$priv+=$p.PrivateMemorySize64;$count++
        }catch{}
    }
    return [pscustomobject]@{WorkingSetBytes=$ws;PrivateCommitBytes=$priv;Processes=$count}
}
$tauriKnown=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object {Join-Path $_ 'com.dk.datastudio.tauripreview'}|Select-Object -Unique
foreach($profile in $tauriKnown){if(Test-Path -LiteralPath $profile){throw 'An existing non-benchmark Tauri profile exists; refuse to move it'}}
$bins=@{}
foreach($side in @('electron','tauri')){
    $p=$pins[$side];$meta=Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/$($p.release)" -TimeoutSec 40
    if($meta.id -ne $p.release -or $meta.draft -or $meta.tag_name -cne $p.tag -or $meta.target_commitish -cne $p.commit){throw 'Official release mismatch'}
    $asset=Download-Pin $meta $p.asset $p.name $p.size $p.sha
    if($side -eq 'tauri'){
        $sig=Download-Pin $meta $p.sigAsset ($p.name+'.sig') $p.sigSize $p.sigSha
        & cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- updates/tauri-preview/signing-public-key.pub $sig $asset $p.version
        if($LASTEXITCODE -ne 0){throw 'Exact Tauri updater signature/version could not be verified'}
    }
    $dest=Join-Path $root ("installed-"+$side);Install-Exact $asset $dest
    $exe=Join-Path $dest $p.exe;if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw "Missing $side payload EXE"}
    $bins[$side]=$exe
}
function Sample([string]$kind,[int]$index){
    $exe=$bins[$kind];$scratch=Join-Path $root ("sample-"+$index)
    New-Item -ItemType Directory -Path $scratch|Out-Null
    $browser=Join-Path $scratch 'browser'
    $orig=@{};$child=$null;$known=[Collections.Generic.HashSet[string]]::new()
    foreach($key in @('APPDATA','LOCALAPPDATA','TEMP','TMP','WEBVIEW2_USER_DATA_FOLDER')){
        $orig[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
        $dir=if($key -eq 'WEBVIEW2_USER_DATA_FOLDER'){$browser}else{Join-Path $scratch $key}
        if(!(Test-Path -LiteralPath $dir)){New-Item -ItemType Directory -Path $dir|Out-Null}
        [Environment]::SetEnvironmentVariable($key,$dir,'Process')
    }
    try{
        foreach($profile in $tauriKnown){
            if(Test-Path -LiteralPath $profile){Move-Item -LiteralPath $profile -Destination (Join-Path $scratch ('prior-benchmark-tauri-'+[guid]::NewGuid()))}
        }
        $since=[DateTime]::UtcNow.AddSeconds(-1);$clock=[Diagnostics.Stopwatch]::StartNew()
        $child=if($kind -eq 'electron'){Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -ArgumentList "--user-data-dir=$browser" -PassThru}else{
            if($TraceTauri){Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -ArgumentList '--diagnose-startup' -PassThru}
            else{Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -PassThru}
        }
        $hwnd=[IntPtr]::Zero;$firstVisible=$null;$interactive=$null;$clicked=$null;$attempts=0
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
                        if($null -eq $firstOpener){$firstOpener=$clock.ElapsedMilliseconds}
                        $ct=[Diagnostics.Stopwatch]::StartNew();$ok=Click-Tool $h $control;$ct.Stop();$clickMs+=$ct.Elapsed.TotalMilliseconds
                        if($ok){$clicked=$clock.ElapsedMilliseconds;$attempts++;if($null -eq $firstClick){$firstClick=$clicked}}
                    }
                }
            }
            Start-Sleep -Milliseconds 50
        }
        if($null -eq $interactive -or $null -eq $firstVisible -or !$child.Path -or $child.Path -ine $exe -or !(Test-Path -LiteralPath $browser) -or @(Get-ChildItem -LiteralPath $browser -Force).Count -eq 0){throw "$kind interactive Tools/menu or used profile witness missing"}
        $version=(Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
        if(!$version -or $version -notmatch ('^'+[regex]::Escape($pins[$kind].version)+'(?:$|[.+-])')){throw "$kind installed payload version mismatch: $version"}
        Start-Sleep -Seconds 5
        $memory=@()
        for($n=0;$n -lt 3;$n++){$related=@(Scope-Tree $child.Id $since $browser $exe $known);$memory+=Snapshot $related;Start-Sleep -Milliseconds 1000}
        if($memory.Count -ne 3 -or @($memory|Where-Object {$_.Processes -lt 2}).Count){throw 'Incomplete multi-process memory accounting'}
        $median=($memory|Sort-Object WorkingSetBytes)[1]
        $medianCommit=($memory|Sort-Object PrivateCommitBytes)[1].PrivateCommitBytes
        if($TraceTauri -and $kind -eq 'tauri'){
            $traceName="dkds-startup-"+$child.Id+".tsv"
            $traces=@(@($env:TMP,$env:TEMP,[IO.Path]::GetTempPath(),$orig['TMP'],$orig['TEMP'])|Where-Object {$_}|ForEach-Object {Join-Path $_ $traceName}|Select-Object -Unique|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf})
            if($traces.Count -ne 1){throw 'Expected unique exact native startup trace missing'}
            $trace=$traces[0]
            $native=@{};$web=@{}
            $nativeNames=@('rust-entry','before-tauri-run','host-setup','entry-navigation','custom-frame-shown','fallback-frame-shown','workspace-ready','native-cover-shown','native-cover-cleared','tauri-builder-returned')
            $webNames=@('web-js-entry','web-builtin-start','web-builtin-end','web-external-start','web-external-end','web-critical-activation-end','web-super-selection-end','web-activation-end','web-snapshot-end','web-project-mounted','web-first-render-start','web-first-render-end','web-workspace-ready')
            foreach($rowText in Get-Content -LiteralPath $trace){
                $f=$rowText -split "`t"
                if($f.Count -ne 3 -or $f[1] -notmatch '^\d+$'){continue}
                if($f[0] -in $nativeNames){$native[$f[0]]=[long]$f[1]}
                elseif($f[0] -in $webNames){$web[$f[0]]=[long]$f[1]}
            }
            if(!$native.ContainsKey('workspace-ready') -or !$web.ContainsKey('web-workspace-ready') -or !$web.ContainsKey('web-js-entry')){throw 'Startup trace phases incomplete'}
            Write-Host ("SIGNED TAURI STARTUP PHASES: "+([pscustomobject]@{sample=$index;nativeProcessRelativeMs=$native;rendererDocumentRelativeMs=$web;interactiveMs=$interactive}|ConvertTo-Json -Depth 6 -Compress))
        }
        if(!$child.CloseMainWindow() -or !$child.WaitForExit(15000) -or $child.ExitCode -ne 0){throw 'Normal close failed'}
        $cleanup=[Diagnostics.Stopwatch]::StartNew();$empty=0
        do{$remain=@(Scope-Tree $child.Id $since $browser $exe $known);if(!$remain.Count){$empty++}else{$empty=0};if($empty -lt 2){Start-Sleep -Milliseconds 300}}while($empty -lt 2 -and $cleanup.Elapsed.TotalSeconds -lt 45)
        if($empty -lt 2){throw 'Benchmark app descendants remained after normal close'}
        $row=[pscustomobject]@{sample=$index;host=$kind;version=$pins[$kind].version;visibleMs=$firstVisible;interactiveMs=$interactive;nativeClicks=$attempts;firstOpenerMs=$firstOpener;firstClickMs=$firstClick;leafLookupBeganMs=$leafQueryBegan;uiaQueries=$script:queryCount;uiaTotalMs=[math]::Round($script:queryMs,1);uiaMaxMs=[math]::Round($script:maxQueryMs,1);mouseDispatchMs=[math]::Round($clickMs,1);workingSetMiB=[math]::Round($median.WorkingSetBytes/1MB,1);privateCommitMiB=[math]::Round($medianCommit/1MB,1);processes=$median.Processes;normalClose=$true;profile='new';image="$env:ImageOS/$env:ImageVersion"}
        Write-Host ("SIGNED HOST MATCHED: "+($row|ConvertTo-Json -Compress));return $row
    }finally{
        if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()}
        foreach($key in $orig.Keys){[Environment]::SetEnvironmentVariable($key,$orig[$key],'Process')}
    }
}
# Record non-identifying machine/software context once, outside timed samples.
$cpu=Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
$machine=Get-CimInstance -ClassName Win32_ComputerSystem
Write-Host ("MATCHED BENCHMARK ENVIRONMENT: "+([pscustomobject]@{image="$env:ImageOS/$env:ImageVersion";os=[Environment]::OSVersion.Version.ToString();cpu=$cpu.Name;logicalCpus=[Environment]::ProcessorCount;ramGiB=[math]::Round($machine.TotalPhysicalMemory/1GB,1);profiles='distinct-new';orders='ETTEET';tauriDiagnostics=$TraceTauri.IsPresent}|ConvertTo-Json -Compress))
$rows=@();$index=0
foreach($kind in @('electron','tauri','tauri','electron','electron','tauri')){
    $index++;$rows+=Sample $kind $index
    $rows|ConvertTo-Json -Depth 6 -AsArray|Set-Content -LiteralPath (Join-Path $env:RUNNER_TEMP 'signed-host-matched.json')
}
foreach($name in @('electron','tauri')){
    $group=@($rows|Where-Object host -eq $name)
    Write-Host ("HOST MEDIAN: "+([pscustomobject]@{host=$name;visibleMs=($group|Sort-Object visibleMs)[1].visibleMs;interactiveMs=($group|Sort-Object interactiveMs)[1].interactiveMs;workingSetMiB=($group|Sort-Object workingSetMiB)[1].workingSetMiB;privateCommitMiB=($group|Sort-Object privateCommitMiB)[1].privateCommitMiB}|ConvertTo-Json -Compress))
}
