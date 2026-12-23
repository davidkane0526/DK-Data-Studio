$ErrorActionPreference='Stop'
if(-not $IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
   $env:GITHUB_REPOSITORY -ne 'davidkane0526/DK-Data-Studio' -or $env:GITHUB_REF -ne 'refs/heads/feat/tauri-rust-desktop'){
  throw 'Only a disposable GitHub-hosted Windows feature-branch runner may run this fixture.'
}
function Assert-NoReparse([string]$Path) {
  $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
  while($item){
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Proof path contains a reparse point.'}
    if($item -is [IO.FileInfo]){$item=$item.Directory}else{$item=$item.Parent}
  }
}
if(Get-Service -Name Tailscale -ErrorAction SilentlyContinue){throw 'Refuse a pre-existing Tailscale service.'}
foreach($rk in @('HKLM:\SOFTWARE\Tailscale','HKLM:\SOFTWARE\Policies\Tailscale',
    'HKLM:\SOFTWARE\WOW6432Node\Tailscale','HKLM:\SOFTWARE\WOW6432Node\Policies\Tailscale',
    'HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale','HKCU:\SOFTWARE\Tailscale','HKCU:\SOFTWARE\Policies\Tailscale')){
  if(Test-Path -LiteralPath $rk){throw 'Refuse pre-existing Tailscale registry settings or policy.'}
}
# Check loaded user hives, including SYSTEM and .DEFAULT if present.
# Do not load any hive or read policy values. An inaccessible hive is a blocker.
$hiveRoot=[Microsoft.Win32.RegistryKey]::OpenBaseKey(
  [Microsoft.Win32.RegistryHive]::Users,[Microsoft.Win32.RegistryView]::Registry64)
try{
  $loaded=@($hiveRoot.GetSubKeyNames())
  if($loaded.Count -lt 1){throw 'No loaded user hives were enumerable.'}
  foreach($hiveName in $loaded){
    if($hiveName.EndsWith('_Classes',[StringComparison]::OrdinalIgnoreCase)){continue}
    $hive=$hiveRoot.OpenSubKey($hiveName,$false)
    if($null -eq $hive){throw 'A loaded user hive could not be inspected.'}
    try{
      foreach($relative in @('Software\Tailscale','Software\Policies\Tailscale',
          'Software\WOW6432Node\Tailscale','Software\WOW6432Node\Policies\Tailscale')){
        $existing=$hive.OpenSubKey($relative,$false)
        if($null -ne $existing){
          $existing.Dispose()
          throw 'Refuse pre-existing Tailscale settings or policy in a loaded user hive.'
        }
      }
    }finally{$hive.Dispose()}
  }
}finally{$hiveRoot.Dispose()}
$profiles=@(Get-CimInstance Win32_UserProfile)
$stateRoots=@($env:ProgramData,$env:LOCALAPPDATA,$env:APPDATA,
  "$env:SystemRoot\System32\config\systemprofile\AppData\Local",
  "$env:SystemRoot\SysWOW64\config\systemprofile\AppData\Local")
