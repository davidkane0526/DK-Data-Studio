$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if(!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:GITHUB_REPOSITORY -cne 'davidkane0526/DK-Data-Studio' -or !$env:RUNNER_TEMP){throw 'Disposable hosted Windows only.'}
foreach($name in @('TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PATH','TAURI_SIGNING_PRIVATE_KEY_PASSWORD')){if(Test-Path "Env:$name"){throw 'Do not provide private signing material to UI proof'}}
$evidence=Join-Path $env:RUNNER_TEMP 'tauri-update-menu-evidence'
if(Test-Path $evidence){throw 'Expected fresh evidence directory'}
New-Item -ItemType Directory -Path $evidence|Out-Null
$root=Join-Path $env:RUNNER_TEMP ('tauri-update-menu-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root|Out-Null
$env:DKDS_TAURI_TOP_PREVIEW='1'
Remove-Item Env:DKDS_TAURI_OFFICIAL_HOT_MAIN -ErrorAction SilentlyContinue
npm install --ignore-scripts --no-package-lock --no-audit --no-fund
node --test tests/tauri-preview-update-host.test.cjs
node scripts/prepare-tauri-desktop.cjs
node scripts/tauri-update-menu-proof/css-computed.cjs
rustup toolchain install stable --profile minimal
$features='custom-protocol,experimental-top,preview-updater,native-project-sharing,native-window-recording-internal,paired-peer'
$officialPub=(Resolve-Path 'updates/tauri-preview/signing-public-key.pub').Path
foreach($mode in @('unsupported','enabled')){
  if($mode -eq 'unsupported'){
    Remove-Item Env:TAURI_CONFIG -ErrorAction SilentlyContinue
  }else{
    # Same already-public official key and exact existing signed channel config.
    # This is an unsigned, nonshipping app built ONLY for UI observation.
    $env:TAURI_CONFIG=node -e 'const api=require("./scripts/tauri-preview-update-channel.cjs");process.stdout.write(JSON.stringify(api.overlay({releaseVersion:"0.1.51",publicKeyFile:process.argv[1]})))' $officialPub
  }
  cargo +stable build --locked --release --manifest-path src-tauri/Cargo.toml --features $features
  $native=(Resolve-Path 'src-tauri/target/release/dkds-tauri-desktop.exe').Path
  $slot=Join-Path $root $mode;$roaming=Join-Path $slot 'roaming';$local=Join-Path $slot 'local';$profile=Join-Path $slot 'profile';$out=Join-Path $evidence $mode
  New-Item -ItemType Directory -Path @($slot,$roaming,$local,$profile,$out)|Out-Null
  $exe=Join-Path $slot 'dkds-tauri-desktop.exe'
  Copy-Item -LiteralPath $native -Destination $exe
  $saved=@{};foreach($name in @('APPDATA','LOCALAPPDATA','WEBVIEW2_USER_DATA_FOLDER','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS')){$saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
  $env:APPDATA=$roaming;$env:LOCALAPPDATA=$local;$env:WEBVIEW2_USER_DATA_FOLDER=$profile
  Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
  $process=$null
  try{
    $process=Start-Process -FilePath $exe -WorkingDirectory $slot -PassThru
    pwsh -NoLogo -NoProfile -File (Join-Path $PSScriptRoot 'ProbeTauriUpdateMenu.ps1') -OwnerPid $process.Id -Expected $mode -Out $out
    if($LASTEXITCODE -ne 0){throw "Native update menu $mode proof failed"}
  }finally{
    if($process -and !$process.HasExited -and $process.Path -ieq $exe){$process.Kill();$process.WaitForExit()}
    foreach($name in $saved.Keys){[Environment]::SetEnvironmentVariable($name,$saved[$name],'Process')}
  }
}
Remove-Item Env:TAURI_CONFIG -ErrorAction SilentlyContinue
Write-Host 'PASS both official-public-key-configured and unsupported actual native UI, no signing/release/install.'
