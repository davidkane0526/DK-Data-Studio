# Exact normal stock-host controls, no debugger or renderer calls.
$stockName='DK Test Studio - Keithley 4200A'
$stockId='com.dkts.keithley-4200 · v0.8.273'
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
function StockClick([scriptblock]$find){
 [FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid)
 $deadline=[DateTime]::UtcNow.AddSeconds(20)
 do {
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
       [FollowerNativeInput]::ClickPulseManager($root,[uint32]$OwnerPid,$now.Left,$now.Top,$now.Width,$now.Height,$point.X,$point.Y)
       return
      }
     }
    }
   }
  }catch [Windows.Automation.ElementNotAvailableException]{}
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
 if(StockOneButton @('安装本地插件 ZIP')){return}
 StockClick {StockOneButton @('软件管理 ▾','软件管理')}
 StockClick {StockOneButton @('插件管理')}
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
 'StockRefresh' {StockClick {StockOneButton @('刷新插件目录')};Write-Output 'STOCK_DKTS_REFRESH=physical';exit 0}
 'StockInspectResource' {if(StockResource){Write-Output 'STOCK_DKTS_RESOURCE=not-local'}else{Write-Output 'STOCK_DKTS_RESOURCE=pending'};exit 0}
 'StockCloseWindow' {StockClick {StockOneButton @('关闭窗口')};Write-Output 'STOCK_DKTS_CLOSE=normal';exit 0}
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
 if($phase -cnotin @('dispatch','super-card','super-selector','super-await','super-reopen','workspace-initial','workspace-return','workspace-await','workspace-overflow','offline-await')){$phase='unknown'}
 $line=[int]$_.InvocationInfo.ScriptLineNumber
 if($line -lt 0 -or $line -gt 10000){$line=0}
 Write-Output ('STOCK_DKTS_ERROR='+$Action+':'+$phase+':'+$kind+':line='+$line)
 exit 1
}
