# Run exclusively for the real parented framework confirmation. No invoke,
# renderer script, hidden input path or arbitrary desktop click.
if($Action -cin @('StockCancelUpdate','StockApproveUpdate')){
  if($ExpectedVersion -cne '0.8.272'){throw 'Only the old running package may authorize this exact update.'}
  $title='更新 DKTS 插件'
  $accept='更新'
  $wantedName='DK Test Studio - Keithley 4200A v0.8.273'
  $wantedId='com.dkts.keithley-4200'
  $wantedDigest='22658473655f982d992849fb65e6cfbd86a6c5c2889f7953e46dc91234d363f3'
  $wantedMessage='从 v0.8.272 更新到 v0.8.273，重启后生效。当前插件及工程数据不变。'
  $deadline=[DateTime]::UtcNow.AddSeconds(65)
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
      $shape='roots='+$dialogs.Count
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
        $nameCount=0;$idCount=0;$warningCount=0;$currentCount=0;$digestCount=0;$yes=@();$no=@()
        foreach($el in $items){
          $row=$el.Current
          if(!(Is-ExactFixtureProcess $row.ProcessId) -or $row.IsOffscreen){continue}
          $caption=([string]$row.Name).Trim()
          if($caption -ceq $wantedName){$nameCount++}
          if($caption -ceq $wantedId){$idCount++}
          if($caption -ceq $wantedMessage){$warningCount++}
          if($caption -ceq '0.8.272'){$currentCount++}
          if($caption -ceq $wantedDigest){$digestCount++}
          if($row.ControlType -ne [Windows.Automation.ControlType]::Button -or !$row.IsEnabled){continue}
          if($caption -ceq $accept){$yes+=,$el}
          if($caption -ceq '取消'){$no+=,$el}
        }
        $shape=('roots=1;nodes={0};name={1};id={2};warning={3};current={4};digest={5};accept={6};cancel={7}' -f $items.Count,$nameCount,$idCount,$warningCount,$currentCount,$digestCount,$yes.Count,$no.Count)
        if($nameCount -ge 1 -and $idCount -ge 1 -and $warningCount -ge 1 -and $currentCount -ge 1 -and $digestCount -ge 1 -and $yes.Count -eq 1 -and $no.Count -eq 1){
          $phase='framework-trusted-click'
          $rect=$yes[0].Current.BoundingRectangle
          $cancelRect=$no[0].Current.BoundingRectangle
          if($rect.IsEmpty -or $cancelRect.IsEmpty -or $rect.IntersectsWith($cancelRect)){throw 'Confirmation buttons have invalid geometry.'}
          $hit=if($Action -ceq 'StockCancelUpdate'){$cancelRect}else{$rect}
          [FollowerNativeInput]::ClickOwnedConfirm($root,$dialog,[uint32]$OwnerPid,$title,$hit.Left,$hit.Top,$hit.Width,$hit.Height)
          $gone=[DateTime]::UtcNow.AddSeconds(10)
          do{
            $open=@([FollowerNativeInput]::OwnedConfirmRoots([uint32]$OwnerPid,$title,$root))
            if($open.Count -eq 0){break}
            if($open.Count -ne 1 -or $open[0] -ne $dialog){throw 'Unexpected second signed approval window.'}
            Start-Sleep -Milliseconds 120
          }while([DateTime]::UtcNow -lt $gone)
          if($open.Count -ne 0){throw 'Exact signed approval remained visible.'}
          $choice=if($Action -ceq 'StockCancelUpdate'){'cancel'}else{'update'}
          Write-Output ('STOCK_SIGNED_CONSENT='+$choice+';'+$shape)
          exit 0
        }
      }
      Start-Sleep -Milliseconds 120
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Exact framework confirmation not identifiable.'
  }catch{
    Write-Output ('STOCK_SIGNED_CONSENT_FAILURE='+$phase+';'+$shape)
    exit 1
  }
}
