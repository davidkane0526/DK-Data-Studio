# Actual native accessibility discovery for the exact ordinary plugin Install CTA,
# never an Invoke pattern, generic caption, or renderer-supplied coordinate.
if($Action -eq 'ClickPluginInstall'){
  $label='安装本地插件 ZIP'
  $cache=@{}
  function Is-InstallFixtureProcess([int]$PidValue){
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
  $query=[Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button),
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label))
  function Find-InstallAction {
    $uia=[Windows.Automation.AutomationElement]::FromHandle($root)
    if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $root.ToInt64()){throw 'Plugin Install root identity mismatch.'}
    $candidates=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,$query))
    if($candidates.Count -gt 1){throw 'Ambiguous exact ordinary plugin Install CTA.'}
    if($candidates.Count -eq 0){return $null}
    $button=$candidates[0];$row=$button.Current
    if(!(Is-InstallFixtureProcess $row.ProcessId) -or $row.IsOffscreen -or !$row.IsEnabled -or $row.Name -cne $label){return $null}
    return $button
  }
  function Install-OwnsPoint($button,[int]$x,[int]$y){
    $id=($button.GetRuntimeId() -join ',')
    if(!$id){return $false}
    $hit=[Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($x,$y))
    $walker=[Windows.Automation.TreeWalker]::RawViewWalker
    for($i=0;$i -lt 8 -and $null -ne $hit;$i++){
      if(($hit.GetRuntimeId() -join ',') -ceq $id){return (Is-InstallFixtureProcess $hit.Current.ProcessId)}
      $hit=$walker.GetParent($hit)
    }
    return $false
  }
  $phase='manager-focus'
  try{
    [FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid)
    $deadline=[DateTime]::UtcNow.AddSeconds(12)
    do{
      $phase='exact-accessible-manager-button'
      $button=Find-InstallAction
      if($button){
        $rect=$button.Current.BoundingRectangle
        if(!$rect.IsEmpty){
          $phase='manager-hover'
          $point=[FollowerNativeInput]::HoverPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
          Start-Sleep -Milliseconds 250
          # Hover or rendering can replace the node. Re-discover the exact
          # action and prove the live hit is that action before physical click.
          $phase='manager-current-ui-hit'
          $fresh=Find-InstallAction
          if($fresh){
            $now=$fresh.Current.BoundingRectangle
            if(!$now.IsEmpty -and [Math]::Abs(($now.Left+$now.Width/2)-$point.X) -le .5 -and [Math]::Abs(($now.Top+$now.Height/2)-$point.Y) -le .5 -and (Install-OwnsPoint $fresh $point.X $point.Y)){
              $phase='manager-physical-click'
              [FollowerNativeInput]::ClickPulseManager($root,[uint32]$OwnerPid,$now.Left,$now.Top,$now.Width,$now.Height,$point.X,$point.Y)
              Write-Output 'DKDS_ROUTE_INSTALL_EVENT=exact-accessible-physical-click'
              exit 0
            }
          }
        }
      }
      Start-Sleep -Milliseconds 120
    }while([DateTime]::UtcNow -lt $deadline)
    throw 'Exact current ordinary plugin Install CTA not physically hittable.'
  }catch{
    Write-Output ('DKDS_ROUTE_INSTALL_FAILURE='+$phase)
    exit 1
  }
}