foreach($profile in $profiles){
  if($profile.LocalPath){$stateRoots+=@((Join-Path $profile.LocalPath 'AppData\Local'),(Join-Path $profile.LocalPath 'AppData\Roaming'))}
}
foreach($dir in $stateRoots | Where-Object {$_} | Sort-Object -Unique){
  if(Test-Path -LiteralPath $dir){
    Assert-NoReparse $dir
    if(Get-ChildItem -LiteralPath $dir -Force -Filter 'Tailscale*'){throw 'Refuse pre-existing Tailscale state.'}
  }
}
foreach($name in @('TS_AUTHKEY','TS_AUTH_KEY','TAILSCALE_AUTHKEY','TAILSCALE_AUTH_KEY')){
  if(Test-Path "Env:$name"){throw 'Auth credentials are not allowed in this local-only proof.'}
}
$version='1.106.6'
$sha='9b7bef47bc3b6eb717118fc591413321eb0737c59b801c5347ec71dd25cab38b'
$url="https://pkgs.tailscale.com/stable/tailscale-setup-$version-amd64.msi"
$temp=Join-Path $env:RUNNER_TEMP ("dkds-tailscale-proof-"+[Guid]::NewGuid())
$bundle=Join-Path $temp "dkds-tailscale-$version.msi"
$runnerExe=(Get-Command pwsh -CommandType Application).Source
$name='dkprobe'+[Guid]::NewGuid().ToString('N').Substring(0,10)
$work=Join-Path $env:PUBLIC ("Documents\dkds-tailnet-proof-"+[Guid]::NewGuid())
$created=$false
$createdTemp=$false
$createdWork=$false
$sid=$null
$passed=$false
$installed=$false
$child=$null
$resultPath=$null
try{
    Assert-NoReparse $env:RUNNER_TEMP
    Assert-NoReparse (Join-Path $env:PUBLIC 'Documents')
    New-Item -ItemType Directory -Path $temp | Out-Null
    $createdTemp=$true
    Invoke-WebRequest -Uri $url -OutFile $bundle -MaximumRedirection 2 -TimeoutSec 100
    if((Get-FileHash -LiteralPath $bundle -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sha){throw 'Pinned MSI digest mismatch.'}
    $sig=Get-AuthenticodeSignature -LiteralPath $bundle
    if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo('SimpleName',$false) -notmatch '^Tailscale Inc\.?$'){
      throw 'MSI Authenticode publisher mismatch.'
    }
    $installed=$true
    $install=Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList @('/i',('"'+$bundle+'"'),'/quiet','/norestart','TS_WINUI=0') -Wait -PassThru
    if($install.ExitCode -ne 0){throw "Pinned MSI installation failed ($($install.ExitCode))."}
    (Get-Service -Name Tailscale).WaitForStatus('Running',[TimeSpan]::FromSeconds(35))
    New-Item -ItemType Directory -Path $work | Out-Null
    $createdWork=$true
    $probe=Join-Path $work 'Probe-UnauthenticatedTailscale.ps1'
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Probe-UnauthenticatedTailscale.ps1') -Destination $probe
    # New normal local principal, no Administrators membership, ACL edits,
    # auth key, Tailnet enrollment, policy changes or Serve configuration.
    $password=ConvertTo-SecureString ('Aa2!'+[Guid]::NewGuid().ToString('N')) -AsPlainText -Force
    $fixtureAccount=New-LocalUser -Name $name -Password $password -Description 'Disposable local Tailscale read proof'
    $created=$true
    $sid=$fixtureAccount.SID.Value
    $credential=[pscredential]::new("$env:COMPUTERNAME\$name",$password)
    $resultPath=Join-Path $env:PUBLIC ("Documents\dkds-tailnet-result-"+[Guid]::NewGuid()+".json")
    $argsChild=@('-NoLogo','-NoProfile','-NonInteractive','-File',('"'+$probe+'"'),'-ResultPath',('"'+$resultPath+'"'),'-ExpectedSemver',$version,'-DisposableRunner')
    $child=Start-Process -FilePath $runnerExe -Credential $credential -LoadUserProfile -WorkingDirectory $work -ArgumentList $argsChild -PassThru
    if(-not $child.WaitForExit(40000)){throw 'Unelevated proof timed out.'}
    if($child.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $resultPath)){throw 'Unelevated proof process failed before returning evidence.'}
    Assert-NoReparse $resultPath
    $f=[IO.File]::Open($resultPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
    try{
      if($f.Length -lt 2 -or $f.Length -gt 4096){throw 'Proof result is outside the allowed size.'}
      $bytes=[byte[]]::new([int]$f.Length)
      $f.ReadExactly($bytes)
      $raw=ConvertFrom-Json -InputObject ([Text.Encoding]::UTF8.GetString($bytes)) -AsHashtable
      if($raw -isnot [System.Collections.IDictionary]){throw 'Invalid JSON result shape.'}
    }catch{throw 'Proof result could not be read as bounded evidence.'
    }finally{$f.Dispose()}
    function Vetted($Value,[string[]]$Choices,[string]$Fallback) {
      if($Value -is [string] -and $Choices -ccontains $Value){return $Value}
      return $Fallback
    }
    $proof=[ordered]@{proof='local-unauthenticated-daemon-only';msiSha256=$sha;
      backendState=(Vetted $raw.backendState @('NeedsLogin','NoState','NeedsMachineAuth','Stopped','Starting','Running','InUseOtherUser') 'unknown');
      serveShape=(Vetted $raw.serveShape @('null','empty-object','nonempty') 'unknown');
      failure=(Vetted $raw.failure @('scm','process','status-http','status-transport','status-shape','not-clearly-disconnected','serve-http','serve-transport','serve-shape','generation','probe-exception','') 'unknown');
      exactVersion=$null}
    if($raw.exactVersion -is [string] -and $raw.exactVersion -cmatch ('^'+[regex]::Escape($version)+'(?:-[A-Za-z0-9.\-]{1,80})?$')){
      $proof.exactVersion=$raw.exactVersion
    }
    foreach($key in @('serviceQuery','processIdentity','statusPipe','servePipe','serveEtag','unregistered')){
      $proof[$key]=($raw[$key] -is [bool] -and $raw[$key])
    }
    foreach($key in @('statusCode','serveCode')){
      $v=$raw[$key]
      $proof[$key]=if(($v -is [long] -or $v -is [int]) -and $v -ge 100 -and $v -le 599){[int]$v}else{0}
    }
    foreach($key in @('strictStage','limitedStage')){
      $proof[$key]=Vetted $raw[$key] @('scm','open','creation','wait','exit-query','service-generation','matched') 'not-run'
    }
    foreach($key in @('strictError','limitedError')){
      $v=$raw[$key]
      $proof[$key]=if(($v -is [long] -or $v -is [int]) -and $v -ge 1 -and $v -le 65535){[int]$v}else{0}
    }
    $proof.limitedLiveness=Vetted $raw.limitedLiveness @('none','still-active','exited') 'not-run'
    $proof.diagnosticResult=Vetted $raw.diagnosticResult @('transport-failed','http-observed') 'not-run'
    $proof.diagnosticStatusPipe=($raw.diagnosticStatusPipe -is [bool] -and $raw.diagnosticStatusPipe)
    $dv=$raw.diagnosticStatusCode
    $proof.diagnosticStatusCode=if(($dv -is [long] -or $dv -is [int]) -and $dv -ge 100 -and $dv -le 599){[int]$dv}else{0}
    $passed=($raw.account -ceq 'standard' -and $raw.outcome -ceq 'local-read-pass' -and $proof.failure -ceq '' -and
      $proof.strictStage -ceq 'matched' -and $proof.serviceQuery -and $proof.processIdentity -and $proof.statusPipe -and $proof.servePipe -and $proof.unregistered -and
      $proof.statusCode -eq 200 -and $proof.serveCode -eq 200 -and $proof.exactVersion -and
      @('NeedsLogin','NoState') -ccontains $proof.backendState -and @('null','empty-object') -ccontains $proof.serveShape)
    $proof.outcome=if($passed){'local-read-pass'}else{'blocked'}
    $proof|ConvertTo-Json -Compress|Write-Host
    if(-not $passed){throw 'Unelevated/no-Tailnet-login witness incomplete; do not enable native release.'}
} finally{
    $cleanupFailed=$false
    if($child -and -not $child.HasExited){
      try{$child.Kill();if(-not $child.WaitForExit(10000)){$cleanupFailed=$true}}catch{$cleanupFailed=$true}
    }
    if($created -and (-not $child -or $child.HasExited)){
      try{
        $ownProfile=Get-CimInstance Win32_UserProfile -Filter "SID='$sid'"
        if($ownProfile){
          if($ownProfile.Loaded -or $ownProfile.Special){throw 'Fixture profile is still loaded or special.'}
          Assert-NoReparse $ownProfile.LocalPath
          $ownProfile|Remove-CimInstance -ErrorAction Stop
        }
      }catch{$cleanupFailed=$true}
      try{
        $ownAccount=Get-LocalUser -Name $name -ErrorAction Stop
        if($ownAccount.SID.Value -ne $sid){throw 'Fixture account identity changed.'}
        Remove-LocalUser -SID $ownAccount.SID -ErrorAction Stop
      }catch{$cleanupFailed=$true}
    }
    if($installed){
      try{
        $uninstall=Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList @('/x',('"'+$bundle+'"'),'/quiet','/norestart') -Wait -PassThru
        if($uninstall.ExitCode -ne 0 -or (Get-Service -Name Tailscale -ErrorAction SilentlyContinue)){$cleanupFailed=$true}
      }catch{$cleanupFailed=$true}
    }
    foreach($file in @($resultPath,$(if($createdWork){$probe}),$(if($createdTemp){$bundle}))){
      if($file -and (Test-Path -LiteralPath $file)){
        try{Assert-NoReparse $file; Remove-Item -LiteralPath $file -ErrorAction Stop}catch{$cleanupFailed=$true}
      }
    }
    foreach($dir in @($(if($createdWork){$work}),$(if($createdTemp){$temp}))){
      if($dir){
        try{
          Assert-NoReparse $dir
          if(Get-ChildItem -LiteralPath $dir -Force){throw 'Fixture directory contains unexpected entries.'}
          [IO.Directory]::Delete($dir,$false)
        }catch{$cleanupFailed=$true}
      }
    }
    if($cleanupFailed){throw 'Disposable fixture cleanup incomplete; evidence is not accepted.'}
}
if($passed){Write-Host 'DKDS_TAILSCALE_UNELEVATED_LOCAL_READ_ONLY_OK'}
