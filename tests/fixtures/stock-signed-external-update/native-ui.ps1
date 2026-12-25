# Exact normal stock-host controls, no debugger or renderer calls.
$stockName='DK Test Studio - Keithley 4200A'
$stockId='com.dkts.keithley-4200 · v'+$ExpectedVersion
$stockCache=@{}
function Is-StockProcess([int]$id){
 if($id -eq $OwnerPid){return $true}
 if($id -le 0){return $false}
 if($stockCache.ContainsKey($id)){return $stockCache[$id]}
 $cursor=$id
 for($i=0;$i -lt 8;$i++){
  $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
  if(!$proc -or $proc.Name -ine 'msedgewebview2.exe' -or !$proc.ParentProcessId){break}
  $cursor=[int]$proc.ParentProcessId
  if($cursor -eq $OwnerPid){$stockCache[$id]=$true;return $true}
 }
 $stockCache[$id]=$false;return $false
}
function StockRoot {
 $ui=[Windows.Automation.AutomationElement]::FromHandle($root)
 if($ui.Current.ProcessId -ne $OwnerPid -or $ui.Current.NativeWindowHandle -ne $root.ToInt64()){throw 'Stock root changed.'}
 return $ui
}
function StockNodes($el,[bool]$visible=$true,[int]$limit=8000){
 $rows=@($el.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
 if($rows.Count -gt $limit){throw 'Stock proof UI inventory exceeded fixed bound.'}
 foreach($node in $rows){
  try{$c=$node.Current;if((Is-StockProcess $c.ProcessId) -and (!$visible -or !$c.IsOffscreen)){ $node }}catch [Windows.Automation.ElementNotAvailableException]{}
 }
}
function StockButtons([string[]]$names){
 StockNodes (StockRoot) | Where-Object {
  $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -cin $names
 }
}
function StockOneButton([string[]]$names){
 $matches=@(StockButtons $names);if($matches.Count -gt 1){throw 'Ambiguous stock proof control.'};if($matches.Count -eq 1){return $matches[0]}
}
function StockHit($button,[int]$x,[int]$y){
 $id=($button.GetRuntimeId()-join ',');if(!$id){return $false}
 $node=[Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($x,$y))
 $walker=[Windows.Automation.TreeWalker]::RawViewWalker
 for($i=0;$i -lt 8 -and $node;$i++){
  if(($node.GetRuntimeId()-join ',') -ceq $id){return (Is-StockProcess $node.Current.ProcessId)}
  $node=$walker.GetParent($node)
 }
 return $false
}
function StockFocusState {
 return [FollowerNativeInput]::StockFocusState($root,[uint32]$OwnerPid)
}
function StockFocus {
 # The stock root exists before WebView2/parented startup UI is always ready.
 # Wait on the same exact owned HWND only; no alternate window or input.
 $end=[DateTime]::UtcNow.AddSeconds(16)
 $state='unknown';$attempts=0
 do{
  $state=StockFocusState
  if($state -ceq 'changed'){throw 'Exact stock input root changed.'}
  if($state -ceq 'foreground'){return}
  if($state -ceq 'inactive' -and $attempts -lt 4){
   $attempts++
   try{[FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid);return}
   catch {
    $err=$_.Exception
    for($i=0;$i -lt 5 -and $err -and $err -isnot [System.InvalidOperationException];$i++){$err=$err.InnerException}
    $state=StockFocusState
    if($state -ceq 'changed'){throw}
    # Only exact known native focus/readiness failures may be retried;
    # no physical click has occurred, and the same root is mandatory.
    if($err -isnot [System.InvalidOperationException] -or
      !(($err.Message -ceq 'Focus not acquired for exact owned root.' -and $state -cin @('inactive','foreground')) -or
        ($err.Message -ceq 'Input root changed.' -and $state -ceq 'disabled'))){throw}
   }
  }
  Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 Write-Output ('STOCK_DKTS_FOCUS='+$state+';attempts='+$attempts)
 throw 'Exact stock input root did not become ready.'
}
function StockClick([scriptblock]$find){
 StockFocus
 $deadline=[DateTime]::UtcNow.AddSeconds(20)
 do {
  $target=$null
  try {
   $button=& $find
   if($button){
    $rect=$button.Current.BoundingRectangle
    if(!$rect.IsEmpty){
     $point=[FollowerNativeInput]::HoverPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
     Start-Sleep -Milliseconds 250
     $fresh=& $find
     if($fresh){
      $now=$fresh.Current.BoundingRectangle
      if(!$now.IsEmpty -and [Math]::Abs(($now.Left+$now.Width/2)-$point.X) -le .5 -and [Math]::Abs(($now.Top+$now.Height/2)-$point.Y) -le .5 -and (StockHit $fresh $point.X $point.Y)){
       $target=[pscustomobject]@{rect=$now;point=$point}
      }
     }
    }
   }
  }catch{if(!(StockTransient $_)){throw}}
  if($target){
   # A physical input is never retried or caught as stale. The existing
   # native helper revalidates the foreground root and exact geometry.
   $now=$target.rect;$point=$target.point
   [FollowerNativeInput]::ClickPulseManager($root,[uint32]$OwnerPid,$now.Left,$now.Top,$now.Width,$now.Height,$point.X,$point.Y)
   return
  }
  Start-Sleep -Milliseconds 180
 }while([DateTime]::UtcNow -lt $deadline)
 throw 'Exact current stock proof control not physically hittable.'
}
function StockAwait([scriptblock]$probe,[int]$seconds=30){
 $end=[DateTime]::UtcNow.AddSeconds($seconds)
 do{
  try{$result=& $probe;if($result){return $result}}catch [Windows.Automation.ElementNotAvailableException]{}
  Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $end)
 throw 'Stock proof expected visible evidence absent.'
}
function StockOpenManager{
 $script:StockPhase='manager-ready'
 StockFocus
 if(StockOneButton @('安装本地插件 ZIP')){return}
 $script:StockPhase='manager-trigger'
 StockClick {StockOneButton @('软件管理 ▾','软件管理')}
 $script:StockPhase='manager-item'
 StockClick {StockOneButton @('插件管理')}
 $script:StockPhase='manager-await'
 $null=StockAwait {StockOneButton @('安装本地插件 ZIP')} 30
}
function StockFindCardOnce{
 $nodes=@(StockNodes (StockRoot) $false)
 $heads=@($nodes | Where-Object {([string]$_.Current.Name).Trim() -ceq $stockName -and $_.Current.ControlType -ne [Windows.Automation.ControlType]::Button})
 $walker=[Windows.Automation.TreeWalker]::RawViewWalker
 $answers=@()
 foreach($head in $heads){
  $el=$head
  for($i=0;$i -lt 7 -and $el;$i++){
   # Never treat the complete main window/manager as the card scope.
   $desc=@($el.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 180){break}
   $owned=@($desc | Where-Object {Is-StockProcess $_.Current.ProcessId})
   $names=@($owned | ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -ccontains $stockId){
    $supers=@($owned | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
     ($_.Current.AutomationId -cmatch '^plugin-manager-title-[0-9]+-super$' -or
      ([string]$_.Current.Name).Trim() -cmatch '^(设为主界面（SUPER）|当前主界面（SUPER）)( DK Test Studio - Keithley 4200A)?$')})
    if($supers.Count -eq 1 -and $names -ccontains '已启用' -and $names -ccontains '本地安装' -and $names -ccontains 'TOP'){
     $answers+=,[pscustomobject]@{Root=$el;Button=$supers[0];Super=($names -ccontains 'SUPER')}
     break
    }
   }
   $el=$walker.GetParent($el)
  }
 }
 if($answers.Count -gt 1){
  $unique=@($answers | ForEach-Object {($_.Button.GetRuntimeId()-join ',')} | Select-Object -Unique)
  if($unique.Count -ne 1){throw 'Ambiguous exact DKTS external card.'}
 }
 if($answers.Count){return $answers[0]}
}
# PowerShell may wrap a stale UIA element in MethodInvocationException.
# Retry only the exact transient UIA exception; every other error remains fatal.
function StockTransient($record){
 $err=$record.Exception
 for($i=0;$i -lt 5 -and $err;$i++){
  if($err -is [Windows.Automation.ElementNotAvailableException]){return $true}
  $err=$err.InnerException
 }
 return $false
}
function StockFindCard{
 try{StockFindCardOnce}catch{if(!(StockTransient $_)){throw}}
}
function StockSearchCard{
 # Search is a non-authorizing, fixed presentation field; never use it to
 # trigger an install, test or capability.
 $edits=@(StockNodes (StockRoot) | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and
  ([string]$_.Current.Name).Trim() -ceq '搜索插件名称、ID、能力…' -and $_.Current.IsEnabled})
 if($edits.Count -ne 1){return}
 $value=$null
 if(!$edits[0].TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly){return}
 $value.SetValue('com.dkts.keithley-4200')
 if($value.Current.Value -cne 'com.dkts.keithley-4200'){throw 'Manager search field did not retain fixed ID.'}
}
function StockCard{
 $card=StockFindCard
 if(!$card){StockSearchCard}
 return StockAwait {StockFindCard} 45
}
function StockWorkspaceEvidenceOnce{
 $nodes=@(StockNodes (StockRoot))
 $names=@($nodes | ForEach-Object {([string]$_.Current.Name).Trim()})
 $buttons=@($nodes | Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
 $buttonNames=@($buttons | ForEach-Object {([string]$_.Current.Name).Trim()})
 $manager=$buttonNames -ccontains '安装本地插件 ZIP'
 $card=$null
 if($manager){$card=StockFindCard}
 $current=[bool]($card -and $card.Super -and $card.Button.Current.IsEnabled)
 $superDone=[bool]($names -ccontains ($stockName+' 已设为 SUPER 主界面；其他 TOP 保持独立窗口。'))
 $failure=[bool](@($names | Where-Object {$_ -cmatch '^设置主界面失败：'}).Count)
 $nav=[bool]($names -ccontains '导航' -or $names -ccontains '工程导航' -or $names -ccontains 'Project Explorer' -or $buttonNames -ccontains '打开或收起工程导航')
 $port=[bool]($buttonNames -ccontains '端口' -or $buttonNames -ccontains 'Ports' -or $buttonNames -ccontains '扫描并查看 4200A 实装端口' -or $buttonNames -ccontains 'Scan and view installed 4200A ports')
 $connect=[bool]($buttonNames -ccontains '连接' -or $buttonNames -ccontains 'Connect')
 $identified=[bool]($names -ccontains '已识别' -or $names -ccontains 'Identified')
 $offline=[bool]($names -ccontains 'DK Test Studio · 4200A 离线' -or $names -ccontains 'DK Test Studio · 4200A offline' -or $names -ccontains '未连接，禁止输出')
 $overflow=[bool]($buttonNames -ccontains '更多功能 ▾' -or $buttonNames -ccontains '更多功能' -or $buttonNames -ccontains 'More functions')
 $topbar=[bool]($buttonNames -ccontains '软件管理 ▾' -or $buttonNames -ccontains '软件管理')
 return [pscustomobject]@{manager=[bool]$manager;current=$current;topbar=$topbar;nav=$nav;port=$port;connect=$connect;offline=$offline;identified=$identified;failure=$failure;done=$superDone;overflow=$overflow;menuConnect=$false;menuPort=$false;menuVisible=$false;menuIdentified=$false}
}
function StockWorkspaceEvidence{
 try{StockWorkspaceEvidenceOnce}catch{if(!(StockTransient $_)){throw}}
}
function StockDiagnostic([string]$phase,$e){
 if($phase -cnotin @('super-selected','workspace','workspace-overflow','offline')){throw 'Unknown stock diagnostic phase.'}
 if(!$e){Write-Output ('STOCK_DKTS_DIAGNOSTIC='+$phase+':unavailable');return}
 $parts=@(foreach($key in @('manager','current','topbar','nav','port','connect','offline','identified','failure','done','overflow','menuVisible','menuPort','menuConnect','menuIdentified')){$key+'='+[int][bool]$e.$key})
 Write-Output ('STOCK_DKTS_DIAGNOSTIC='+$phase+':'+($parts -join ','))
}
function StockWorkspaceBase($e){
 return ($e -and $e.nav -and !$e.manager -and !$e.identified -and !$e.failure)
}
function StockWorkspaceReady($e){
 return ((StockWorkspaceBase $e) -and ($e.port -or $e.menuPort) -and ($e.connect -or $e.menuConnect) -and !$e.menuIdentified)
}
function StockOverflowButton {StockOneButton @('更多功能 ▾','更多功能','More functions')}
function StockOverflowEvidenceOnce{
 # Core materializes a visible role=menu from hidden command membership.
 # Only accessible enabled menu items from the real visible owned menu count.
 $menus=@(StockNodes (StockRoot)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Menu})
 if($menus.Count -gt 1){throw 'Ambiguous visible context menus.'}
 if(!$menus.Count){return [pscustomobject]@{visible=$false;port=$false;connect=$false;identified=$false}}
 $items=@(StockNodes $menus[0] $true 160|Where-Object {$_.Current.IsEnabled -and
  ($_.Current.ControlType -eq [Windows.Automation.ControlType]::MenuItem -or $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button)})
 $names=@($items|ForEach-Object {([string]$_.Current.Name).Trim()})
 $ports=@($names|Where-Object {$_ -cin @('端口','Ports','扫描并查看 4200A 实装端口','Scan and view installed 4200A ports')})
 $connect=@($names|Where-Object {$_ -cin @('连接','Connect')})
 if($ports.Count -gt 1 -or $connect.Count -gt 1){throw 'Ambiguous instrument overflow commands.'}
 return [pscustomobject]@{visible=$true;port=($ports.Count -eq 1);connect=($connect.Count -eq 1);identified=($names -ccontains '已识别' -or $names -ccontains 'Identified')}
}
function StockOverflowEvidence{
 try{StockOverflowEvidenceOnce}catch{if(!(StockTransient $_)){throw}}
}
function StockInspectOverflow($e){
 # Presentation only: toggle the exact Core overflow trigger; do not click
 # or invoke any instrument command in the resulting menu.
 $script:StockPhase='workspace-overflow'
 StockClick {StockOverflowButton}
 $end=[DateTime]::UtcNow.AddSeconds(8);$m=$null
 do{$m=StockOverflowEvidence;if($m -and $m.visible){break};Start-Sleep -Milliseconds 200}while([DateTime]::UtcNow -lt $end)
 if($m -and $m.visible){
  $e.menuVisible=$true;$e.menuPort=$m.port;$e.menuConnect=$m.connect;$e.menuIdentified=$m.identified
 }
 StockDiagnostic 'workspace-overflow' $e
 if(!$e.menuVisible){throw 'Exact visible stock overflow menu absent.'}
 # The Core anchor is inside the menu interaction boundary and toggles it
 # closed (not an instrument action). Verify closed before leaving.
 StockClick {StockOverflowButton}
 $null=StockAwait { $m=StockOverflowEvidence;if($m -and !$m.visible){return $true} } 8
 if(!(StockWorkspaceReady $e)){throw 'Actual stock overflow lacks exact enabled instrument controls.'}
}
function StockChooseSuper{
 $script:StockPhase='super-card'
 $card=StockCard
 if($card.Super){return}
 if($card.Button.Current.IsOffscreen){
  $scroll=$null
  if($card.Button.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView()}
  else{StockSearchCard}
 }
 $script:StockPhase='super-selector'
 StockClick {
  $fresh=StockFindCard
  if($fresh -and !$fresh.Super -and $fresh.Button.Current.IsEnabled -and !$fresh.Button.Current.IsOffscreen){return $fresh.Button}
 }
 # setSuper is async; applySuperWorkspace may hide this manager before
 # the owner activity has activated or preference has persisted. Verify
 # exact current card only after manager finally re-renders. If the card
 # is hidden, reopen once through the ordinary physical manager route.
 $script:StockPhase='super-await'
 $deadline=[DateTime]::UtcNow.AddSeconds(40);$reopened=$false;$stable=0
 do{
  $e=StockWorkspaceEvidence
  if(!$e){Start-Sleep -Milliseconds 200;continue}
  if($e.failure){StockDiagnostic 'super-selected' $e;throw 'Stock SUPER selection reported failure.'}
  if($e.manager -and $e.current){StockDiagnostic 'super-selected' $e;return}
  if(StockWorkspaceReady $e){$stable++}else{$stable=0}
  if(!$e.manager -and !$reopened -and ($e.done -or $stable -ge 2)){
   $reopened=$true;$script:StockPhase='super-reopen';StockOpenManager;$script:StockPhase='super-await'
  }
  Start-Sleep -Milliseconds 250
 }while([DateTime]::UtcNow -lt $deadline)
 StockDiagnostic 'super-selected' (StockWorkspaceEvidence)
 throw 'Exact current stock SUPER card not confirmed after selector.'
}
function StockWorkspace{
 # Only the actual manager return is eligible. The selector above attests
 # exact selected SUPER; the restarted app starts directly in its workspace.
 $script:StockPhase='workspace-initial'
 $e=StockAwait {StockWorkspaceEvidence} 8
 if($e.manager){
  if(!$e.current){StockDiagnostic 'workspace' $e;throw 'Manager does not show exact current SUPER.'}
  $script:StockPhase='workspace-return'
  StockClick {
   if(StockOneButton @('安装本地插件 ZIP')){StockOneButton @('返回主图','Back to main plot')}
  }
 }
 $script:StockPhase='workspace-await'
 $deadline=[DateTime]::UtcNow.AddSeconds(45);$overflowStable=0
 do{
  $e=StockWorkspaceEvidence
  if(!$e){Start-Sleep -Milliseconds 200;continue}
  if($e.failure){StockDiagnostic 'workspace' $e;throw 'Stock SUPER selection reported failure.'}
  if(StockWorkspaceReady $e){return}
  if((StockWorkspaceBase $e) -and $e.overflow){$overflowStable++}else{$overflowStable=0}
  if($overflowStable -ge 2){
   StockInspectOverflow $e
   return
  }
  Start-Sleep -Milliseconds 250
 }while([DateTime]::UtcNow -lt $deadline)
 StockDiagnostic 'workspace' (StockWorkspaceEvidence)
 throw 'Stock proof expected visible workspace evidence absent.'
}
function StockOffline{
 StockWorkspace
 $script:StockPhase='offline-await'
 $deadline=[DateTime]::UtcNow.AddSeconds(35)
 do{
  $e=StockWorkspaceEvidence
  if(!$e){Start-Sleep -Milliseconds 200;continue}
  if($e.failure){StockDiagnostic 'offline' $e;throw 'Stock SUPER selection reported failure.'}
  if((StockWorkspaceBase $e) -and $e.offline){return}
  Start-Sleep -Milliseconds 250
 }while([DateTime]::UtcNow -lt $deadline)
 StockDiagnostic 'offline' (StockWorkspaceEvidence)
 throw 'Stock proof expected visible offline evidence absent.'
}
function StockResource{
 $names=@(StockNodes (StockRoot) | ForEach-Object {([string]$_.Current.Name).Trim()})
 if($names -ccontains '4200A KULT 资源：需在仪器 Windows 上安装' -or $names -ccontains '4200A KULT 资源： 需在仪器 Windows 上安装' -or
  (($names -ccontains '4200A KULT 资源：') -and ($names -ccontains '需在仪器 Windows 上安装'))){return $true}
 return $false
}
function StockCloseTabOnce{
 # The exact Core project tablist, never unrelated plot/editor tabs.
 $lists=@(StockNodes (StockRoot)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Tab -and
  ($_.Current.AutomationId -ceq 'projectTabs' -or $_.Current.Name -ceq '项目')})
 if($lists.Count -ne 1){return $false}
 $tabs=@(StockNodes $lists[0] $true 80|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem})
 return ($tabs.Count -eq 1 -and ([string]$tabs[0].Current.Name).Trim() -ceq '项目 1')
}
function StockCloseTab{
 try{return (StockCloseTabOnce)}catch{if(!(StockTransient $_)){throw};return $false}
}
function StockCloseMetaEvidence([string[]]$names){
 # Core emits dt/dd for the exact one dirty project; Chromium accessibility
 # may deduplicate equal label and value or expose one combined text atom.
 # The separate single visible project tab and dirty count remain mandatory.
 $atoms=@($names|ForEach-Object {([string]$_).Trim() -replace '\s+',' '}|Where-Object {$_ -cmatch '^项目(?:\s|[:：])'})
 $single=@($atoms|Where-Object {$_ -ceq '项目 1'})
 $combined=@($atoms|Where-Object {$_ -ceq '项目 1 项目 1'})
 $unexpected=@($atoms|Where-Object {$_ -cnotin @('项目 1','项目 1 项目 1')})
 $valid=($unexpected.Count -eq 0 -and
  (($single.Count -ge 1 -and $single.Count -le 2 -and $combined.Count -eq 0) -or
   ($single.Count -eq 0 -and $combined.Count -eq 1)))
 return [pscustomobject]@{valid=$valid;single=[Math]::Min($single.Count,3);combined=[Math]::Min($combined.Count,3);unexpected=($unexpected.Count -gt 0)}
}
function StockCloseDialogOnce{
 $heads=@(StockNodes (StockRoot)|Where-Object {([string]$_.Current.Name).Trim() -ceq '退出 DK Data Studio？' -and
  $_.Current.ControlType -ne [Windows.Automation.ControlType]::Button})
 $result=[pscustomobject]@{present=($heads.Count -gt 0);message=$false;singleMeta=$false;metaSingle=0;metaCombined=0;metaUnexpected=$false;yes=$false;no=$false;exact=$false;button=$null}
 $answers=@();$acceptedMeta=$null
 foreach($head in $heads){
  $scope=$head
  for($i=0;$i -lt 8 -and $scope;$i++){
   $desc=@($scope.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 160){break}
   $owned=@($desc|Where-Object {(Is-StockProcess $_.Current.ProcessId) -and !$_.Current.IsOffscreen})
   $names=@($owned|ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -cnotcontains '退出 DK Data Studio？'){ $scope=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($scope);continue }
   $message=@($names|Where-Object {$_ -ceq '有 1 个项目有未保存的修改。选择取消后可以继续保存。'})
   $meta=StockCloseMetaEvidence $names
   $yes=@($owned|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '不保存退出'})
   $no=@($owned|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '取消'})
   $result.message=($message.Count -eq 1);$result.singleMeta=$meta.valid
   $result.metaSingle=$meta.single;$result.metaCombined=$meta.combined;$result.metaUnexpected=$meta.unexpected
   $result.yes=($yes.Count -eq 1);$result.no=($no.Count -eq 1)
   if($result.message -and $result.singleMeta -and $result.yes -and $result.no){
    $yesRect=$yes[0].Current.BoundingRectangle;$noRect=$no[0].Current.BoundingRectangle
    if($yesRect.IsEmpty -or $noRect.IsEmpty -or $yesRect.IntersectsWith($noRect)){throw 'Invalid close choice geometry.'}
    $acceptedMeta=$meta;$answers+=,$yes[0];break
   }
   $scope=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($scope)
  }
 }
 if($answers.Count){
  $unique=@($answers|ForEach-Object {($_.GetRuntimeId()-join ',')}|Select-Object -Unique)
  if($unique.Count -ne 1){throw 'Ambiguous exact disposable close disposition.'}
  $result.message=$true;$result.singleMeta=$true;$result.yes=$true;$result.no=$true;$result.exact=$true;$result.button=$answers[0]
  $result.metaSingle=$acceptedMeta.single;$result.metaCombined=$acceptedMeta.combined;$result.metaUnexpected=$acceptedMeta.unexpected
 }
 return $result
}
function StockCloseDialog{
 try{StockCloseDialogOnce}catch{if(!(StockTransient $_)){throw}}
}
function StockCloseDiagnostic([bool]$tab,$e){
 # No paths, project metadata, names, or text from the app enter output.
 $p=[int][bool]($e -and $e.present);$m=[int][bool]($e -and $e.message);$single=[int][bool]($e -and $e.singleMeta)
 $yes=[int][bool]($e -and $e.yes);$no=[int][bool]($e -and $e.no);$exact=[int][bool]($e -and $e.exact)
 $singleCount=if($e){[int]$e.metaSingle}else{0};$combinedCount=if($e){[int]$e.metaCombined}else{0};$unexpected=[int][bool]($e -and $e.metaUnexpected)
 Write-Output ('STOCK_DKTS_CLOSE_DIAGNOSTIC=tab='+[int]$tab+',dialog='+$p+',message='+$m+',singleMeta='+$single+',metaSingle='+$singleCount+',metaCombined='+$combinedCount+',metaUnexpected='+$unexpected+',discard='+$yes+',cancel='+$no+',exact='+$exact)
}
function StockOwnedProcessExited($originalStart){
 $p=Get-Process -Id $OwnerPid -ErrorAction SilentlyContinue
 if(!$p -or $p.HasExited){return $true}
 if($p.StartTime.ToUniversalTime() -ne $originalStart){throw 'Original stock owner identity changed.'}
 return $false
}
function StockCloseFixture{
 # The Node host already refuses an existing product profile. Confirm this
 # script also has the exact disposable runner-only WebView witness path.
 $script:StockPhase='close-profile'
 $fixture=[IO.Path]::GetFullPath($Profile);$dir=[IO.Path]::GetDirectoryName($fixture)
 if([IO.Path]::GetFileName($fixture) -cne 'webview' -or [IO.Path]::GetDirectoryName($dir) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or [IO.Path]::GetFileName($dir) -cnotmatch '^dkds-stock-external-proof-[a-f0-9]{32}$'){throw 'Invalid disposable stock close profile.'}
 foreach($path in @($dir,$fixture)){
  $item=Get-Item -LiteralPath $path
  if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid disposable stock profile directory.'}
 }
 $script:StockPhase='close-tab'
 $singleTab=$false;$tabDeadline=[DateTime]::UtcNow.AddSeconds(5)
 do{if(StockCloseTab){$singleTab=$true;break};Start-Sleep -Milliseconds 150}while([DateTime]::UtcNow -lt $tabDeadline)
 $start=(Get-Process -Id $OwnerPid -ErrorAction Stop).StartTime.ToUniversalTime()
 $script:StockPhase='close-window'
 StockClick {StockOneButton @('关闭窗口')}
 $script:StockPhase='close-await'
 $deadline=[DateTime]::UtcNow.AddSeconds(20);$e=$null
 do{
  if(StockOwnedProcessExited $start){Write-Output 'STOCK_DKTS_CLOSE=normal-exit';return}
  $roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DK Data Studio (Tauri preview)',[IntPtr]::Zero))
  if($roots.Count -gt 1 -or ($roots.Count -eq 1 -and $roots[0] -ne $root)){throw 'Stock owner root changed during close.'}
  if($roots.Count -eq 1){
   $e=StockCloseDialog
   if($e -and $e.exact){
    StockCloseDiagnostic $singleTab $e
    if(!$singleTab){throw 'Cannot discard without exact single fresh project tab.'}
    $script:StockPhase='close-disposition'
    StockClick { $fresh=StockCloseDialog;if($fresh -and $fresh.exact){return $fresh.button} }
    Write-Output 'STOCK_DKTS_CLOSE=discard-fresh-single-tab'
    return
   }
  }
  Start-Sleep -Milliseconds 200
 }while([DateTime]::UtcNow -lt $deadline)
 StockCloseDiagnostic $singleTab $e
 throw 'Normal stock close did not exit or present exact disposable disposition.'
}
function StockSaveTarget([string]$pathValue,[bool]$mustBeNew){
 $target=[IO.Path]::GetFullPath($pathValue);$dir=[IO.Path]::GetDirectoryName($target)
 $name=[IO.Path]::GetFileName($target)
 if($name -cnotin @('stock-before-restart.dkds.json','stock-after-restart.dkds.json') -or
  [IO.Path]::GetDirectoryName($dir) -ine [IO.Path]::GetFullPath($env:RUNNER_TEMP) -or
  [IO.Path]::GetFileName($dir) -cnotmatch '^dkds-stock-external-proof-[a-f0-9]{32}$'){throw 'Invalid disposable project save destination.'}
 $item=Get-Item -LiteralPath $dir
 if(!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Invalid disposable project save directory.'}
 if($mustBeNew){
  if(Test-Path -LiteralPath $target){throw 'Disposable Save As refuses existing file.'}
 }else{
  $file=Get-Item -LiteralPath $target
  if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1){throw 'Invalid saved disposable project file.'}
 }
 return $target
}
function StockSaveToolbar{
 $matches=@(StockButtons @('保存','Save'))
 $exact=@($matches|Where-Object {$_.Current.AutomationId -ceq 'saveProjectBtn'})
 if($exact.Count -gt 1){throw 'Ambiguous exact project save toolbar.'}
 if($exact.Count -eq 1){return $exact[0]}
 $unnamed=@($matches|Where-Object {!$_.Current.AutomationId})
 if($unnamed.Count -gt 1){throw 'Ambiguous exact project save toolbar.'}
 if($unnamed.Count -eq 1){return $unnamed[0]}
}
function StockSaveAsControlOnce{
 $heads=@(StockNodes (StockRoot)|Where-Object {([string]$_.Current.Name).Trim() -ceq '保存项目' -and $_.Current.ControlType -ne [Windows.Automation.ControlType]::Button})
 $answers=@()
 foreach($head in $heads){
  $scope=$head
  for($i=0;$i -lt 8 -and $scope;$i++){
   $desc=@($scope.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
   if($desc.Count -gt 160){break}
   $owned=@($desc|Where-Object {(Is-StockProcess $_.Current.ProcessId) -and !$_.Current.IsOffscreen})
   $names=@($owned|ForEach-Object {([string]$_.Current.Name).Trim()})
   $current=@($owned|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '保存当前'})
   $saveAs=@($owned|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '另存为'})
   $cancel=@($owned|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '取消'})
   if($names -ccontains '保存项目' -and $current.Count -eq 1 -and $saveAs.Count -eq 1 -and $cancel.Count -eq 1){
    if($names -cnotcontains '未命名项目'){throw 'Save As is not the exact unsaved disposable project.'}
    $answers+=,$saveAs[0];break
   }
   $scope=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($scope)
  }
 }
 if($answers.Count){
  $unique=@($answers|ForEach-Object {($_.GetRuntimeId()-join ',')}|Select-Object -Unique)
  if($unique.Count -ne 1){throw 'Ambiguous exact disposable Save As choice.'}
  return $answers[0]
 }
}
function StockSaveAsControl{
 try{StockSaveAsControlOnce}catch{if(!(StockTransient $_)){throw}}
}
function StockSaveProject{
 $script:StockPhase='save-fresh-tab'
 $null=StockAwait {if(StockCloseTab){return $true}} 5
 $script:StockPhase='save-toolbar'
 StockClick {StockSaveToolbar}
 $script:StockPhase='save-choice'
 StockClick {StockSaveAsControl}
}
function StockSavePickerRoot{
 $dialogs=@(foreach($title in @('Save As','另存为')){[FollowerNativeInput]::Roots([uint32]$OwnerPid,$title,$root)})
 if($dialogs.Count -gt 1){throw 'Ambiguous parented Save As dialogs.'}
 if($dialogs.Count -eq 1){return $dialogs[0]}
}
function StockSavePicker{
 $script:StockPhase='save-path'
 $target=StockSaveTarget $Profile $true
 $script:StockPhase='save-picker-root'
 $dialog=StockAwait {StockSavePickerRoot} 30
 $script:StockPhase='save-picker-edit'
 [FollowerNativeInput]::FocusOwned($dialog,[uint32]$OwnerPid)
 $edit=StockAwait {
  $now=StockSavePickerRoot
  if($now -ne $dialog){throw 'Exact parented Save As changed.'}
  $hwnd=[FollowerNativeInput]::StockSaveFilenameEdit($root,$dialog,[uint32]$OwnerPid)
  if($hwnd -ne [IntPtr]::Zero){return $hwnd}
 } 15
 $script:StockPhase='save-native'
 [FollowerNativeInput]::StockSaveExactNewProject($root,$dialog,$edit,[uint32]$OwnerPid,$target)
}
function StockSavedTabOnce([string]$wanted){
 $lists=@(StockNodes (StockRoot)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Tab -and
  ($_.Current.AutomationId -ceq 'projectTabs' -or $_.Current.Name -ceq '项目')})
 if($lists.Count -ne 1){return $false}
 $tabs=@(StockNodes $lists[0] $true 80|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::TabItem})
 return ($tabs.Count -eq 1 -and ([string]$tabs[0].Current.Name).Trim() -ceq $wanted)
}
function StockSavedTab([string]$wanted){
 try{return (StockSavedTabOnce $wanted)}catch{if(!(StockTransient $_)){throw};return $false}
}
function StockInspectSaved{
 $script:StockPhase='save-readback'
 $target=StockSaveTarget $Profile $false
 $wanted=[IO.Path]::GetFileName($target) -replace '\.dkds\.json$',''
 $null=StockAwait {if(StockSavedTab $wanted){return $true}} 20
}
function StockCloseClean{
 $script:StockPhase='clean-close-tab'
 StockInspectSaved
 $script:StockPhase='clean-close-window'
 StockClick {StockOneButton @('关闭窗口')}
 # No disposition path: normal orderly close or proof fails. A dirty project
 # confirmation is never answered here; preserved on-disk fixture stays intact.
}
function StockUpdateAction{
 if($ExpectedVersion -cne '0.8.272'){throw 'Only exact old running version may request proof update.'}
 $card=StockFindCard
 if(!$card -or !$card.Super){return}
 $buttons=@(StockNodes $card.Root $false 180|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '检查更新'})
 if($buttons.Count -gt 1){throw 'Ambiguous exact old DKTS update action.'}
 if($buttons.Count -eq 1){return $buttons[0]}
}
function StockCheckUpdate{
 $script:StockPhase='update-action'
 $button=StockAwait {StockUpdateAction} 40
 if($button.Current.IsOffscreen){
  $scroll=$null
  if($button.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView()}
 }
 StockSignedDiagnostic 'before-check'
 StockClick { $button=StockUpdateAction;if($button -and !$button.Current.IsOffscreen){return $button} }
 StockSignedDiagnostic 'after-check'
}
function StockUpdateAckButton{
 $heads=@(StockNodes (StockRoot)|Where-Object {([string]$_.Current.Name).Trim() -ceq '插件更新已安装' -and $_.Current.ControlType -ne [Windows.Automation.ControlType]::Button})
 $walker=[Windows.Automation.TreeWalker]::RawViewWalker
 $matches=@()
 foreach($head in $heads){
  $scope=$head
  for($i=0;$i -lt 7 -and $scope;$i++){
   $desc=@(StockNodes $scope $true 160)
   $names=@($desc|ForEach-Object {([string]$_.Current.Name).Trim()})
   if($names -ccontains '请重启 DKTS，v0.8.273 将在重启后启用。'){
    $ok=@($desc|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and ([string]$_.Current.Name).Trim() -ceq '知道了'})
    if($ok.Count -eq 1){$matches+=,$ok[0];break}
   }
   $scope=$walker.GetParent($scope)
  }
 }
 $unique=@($matches|Group-Object {($_.GetRuntimeId()-join ',')})
 if($unique.Count -gt 1){throw 'Ambiguous signed update acknowledgement.'}
 if($unique.Count -eq 1){return $unique[0].Group[0]}
}
$script:StockPhase='dispatch'
Write-Output ('STOCK_DKTS_ACTION='+$Action+':begin')
try{
switch -CaseSensitive ($Action){
 'StockOpenManager' {StockOpenManager;Write-Output 'STOCK_DKTS_MANAGER=visible';exit 0}
 'StockInspectCard' {$card=StockCard;Write-Output 'STOCK_DKTS_CARD=external-active-top-exact-version';exit 0}
 'StockInspectSuperCard' {$card=StockCard;if(!$card.Super){throw 'Persisted exact external workbench is not current SUPER.'};Write-Output 'STOCK_DKTS_SUPER=confirmed-current';exit 0}
 'StockSelectSuper' {StockChooseSuper;Write-Output 'STOCK_DKTS_SUPER=physical-selector-confirmed-current-or-already-current';exit 0}
 'StockInspectWorkspace' {StockWorkspace;Write-Output 'STOCK_DKTS_WORKSPACE=visible-unconnected-controls';exit 0}
 'StockInspectOffline' {StockOffline;Write-Output 'STOCK_DKTS_OFFLINE=visible';exit 0}
 'StockCheckUpdate' {StockCheckUpdate;Write-Output 'STOCK_SIGNED_UPDATE=physical-old-card-check';exit 0}
 'StockAcknowledgeUpdate' {$script:StockPhase='update-ack';StockClick {StockUpdateAckButton};Write-Output 'STOCK_SIGNED_UPDATE=physical-staged-info-ack';exit 0}
 'StockRefresh' {StockClick {StockOneButton @('刷新插件目录')};Write-Output 'STOCK_DKTS_REFRESH=physical';exit 0}
 'StockInspectResource' {if(StockResource){Write-Output 'STOCK_DKTS_RESOURCE=not-local'}else{Write-Output 'STOCK_DKTS_RESOURCE=pending'};exit 0}
 'StockCloseWindow' {StockCloseFixture;exit 0}
 'StockSaveProject' {StockSaveProject;Write-Output 'STOCK_DKTS_SAVE=physical-save-as-choice';exit 0}
 'StockSavePicker' {StockSavePicker;Write-Output 'STOCK_DKTS_SAVE=exact-native-new-file';exit 0}
 'StockInspectSaved' {StockInspectSaved;Write-Output 'STOCK_DKTS_SAVE=exact-renamed-saved-tab';exit 0}
 'StockCloseClean' {StockCloseClean;Write-Output 'STOCK_DKTS_CLOSE=physical-clean-close';exit 0}
}
}
catch{
 $kind='other'
 if(StockTransient $_){$kind='uia-stale'}
 elseif($_.Exception -is [System.Management.Automation.MethodInvocationException]){$kind='method-invocation'}
 elseif($_.Exception -is [System.InvalidOperationException]){$kind='invalid-operation'}
 elseif($_.Exception -is [System.ArgumentException]){$kind='argument'}
 elseif($_.Exception -is [System.Management.Automation.RuntimeException]){$kind='runtime'}
 $phase=$script:StockPhase
 if($phase -cnotin @('dispatch','manager-ready','manager-trigger','manager-item','manager-await','super-card','super-selector','super-await','super-reopen','workspace-initial','workspace-return','workspace-await','workspace-overflow','offline-await','close-profile','close-tab','close-window','close-await','close-disposition','save-fresh-tab','save-toolbar','save-choice','save-path','save-picker-root','save-picker-edit','save-native','save-readback','clean-close-tab','clean-close-window','update-action','update-ack')){$phase='unknown'}
 $line=[int]$_.InvocationInfo.ScriptLineNumber
 if($line -lt 0 -or $line -gt 10000){$line=0}
 if($Action -ceq 'StockSavePicker' -and $root){try{Write-Output ('STOCK_DKTS_SAVE_DIAGNOSTIC='+[FollowerNativeInput]::StockSaveShape($root,[uint32]$OwnerPid))}catch{}}
 Write-Output ('STOCK_DKTS_ERROR='+$Action+':'+$phase+':'+$kind+':line='+$line)
 exit 1
}
