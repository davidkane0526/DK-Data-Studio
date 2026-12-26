# The script is embedded after the repository's existing exact native owner
# input mapping. It inspects only this owned UIA root; it never calls WebView
# developer tools or the application IPC directly.
$expected=[IO.Path]::GetFullPath($ExpectedProfile)
$anchor=[IO.Path]::GetFullPath($env:RUNNER_TEMP)+[IO.Path]::DirectorySeparatorChar
if(!$expected.StartsWith($anchor,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($expected) -cnotin @('profile-a','profile-b')){throw 'Exact disposable profile required.'}
Write-Output 'MEMORY_STEP=root-wait'
$roots=@()
$deadline=[DateTime]::UtcNow.AddSeconds(65)
do {
 $roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DK Data Studio (Tauri preview)',[IntPtr]::Zero))
 if($roots.Count -gt 1){throw 'Ambiguous exact native root.'}
 if($roots.Count -eq 1){break}
 Start-Sleep -Milliseconds 150
}while([DateTime]::UtcNow -lt $deadline)
if($roots.Count -ne 1){throw 'The expected actual app root did not appear.'}
$root=$roots[0]
Write-Output 'MEMORY_STEP=focus'
$until=[DateTime]::UtcNow.AddSeconds(16)
do{
 try{[FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid);$focused=$true;break}catch{Start-Sleep -Milliseconds 300}
}while([DateTime]::UtcNow -lt $until)
if(!$focused){throw 'Exact actual window did not focus.'}
Write-Output 'MEMORY_STEP=focused'
function ExactDisplayedProfile($id){
 # Probe only this exact actual UI PID and its bounded WebView ancestor chain.
 # Do not enumerate by name, and never log command lines or paths.
 $cursor=$id
 for($i=0;$i -lt 5;$i++){
  $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
  if(!$proc -or $proc.Name -ine 'msedgewebview2.exe'){Write-Host 'MEMORY_PROFILE=wrong-process-kind';return $false}
  $match=[regex]::Match([string]$proc.CommandLine,'(?i)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))')
  if($match.Success){
   $value=@($match.Groups|Select-Object -Skip 1|Where-Object Success|ForEach-Object Value)[0]
   $actual=[IO.Path]::GetFullPath($value).TrimEnd([char[]]@('\','/'))
   $want=$expected.TrimEnd([char[]]@('\','/'))
   if($actual.StartsWith('\\?\',[StringComparison]::Ordinal)){$actual=$actual.Substring(4)}
   if($want.StartsWith('\\?\',[StringComparison]::Ordinal)){$want=$want.Substring(4)}
   # The documented WebView2 browser process uses EBWebView under the UDF.
   # Admit only this exact one ordinary non-reparse child, never any prefix.
   $embedded=Join-Path $want 'EBWebView'
   if($actual -ieq $want){Write-Host 'MEMORY_PROFILE=exact-udf';return $true}
   if($actual -ieq $embedded -and (Test-Path -LiteralPath $embedded -PathType Container)){
    $item=Get-Item -LiteralPath $embedded
    if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0){Write-Host 'MEMORY_PROFILE=exact-ebwebview';return $true}
   }
   Write-Host 'MEMORY_PROFILE=wrong-exact-root'
   return $false
  }
  if(!$proc.ParentProcessId -or $cursor -eq [int]$proc.ParentProcessId){Write-Host 'MEMORY_PROFILE=no-parent';return $false}
  $cursor=[int]$proc.ParentProcessId
 }
 return $false
}
# Framework status.js sets button aria-label=current.title, while label is
# a separate span. Use the exact real product title, not a text-content guess.
function MemoryScope([string]$title){
 if($title -match '^主进程和已归属 WebView2 渲染进程私有内存 .+，不含未能单独归属的共享浏览器、GPU 等$'){return 'owned'}
 if($title -match '^Rust 主进程私有内存 .+，不含 WebView2 原生进程$'){return 'host'}
 if($title -match '^WebView JS 堆约 .+，不含原生进程$'){return 'heap'}
 return 'unknown'
}

# Use a bounded UIA query in the attested main HWND rather than traversing
# every dynamic control in the scientific workspace on every status poll.
function MemoryRoot{
 $uia=[Windows.Automation.AutomationElement]::FromHandle($root)
 if(!$uia -or $uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $root.ToInt64()){throw 'Unexpected native root identity.'}
 return $uia
}
function MemoryButton{
 $uia=MemoryRoot
 $zoneId=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,'statusBar')
 $zoneName=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'应用状态栏')
 $zone=$uia.FindFirst([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.OrCondition]::new($zoneId,$zoneName))
 if(!$zone){return $null}
 # Follow the same stable statusBar accessibility root used in the existing
 # successful stock proof. Never scan the desktop or the scientific workspace.
 $items=$zone.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
 if($items.Count -gt 240){throw 'Bounded owner status hierarchy exceeded.'}
 $found=@()
 foreach($item in $items){
  try{
   $row=$item.Current
   if($row.ControlType -eq [Windows.Automation.ControlType]::Button -and !$row.IsOffscreen -and $row.IsEnabled -and (MemoryScope ([string]$row.Name)) -cne 'unknown'){$found+=,$item}
  }catch [Windows.Automation.ElementNotAvailableException]{}
 }
 if($found.Count -ne 1){return $null}
 return $found[0]
}
function MemoryPanel{
 $uia=MemoryRoot
 $id=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,'dkdsMemoryBreakdownPanel')
 $name=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'内存占用明细')
 $cond=[Windows.Automation.OrCondition]::new($id,$name)
 $hits=$uia.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)
 if($hits.Count -gt 3){throw 'Unexpected duplicate memory panel.'}
 $visible=@()
 foreach($item in $hits){try{if(!$item.Current.IsOffscreen){$visible+=,$item}}catch [Windows.Automation.ElementNotAvailableException]{}}
 if($visible.Count -ne 1){return $null}
 return $visible[0]
}
function MemoryPanelRows($panel){
 if(!$panel){return ,@()}
 $children=$panel.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
 if($children.Count -gt 400){throw 'Bounded memory panel hierarchy exceeded.'}
 $captions=@()
 foreach($item in $children){try{$row=$item.Current;if(!$row.IsOffscreen){$captions+=,[string]$row.Name}}catch [Windows.Automation.ElementNotAvailableException]{}}
 return ,$captions
}
function ScopeWitness($stage,$scope){
 if($stage -cnotin @('button','panel') -or $scope -cnotin @('owned','host','heap','unknown')){throw 'Invalid closed memory diagnostic.'}
 Write-Output ("MEMORY_UI_SCOPE="+$stage+':'+$scope)
}
function SameMemoryElement($a,$b){
 if(!$a -or !$b){return $false}
 $x=$a.GetRuntimeId();$y=$b.GetRuntimeId()
 return $x -and $y -and (($x -join ':') -ceq ($y -join ':'))
}
try{
 Write-Output 'MEMORY_STEP=panel-visibility'
 $panelVisible=MemoryPanel
 if($OpenPanel -and !$panelVisible){
  Write-Output 'MEMORY_STEP=button-search'
  $until=[DateTime]::UtcNow.AddSeconds(55);$nextTrace=[DateTime]::MinValue
  ScopeWitness 'button' 'unknown'
  do{
   $ok=$false
   try{
    $button=MemoryButton
    $scope=if($button){MemoryScope ([string]$button.Current.Name)}else{'unknown'}
    if([DateTime]::UtcNow -ge $nextTrace){ScopeWitness 'button' $scope;$nextTrace=[DateTime]::UtcNow.AddSeconds(7)}
    if($button -and ($AllowPartial -or $scope -ceq 'owned')){
     $rect=$button.Current.BoundingRectangle
     $point=[FollowerNativeInput]::HoverPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
     $hit=[Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($point.X,$point.Y))
     if(SameMemoryElement $button $hit){$ok=$true;break}
     $ancestor=$hit
     for($d=0;$d -lt 7 -and $ancestor;$d++){
      $ancestor=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($ancestor)
      if(SameMemoryElement $button $ancestor){$ok=$true;break}
     }
     if($ok){break}
    }
   }catch [Windows.Automation.ElementNotAvailableException]{
    if([DateTime]::UtcNow -ge $nextTrace){Write-Output 'MEMORY_UI_SCOPE=button:stale-element';$nextTrace=[DateTime]::UtcNow.AddSeconds(7)}
   }
   Start-Sleep -Milliseconds 300
  }while([DateTime]::UtcNow -lt $until)
  if(!$ok){throw 'Owned physical memory status button not identified.'}
  Write-Output 'MEMORY_STEP=physical-click'
  # Exactly one physical click after the current owner/hit geometry check.
  [FollowerNativeInput]::ClickPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height,$point.X,$point.Y)
 }
 Write-Output 'MEMORY_STEP=panel-observe'
 $until=[DateTime]::UtcNow.AddSeconds(28);$nextTrace=[DateTime]::MinValue
 do{
  try{
   $button=MemoryButton
   $scope=if($button){MemoryScope ([string]$button.Current.Name)}else{'unknown'}
   $panel=MemoryPanel
   $captions=MemoryPanelRows $panel
   $knownHost=@($captions|Where-Object {$_ -match ('^host\s*·\s*PID '+$OwnerPid+'\s*·\s*工作集')})
   $pids=@()
   foreach($caption in $captions){
    if($caption -match '^renderer\s*·\s*PID (\d+)\s*·\s*工作集'){
     $id=[int]$Matches[1]
     if($id -le 0 -or $id -eq $OwnerPid){throw 'Invalid displayed renderer PID.'}
     if(!(ExactDisplayedProfile $id)){Write-Output 'MEMORY_UI_FAILURE=profile-association';throw 'Displayed renderer cannot be attributed to the exact independent fixture WebView profile.'}
     $pids+=,$id
    }
   }
   $pids=@($pids|Select-Object -Unique)
   $subtotal=@($captions|Where-Object {$_ -match '^已归属私有\s+'})
   $excluded=@($captions|Where-Object {$_ -ceq '仅主进程和已归属的 WebView2 渲染进程；未计入共享浏览器、GPU 等'})
   $hostOnly=@($captions|Where-Object {$_ -match '^主进程私有\s+'})
   if([DateTime]::UtcNow -ge $nextTrace){
    ScopeWitness 'panel' $scope
    Write-Output ("MEMORY_UI_SHAPE=panel;scope="+$scope+";subtotal="+[Math]::Min(9,$subtotal.Count)+";partial="+[Math]::Min(9,$hostOnly.Count)+";host="+[Math]::Min(9,$knownHost.Count)+";renderer="+[Math]::Min(9,$pids.Count)+";hint="+[Math]::Min(9,$excluded.Count))
    $nextTrace=[DateTime]::UtcNow.AddSeconds(5)
   }
   if($knownHost.Count -ge 1 -and $scope -ceq 'owned' -and $pids.Count -ge 1 -and $subtotal.Count -ge 1 -and $excluded.Count -ge 1){
    Write-Output ("MEMORY_OWNED_SAMPLE=attributed-subtotal;own-renderers="+$pids.Count+";host=1;shared-excluded=1")
    Write-Output ("MEMORY_OWNED_PID="+($pids -join ','));exit 0
   }
   if($AllowPartial -and $knownHost.Count -ge 1 -and $scope -ceq 'host' -and $pids.Count -eq 0 -and $hostOnly.Count -ge 1){
    Write-Output 'MEMORY_OWNED_SAMPLE=host-only;own-renderers=0;host=1;shared-excluded=1'
    Write-Output 'MEMORY_OWNED_PID=';exit 0
   }
  }catch [Windows.Automation.ElementNotAvailableException]{}
  Start-Sleep -Milliseconds 350
 }while([DateTime]::UtcNow -lt $until)
 throw 'Actual attributed memory subtotal/prior host fallback not observed.'
}catch{
 $kind=$_.Exception.GetType().Name
 $allowed=@('RuntimeException','MethodInvocationException','InvalidOperationException','ElementNotAvailableException','ArgumentException','ParameterBindingException','PropertyNotFoundException','TypeNotFoundException','COMException','AutomationElementNotAvailableException')
 if($kind -cnotin $allowed){$kind='other'}
 Write-Output ("MEMORY_EXCEPTION=kind:"+$kind+";line:"+[int]$_.InvocationInfo.ScriptLineNumber+";hresult:"+[int]$_.Exception.HResult)
 throw
}
