param([Parameter(Mandatory)][string]$Pins,[Parameter(Mandatory)][ValidateSet('dkds-electron','dkds-tauri','dkts-electron','dkts-tauri')][string]$Variant,[Parameter(Mandatory)][switch]$DisposableRunner)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if(!$DisposableRunner -or !$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
$config=Get-Content -Raw -LiteralPath $Pins | ConvertFrom-Json -AsHashtable
$root=Join-Path $env:RUNNER_TEMP ('synthetic-data-ui-audit-'+[Guid]::NewGuid().ToString('N'))
$output=Join-Path $env:RUNNER_TEMP 'synthetic-data-ui-audit-evidence'
if((Test-Path $root) -or (Test-Path $output) -or $root -match '\s'){throw 'Fresh isolated runner paths required'}
New-Item -ItemType Directory -Path @($root,$output)|Out-Null
$csv=Join-Path $root 'DKDS-Synthetic-Control-Audit.csv'
$text=(@('audit_x,audit_y','0,0','1,1','2,4','3,9','4,16','') -join [char]10)
[IO.File]::WriteAllText($csv,$text,[Text.UTF8Encoding]::new($false))
Write-Host "Synthetic five-row CSV SHA256=$((Get-FileHash -LiteralPath $csv -Algorithm SHA256).Hash.ToLowerInvariant())"
foreach($selected in @($Variant)){
  $item=$config[$selected];$kind=$item.kind;$product=$item.product
  if($selected -cne ($product+'-'+$kind)){throw 'Exact selected release identity is required'}
  if($item.url -cnotmatch '^https://github\.com/davidkane0526/(DK-Test-Studio|DK-Data-Studio)/releases/download/[A-Za-z0-9.-]+/[A-Za-z0-9.-]+\.exe$' -or $item.sha256 -cnotmatch '^[0-9a-f]{64}$' -or $item.size -le 0){throw 'Unreviewed release pin'}
  $slot=Join-Path $root $selected;$install=Join-Path $slot 'installed';$profile=Join-Path $slot 'profile'
  $roaming=Join-Path $slot 'roaming';$local=Join-Path $slot 'local';$setup=Join-Path $slot 'Setup.exe'
  New-Item -ItemType Directory -Path @($slot,$profile,$roaming,$local)|Out-Null
  Invoke-WebRequest -Uri $item.url -OutFile $setup -UseBasicParsing
  if((Get-Item $setup).Length -ne $item.size -or (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant() -cne $item.sha256){throw 'Exact signed installer bytes mismatch'}
  Write-Host "PASS exact immutable $selected signed release installer $($item.version), $($item.sha256)"
  $savedEnv=@{};foreach($name in @('APPDATA','LOCALAPPDATA','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')){$savedEnv[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
  $env:APPDATA=$roaming;$env:LOCALAPPDATA=$local
  # The signed-release Tauri build legitimately exposes no CDP listener.
  # Both real installs are tested identically through Windows UIA and foreground capture.
  Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
  if($kind -eq 'tauri'){$env:WEBVIEW2_USER_DATA_FOLDER=$profile}
  $item|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $output "$selected-pin.json") -Encoding utf8
  $process=$null;$ownerExe=$null
  try{
    $p=Start-Process -FilePath $setup -ArgumentList @('/S',"/D=$install") -Wait -PassThru
    if($p.ExitCode -ne 0){throw 'Exact disposable installer failed'}
    $expected=Join-Path $install $item.exe
    if(!(Test-Path -LiteralPath $expected -PathType Leaf)){throw "Expected installed product executable missing: $($item.exe)"}
    $ownerExe=(Get-Item -LiteralPath $expected).FullName
    Get-Process | Where-Object {try {$_.Path -ieq $ownerExe}catch{$false}} | ForEach-Object {$_.Kill();$_.WaitForExit()}
    $args=if($kind -eq 'electron'){@("--user-data-dir=$profile")}else{@()}
    $process=if($args.Count){Start-Process -FilePath $ownerExe -WorkingDirectory $install -ArgumentList $args -PassThru}else{Start-Process -FilePath $ownerExe -WorkingDirectory $install -PassThru}
    pwsh -NoLogo -NoProfile -File (Join-Path $PSScriptRoot 'ProbePhysicalVisual.ps1') -Product $product -Kind $kind -OwnerPid $process.Id -Out $output -Csv $csv
    if($LASTEXITCODE -ne 0){throw 'Actual signed native UIA visual proof failed'}
  }finally{
    if($process -and !$process.HasExited -and $process.Path -ieq $ownerExe){$process.Kill();$process.WaitForExit()}
    foreach($name in $savedEnv.Keys){[Environment]::SetEnvironmentVariable($name,$savedEnv[$name],'Process')}
  }
}
