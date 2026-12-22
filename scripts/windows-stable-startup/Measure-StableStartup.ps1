param(
  [Parameter(Mandatory)][ValidateSet('DKDS','DKTS')][string]$Product,
  [Parameter(Mandatory)][ValidateRange(1,3)][int]$Pair,
  [Parameter(Mandatory)][switch]$DisposableRunner
)
$ErrorActionPreference='Stop'
if(!$DisposableRunner -or !$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
   $env:GITHUB_REPOSITORY -ne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){
  throw 'This benchmark may only run on a disposable GitHub-hosted Windows runner for the official DKDS repository.'
}
if([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'An interactive desktop session is required for genuine HWND measurements.'}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class VisibleElectronSurface {
  [StructLayout(LayoutKind.Sequential)] struct Rect {public int l,t,r,b;}
  delegate bool EnumProc(IntPtr hwnd,IntPtr param);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc e,IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint cmd);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint mode);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder cls,int n);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h,out Rect r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int value,int size);
  [DllImport("shell32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CommandLineToArgvW(string command,out int count);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr h);
  public static bool ExactProfileArgument(string command,string expected) {
    if(string.IsNullOrEmpty(command)||string.IsNullOrEmpty(expected))return false;
    int count;IntPtr argv=CommandLineToArgvW(command,out count);
    if(argv==IntPtr.Zero)return false;
    try {
      int seen=0;bool done=false;
      for(int i=1;i<count;i++){
        var arg=Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv,i*IntPtr.Size));
        if(arg==null)continue;
        if(arg=="--"){done=true;continue;}
        if(arg.Equals("--user-data-dir",StringComparison.OrdinalIgnoreCase))return false;
        if(!arg.StartsWith("--user-data-dir=",StringComparison.OrdinalIgnoreCase))continue;
        // Demand the exact equals-form originally sent to both entry points.
        if(done||!arg.Equals("--user-data-dir="+expected,StringComparison.Ordinal)||++seen!=1)return false;
      }
      return seen==1;
    }finally{LocalFree(argv);}
  }
  public class Item {public uint Pid;public long Hwnd;}
  public static Item[] Find(uint[] allowed) {
    var ids=new HashSet<uint>(allowed);var found=new List<Item>();
    EnumWindows((h,p)=>{
      uint id;GetWindowThreadProcessId(h,out id);
      if(!ids.Contains(id)||!IsWindowVisible(h)||IsIconic(h)||GetWindow(h,4)!=IntPtr.Zero||GetAncestor(h,2)!=h)return true;
      int cloaked;
      if(DwmGetWindowAttribute(h,14,out cloaked,4)!=0||cloaked!=0)return true;
      var cls=new StringBuilder(96);GetClassName(h,cls,cls.Capacity);
      if(cls.ToString()!="Chrome_WidgetWin_1")return true;
      Rect r;if(!GetClientRect(h,out r)||r.r-r.l<650||r.b-r.t<450)return true;
      found.Add(new Item{Pid=id,Hwnd=h.ToInt64()});return true;
    },IntPtr.Zero);
    return found.ToArray();
  }
}
'@

