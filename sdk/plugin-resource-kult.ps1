# DKDS host-owned KULT recipe v1. Only a pinned, prevalidated bundle is input.
# Never run resource-supplied commands or touch data/project directories.
param([Parameter(Mandatory=$true)][string]$Bundle,[Parameter(Mandatory=$true)][string]$ExpectedSha256)
$ErrorActionPreference='Stop'
$expected='e6f0496f02083b563d78eabdf1c52d95f5ad22b8a61b42bf05bb33eecadaa0dd'
if($ExpectedSha256 -ne $expected -or (Get-FileHash -LiteralPath $Bundle -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected){throw 'Resource digest mismatch'}
$resource=Get-Content -Raw -LiteralPath $Bundle | ConvertFrom-Json
if($resource.schema -ne 1 -or $resource.pluginId -ne 'com.dkts.keithley-4200' -or $resource.recipe -ne 'keithley-4200-kult-v1' -or $resource.revision -ne '2026.12.22-v1'){throw 'Resource identity mismatch'}
$files=@{}
foreach($f in $resource.files){
 if($f.name -notin @('Smupulse.c','Smupulselist.c','Smutimed.c','PmusmuCorun.c','corun_plan.h') -or $files.ContainsKey($f.name)){throw 'Unsupported source member'}
 $bytes=[Text.Encoding]::UTF8.GetBytes([string]$f.text)
 $sha=[Security.Cryptography.SHA256]::Create();try{$hash=([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
 if($bytes.Length -ne $f.bytes -or $hash -ne $f.sha256){throw 'Source member digest mismatch'}
 $files[$f.name]=$bytes
}
if($files.Count -ne 5){throw 'Missing source member'}
$root='C:\S4200';$vendor=Join-Path $root 'kiuser\usrlib';$kult=Join-Path $root 'sys\bin\Kult.exe'
if(-not(Test-Path -LiteralPath $kult -PathType Leaf) -or -not(Test-Path -LiteralPath $vendor -PathType Container)){Write-Output 'DKDS_RESOURCE_NOT_LOCAL';exit 0}
function NoLink([string]$p){$item=Get-Item -LiteralPath $p -Force;if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'KULT target contains a reparse point'}}
foreach($p in @($root,(Join-Path $root 'sys'),(Join-Path $root 'sys\bin'),$kult,(Join-Path $root 'kiuser'),$vendor)){NoLink $p}
$mutex=[Threading.Mutex]::new($false,'Local\DKDS-KULT-resource-install-v1')
$locked=$false;try{try{$locked=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$locked=$true}
if(-not $locked){Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
$receiptPath=Join-Path (Split-Path -Parent $vendor) 'DKDS-KULT-resource-v1-receipt.json'
$moduleNames=@('DKTSsmu','DKTSCoRunCompile')
function InstalledSourcesMatch(){
 foreach($pair in @(@('DKTSsmu','Smupulse.c'),@('DKTSsmu','Smupulselist.c'),@('DKTSsmu','Smutimed.c'),@('DKTSCoRunCompile','PmusmuCorun.c'),@('DKTSCoRunCompile','corun_plan.h'))){
  $target=Join-Path $vendor "$($pair[0])\src\$($pair[1])"
  if(-not(Test-Path -LiteralPath $target -PathType Leaf)){return $false}
  NoLink (Join-Path $vendor $pair[0]);NoLink (Split-Path -Parent $target);NoLink $target
  $actual=[IO.File]::ReadAllBytes($target)
  if([Convert]::ToBase64String($actual) -ne [Convert]::ToBase64String($files[$pair[1]])){return $false}
 }
 $header=Join-Path $vendor 'corun_plan.h'
 if(-not(Test-Path -LiteralPath $header -PathType Leaf)){return $false};NoLink $header
 return [Convert]::ToBase64String([IO.File]::ReadAllBytes($header)) -eq [Convert]::ToBase64String($files['corun_plan.h'])
}
if(Test-Path -LiteralPath $receiptPath -PathType Leaf){
 NoLink $receiptPath
 try{$receipt=Get-Content -Raw -LiteralPath $receiptPath|ConvertFrom-Json
  if($receipt.bundle -eq $expected -and (InstalledSourcesMatch)){
   $matching=$true
   foreach($n in $moduleNames){$p=Join-Path $vendor "$n.dll";if(-not(Test-Path -LiteralPath $p -PathType Leaf)){$matching=$false;break};NoLink $p;if((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ne $receipt.dlls.$n){$matching=$false;break}}
   if($matching){Write-Output 'DKDS_RESOURCE_PRESENT';exit 0}
  }
 }catch{throw 'Existing resource receipt cannot be checked safely'}
}
function Idle(){-not (Get-Process -ErrorAction SilentlyContinue|Where-Object {$_.ProcessName -match '^(Clarius|KXCI|UTMServer)'})}
if(-not(Idle)){Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
$work=Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $Bundle).Path) ('kult-build-'+[Guid]::NewGuid().ToString('N'))
$usr=Join-Path $work 'kiuser\usrlib';$null=New-Item -ItemType Directory -Path $usr
# Original compiler support files, not installed libraries or measurement data.
Get-ChildItem -LiteralPath $vendor -File|Where-Object {$_.Extension -in '.h','.cmake' -or $_.Name -in 'CMakeLists.txt','BuildUserlibWithCmake.bat','usrlib.bat','RsvdWordList'}|ForEach-Object {
 NoLink $_.FullName;Copy-Item -LiteralPath $_.FullName -Destination $usr
}
$old=@{};foreach($key in @('KIROOT','KIHOME','KIBIN','KILIB','KIDAT','KIUSER','KI_KULT_PATH','PATH')){$old[$key]=[Environment]::GetEnvironmentVariable($key,'Process')}
$names=@(@{name='DKTSsmu';sources=@('Smupulse.c','Smupulselist.c','Smutimed.c')},@{name='DKTSCoRunCompile';sources=@('PmusmuCorun.c','corun_plan.h')})
function InspectTree([string]$tree,[bool]$checkUserData=$false){
 NoLink $tree;$count=0;$bytes=0
 $pending=New-Object 'System.Collections.Generic.Stack[string]';$pending.Push($tree)
 while($pending.Count -gt 0){$folder=$pending.Pop();NoLink $folder
  foreach($entry in (Get-ChildItem -LiteralPath $folder -Force)){NoLink $entry.FullName;$count++;if($count -gt 8192){throw 'KULT tree exceeds file budget'}
   if($entry.PSIsContainer){$pending.Push($entry.FullName)}else{$bytes+=$entry.Length;if($bytes -gt 268435456){throw 'KULT tree exceeds byte budget'};if($checkUserData -and $entry.Extension -in '.dkds','.dkproject','.csv','.xlsx','.mat'){throw 'Existing KULT library contains possible user measurement data'}}
  }
 }
}
function RunKult([string]$op,[string]$name,[int]$ms){
 $out=Join-Path $work "$name-$op.stdout.txt";$err=Join-Path $work "$name-$op.stderr.txt"
 $proc=Start-Process -FilePath $kult -ArgumentList @($op,"-l$name") -WorkingDirectory $work -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
 if(-not $proc.WaitForExit($ms)){& (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID $proc.Id /T /F 2>$null | Out-Null;throw "KULT $op timed out"}
 if($proc.ExitCode -ne 0){throw "KULT $op failed"}
}
try {
 $env:KIROOT=$root;$env:KIHOME=Join-Path $root 'sys';$env:KIBIN=Join-Path $env:KIHOME 'bin';$env:KILIB=Join-Path $env:KIHOME 'lib';$env:KIDAT=Join-Path $env:KIHOME 'dat';$env:KIUSER=Join-Path $work 'kiuser';$env:KI_KULT_PATH=$usr
 $env:PATH=(@($env:KIBIN,(Join-Path $env:KIHOME 'openint\dll'),'C:\Program Files (x86)\MinGW\bin','C:\Program Files\CMake\bin',(Join-Path $env:SystemRoot 'System32'))|Where-Object {Test-Path -LiteralPath $_ -PathType Container})-join ';'
 # Build every module in the same isolated KULT user path before changing the
 # installed library. Refuse a conflicting shared header instead of replacing it.
 $shared=Join-Path $vendor 'corun_plan.h'
 if(Test-Path -LiteralPath $shared){NoLink $shared;if((Get-FileHash -LiteralPath $shared -Algorithm SHA256).Hash.ToLowerInvariant() -ne '5b8d5155d3b4833cd28004dd06be92467077b6ae511ab0ecc10aef0d94995032'){throw 'Existing KULT header differs; no change'}}
 $isolatedHeader=Join-Path $usr 'corun_plan.h';if(-not(Test-Path -LiteralPath $isolatedHeader)){[IO.File]::WriteAllBytes($isolatedHeader,$files['corun_plan.h'])}
 foreach($spec in $names){
  RunKult 'new_lib' $spec.name 45000
  $src=Join-Path $usr "$($spec.name)\src";if(-not(Test-Path -LiteralPath $src -PathType Container)){throw 'KULT failed to create isolated library'}
  foreach($f in $spec.sources){$dst=Join-Path $src $f;if(Test-Path -LiteralPath $dst){throw 'Unexpected isolated source'};[IO.File]::WriteAllBytes($dst,$files[$f])}
  RunKult 'bld_lib' $spec.name 180000
  $dll=Join-Path $usr "$($spec.name).dll";if(-not(Test-Path -LiteralPath $dll -PathType Leaf) -or (Get-Item -LiteralPath $dll).Length -le 0){throw 'Isolated DLL not built'}
 }
 if(-not(Idle)){Write-Output 'DKDS_RESOURCE_WAIT_IDLE';exit 0}
 # Before activation, detect exact installed originals; never replace unknown
 # custom libraries. A differing library is retained in a same-volume backup.
 $backup=Join-Path (Split-Path -Parent $vendor) ('DKDS-KULT-backup-'+[Guid]::NewGuid().ToString('N'));$null=New-Item -ItemType Directory -Path $backup
 $moves=@()
 try{
  foreach($spec in $names){
   $target=Join-Path $vendor $spec.name;$dll=Join-Path $vendor "$($spec.name).dll"
   $source=Join-Path $usr $spec.name;$newDll=Join-Path $usr "$($spec.name).dll"
   if(Test-Path -LiteralPath $target){
    InspectTree $target $true
    # No recursive changes to user custom module trees: only recognized source names.
    $src=Join-Path $target 'src'
    if(-not(Test-Path -LiteralPath $src -PathType Container)){throw 'Unrecognized existing library'}
    NoLink $src
    foreach($f in $spec.sources){
     $known=Join-Path $src $f
     if(-not(Test-Path -LiteralPath $known -PathType Leaf)){throw 'Existing library source provenance unknown'}
     NoLink $known
     if([Convert]::ToBase64String([IO.File]::ReadAllBytes($known)) -ne [Convert]::ToBase64String($files[$f])){throw 'Existing library source differs; no replacement'}
    }
    foreach($entry in (Get-ChildItem -LiteralPath $target -Recurse -Force)){
     $relative=$entry.FullName.Substring($target.Length+1)
     $known=Join-Path $source $relative
     if(-not(Test-Path -LiteralPath $known)){throw 'Existing library has unrecognized files; no replacement'}
    }
   }
   if(Test-Path -LiteralPath $dll){NoLink $dll}
   if(-not(Idle)){throw 'KULT became active before installation'}
   # Stage verified build on the target filesystem. Only fixed KULT targets can be renamed.
   $tempName=Join-Path $vendor ('.dkds-stage-'+[Guid]::NewGuid().ToString('N'))
   $tempDll=Join-Path $vendor ('.dkds-stage-'+[Guid]::NewGuid().ToString('N')+'.dll')
   InspectTree $source;NoLink $newDll
   Copy-Item -LiteralPath $source -Destination $tempName -Recurse
   Copy-Item -LiteralPath $newDll -Destination $tempDll
   foreach($pair in @(@($target,(Join-Path $backup $spec.name),$tempName),@($dll,(Join-Path $backup "$($spec.name).dll"),$tempDll))){
    $item=@{target=$pair[0];backup=$pair[1];staged=$pair[2];old=$false;new=$false};$moves+=,$item
    if(Test-Path -LiteralPath $item.target){Move-Item -LiteralPath $item.target -Destination $item.backup;$item.old=$true}
    Move-Item -LiteralPath $item.staged -Destination $item.target;$item.new=$true
   }
  }
  if(-not(Test-Path -LiteralPath $shared)){
   $tempHeader=Join-Path $vendor ('.dkds-stage-'+[Guid]::NewGuid().ToString('N')+'.h')
   [IO.File]::WriteAllBytes($tempHeader,$files['corun_plan.h'])
   $item=@{target=$shared;backup=$null;staged=$tempHeader;old=$false;new=$false};$moves+=,$item
   [IO.File]::Move($item.staged,$item.target);$item.new=$true
  }
  if(-not (InstalledSourcesMatch)){throw 'Activated source verification failed'}
  $dllHashes=@{};foreach($n in $moduleNames){$dllHashes[$n]=(Get-FileHash -LiteralPath (Join-Path $vendor "$n.dll") -Algorithm SHA256).Hash}
  $receiptTemp=$receiptPath+'.'+[Guid]::NewGuid().ToString('N')
  [IO.File]::WriteAllText($receiptTemp,(@{bundle=$expected;dlls=$dllHashes}|ConvertTo-Json -Compress))
  $item=@{target=$receiptPath;backup=(Join-Path $backup 'previous-resource-receipt.json');staged=$receiptTemp;old=$false;new=$false};$moves+=,$item
  if(Test-Path -LiteralPath $receiptPath){NoLink $receiptPath;[IO.File]::Move($receiptPath,$item.backup);$item.old=$true}
  [IO.File]::Move($receiptTemp,$receiptPath);$item.new=$true
 }catch{
  $failure=$_
  # Restore each original independently. Never recursively delete or clobber.
  $rollbackFailed=$false
  for($i=$moves.Count-1;$i -ge 0;$i--){
   $m=$moves[$i]
   try{if($m.new -and (Test-Path -LiteralPath $m.target)){Move-Item -LiteralPath $m.target -Destination (Join-Path $backup ('failed-'+[Guid]::NewGuid().ToString('N')))}}catch{$rollbackFailed=$true}
   try{if($m.old -and (Test-Path -LiteralPath $m.backup) -and -not(Test-Path -LiteralPath $m.target)){Move-Item -LiteralPath $m.backup -Destination $m.target}}catch{$rollbackFailed=$true}
  }
  if($rollbackFailed){throw 'KULT resource activation failed; rollback incomplete; original backup retained'}
  throw $failure
 }
 Write-Output 'DKDS_RESOURCE_INSTALLED'
}finally{foreach($key in $old.Keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}}

}finally{if($locked){$mutex.ReleaseMutex()};$mutex.Dispose()}
