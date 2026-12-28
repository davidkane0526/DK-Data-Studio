$ErrorActionPreference='Stop';trap {Write-Host ('STUDY ERROR: '+$_.Exception.Message);Write-Host $_.ScriptStackTrace;throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/installed-et-matched' -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Disposable hosted interactive fixture only'}
$p=(Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'pins.json')|ConvertFrom-Json).tauri
if($p.version -cne '0.1.61' -or $p.commit -cne '0b122f547b70ca25a43062f118d7e59d72b60b98'){throw 'Only exact public .61'}
$repo='davidkane0526/DK-Data-Studio';$root=Join-Path $env:RUNNER_TEMP ('dkds-firstshow-'+[guid]::NewGuid().ToString('N'))
if($root -match '\s'){throw 'NSIS /D fixture directory may not contain spaces'}
New-Item -ItemType Directory -Path $root|Out-Null
$possible=@([Environment]::GetFolderPath('LocalApplicationData'),[Environment]::GetFolderPath('ApplicationData'))|ForEach-Object {Join-Path $_ 'com.dk.datastudio.tauripreview'}|Select-Object -Unique
foreach($path in $possible){if(Test-Path -LiteralPath $path){throw 'Existing non-study app profile; refusing to move it'}}
if(@(Get-Process -Name 'dkds-tauri-desktop' -ErrorAction SilentlyContinue).Count){throw 'DKDS already running'}
Add-Type -Path (Join-Path $PSScriptRoot 'TauriFirstShowObserver.cs')
$release=Invoke-RestMethod "https://api.github.com/repos/$repo/releases/$($p.release)" -TimeoutSec 45
if($release.draft -or $release.id -ne $p.release -or $release.tag_name -cne $p.tag -or $release.target_commitish -cne $p.commit){throw 'Official release mismatch'}
function Asset([long]$id,[string]$name,[long]$size,[string]$sha){
    $a=@($release.assets|Where-Object {$_.id -eq $id -and $_.name -ceq $name});$url="https://github.com/$repo/releases/download/$($p.tag)/$name"
    if($a.Count -ne 1 -or $a[0].browser_download_url -cne $url -or $a[0].digest -cne "sha256:$sha" -or $a[0].size -ne $size){throw 'Missing exact released asset'}
    $f=Join-Path $root $name;Invoke-WebRequest $url -OutFile $f -MaximumRedirection 4 -TimeoutSec 180
    if((Get-Item -LiteralPath $f).Length -ne $size -or (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha){throw 'Wrong bytes'}
    return $f
}
$installer=Asset $p.asset $p.name $p.size $p.sha
$sig=Asset $p.sigAsset ($p.name+'.sig') $p.sigSize $p.sigSha
& cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- updates/tauri-preview/signing-public-key.pub $sig $installer $p.version
if($LASTEXITCODE -ne 0){throw 'Wrong app update signature/version'}
$sys=Get-CimInstance Win32_ComputerSystem;$cpu=Get-CimInstance -ClassName Win32_Processor|Select-Object -First 1
Write-Host ("FIRST SHOW MACHINE: "+([pscustomobject]@{image="$env:ImageOS/$env:ImageVersion";os=[Environment]::OSVersion.Version.ToString();cpu=$cpu.Name;cores=[Environment]::ProcessorCount;ramGiB=[math]::Round($sys.TotalPhysicalMemory/1GB,1);diagnostics=$true;pageCacheFlushed=$false}|ConvertTo-Json -Compress))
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
        if($child.Path -ine $installed.ex -or (Get-Item $installed.ex).VersionInfo.ProductVersion -notmatch '^0\.1\.61(?:$|[.+-])'){throw 'Wrong installed payload identity'}
        $native=@{};$web=@{};$epoch=$null
        $nativeAllow=@('rust-entry','before-tauri-run','host-setup','entry-navigation','custom-frame-shown','fallback-frame-shown','workspace-ready','native-cover-shown','native-cover-cleared','tauri-builder-returned')
        $webAllow=@('web-js-entry','web-builtin-start','web-builtin-end','web-external-start','web-external-end','web-critical-activation-end','web-super-selection-end','web-activation-end','web-snapshot-end','web-project-mounted','web-first-render-start','web-first-render-end','web-workspace-ready')
        foreach($line in ((Read-LiveTrace $tracePath) -split "\r?\n")){
            $f=$line -split "`t";if($f.Count -ne 3 -or $f[1] -notmatch '^\d+$' -or $f[2] -notmatch '^\d+$'){continue}
            if($f[0] -eq 'rust-entry'){$epoch=[long]$f[2]};if($f[0] -in $nativeAllow){$native[$f[0]]=[long]$f[1]}elseif($f[0] -in $webAllow){$web[$f[0]]=[long]$f[1]}
        }
        if($null -eq $epoch -or !$native.ContainsKey('before-tauri-run') -or !$native.ContainsKey('host-setup') -or !$native.ContainsKey('entry-navigation') -or !$native.ContainsKey('workspace-ready') -or (!$native.ContainsKey('custom-frame-shown') -and !$native.ContainsKey('fallback-frame-shown')) -or !$web.ContainsKey('web-workspace-ready')){throw 'Incomplete released-binary stage trace'}
        $version=$null;$webs=@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property ProcessId,ExecutablePath,CommandLine|Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($browser,[StringComparison]::OrdinalIgnoreCase) -ge 0})
        if($webs.Count -gt 0 -and $webs[0].ExecutablePath){$version=(Get-Item $webs[0].ExecutablePath).VersionInfo.ProductVersion}
        if(!(Test-Path -LiteralPath $browser) -or @(Get-ChildItem -LiteralPath $browser -Force).Count -eq 0){throw 'No actual WebView2 profile write'}
        $row=[pscustomobject]@{label=$label;profile=$profileName;reused=$reuse;msFromInstallToLaunch=($observer.StartUnixMs-$installed.completed.ToUnixTimeMilliseconds());osProcessStartMs=$observer.ProcessOsStartMs;firstImageObservedMs=$observer.ImageSeenMs;startProcessReturnedMs=$startReturned;rustEntryWallMs=($epoch-$observer.StartUnixMs);firstWebViewOsMs=$observer.WebViewOsFirstMs;firstWebViewObservedMs=$observer.WebViewFirstMs;threeWebViewChildrenMs=$observer.WebViewThreeMs;webViewProcessesAtWindow=$observer.WebViewChildrenAtShow;webViewVersion=$version;firstWindowMs=$observer.FirstVisibleMs;workspaceObservedMs=$readyObserved;nativeRelativeToRustMs=$native;webDocumentRelativeMs=$web;rootCpuMsAtShow=$observer.RootCpuMsAtShow;rootReadBytesAtShow=$observer.RootReadBytesAtShow;rootWriteBytesAtShow=$observer.RootWriteBytesAtShow;ambientBeforeShow=$observer.OtherUntilShow;sampleCount=$observer.Samples;maxObserverGapMs=$observer.MaxPollGapMs}
        if(!$child.CloseMainWindow() -or !$child.WaitForExit(20000) -or $child.ExitCode -ne 0){throw 'Exact installed app failed to close normally'}
        $edgeDeadline=[Diagnostics.Stopwatch]::StartNew();$left=1
        do{$left=@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property CommandLine|Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($browser,[StringComparison]::OrdinalIgnoreCase) -ge 0}).Count;if($left){Start-Sleep -Milliseconds 200}}while($left -and $edgeDeadline.Elapsed.TotalSeconds -lt 25)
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
