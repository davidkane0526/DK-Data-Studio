if($Action -cin @('Pick30','PickFallback')){
  $deadline=[DateTime]::UtcNow.AddSeconds(12)
  $expected=@('MP4 · 15 FPS','MP4 · 30 FPS','WebM · 兼容模式')
  $wanted=if($Action -ceq 'Pick30'){$expected[1]}else{$expected[2]}
  $shape='no-menu'
  do{
    $menus=@([FollowerNativeInput]::RecordingMenus($root,[uint32]$OwnerPid))
    if($menus.Count -gt 1){throw 'Multiple native recording menus owned by exact target.'}
    if($menus.Count -eq 1){
      $popup=$menus[0];$shape='one-menu'
      try{
        $uia=[System.Windows.Automation.AutomationElement]::FromHandle($popup)
        if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $popup.ToInt64()){throw 'Popup UIA identity differs.'}
        $query=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::MenuItem)
        $rows=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
        if($rows.Count -gt 12){throw 'Unexpected native popup item count.'}
        $eligible=@($rows | Where-Object {$_.Current.ProcessId -eq $OwnerPid -and $_.Current.IsEnabled -and !$_.Current.IsOffscreen})
        $shape='items-'+$eligible.Count
        $names=@($eligible | ForEach-Object {$_.Current.Name})
        if($names.Count -eq 3 -and @($expected | Where-Object {$_ -cnotin $names}).Count -eq 0){
          $item=@($eligible | Where-Object {$_.Current.Name -ceq $wanted})
          if($item.Count -ne 1){throw 'Native recording popup item not unique.'}
          $rect=$item[0].Current.BoundingRectangle
          if($rect.Width -lt 20 -or $rect.Height -lt 12){throw 'Native recording popup item bounds invalid.'}
          # This is real mouse input on the native popup, not a programmatic
          # click on a renderer or a WM_COMMAND pretending to select a menu.
          [FollowerNativeInput]::SelectRecordingMenuPoint($root,$popup,[uint32]$OwnerPid,($rect.X+$rect.Width/2),($rect.Y+$rect.Height/2))
          Write-Output ('DKDS_RECORDING_MENU_SELECTED '+$Action)
          exit 0
        }
      }catch{if($shape -like 'items-*'){throw};$shape='popup-uia-unavailable'}
    }
    Start-Sleep -Milliseconds 120
  }while([DateTime]::UtcNow -lt $deadline)
  throw ('Exact native recording popup menu not identifiable: '+$shape)
}