$releases=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'stable-releases.json')|ConvertFrom-Json -AsHashtable
$release=$releases[$Product]
$root=Join-Path $env:RUNNER_TEMP ("dk-start-bench-"+[Guid]::NewGuid().ToString('N'))
if($root -match '\s'){throw 'The temporary NSIS target must not contain whitespace.'}
New-Item -Path $root -ItemType Directory|Out-Null
$installRoot=Join-Path $root 'installed'
$script:known=[System.Collections.Generic.List[object]]::new()
$signature=@{}
$paths=@{}
function PathInside([string]$Path,[string]$Parent) {
    if(!$Path){return $false}
    $prefix=[IO.Path]::GetFullPath($Parent).TrimEnd('\')+'\'
    return [IO.Path]::GetFullPath($Path).StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)
}
function FreshProc([DateTime]$Earlier) {
    @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath,CreationDate,CommandLine |
        Where-Object {$_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $Earlier.AddSeconds(-1)})
}
function AbsoluteTime($Info) { $Info.CreationDate.ToUniversalTime() }
function GetPin([string]$kind) {
    $a=$release[$kind]
    $url="https://github.com/davidkane0526/$($release.repo)/releases/download/$($release.tag)/$($a.name)"
    $matches=@($meta.assets|Where-Object { $_.id -eq $a.id -and $_.name -ceq $a.name })
    if($matches.Count -ne 1){throw 'Pinned release asset ID/name mismatch.'}
    $one=$matches[0]
    if($one.browser_download_url -cne $url -or $one.size -ne $a.size -or $one.digest -cne "sha256:$($a.sha)"){
        throw 'Pinned release metadata mismatch.'
    }
    $path=Join-Path $root $a.name
    Invoke-WebRequest -Uri $url -OutFile $path -TimeoutSec 180 -MaximumRedirection 4
    if((Get-Item -LiteralPath $path).Length -ne $a.size -or
       (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $a.sha){
        throw 'Official asset download size or SHA256 mismatch.'
    }
    $signed=Get-AuthenticodeSignature -LiteralPath $path
    if($signed.Status -notin @('Valid','NotSigned')){throw 'Official asset has an invalid Authenticode signature.'}
    $thumb=if($signed.SignerCertificate){$signed.SignerCertificate.Thumbprint}else{$null}
    $signature[$kind]=@{status=[string]$signed.Status; thumbprint=$thumb}
    return $path
}
function Set-Profile([string]$Profile) {
    $orig=@{}
    foreach($key in @('APPDATA','LOCALAPPDATA','TEMP','TMP')){
        $orig[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
        $folder=Join-Path $Profile $(switch($key){'APPDATA'{'Roaming'} 'LOCALAPPDATA'{'Local'} default{'Temp'}})
        New-Item -Force -Path $folder -ItemType Directory|Out-Null
        [Environment]::SetEnvironmentVariable($key,$folder,'Process')
    }
    return $orig
}
function Restore-Profile($Original) {
    foreach($key in $Original.Keys){[Environment]::SetEnvironmentVariable($key,$Original[$key],'Process')}
}
function ProofImage([string]$Executable,[string]$kind,[string]$Temp) {
    if(!$Executable -or [IO.Path]::GetFileName($Executable) -notin $release.imageNames){return $false}
    $base=if($kind -eq 'portable'){$Temp}else{$installRoot}
    if(!(PathInside $Executable $base)){return $false}
    return $true
}
function Add-Owned($Process) {
    if($Process -and $Process.Id -gt 0){
        try{ $script:known.Add([pscustomobject]@{Id=$Process.Id;Start=$Process.StartTime.ToUniversalTime()}) }catch{}
    }
}
function Stop-Owned {
    foreach($saved in @($script:known)){
        try{
            $live=[Diagnostics.Process]::GetProcessById($saved.Id)
            if($live.StartTime.ToUniversalTime() -ne $saved.Start){continue}
            if(!$live.HasExited){$live.Kill($true);if(!$live.WaitForExit(7000)){throw 'Owned process did not stop.'}}
        }catch [ArgumentException]{}
    }
    $script:known.Clear()
}
function Sample([string]$kind) {
    $profile=Join-Path $root ("fresh-"+$kind)
    New-Item -Path $profile -ItemType Directory|Out-Null
    $original=Set-Profile $profile
    try{
        $temp=$env:TEMP
        $chrome=Join-Path $profile 'chromium'
        $binary=if($kind -eq 'portable'){$paths.portable}else{$installed.FullName}
        $since=[DateTime]::UtcNow
        $clock=[Diagnostics.Stopwatch]::StartNew()
        $outer=Start-Process -FilePath $binary -WorkingDirectory (Split-Path $binary) -ArgumentList @("--user-data-dir=$chrome") -PassThru
        Add-Owned $outer
        $tree=[Collections.Generic.HashSet[int]]::new()
        $null=$tree.Add($outer.Id)
        $firstMs=$null;$windowMs=$null;$mark=$null;$chosen=$null;$candidate=$null
        while($clock.Elapsed.TotalSeconds -lt 100){
            $rows=FreshProc $since
            # Repeated closure handles a nested launcher; the exact verified
            # main image must still be beneath this sample's installed/temp root.
            for($i=0;$i -lt 4;$i++){
                foreach($row in $rows){if($tree.Contains([int]$row.ParentProcessId)){$null=$tree.Add([int]$row.ProcessId)}}
            }
            $app=@($rows|Where-Object {
                $tree.Contains([int]$_.ProcessId) -and (ProofImage $_.ExecutablePath $kind $temp) -and $_.CommandLine -and $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s|$)'
            })
            if($app.Count -gt 1){throw 'Multiple same-scope Electron main processes; ambiguous benchmark.'}
            if($app.Count -eq 1){
                if($null -eq $firstMs){
                    $firstMs=[math]::Round($clock.Elapsed.TotalMilliseconds,1)
                    $candidate=$app[0]
                    Add-Owned (Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue)
                }
                if($candidate.ProcessId -ne $app[0].ProcessId -or (AbsoluteTime $candidate) -ne (AbsoluteTime $app[0])){
                    throw 'Main process generation changed before a stable visible window.'
                }
                if(![VisibleElectronSurface]::ExactProfileArgument($app[0].CommandLine,$chrome)){
                    throw "The official $kind inner Electron process did not receive the exact isolated --user-data-dir argument; comparison not controlled."
                }
                $surfaces=@([VisibleElectronSurface]::Find([uint[]]@($candidate.ProcessId)))
                if($surfaces.Count -gt 1){throw 'More than one plausible owned main window.'}
                if($surfaces.Count -eq 1){
                    if($mark -and $mark.Hwnd -eq $surfaces[0].Hwnd){
                        $windowMs=$mark.Ms
                        $chosen=$candidate
                        break
                    }
                    $mark=[pscustomobject]@{Hwnd=$surfaces[0].Hwnd;Ms=[math]::Round($clock.Elapsed.TotalMilliseconds,1)}
                }else{$mark=$null}
            }
            Start-Sleep -Milliseconds 85
        }
        if(!$chosen){throw 'No verified main Electron HWND within the bounded sample.'}
        # The marker above is first observation; verify version/content after
        # measurement so PE/asar reads do not warm either library pre-launch.
        $payload=Get-Item -LiteralPath $chosen.ExecutablePath
        $fileVersion=$payload.VersionInfo.ProductVersion
        if($fileVersion -notmatch ('^'+[regex]::Escape($release.version)+'(?:$|[.+-])')){throw 'Launched payload ProductVersion does not match stable release pin.'}
        $asar=Join-Path $payload.DirectoryName 'resources\app.asar'
        if(!(Test-Path -LiteralPath $asar -PathType Leaf)){throw 'Missing owned Electron app.asar payload.'}
        foreach($row in (FreshProc $since)){
            if($tree.Contains([int]$row.ProcessId) -and (PathInside $row.ExecutablePath $(if($kind -eq 'portable'){$temp}else{$installRoot}))){
                Add-Owned (Get-Process -Id $row.ProcessId -ErrorAction SilentlyContinue)
            }
        }
        [pscustomobject]@{
            mode=$kind;launcherToObservedHostMs=$firstMs;launcherToVisibleMainMs=$windowMs;
            observedHostToVisibleMainMs=[math]::Round($windowMs-$firstMs,1);
            processCreatedAfterLauncherMs=[math]::Max(0,[math]::Round(((AbsoluteTime $chosen)-$since).TotalMilliseconds,1));
            hostFromFreshPortableTemp=($kind -eq 'portable');
            verifiedExactInnerChromiumProfileArgument=$true;
            hostExeSha256=(Get-FileHash -LiteralPath $payload.FullName -Algorithm SHA256).Hash.ToLowerInvariant();
            appAsarSha256=(Get-FileHash -LiteralPath $asar -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }finally{Restore-Profile $original;Stop-Owned}
}
$api="https://api.github.com/repos/davidkane0526/$($release.repo)"
$headers=@{'Accept'='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28'}
$meta=Invoke-RestMethod -Uri "$api/releases/$($release.release)" -TimeoutSec 40 -Headers $headers
if($meta.id -ne $release.release -or $meta.tag_name -cne $release.tag -or $meta.target_commitish -cne $release.commit -or $meta.draft -isnot [bool] -or $meta.draft -ne $false -or $meta.prerelease -isnot [bool] -or $release.prerelease -isnot [bool] -or $meta.prerelease -ne $release.prerelease){
    throw 'Official pinned release identity mismatch.'
}
$tagRef=Invoke-RestMethod -Uri "$api/git/ref/tags/$($release.tag)" -TimeoutSec 40 -Headers $headers
if($tagRef.ref -cne "refs/tags/$($release.tag)" -or $tagRef.object.type -cne 'commit' -or $tagRef.object.sha -cne $release.commit){
    throw 'Official pinned release tag commit mismatch.'
}
$paths.portable=GetPin 'portable'
$paths.setup=GetPin 'setup'
if($signature.portable.status -cne $signature.setup.status -or
   ($signature.portable.status -ceq 'Valid' -and $signature.portable.thumbprint -cne $signature.setup.thumbprint)){
    throw 'Authenticode provenance differs between the two official assets.'
}
if($signature.portable.status -eq 'NotSigned'){
    Write-Warning 'Both official assets verified by release identity and pinned SHA256; neither carries an Authenticode signature.'
}

$installEnv=Set-Profile (Join-Path $root 'installer-profile')
try{
    $setupClock=[Diagnostics.Stopwatch]::StartNew()
    $setup=Start-Process -FilePath $paths.setup -WorkingDirectory $root -ArgumentList @('/S',"/D=$installRoot") -PassThru
    Add-Owned $setup
    if(!$setup.WaitForExit(150000) -or $setup.ExitCode -ne 0){throw 'Disposable silent Setup did not finish successfully.'}
    $setupMs=[math]::Round($setupClock.Elapsed.TotalMilliseconds,1)
}finally{Restore-Profile $installEnv;Stop-Owned}
if(!(Test-Path -LiteralPath $installRoot -PathType Container)){throw 'Setup did not honor the exact disposable destination.'}
$images=@(Get-ChildItem -LiteralPath $installRoot -File -Recurse -Filter '*.exe'|
    Where-Object {$_.Name -in $release.imageNames -and (Test-Path -LiteralPath (Join-Path $_.DirectoryName 'resources\app.asar') -PathType Leaf)})
if($images.Count -ne 1){throw 'Setup did not produce exactly one matching Electron executable.'}
$installed=$images[0]
if(@(Get-CimInstance Win32_Process -Property ExecutablePath|Where-Object {PathInside $_.ExecutablePath $installRoot}).Count -ne 0){
    throw 'Setup auto-launched a process; this is not an unlaunched Setup baseline.'
}
$defender=if(Get-Command Get-MpComputerStatus -ErrorAction SilentlyContinue){
    try{
        $s=Get-MpComputerStatus
        @{available=$true;antivirus=[bool]$s.AntivirusEnabled;realtime=[bool]$s.RealTimeProtectionEnabled}
    }catch{@{available=$false}}
}else{@{available=$false}}
$order=if($Pair -eq 2){@('setup','portable')}else{@('portable','setup')}
$measure=@(foreach($kind in $order){ Sample $kind })
$portable=@($measure|Where-Object mode -eq portable)[0]
$setup=@($measure|Where-Object mode -eq setup)[0]
$result=[ordered]@{
    product=$Product;version=$release.version;tag=$release.tag;pair=$Pair;order=$order;
    setupInstallMs=$setupMs;authenticodeStatus=$signature.portable.status;defender=$defender;
    identicalHostExe=($portable.hostExeSha256 -ceq $setup.hostExeSha256);
    identicalApplicationAsar=($portable.appAsarSha256 -ceq $setup.appAsarSha256);
    portableExtraVisibleMs=[math]::Round($portable.launcherToVisibleMainMs-$setup.launcherToVisibleMainMs,1);
    sample=$measure
}
$result|ConvertTo-Json -Depth 8 -Compress|Set-Content -Encoding utf8 -LiteralPath (Join-Path $root 'measurement.json')
$result|ConvertTo-Json -Depth 8 -Compress|Write-Host
"DK_STABLE_STARTUP_PAIRED_EVIDENCE_OK $Product $Pair"|Write-Host
$escaped=(Join-Path $root 'measurement.json')
"result=$escaped"|Add-Content -Encoding utf8 -LiteralPath $env:GITHUB_OUTPUT
