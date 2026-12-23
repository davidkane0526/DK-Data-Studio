
if($Action -eq 'PickHotZip'){
 if($Stage -cnotin @('old','bad','good')){throw 'Invalid fixed fixture stage.'}
 $fixture=[IO.Path]::GetFullPath($Profile)
 $directory=[IO.Path]::GetDirectoryName($fixture)
 if([IO.Path]::GetFileName($fixture) -cne ($Stage+'.dkplugin') -or
    [IO.Path]::GetDirectoryName($directory) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or
    [IO.Path]::GetFileName($directory) -cnotmatch '^dkds-hot-proof-[a-f0-9]{32}$' -or
    !(Test-Path -LiteralPath $fixture -PathType Leaf)){throw 'Invalid fixed disposable ZIP path.'}
 $deadline=[DateTime]::UtcNow.AddSeconds(15)
 do{
  $dialogs=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'安装本地 DKDS 插件 ZIP',$root))
  if($dialogs.Count -gt 1){throw 'Multiple owned picker dialogs.'}
  if($dialogs.Count -eq 1){break}
  Start-Sleep -Milliseconds 80
 }while([DateTime]::UtcNow -lt $deadline)
 if($dialogs.Count -ne 1){throw 'Expected unique owned native file chooser.'}
 [FollowerNativeInput]::PickHotZip($root,$dialogs[0],[uint32]$OwnerPid,$fixture)
 Write-Output ('PASS exact native picker '+$Stage)
 exit 0
}
