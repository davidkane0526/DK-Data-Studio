if($Action -cin @('Pick30','PickFallback')){
  $deadline=[DateTime]::UtcNow.AddSeconds(12)
  $expected=@('MP4 · 15 FPS','MP4 · 30 FPS','WebM · 兼容模式')
  $wanted=if($Action -ceq 'Pick30'){$expected[1]}else{$expected[2]}
  $wantedId=if($Action -ceq 'Pick30'){[uint32]30}else{[uint32]1}
  $shape='no-menu'
  function Get-SafeRecordingCaption([string]$caption){
    if($caption -cin $expected -or $caption -ceq 'MP4 · 当前不可用' -or $caption -cmatch '^MP4 · 暂不支持 [0-9]{1,6}×[0-9]{1,6}$'){return $caption}
    if(!$caption){return '<empty>'}
    return '<other>'
  }
  # Older managed UIA wrappers may not register the MSAA property IDs.
  # Raw UIA names and roles still work when they do; no desktop-tree walk.
  $legacyName=$null;$legacyRole=$null
  try{
    $legacyName=[Windows.Automation.AutomationProperty]::LookupById(30092)
    $legacyRole=[Windows.Automation.AutomationProperty]::LookupById(30095)
  }catch{$legacyName=$null;$legacyRole=$null}
  function Read-RecordingNode($el){
    if($el.Current.ProcessId -ne $OwnerPid){return $null}
    $caption=[string]$el.Current.Name
    $menuRole=$el.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem
    if($null -ne $legacyRole){
      $role=$el.GetCurrentPropertyValue($legacyRole,$true)
      if($role -is [int] -and $role -eq 12){$menuRole=$true}
    }
    if($null -ne $legacyName){
      $other=$el.GetCurrentPropertyValue($legacyName,$true)
      if($other -is [string] -and $other.Length -gt 0){
        if($caption -and $caption -cne $other){return $null}
        $caption=$other
      }
    }
    if(!$menuRole){return $null}
    return [pscustomobject]@{Name=$caption;Enabled=$el.Current.IsEnabled;Offscreen=$el.Current.IsOffscreen;Rect=$el.Current.BoundingRectangle;Element=$el}
  }
  do{
    $menus=@([FollowerNativeInput]::RecordingMenus($root,[uint32]$OwnerPid))
    if($menus.Count -gt 1){throw 'Multiple native recording menus owned by exact target.'}
    if($menus.Count -eq 1){
      $popup=$menus[0]
      # Documented Win32 popup accessibility metadata. It supplies actual
      # labels/IDs/visible item rectangles even if UIA has zero descendants.
      # Any confirmed mismatch is a failure; never use a guessed position.
      $witness=[FollowerNativeInput]::SelectRecordingMenuNative($root,$popup,[uint32]$OwnerPid,$wantedId)
      if($witness.StartsWith('selected:',[StringComparison]::Ordinal)){
        Write-Output ('DKDS_RECORDING_NATIVE_MENU_WITNESS '+$witness)
        Write-Output ('DKDS_RECORDING_MENU_SELECTED '+$Action)
        exit 0
      }
      if($witness.StartsWith('mismatch:',[StringComparison]::Ordinal)){throw ('Unexpected exact recording menu: '+$witness)}
      $shape=$witness
      # Optional read-only raw accessibility fallback only when the native
      # metadata provider was unavailable. Three unique, exact named menu
      # items must be present, and the actual target still receives a real
      # native mouse click (never a UIA Invoke or command injection).
      $candidate=$null
      try{
        $uia=[Windows.Automation.AutomationElement]::FromHandle($popup)
        if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $popup.ToInt64()){throw 'Popup UIA identity differs.'}
        $walker=[Windows.Automation.TreeWalker]::RawViewWalker
        $queue=[System.Collections.Queue]::new()
        $first=$walker.GetFirstChild($uia);if($first){$queue.Enqueue(@($first,1))}
        $rows=@();$visited=0;$limited=$false
        while($queue.Count -gt 0 -and $visited -lt 32){
          $entry=$queue.Dequeue();$el=$entry[0];$depth=[int]$entry[1];$visited++
          if($el.Current.ProcessId -ne $OwnerPid){continue}
          $row=Read-RecordingNode $el;if($row){$rows+=,$row}
          $next=$walker.GetNextSibling($el);if($next){$queue.Enqueue(@($next,$depth))}
          if($depth -lt 5){$nested=$walker.GetFirstChild($el);if($nested){$queue.Enqueue(@($nested,$depth+1))}}
          elseif($walker.GetFirstChild($el)){$limited=$true}
        }
        if($queue.Count -gt 0){$limited=$true}
        $labels=@($rows | ForEach-Object {(Get-SafeRecordingCaption $_.Name)+$(if(!$_.Enabled){'(disabled)'}elseif($_.Offscreen){'(offscreen)'}else{''})})
        $shape=$witness+';raw-nodes='+$visited+';raw-items='+$rows.Count+';labels='+($labels -join '|')
        $names=@($rows | ForEach-Object {$_.Name})
        if(!$limited -and $rows.Count -eq 3 -and @($expected | Where-Object {$_ -cnotin $names}).Count -eq 0 -and @($rows | Where-Object {!$_.Enabled -or $_.Offscreen}).Count -eq 0){
          $item=@($rows | Where-Object {$_.Name -ceq $wanted})
          if($item.Count -eq 1){$candidate=$item[0]}
        }
      }catch{$shape=$witness+';raw-uia-unavailable'}
      if($candidate){
        $recheck=Read-RecordingNode $candidate.Element
        if(!$recheck -or $recheck.Name -cne $wanted -or !$recheck.Enabled -or $recheck.Offscreen -or $recheck.Rect -ne $candidate.Rect){throw 'Exact accessible recording menu item changed.'}
        $rect=$recheck.Rect
        if($rect.Width -lt 20 -or $rect.Height -lt 12){throw 'Native recording popup item bounds invalid.'}
        [FollowerNativeInput]::SelectRecordingMenuPoint($root,$popup,[uint32]$OwnerPid,($rect.X+$rect.Width/2),($rect.Y+$rect.Height/2))
        Write-Output ('DKDS_RECORDING_NATIVE_MENU_WITNESS raw-uia;labels='+($expected -join '|'))
        Write-Output ('DKDS_RECORDING_MENU_SELECTED '+$Action)
        exit 0
      }
    }
    Start-Sleep -Milliseconds 120
  }while([DateTime]::UtcNow -lt $deadline)
  throw ('Exact native recording popup menu not identifiable: '+$shape)
}
