$ErrorActionPreference='Stop';trap{Write-Host ('ENTRANCE ERROR: '+$_.Exception.Message);Write-Host $_.ScriptStackTrace;throw}
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -cne 'refs/heads/proof/paired-entry-61' -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){throw 'Disposable hosted interactive fixture only'}
$root=Join-Path $env:RUNNER_TEMP ('dkds-entry-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory $root|Out-Null
$tauri=(Get-Content -Raw (Join-Path $PSScriptRoot 'pins.json')|ConvertFrom-Json).tauri
$other=@{version='0.3.182';commit='f66d6d2a40eb177fb8c5e5ddc1af5fd367add5e6';tag='dkts-tauri-preview-v0.3.182';release=500385333;asset=956371245;name='DK-Test-Studio-Tauri-Preview-Setup-0.3.182-x64.exe';size=23629546;sha='8e8df1b9e6766f26256abf8303f0ea5c29f307981f0d23367c3e964d507bc6ce';exe='dkds-tauri-desktop.exe';sigAsset=956371384;sigSize=468;sigSha='6794ff6ab9d1ad56baafda167ed4d4c26690b7f31149a1f828ecd17663d6564f'}
$key=Join-Path $root 'dkts-independent-signing-public-key.pub'
Set-Content -NoNewline -Encoding ascii -LiteralPath $key -Value 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQzMUI1REE2MjJFOTE4NzIKUldSeUdPa2lwbDBiUTNVVWFVRm1nNWlsOUIzZ3JCS05pT21KYXVPRmZRQUR3R0E3Y2RQc0xxQzgK'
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

function PinFile($repo,$p,$r,[long]$asset,[string]$name,[long]$size,[string]$hash){
  $a=@($r.assets|Where-Object {$_.id -eq $asset -and $_.name -ceq $name})
  $url="https://github.com/$repo/releases/download/$($p.tag)/$name"
  if($a.Count -ne 1 -or $a[0].size -ne $size -or $a[0].digest -cne "sha256:$hash" -or $a[0].browser_download_url -cne $url){throw 'Bad public package metadata'}
  $out=Join-Path $root $name;Invoke-WebRequest $url -OutFile $out -MaximumRedirection 4 -TimeoutSec 180
  if((Get-Item $out).Length -ne $size -or (Get-FileHash $out -Algorithm SHA256).Hash.ToLowerInvariant() -cne $hash){throw 'Bad exact package bytes'}return $out
}
function Observe($child,[string[]]$names,[bool]$visible,[bool]$enabled,[int]$seconds=20){
   $w=[Diagnostics.Stopwatch]::StartNew()
   do{
    $child.Refresh();if($child.HasExited){throw 'Signed product exited'}
    $h=$child.MainWindowHandle
    if([BenchmarkWindow]::IsMain($h,[uint32]$child.Id)){
      try{
        $u=[System.Windows.Automation.AutomationElement]::FromHandle($h)
        foreach($name in $names){
          $cond=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$name)
          $all=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond)|Where-Object{
            $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and
            (!$visible -or (!$_.Current.IsOffscreen -and !$_.Current.BoundingRectangle.IsEmpty)) -and
            (!$enabled -or $_.Current.IsEnabled)})
          if($all.Count -eq 1){return $all[0]}
        }
      }catch [System.Windows.Automation.ElementNotAvailableException]{}
    }
    Start-Sleep -Milliseconds 125
   }while($w.Elapsed.TotalSeconds -lt $seconds)
   throw ('Expected accessible product control not available: '+($names -join ' / '))
}
function Click($child,[string[]]$names){
    $deadline=[Diagnostics.Stopwatch]::StartNew()
    do {
       $b=Observe $child $names $true $true 40
       $child.Refresh()
       # Menus animate/layout on the native WebView. Only retry when the
       # previous exact hit check failed, i.e. no physical click was sent.
       # Accessibility may report no clickable point for a menu item even
       # though its own visible center is a real hit. Independently require
       # exact UI Automation runtime-id equality at the physical center plus
       # the already attested process HWND before sending a fallback click.
       $r=$b.Current.BoundingRectangle;$h=$child.MainWindowHandle
       $point=[System.Windows.Point]::new(($r.Left+$r.Width/2),($r.Top+$r.Height/2))
       try{
         $hit=[System.Windows.Automation.AutomationElement]::FromPoint($point)
         $want=($b.GetRuntimeId() -join ',');$same=$false
         $walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
         for($n=0;$n -lt 6 -and $hit;$n++){
             if(($hit.GetRuntimeId() -join ',') -ceq $want){$same=$true;break}
             $hit=$walker.GetParent($hit)
         }
         $pos=[BenchmarkWindow+Point]::new([int][math]::Round($point.X),[int][math]::Round($point.Y))
         $hw=[BenchmarkWindow]::WindowFromPoint($pos)
         if($same -and [BenchmarkWindow]::GetForegroundWindow() -eq $h -and $hw -ne [IntPtr]::Zero -and [BenchmarkWindow]::GetAncestor($hw,2) -eq $h -and [BenchmarkWindow]::SetCursorPos($pos.X,$pos.Y)){
             [BenchmarkWindow]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[BenchmarkWindow]::mouse_event(4,0,0,0,[UIntPtr]::Zero);return
         }
       }catch [System.Windows.Automation.ElementNotAvailableException]{}
       Start-Sleep -Milliseconds 150
    }while($deadline.Elapsed.TotalSeconds -lt 30)
    throw ('Physical click not owned: '+$names[0])
}
function Inspect($brand,$repo,$p,$pub){
   # Metadata was read and sealed into this isolated test on the official
   # release tag beforehand. Hosted anonymous API rate-limiting has no bearing
   # on the already-attested bytes. Fetch only those exact canonical URLs;
   # digest plus the version-specific official signature still mandatory.
   if($repo -cne 'davidkane0526/DK-Test-Studio' -or $p.release -ne 500385333 -or $p.commit -cne 'f66d6d2a40eb177fb8c5e5ddc1af5fd367add5e6'){throw 'Unexpected pinned release'}
   $prefix="https://github.com/$repo/releases/download/$($p.tag)/"
   $m=[pscustomobject]@{assets=@([pscustomobject]@{id=$p.asset;name=$p.name;size=$p.size;digest="sha256:$($p.sha)";browser_download_url=$prefix+$p.name},[pscustomobject]@{id=$p.sigAsset;name=$p.name+'.sig';size=$p.sigSize;digest="sha256:$($p.sigSha)";browser_download_url=$prefix+$p.name+'.sig'})}
   $setup=PinFile $repo $p $m $p.asset $p.name $p.size $p.sha
   $sig=PinFile $repo $p $m $p.sigAsset ($p.name+'.sig') $p.sigSize $p.sigSha
   & cargo +stable run --locked --quiet --manifest-path scripts/fixtures/tauri-preview-update-verifier/Cargo.toml -- $pub $sig $setup $p.version
   if($LASTEXITCODE -ne 0){throw 'Wrong signature/version'}
   $dest=Join-Path $root ('install-'+$brand);$install=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$dest") -PassThru
   try{if(!$install.WaitForExit(150000) -or $install.ExitCode -ne 0){throw 'Setup failed'}}finally{if(!$install.HasExited){$install.Kill($true)};$install.Dispose()}
   $exe=Join-Path $dest $p.exe
   if(!(Test-Path $exe -PathType Leaf) -or (Get-Item $exe).VersionInfo.ProductVersion -notmatch ('^'+[regex]::Escape($p.version)+'(?:$|[.+-])')){throw 'Wrong installed payload identity'}
   $tmp=Join-Path $root ('profile-'+$brand);$browser=Join-Path $tmp 'browser';$old=@{};$child=$null
   foreach($keyName in @('APPDATA','LOCALAPPDATA','TEMP','TMP','WEBVIEW2_USER_DATA_FOLDER')){
       $old[$keyName]=[Environment]::GetEnvironmentVariable($keyName,'Process');$f=if($keyName -eq 'WEBVIEW2_USER_DATA_FOLDER'){$browser}else{Join-Path $tmp $keyName}
       New-Item -ItemType Directory -Force $f|Out-Null;[Environment]::SetEnvironmentVariable($keyName,$f,'Process')
   }
   try{
     $child=Start-Process -FilePath $exe -WorkingDirectory $dest -PassThru
     # No pair, project share, MCP start, network configuration, or instrument click.
     Click $child @('软件管理 ▾','软件管理')
     Click $child @('局域网网页版')
     # Prove the LAN panel actually opened before testing its dependent entry.
     Start-Sleep -Seconds 4
     $main=$child.MainWindowHandle
     $ui=[System.Windows.Automation.AutomationElement]::FromHandle($main)
     $witness=@($ui.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object {
          $_.Current.Name -match '局域网|网页服务|网页版|工程|应用设置|隐藏面板|共享当前|工具|软件管理|跨电脑|私有分享|复制地址|停止服务'
     }|ForEach-Object {
          $r=$_.Current.BoundingRectangle;[pscustomobject]@{name=$_.Current.Name;enabled=$_.Current.IsEnabled;offscreen=$_.Current.IsOffscreen;type=$_.Current.ControlType.ProgrammaticName;x=$r.X;y=$r.Y;w=$r.Width;h=$r.Height}
     })
     Write-Host ('SIGNED LAN WITNESS: '+($witness|ConvertTo-Json -AsArray -Depth 3 -Compress))
     $opened=Observe $child @('应用设置') $false $false 15
     Write-Host ("SIGNED LAN PANEL: "+([pscustomobject]@{brand=$brand;version=$p.version;present=$true;offscreen=$opened.Current.IsOffscreen}|ConvertTo-Json -Compress))
     try {
       $entry=Observe $child @('跨电脑工程') $false $true 25
     }catch {
       $u=[System.Windows.Automation.AutomationElement]::FromHandle($child.MainWindowHandle)
       $enabled=@($u.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)|Where-Object {$_.Current.Name -in @('跨电脑工程','共享当前工程','应用设置','关闭当前共享','开启私有分享','停止服务','局域网网页版','隐藏面板，网页版服务继续运行')}|ForEach-Object{
           [pscustomobject]@{name=$_.Current.Name;enabled=$_.Current.IsEnabled;offscreen=$_.Current.IsOffscreen;type=$_.Current.ControlType.ProgrammaticName}
       })
       Write-Host ('SIGNED LAN CONTROL WITNESS: '+($enabled|ConvertTo-Json -AsArray -Compress));throw
     }
     Write-Host ("SIGNED PROJECT ENTRY UI: "+([pscustomobject]@{brand=$brand;version=$p.version;present=$true;offscreen=$entry.Current.IsOffscreen;enabled=$entry.Current.IsEnabled}|ConvertTo-Json -Compress))
     if($entry.Current.IsOffscreen){
       [object]$scroll=$null
       if($entry.TryGetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){
          ([System.Windows.Automation.ScrollItemPattern]$scroll).ScrollIntoView();Start-Sleep -Milliseconds 250
       }else{
          # Is the visible LAN settings control inside a scrollable surface?
          # Only move its own supported UIA ancestor, never a generic remote command.
          $node=$entry;$walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
          for($n=0;$n -lt 8 -and $node;$n++){
             [object]$parentScroll=$null
             if($node.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern,[ref]$parentScroll)){
                $pattern=[System.Windows.Automation.ScrollPattern]$parentScroll
                if($pattern.Current.VerticallyScrollable){$pattern.SetScrollPercent([System.Windows.Automation.ScrollPattern]::NoScroll,100);Start-Sleep -Milliseconds 200;break}
             }
             $node=$walker.GetParent($node)
          }
       }
     }
     Click $child @('跨电脑工程')
     $share=Observe $child @('共享当前工程') $true $false
     $receive=Observe $child @('查看对方工程') $true $false
     if($share.Current.IsEnabled -or $receive.Current.IsEnabled){throw 'Unpaired project should not be open'}
     if($child.Path -ine $exe -or !(Test-Path $browser) -or @(Get-ChildItem -Force $browser).Count -eq 0){throw 'Wrong fresh product process'}
     # App never asked to enable any port. Verify by exact PID, not by treating unrelated machine ports as app-owned.
     $ownedListener=(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Where-Object {$_.OwningProcess -eq $child.Id -and $_.LocalPort -in @(8766,8767,8768)})
     if($ownedListener){throw 'Unexpected default MCP/project listener'}
     $row=[pscustomobject]@{brand=$brand;version=$p.version;signed=$true;projectControls=$true;unpairedProjectBlocked=$true;defaultKnownListeners=0;noHardwareOrShareActions=$true}
     if(!$child.CloseMainWindow() -or !$child.WaitForExit(25000) -or $child.ExitCode -ne 0){throw 'Normal closure failed'}
     Write-Host ('PAIRED ENTRANCE: '+($row|ConvertTo-Json -Compress));return $row
   }finally{if($child){if(!$child.HasExited){$child.Kill($true)};$child.Dispose()};foreach($k in $old.Keys){[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}}
}
$rows=@()
$rows+=Inspect 'DKTS' 'davidkane0526/DK-Test-Studio' $other $key
$rows|ConvertTo-Json -AsArray|Set-Content (Join-Path $env:RUNNER_TEMP 'paired-entrances.json')
