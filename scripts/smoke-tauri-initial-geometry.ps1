param(
  [Parameter(Mandatory=$true)][string]$Executable,
  [switch]$RequireCover,
  [int]$WaitSeconds=65
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Executable).Path
$oldProbe=$env:DKDS_GEOMETRY_PROBE
$env:DKDS_GEOMETRY_PROBE='1'
$isolated=Join-Path $env:RUNNER_TEMP ('dkds-geometry-'+[guid]::NewGuid())
New-Item -ItemType Directory -Path $isolated | Out-Null
$oldData=$env:WEBVIEW2_USER_DATA_FOLDER
$oldQa=$env:DKDS_TOP_QA_DIR
$oldPhase=$env:DKDS_TOP_QA_PHASE
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $isolated 'webview'
$env:DKDS_TOP_QA_DIR=Join-Path $isolated 'native-zip-fixture'
$env:DKDS_TOP_QA_PHASE='startup-profile'
New-Item -ItemType Directory -Path $env:DKDS_TOP_QA_DIR | Out-Null
$proc=$null
try {
  $proc=Start-Process -FilePath $exe -ArgumentList '--diagnose-startup' -PassThru
  $trace=Join-Path ([IO.Path]::GetTempPath()) "dkds-startup-$($proc.Id).tsv"
  $deadline=[DateTime]::UtcNow.AddSeconds($WaitSeconds)
  do {
    Start-Sleep -Milliseconds 200
    $lines=if(Test-Path -LiteralPath $trace){@(Get-Content -LiteralPath $trace)}else{@()}
    if ($proc.HasExited -and -not ($lines -match '^custom-frame-shown\s')) { throw "DKDS exited before geometry verification." }
  } while ([DateTime]::UtcNow -lt $deadline -and -not ($lines -match '^custom-frame-shown\s'))
  $samples=@{}
  foreach($line in $lines) {
    if($line -match '^geometry (before-cover|before-frame|after-frame) (\d+) ((?:-?\d+ ){7}-?\d+)\s'){
      $name=$Matches[1];$dpi=[int]$Matches[2];$x=@($Matches[3].Split(' ') | ForEach-Object{[int]$_})
      if($samples.ContainsKey($name)){throw "Repeated startup phase: $name"}
      if($dpi -lt 96 -or $x[0] -lt $x[4] -or $x[1] -lt $x[5] -or $x[2] -gt $x[6] -or $x[3] -gt $x[7] -or $x[2] -le $x[0] -or $x[3] -le $x[1]){
        throw "Initial window outside its native work area: $line"
      }
      $samples[$name]=($x -join ' ')
    }
  }
  if(-not ($lines -match '^custom-frame-shown\s')){throw "Renderer custom frame not observed."}
  if(-not ($samples.ContainsKey('before-frame') -and $samples.ContainsKey('after-frame'))){throw "Missing genuine Windows first-frame measurements."}
  if($RequireCover -and (-not $samples.ContainsKey('before-cover') -or -not ($lines -match '^native-cover-shown\s'))){$reason=@($lines | Where-Object { $_ -match '^(native-cover-|host-setup|custom-frame-shown|fallback-frame-shown|entry-navigation)' }) -join "; "
    throw "Startup cover did not appear. Actual stages: $reason"}
  if($samples['before-frame'] -ne $samples['after-frame']){throw "Renderer first show changed initial geometry."}
  if(($lines -match '^native-cover-shown\s') -and (-not $samples.ContainsKey('before-cover') -or $samples['before-cover'] -ne $samples['before-frame'])){throw "Startup cover handoff changed geometry."}
  if(($lines -match '^native-cover-shown\s') -and (-not ($lines -match '^native-cover-transparent-owner-hidden\s') -or -not ($lines -match '^native-cover-cleared\s'))){throw "Transparent startup cover or handoff not witnessed."}
  Write-Host "DKDS_GEOMETRY_NATIVE_OK cover=$($samples.ContainsKey('before-cover')) rect=$($samples['after-frame'])"
}finally {
  if($proc -and -not $proc.HasExited){Stop-Process -Id $proc.Id -Force}
  $env:DKDS_GEOMETRY_PROBE=$oldProbe
  $env:WEBVIEW2_USER_DATA_FOLDER=$oldData
  $env:DKDS_TOP_QA_DIR=$oldQa
  $env:DKDS_TOP_QA_PHASE=$oldPhase
}
