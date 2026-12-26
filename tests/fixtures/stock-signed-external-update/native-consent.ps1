# Closed observed states from the actual same-owner public UI; no raw status strings.
function StockSignedProcess([int]$id){
 if($id -eq $OwnerPid){return $true}
 if($id -le 0){return $false}
 $cursor=$id
 for($i=0;$i -lt 8;$i++){
  $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
  if(!$proc -or $proc.Name -ine 'msedgewebview2.exe' -or !$proc.ParentProcessId){break}
  $cursor=[int]$proc.ParentProcessId
  if($cursor -eq $OwnerPid){return $true}
 }
 return $false
}
function StockSignedStale($record){
 $err=$record.Exception
 for($i=0;$i -lt 5 -and $err;$i++){
  if($err -is [Windows.Automation.ElementNotAvailableException]){return $true}
  $err=$err.InnerException
 }
 return $false
}
function StockSignedStatusBucket([string]$text){
 $text=$text.Trim()
 if(!$text){return 'unknown'}
 if($text -ceq '正在检查 DKTS 插件更新…'){return 'checking'}
 if($text -ceq 'DKTS 插件有新版本 v0.8.273'){return 'available'}
 if($text -ceq '正在验证官方 DKTS 插件 v0.8.273'){return 'verifying'}
 if($text -ceq '正在下载 DKTS 插件 v0.8.273'){return 'legacy-downloading'}
 if($text -ceq '当前宿主不支持插件更新'){return 'unsupported'}
 if($text -ceq 'DKTS 插件 v0.8.273 已安装，重启 DKTS 后生效'){return 'staged'}
 if($text -ceq 'DKTS 插件 · 4200A 离线' -or $text -ceq 'DK Test Studio · 4200A 离线'){return 'offline'}
 if($text.StartsWith('检查插件更新失败：') -or $text.StartsWith('插件更新失败：')){
  $phase=if($text.StartsWith('检查插件更新失败：')){'check-error'}else{'install-error'}
  $error=($text -replace '^(检查插件更新失败：|插件更新失败：)','').Trim()
  if($error -ceq '当前主程序缺少安全恢复能力，请先更新 DKTS。'){return $phase+'-recovery'}
  # Preserve the precise, finite product failure without printing renderer text or paths.
  if($error -ceq '此入口仅用于 DKDS 外部 DKTS 插件。'){return $phase+'-scope-app-id'}
  if($error -ceq '当前外部插件更新范围不可用。'){return $phase+'-scope-native-store'}
  if($error -ceq '当前已批准的 DKTS 外部插件版本已变化。'){return $phase+'-scope-native-loaded-identity'}
  if($error -ceq '当前已批准的 DKTS 外部插件已变化。'){return $phase+'-scope-script-grant'}
  if($error -ceq '只有当前启用的外部插件可以更新。'){return $phase+'-scope-activation'}
  if($error -ceq '当前外部插件版本已变化。'){return $phase+'-scope-definition'}
  if($error -ceq '插件更新文档身份无效。'){return $phase+'-scope-token-shape'}
  if($error -ceq '没有可用的 DKDS 主窗口。'){return $phase+'-scope-document-unready'}
  if($error -ceq 'DKDS 主窗口已变化，请重新检查插件更新。'){return $phase+'-scope-document-boundary'}
  if($error -cin @('无法联系 DKTS 官方插件通道。','官方插件通道响应无效。','官方插件下载未完成。','官方插件通道响应超过大小限制。','不能连接官方插件通道。')){return $phase+'-network'}
  if($error -ceq '官方插件目录已变更，请重新检查更新。'){return $phase+'-catalog-changed'}
  return $phase+'-other'
 }
 if($text -ceq 'DKTS 插件已是最新版本 v0.8.272'){return 'latest-old'}
 return 'other'
}
function StockSignedUiState{
 $state=[pscustomobject]@{status='unknown';legacy=$false;error=$false;ack=$false;action=0;enabled=0;owner='changed'}
 try{
  $state.owner=[FollowerNativeInput]::StockFocusState($root,[uint32]$OwnerPid)
  if($state.owner -ceq 'changed'){return $state}
  $uia=[Windows.Automation.AutomationElement]::FromHandle($root)
  if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $root.ToInt64()){return $state}
  $rows=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
  if($rows.Count -gt 8000){return $state}
  $cache=@{};$statuses=@()
  foreach($el in $rows){
   try {
    $row=$el.Current
    if($row.IsOffscreen){continue}
    $pidValue=[int]$row.ProcessId
    if(!$cache.ContainsKey($pidValue)){$cache[$pidValue]=StockSignedProcess $pidValue}
    if(!$cache[$pidValue]){continue}
    $caption=([string]$row.Name).Trim()
    if($caption -ceq '发现 DKTS 插件更新'){$state.legacy=$true}
    if($caption -ceq '插件更新失败'){$state.error=$true}
    if($caption -ceq '插件更新已安装'){$state.ack=$true}
    if($caption -ceq '检查更新' -and $row.ControlType -eq [Windows.Automation.ControlType]::Button){$state.action++;if($row.IsEnabled){$state.enabled++}}
    if($row.AutomationId -ceq 'statusBarMessage' -or $caption -ceq '应用状态栏'){
     $statuses+=,(StockSignedStatusBucket $caption)
     $children=@($el.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
     if($children.Count -le 180){foreach($child in $children){try{
      $cr=$child.Current;$cp=[int]$cr.ProcessId
      if(!$cache.ContainsKey($cp)){$cache[$cp]=StockSignedProcess $cp}
      if(!$cr.IsOffscreen -and $cache[$cp]){$statuses+=,(StockSignedStatusBucket ([string]$cr.Name))}
     }catch {if(!(StockSignedStale $_)){throw}}}}
    }
   }catch {if(!(StockSignedStale $_)){throw}}
  }
  $known=@($statuses|Where-Object {$_ -cnotin @('unknown','other')}|Select-Object -Unique)
  if($known.Count -eq 1){$state.status=$known[0]}elseif($known.Count -gt 1){$state.status='ambiguous'}elseif($statuses.Count){$state.status='other'}
 }catch {if(!(StockSignedStale $_)){throw}}
 return $state
}
function StockSignedDiagnostic([string]$phase,$observation=$null){
 if($phase -cnotin @('before-check','after-check','wait-consent','consent-timeout')){throw 'Unknown signed proof diagnostic phase.'}
 $e=if($null -eq $observation){StockSignedUiState}else{$observation}
 Write-Output ('STOCK_SIGNED_UI='+$phase+':status='+$e.status+';legacy='+[int]$e.legacy+';error='+[int]$e.error+';ack='+[int]$e.ack+';action='+[Math]::Min($e.action,9)+';enabled='+[Math]::Min($e.enabled,9)+';owner='+$e.owner)
}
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
  $deadline=[DateTime]::UtcNow.AddSeconds(135)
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
  $nextDiagnostic=[DateTime]::UtcNow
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
      if([DateTime]::UtcNow -ge $nextDiagnostic){
        $visible=StockSignedUiState
        StockSignedDiagnostic 'wait-consent' $visible
        if($dialogs.Count -eq 0 -and $visible.status -cmatch '^(check|install)-error-scope-[a-z-]+
        $nextDiagnostic=[DateTime]::UtcNow.AddSeconds(10)
      }
      Start-Sleep -Milliseconds 200
    }while([DateTime]::UtcNow -lt $deadline)
    StockSignedDiagnostic 'consent-timeout'
    Write-Output ('STOCK_SIGNED_NATIVE_SHAPE='+[FollowerNativeInput]::OwnedConfirmShape([uint32]$OwnerPid,$title,$root))
    throw 'Exact framework confirmation not identifiable.'
  }catch{
    Write-Output ('STOCK_SIGNED_CONSENT_FAILURE='+$phase+';'+$shape)
    exit 1
  }
}
){
          $phase=$visible.status;throw 'The actual stock owner reported a terminal scope rejection.'
        }
        $nextDiagnostic=[DateTime]::UtcNow.AddSeconds(10)
      }
      Start-Sleep -Milliseconds 200
    }while([DateTime]::UtcNow -lt $deadline)
    StockSignedDiagnostic 'consent-timeout'
    Write-Output ('STOCK_SIGNED_NATIVE_SHAPE='+[FollowerNativeInput]::OwnedConfirmShape([uint32]$OwnerPid,$title,$root))
    throw 'Exact framework confirmation not identifiable.'
  }catch{
    Write-Output ('STOCK_SIGNED_CONSENT_FAILURE='+$phase+';'+$shape)
    exit 1
  }
}
