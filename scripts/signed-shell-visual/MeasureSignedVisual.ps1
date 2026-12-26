param([Parameter(Mandatory)][string]$Pins,[Parameter(Mandatory)][switch]$DisposableRunner)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if(!$DisposableRunner -or !$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
$config=Get-Content -Raw -LiteralPath $Pins | ConvertFrom-Json -AsHashtable
$root=Join-Path $env:RUNNER_TEMP ('signed-shell-visual-'+[Guid]::NewGuid().ToString('N'))
$output=Join-Path $env:RUNNER_TEMP 'signed-shell-visual-evidence'
if((Test-Path $root) -or (Test-Path $output) -or $root -match '\s'){throw 'Fresh isolated runner paths required'}
New-Item -ItemType Directory -Path @($root,$output)|Out-Null
$hostApi=Join-Path $PSScriptRoot 'ProbeSignedVisual.cjs'
$verifyTauri=Join-Path (Split-Path $PSScriptRoot) 'tauri-project-follower-native-input.ps1'
function Pick-Port{
  for($i=0;$i -lt 10;$i++){
    $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$listener.Start()
    try{$port=([Net.IPEndPoint]$listener.LocalEndpoint).Port}finally{$listener.Stop()}
    if($port -ge 49152 -and $port -le 65535){return $port}
  }
  throw 'No isolated loopback debugging port'
}
foreach($kind in @('electron','tauri')){
  $item=$config[$kind]
  if($item.url -cnotmatch '^https://github\.com/davidkane0526/DK-Data-Studio/releases/download/[A-Za-z0-9.-]+/[A-Za-z0-9.-]+\.exe$' -or $item.sha256 -cnotmatch '^[0-9a-f]{64}$' -or $item.size -le 0){throw 'Unreviewed release pin'}
  $slot=Join-Path $root $kind;$install=Join-Path $slot 'installed';$profile=Join-Path $slot 'profile'
  $roaming=Join-Path $slot 'roaming';$local=Join-Path $slot 'local';$setup=Join-Path $slot 'Setup.exe'
  New-Item -ItemType Directory -Path @($slot,$profile,$roaming,$local)|Out-Null
  Invoke-WebRequest -Uri $item.url -OutFile $setup -UseBasicParsing
  if((Get-Item $setup).Length -ne $item.size -or (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant() -cne $item.sha256){throw 'Exact signed installer bytes mismatch'}
  Write-Host "PASS exact immutable $kind signed release installer $($item.version), $($item.sha256)"
  $savedEnv=@{};foreach($name in @('APPDATA','LOCALAPPDATA','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')){$savedEnv[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
  $env:APPDATA=$roaming;$env:LOCALAPPDATA=$local
  $process=$null;$ownerExe=$null;$port=$null
  try{
    $p=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$install") -Wait -PassThru
    if($p.ExitCode -ne 0){throw 'Exact disposable installer failed'}
    $expected=Join-Path $install $item.exe
    if(!(Test-Path -LiteralPath $expected -PathType Leaf)){throw "Expected installed product executable missing: $($item.exe)"}
    $ownerExe=(Get-Item -LiteralPath $expected).FullName
    # Some NSIS variants start the installed app after setup. Retire ONLY
    # instances of this exact disposable path before opening isolated proof.
    Get-Process | Where-Object { try { $_.Path -ieq $ownerExe } catch { $false } } | ForEach-Object { $_.Kill();$_.WaitForExit() }
    $port=Pick-Port
    if($kind -eq 'tauri'){
      $env:WEBVIEW2_USER_DATA_FOLDER=$profile
      $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-address=127.0.0.1 --remote-debugging-port=$port"
      $args=@()
    }else{
      $args=@('--force-renderer-accessibility',"--remote-debugging-address=127.0.0.1","--remote-debugging-port=$port",("`"--user-data-dir=$profile`""))
    }
    $process=if($args.Count){Start-Process -FilePath $ownerExe -WorkingDirectory $install -ArgumentList $args -PassThru}else{Start-Process -FilePath $ownerExe -WorkingDirectory $install -PassThru}
    $deadline=[DateTime]::UtcNow.AddSeconds(55)
    do{
      if($process.HasExited){throw 'Signed product exited before actual visual proof'}
      Start-Sleep -Milliseconds 180
      $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
    }until($listeners.Count -gt 0 -or [DateTime]::UtcNow -gt $deadline)
    if($listeners.Count -eq 0){throw 'Installed signed product has no disposable visual loopback target'}
    if($kind -eq 'tauri'){
      pwsh -NoLogo -NoProfile -File $verifyTauri -OwnerPid $process.Id -Action VerifyDebugListener -Port $port -Profile $profile
      if($LASTEXITCODE -and $LASTEXITCODE -ne 0){throw 'WebView listener exact owner/profile check failed'}
    }else{
      foreach($listener in $listeners){
        if($listener.OwningProcess -ne $process.Id -or $listener.LocalAddress -notin @('127.0.0.1','::1')){throw 'Electron visual target not loopback-owned by exact disposable process'}
      }
    }
    node $hostApi $kind $port $process.Id $output
    if($LASTEXITCODE -ne 0){throw 'Native visual proof failed'}
  }finally{
    if($process -and !$process.HasExited -and $process.Path -ieq $ownerExe){$process.Kill();$process.WaitForExit()}
    foreach($name in $savedEnv.Keys){[Environment]::SetEnvironmentVariable($name,$savedEnv[$name],'Process')}
    if($port){
      for($i=0;$i -lt 20;$i++){if(!(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)){break};Start-Sleep -Milliseconds 200}
      if(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue){throw 'Disposable proof listener did not close'}
    }
  }
}
node (Join-Path $PSScriptRoot 'CompareSignedVisual.cjs') $output
if($LASTEXITCODE -ne 0){throw 'Matched signed viewport/condition evidence failed'}
