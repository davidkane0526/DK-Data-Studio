# Run exclusively for the real parented framework confirmation. No invoke,
# renderer script, hidden input path or arbitrary desktop click.
if($Action -in @('ConfirmShare','CancelShare')){
  $title='共享当前工程'
  $accept='共享'
  $wantedName='向已配对的本机浏览器共享当前工程的流程、测试类型，以及现有和以后提交的已识别公开科学数值表？浏览器只读，也会显示公开的流程、测试和表列名称；请确认这些名称可以共享。不会转发私有列、仪器原始命令、设置和凭据字段或其他工程。切换工程或断开配对即停止。'
  $deadline=[DateTime]::UtcNow.AddSeconds(15)
  $phase='owned-framework-window'
  $shape='roots=0'
  $cache=@{}
  function Is-ExactFixtureProcess([int]$PidValue){
    if($PidValue -eq $OwnerPid){return $true}
    if($PidValue -le 0){return $false}
    if($cache.ContainsKey($PidValue)){return $cache[$PidValue]}
    $cursor=$PidValue
    for($i=0;$i -lt 8;$i++){
      $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
      if(!$proc -or $proc.Name -ine 'msedgewebview2.exe' -or !$proc.ParentProcessId){break}
      $cursor=[int]$proc.ParentProcessId
      if($cursor -eq $OwnerPid){$cache[$PidValue]=$true;return $true}
    }
    $cache[$PidValue]=$false;return $false
  }
  try{
    do{
      $dialogs=@([FollowerNativeInput]::OwnedConfirmRoots([uint32]$OwnerPid,$title,$root))
      $shape='roots='+$dialogs.Count+[FollowerNativeInput]::OwnedConfirmShape([uint32]$OwnerPid,$title,$root)
      if($dialogs.Count -gt 1){throw 'Ambiguous framework confirmation.'}
      if($dialogs.Count -eq 1){
        $dialog=$dialogs[0]
        $phase='framework-accessibility'
        [FollowerNativeInput]::FocusOwned($dialog,[uint32]$OwnerPid)
        # The visible framework prompt explicitly arms trusted clicks after
        # 350 ms. Wait once, then inspect the actual accessible DOM.
        Start-Sleep -Milliseconds 500
        $uia=[Windows.Automation.AutomationElement]::FromHandle($dialog)
        if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $dialog.ToInt64()){throw 'Framework root identity mismatch.'}
        $items=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
        if($items.Count -gt 160){throw 'Unexpected confirmation hierarchy.'}
        $nameCount=0;$yes=@();$no=@()
        foreach($el in $items){
          $row=$el.Current
          if(!(Is-ExactFixtureProcess $row.ProcessId) -or $row.IsOffscreen){continue}
          $caption=([string]$row.Name).Trim()
          if($caption -ceq $wantedName){$nameCount++}
          if($row.ControlType -ne [Windows.Automation.ControlType]::Button -or !$row.IsEnabled){continue}
          if($caption -ceq $accept){$yes+=,$el}
          if($caption -ceq '取消'){$no+=,$el}
        }
        $shape=('roots=1;nodes={0};message={1};accept={2};cancel={3}' -f $items.Count,$nameCount,$yes.Count,$no.Count)
        if($nameCount -ge 1 -and $yes.Count -eq 1 -and $no.Count -eq 1){
          $phase='framework-trusted-click'
          $yesRect=$yes[0].Current.BoundingRectangle
          $cancelRect=$no[0].Current.BoundingRectangle
          $rect=if($Action -eq 'ConfirmShare'){$yesRect}else{$cancelRect}
          if($yesRect.IsEmpty -or $cancelRect.IsEmpty -or $yesRect.IntersectsWith($cancelRect)){throw 'Confirmation buttons have invalid geometry.'}
          [FollowerNativeInput]::ClickOwnedConfirm($root,$dialog,[uint32]$OwnerPid,$title,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
          Write-Output ('DKDS_LAN_CONFIRM_EVENT=trusted-framework-click;'+$shape)
          exit 0
        }
      }
      Start-Sleep -Milliseconds 120
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Exact framework confirmation not identifiable.'
  }catch{
    Write-Output ('DKDS_LAN_CONFIRM_FAILURE='+$phase+';'+$shape)
    exit 1
  }
}
