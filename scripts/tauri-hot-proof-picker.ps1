
if($Action -eq 'PickHotZip'){
  $phase='start'
  try{
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=start'
  $phase='dialog'
  $title='安装本地 DKDS 插件 ZIP'
  $deadline=[DateTime]::UtcNow.AddSeconds(15)
  do{
    $dialogs=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
    if($dialogs.Count -gt 1){throw 'Multiple owned local picker dialogs.'}
    if($dialogs.Count -eq 1){break}
    Start-Sleep -Milliseconds 80
  }while([DateTime]::UtcNow -lt $deadline)
  if($dialogs.Count -ne 1){throw 'Expected exact owned local picker or no-op dialog.'}
  $dialog=$dialogs[0]
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=owned-dialog'
  $phase='uia-root'
  $ae=[Windows.Automation.AutomationElement]::FromHandle($dialog)
  if($ae.Current.ProcessId -ne $OwnerPid){throw 'Owned picker identity changed.'}
  $phase='fixture-path'
  $fixture=[IO.Path]::GetFullPath($Profile)
  $p=[IO.Path]::GetFileName($fixture);$directory=[IO.Path]::GetDirectoryName($fixture)
  if($Stage -cnotin @('old','bad','good') -or $p -cne ($Stage+'.dkplugin') -or
    [IO.Path]::GetDirectoryName($directory) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or
    [IO.Path]::GetFileName($directory) -cnotmatch '^dkds-hot-proof-[a-f0-9]{32}$' -or
    !(Test-Path -LiteralPath $fixture -PathType Leaf)){throw 'Invalid fixed disposable ZIP path.'}
  $phase='filename-edit'
  $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
  # IFileOpenDialog can appear before accessibility controls initialize.
  # Poll bounded live snapshots; only the File name control in the exact
  # owned dialog is eligible. A native HWND identity is a second narrow
  # verifier when UIA reports an unlabelled nested edit.
  $label=@('File name:','File name','文件名:','文件名：','文件名')
  $until=[DateTime]::UtcNow.AddSeconds(8)
  $edit=@()
  $total=0;$visible=0;$knownId=0;$labelled=0;$combo=0;$nativeFound=0;$snapError=0
  do {
    try {
      $verifyRoot=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
      if($verifyRoot.Count -ne 1 -or $verifyRoot[0] -ne $dialog){throw 'Owned file chooser changed.'}
      $hwnd=[FollowerNativeInput]::OwnedFileNameEdit($root,$dialog,[uint32]$OwnerPid)
      if($hwnd -ne [IntPtr]::Zero){
        $phase='native-keyboard'
        Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=native-filename'
        [FollowerNativeInput]::TypeOwnedFileAndOpen($root,$dialog,$hwnd,[uint32]$OwnerPid,$fixture)
        Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=native-keyboard'
        exit 0
      }
      $nodes=@($ae.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
      if($nodes.Count -gt 160){throw 'Unexpected native edit count.'}
      $total=$nodes.Count;$visible=0;$knownId=0;$labelled=0;$combo=0;$nativeFound=0
      $candidates=@()
      foreach($el in $nodes){
        if($el.Current.ProcessId -ne $OwnerPid -or !$el.Current.IsEnabled -or $el.Current.IsOffscreen){continue}
        $visible++
        $id=[string]$el.Current.AutomationId
        $isKnown=$id -cin @('1001','1148','1000')
        if($isKnown){$knownId++}
        $hasLabel=$el.Current.Name -cin $label
        if($hasLabel){$labelled++}
        $nested=$false
        $parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($el)
        for($i=0;$null -ne $parent -and $i -lt 5;$i++){
          if($parent.Current.ProcessId -ne $OwnerPid -or $parent.Current.NativeWindowHandle -eq $dialog.ToInt64()){break}
          if($parent.Current.AutomationId -ceq '1148' -and
             $parent.Current.ControlType -eq [Windows.Automation.ControlType]::ComboBox){$nested=$true;break}
          $parent=[Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($parent)
        }
        if($nested){$combo++}
        if($hasLabel -or ($isKnown -and ($nested -or $id -ceq '1148'))){$candidates+=,$el}
      }
      $hwnd=[FollowerNativeInput]::OwnedFileNameEdit($root,$dialog,[uint32]$OwnerPid)
      if($hwnd -ne [IntPtr]::Zero){
        $nativeFound=1
        $nativeEdit=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if($nativeEdit.Current.ProcessId -eq $OwnerPid -and $nativeEdit.Current.IsEnabled -and
           !$nativeEdit.Current.IsOffscreen -and $nativeEdit.Current.ControlType -eq [Windows.Automation.ControlType]::Edit){
          if($candidates.Count -eq 0){$candidates=@($nativeEdit)}
          elseif($candidates.Count -eq 1 -and $candidates[0].Current.NativeWindowHandle -ne 0 -and
            $candidates[0].Current.NativeWindowHandle -ne $hwnd.ToInt64()){throw 'Native and accessibility filename identities differ.'}
        }
      }
      if($candidates.Count -eq 1){$edit=$candidates;break}
    }catch{if($phase -eq 'native-keyboard'){throw};$snapError=1}
    Start-Sleep -Milliseconds 180
  } while([DateTime]::UtcNow -lt $until)
  Write-Output ('DKDS_HOT_PICKER_EDIT_SHAPE='+$total+','+$visible+','+$knownId+','+$labelled+','+$combo+','+$nativeFound+','+$snapError)
  if($edit.Count -ne 1){throw 'Expected unique native file name edit.'}
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=filename-edit'
  $phase='filename-value'
  $pattern=$null
  if(-not $edit[0].TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){throw 'File selector is not writable.'}
  $recheck=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
  if($recheck.Count -ne 1 -or $recheck[0] -ne $dialog){throw 'Owned chooser changed before selecting ZIP.'}
  $pattern.SetValue($fixture)
  if($pattern.Current.Value -cne $fixture){throw 'File selector did not retain exact ZIP path.'}
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=filename-value'
  $phase='open-button'
  $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
  $nodes=@($ae.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
  if($nodes.Count -gt 160){throw 'Unexpected native button count.'}
  $open=@($nodes | Where-Object {$_.Current.ProcessId -eq $OwnerPid -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen -and
      $_.Current.AutomationId -ceq '1' -and
      ([string]$_.Current.Name).Replace('&','') -cin @('Open','打开','打开(O)','Open(O)')})
  if($open.Count -ne 1){throw 'Expected unique native Open button.'}
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=open-button'
  $phase='open-invoke'
  $invoke=$null
  if(!$open[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){throw 'Native Open action unavailable.'}
  $recheck=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root))
  if($recheck.Count -ne 1 -or $recheck[0] -ne $dialog){throw 'Owned chooser changed before Open.'}
  $invoke.Invoke()
  Write-Output 'DKDS_HOT_PICKER_PICKER_EVENT=open-invoke'
  exit 0
  }catch{
    Write-Output ('DKDS_HOT_PICKER_PICKER_FAILURE='+$phase)
    exit 1
  }
}
