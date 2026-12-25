# Run exclusively for the real parented framework confirmation. No invoke,
# renderer script, hidden input path or arbitrary desktop click.
if($Action -in @('ConfirmShare','CancelShare')){
  $kind=$env:DKDS_PROJECT_CONFIRM_KIND
  $peer=$env:DKDS_PROJECT_CONFIRM_PEER
  $fingerprint=$env:DKDS_PROJECT_CONFIRM_FP
  $address=$env:DKDS_PROJECT_CONFIRM_ADDRESS
  if($peer -cnotmatch '^dkds-[a-f0-9]{64}$' -or $fingerprint -cnotmatch '^[a-f0-9]{64}$'){throw 'Exact synthetic card identity required.'}
  $meta=@()
  switch -CaseSensitive ($kind) {
    'pair' {
      $title='确认设备配对';$accept='确定'
      $wantedName='请对照另一台电脑配对卡显示的完整指纹。 设备：'+$peer+' 指纹： '+$fingerprint+' 此步骤建立设备身份信任，状态查询范围不变；工程共享需另行确认。'
    }
    'share' {
      $title='配对设备只读查看当前工程';$accept='共享'
      $wantedName='向指定已配对设备共享当前工程的流程、测试类型及现有和以后提交的公开科学数值表？对方只读；公开流程、测试和表列名称也会显示。不会转发其他工程、私有列、仪器命令、设置或凭据。最长 2 小时，同一配对设备可重新连接；切换工程、配对或连接地址变化、停止共享时立即撤销。这不是 MCP 授权。'
      $meta=@('共享端',$address,'配对设备',$peer,'指纹',$fingerprint)
    }
    'receive' {
      $title='连接配对设备当前工程';$accept='连接'
      $wantedName='只读查看指定配对设备共享的当前工程；不会写入本机工程或操作仪器。请核对设备指纹及连接地址。最长 2 小时，切换当前工程、配对或地址变化时停止。'
      $meta=@('共享端',$address,'配对设备',$peer,'指纹',$fingerprint)
    }
    default {throw 'Unknown exact fixture confirmation.'}
  }
  if($meta.Count -gt 0 -and ($address -cnotmatch '^127\.0\.0\.1:[0-9]{5}$' -or [int]($address.Split(':')[1]) -lt 49152 -or [int]($address.Split(':')[1]) -gt 65535)){throw 'Exact loopback fixture endpoint required.'}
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
        $nameCount=0;$yes=@();$no=@();$observedMeta=@{}
        foreach($el in $items){
          $row=$el.Current
          if(!(Is-ExactFixtureProcess $row.ProcessId) -or $row.IsOffscreen){continue}
          $caption=([string]$row.Name).Trim()
          if((($caption -replace '\\s+',' ').Trim()) -ceq $wantedName){$nameCount++}
          foreach($expected in $meta){if($caption -ceq $expected){$observedMeta[$expected]=$true}}
          if($row.ControlType -ne [Windows.Automation.ControlType]::Button -or !$row.IsEnabled){continue}
          if($caption -ceq $accept){$yes+=,$el}
          if($caption -ceq '取消'){$no+=,$el}
        }
        $shape=('roots=1;nodes={0};message={1};meta={2};accept={3};cancel={4}' -f $items.Count,$nameCount,$observedMeta.Count,$yes.Count,$no.Count)
        if($nameCount -ge 1 -and $observedMeta.Count -eq $meta.Count -and $yes.Count -eq 1 -and $no.Count -eq 1){
          $phase='framework-trusted-click'
          $yesRect=$yes[0].Current.BoundingRectangle
          $cancelRect=$no[0].Current.BoundingRectangle
          $rect=if($Action -eq 'ConfirmShare'){$yesRect}else{$cancelRect}
          if($yesRect.IsEmpty -or $cancelRect.IsEmpty -or $yesRect.IntersectsWith($cancelRect)){throw 'Confirmation buttons have invalid geometry.'}
          [FollowerNativeInput]::ClickOwnedConfirm($root,$dialog,[uint32]$OwnerPid,$title,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
          Write-Output ('DKDS_PROJECT_CONFIRM_EVENT=trusted-framework-click;'+$shape)
          exit 0
        }
      }
      Start-Sleep -Milliseconds 120
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Exact framework confirmation not identifiable.'
  }catch{
    Write-Output ('DKDS_PROJECT_CONFIRM_FAILURE='+$phase+';'+$shape)
    exit 1
  }
}
