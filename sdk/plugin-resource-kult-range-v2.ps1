# DKDS host-owned KULT recipe v2: install a NEW isolated range-aware library.
# V1 libraries, shared headers, and existing data are never changed.
param([Parameter(Mandatory=$true)][string]$Bundle,[Parameter(Mandatory=$true)][string]$ExpectedSha256)
$ErrorActionPreference='Stop'
$expected='545a803431a4e317250f422dd8439baa14b56d2457385d509a3eb7f1a6df4af7'
$memberHash='6a548ff0efed3ccdb69b41d3500f855c4d10deb267484f4a836aaf2bfe734374'
$memberBytes=9868
if($ExpectedSha256 -ne $expected -or (Get-FileHash -LiteralPath $Bundle -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected){throw 'Resource digest mismatch'}
$resource=Get-Content -Raw -LiteralPath $Bundle | ConvertFrom-Json
$name='DKTSsmuRangeV2'
if($resource.schema -ne 1 -or $resource.pluginId -ne 'com.dkts.keithley-4200' -or $resource.recipe -ne 'keithley-4200-kult-v2' -or $resource.revision -ne '2026.12.28-v2'){throw 'Resource identity mismatch'}
if(@($resource.libraries).Count -ne 1 -or $resource.libraries[0].name -ne $name -or @($resource.libraries[0].modules).Count -ne 1 -or $resource.libraries[0].modules[0] -ne 'Smutimed'){throw 'Unexpected KULT library'}
if(@($resource.files).Count -ne 1 -or $resource.files[0].name -ne 'Smutimed.c'){throw 'Unsupported source member'}
$f=$resource.files[0];$bytes=[Text.Encoding]::UTF8.GetBytes([string]$f.text)
$sha=[Security.Cryptography.SHA256]::Create();try{$hash=([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
if($bytes.Length -ne $memberBytes -or $bytes.Length -ne $f.bytes -or $hash -ne $memberHash -or $hash -ne $f.sha256){throw 'Source member digest mismatch'}
$root='C:\S4200';$vendor=Join-Path $root 'kiuser\usrlib';$kult=Join-Path $root 'sys\bin\Kult.exe'
if(-not(Test-Path -LiteralPath $kult -PathType Leaf) -or -not(Test-Path -LiteralPath $vendor -PathType Container)){Write-Output 'DKDS_RESOURCE_NOT_LOCAL';exit 0}
function NoLink([string]$p){$item=Get-Item -LiteralPath $p -Force;if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'KULT target contains a reparse point'}}
foreach($p in @($root,(Join-Path $root 'sys'),(Join-Path $root 'sys\bin'),$kult,(Join-Path $root 'kiuser'),$vendor)){NoLink $p}
# Share the original fixed installation lock across the two resource recipes.
$mutex=[Threading.Mutex]::new($false,'Local\DKDS-KULT-resource-install-v1')
$locked=$false;try{try{$locked=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$locked=$true}
if(-not $locked){Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
$receiptPath=Join-Path (Split-Path -Parent $vendor) 'DKDS-KULT-resource-v2-receipt.json'
$target=Join-Path $vendor $name;$targetDll=Join-Path $vendor "$name.dll"
function hashFile([string]$p){NoLink $p;(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant()}
function InstalledSourceMatches(){
 $source=Join-Path $target 'src\Smutimed.c'
 if(-not(Test-Path -LiteralPath $source -PathType Leaf)){return $false}
 NoLink $target;NoLink (Split-Path -Parent $source)
 return (hashFile $source) -eq $memberHash
}
if(Test-Path -LiteralPath $receiptPath -PathType Leaf){
 NoLink $receiptPath
 $receipt=Get-Content -Raw -LiteralPath $receiptPath|ConvertFrom-Json
 if($receipt.bundle -eq $expected -and (InstalledSourceMatches) -and (Test-Path -LiteralPath $targetDll -PathType Leaf) -and ((hashFile $targetDll) -eq $receipt.dll)){
  Write-Output 'DKDS_RESOURCE_PRESENT';exit 0
 }
 throw 'The versioned KULT library receipt does not match; existing data retained.'
}
# The new library name is reserved but may already belong to the local user.
# Never overwrite/modify an unrecognized target, even if its contents look similar.
if((Test-Path -LiteralPath $target) -or (Test-Path -LiteralPath $targetDll) -or (Test-Path -LiteralPath $receiptPath)){throw 'Versioned KULT library already exists without its matching receipt; existing files retained.'}
function Idle(){-not (Get-Process -ErrorAction SilentlyContinue|Where-Object {$_.ProcessName -match '^(Clarius|KXCI|UTMServer)'})}
if(-not(Idle)){Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
$work=Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $Bundle).Path) ('kult-build-'+[Guid]::NewGuid().ToString('N'))
$usr=Join-Path $work 'kiuser\usrlib';$null=New-Item -ItemType Directory -Path $usr
# Use vendor compiler support ONLY; no shared headers or other libraries are modified.
Get-ChildItem -LiteralPath $vendor -File|Where-Object {$_.Extension -in '.h','.cmake' -or $_.Name -in 'CMakeLists.txt','BuildUserlibWithCmake.bat','usrlib.bat','RsvdWordList'}|ForEach-Object {
 NoLink $_.FullName;Copy-Item -LiteralPath $_.FullName -Destination $usr
}
$old=@{};foreach($key in @('KIROOT','KIHOME','KIBIN','KILIB','KIDAT','KIUSER','KI_KULT_PATH','PATH')){$old[$key]=[Environment]::GetEnvironmentVariable($key,'Process')}
function RunKult([string]$op,[string]$name,[int]$ms){
 $out=Join-Path $work "$name-$op.stdout.txt";$err=Join-Path $work "$name-$op.stderr.txt"
 $proc=Start-Process -FilePath $kult -ArgumentList @($op,"-l$name") -WorkingDirectory $work -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
 if(-not $proc.WaitForExit($ms)){& (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $proc.Id /T /F 2>$null | Out-Null;throw "KULT $op timed out"}
 if($proc.ExitCode -ne 0){throw "KULT $op failed"}
}
# A tree fingerprint is used only for newly built/staged resources, not user libraries.
function FingerprintTree([string]$tree){
 NoLink $tree;$items=@();$count=0;$size=0
 $pending=New-Object 'System.Collections.Generic.Stack[string]';$pending.Push($tree)
 while($pending.Count -gt 0){$folder=$pending.Pop();NoLink $folder
  foreach($entry in (Get-ChildItem -LiteralPath $folder -Force)){
   NoLink $entry.FullName;$count++;if($count -gt 8192){throw 'KULT tree exceeds file budget'}
   $relative=$entry.FullName.Substring($tree.Length+1)
   if($entry.PSIsContainer){$pending.Push($entry.FullName);$items+=('D '+$relative)}
   else{$size+=$entry.Length;if($size -gt 268435456){throw 'KULT tree exceeds byte budget'}
    $items+=('F '+$relative+' '+(hashFile $entry.FullName))}
  }
 }
 return ($items|Sort-Object)-join "`n"
}
try {
 $env:KIROOT=$root;$env:KIHOME=Join-Path $root 'sys';$env:KIBIN=Join-Path $env:KIHOME 'bin';$env:KILIB=Join-Path $env:KIHOME 'lib';$env:KIDAT=Join-Path $env:KIHOME 'dat';$env:KIUSER=Join-Path $work 'kiuser';$env:KI_KULT_PATH=$usr
 $env:PATH=(@($env:KIBIN,(Join-Path $env:KIHOME 'openint\dll'),'C:\Program Files (x86)\MinGW\bin','C:\Program Files\CMake\bin',(Join-Path $env:SystemRoot 'System32'))|Where-Object {Test-Path -LiteralPath $_ -PathType Container})-join ';'
 RunKult 'new_lib' $name 45000
 $new=Join-Path $usr $name;$src=Join-Path $new 'src';if(-not(Test-Path -LiteralPath $src -PathType Container)){throw 'KULT failed to create isolated library'}
 NoLink $new;NoLink $src
 $dst=Join-Path $src 'Smutimed.c';if(Test-Path -LiteralPath $dst){throw 'Unexpected isolated source'};[IO.File]::WriteAllBytes($dst,$bytes)
 RunKult 'bld_lib' $name 180000
 $dll=Join-Path $usr "$name.dll";if(-not(Test-Path -LiteralPath $dll -PathType Leaf) -or (Get-Item -LiteralPath $dll).Length -le 0){throw 'Isolated DLL not built'}
 $treeDigest=FingerprintTree $new;$dllDigest=hashFile $dll
 if((hashFile $dst) -ne $memberHash){throw 'Built library source differs'}
 if(-not(Idle)){Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
 # Copy only our isolated build to new, unguessable same-volume stage paths.
 # Neither old vendor library is traversed, replaced, moved or deleted.
 $stageName=Join-Path $vendor ('.dkds-range-v2-stage-'+[Guid]::NewGuid().ToString('N'))
 $stageDll=$stageName+'.dll';$stageReceipt=$stageName+'.json'
 Copy-Item -LiteralPath $new -Destination $stageName -Recurse
 Copy-Item -LiteralPath $dll -Destination $stageDll
 [IO.File]::WriteAllText($stageReceipt,(@{bundle=$expected;dll=$dllDigest}|ConvertTo-Json -Compress))
 if((FingerprintTree $stageName) -ne $treeDigest -or (hashFile $stageDll) -ne $dllDigest){throw 'Staged library differs'}
 function DiscardOwnedStage(){
  # Only this exact, completed build and the unique receipt staged by
  # this attempt. Never scan other paths or remove a changed/unknown file.
  if((FingerprintTree $stageName) -ne $treeDigest -or (hashFile $stageDll) -ne $dllDigest){throw 'Private activation stage changed; retained.'}
  NoLink $stageReceipt
  $staged=Get-Content -Raw -LiteralPath $stageReceipt|ConvertFrom-Json
  if($staged.bundle -ne $expected -or $staged.dll -ne $dllDigest){throw 'Private activation receipt changed; retained.'}
  Remove-Item -LiteralPath $stageName -Recurse -Force
  Remove-Item -LiteralPath $stageDll -Force
  Remove-Item -LiteralPath $stageReceipt -Force
 }
 if(-not(Idle)){DiscardOwnedStage;Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
 foreach($p in @($target,$targetDll,$receiptPath)){if(Test-Path -LiteralPath $p){throw 'Versioned KULT target appeared; existing files retained.'}}
 $activatedName=$false;$activatedDll=$false
 try {
  # .NET same-volume moves never replace a pre-existing destination.
  [IO.Directory]::Move($stageName,$target);$activatedName=$true
  [IO.File]::Move($stageDll,$targetDll);$activatedDll=$true
  if(-not(InstalledSourceMatches) -or (hashFile $targetDll) -ne $dllDigest){throw 'Activated library verification failed'}
  [IO.File]::Move($stageReceipt,$receiptPath)
 } catch {
  $failure=$_
  # Move only matching resources created by this attempt to their unique stage
  # paths. Leave anything edited, replaced, or no longer identifiable intact.
  if($activatedDll -and (Test-Path -LiteralPath $targetDll -PathType Leaf) -and -not(Test-Path -LiteralPath $stageDll)){
   if((hashFile $targetDll) -eq $dllDigest){[IO.File]::Move($targetDll,$stageDll)}
  }
  if($activatedName -and (Test-Path -LiteralPath $target -PathType Container) -and -not(Test-Path -LiteralPath $stageName)){
   if((FingerprintTree $target) -eq $treeDigest){[IO.Directory]::Move($target,$stageName)}
  }
  throw $failure
 }
 Write-Output 'DKDS_RESOURCE_INSTALLED'
}finally{foreach($key in $old.Keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}}
}finally{if($locked){$mutex.ReleaseMutex()};$mutex.Dispose()}
