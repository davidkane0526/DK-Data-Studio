# The script is embedded after the repository's existing exact native owner
# input mapping. It inspects only this owned UIA root; it never calls WebView
# developer tools or the application IPC directly.
$expected=[IO.Path]::GetFullPath($ExpectedProfile)
$anchor=[IO.Path]::GetFullPath($env:RUNNER_TEMP)+[IO.Path]::DirectorySeparatorChar
if(!$expected.StartsWith($anchor,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($expected) -cnotin @('profile-a','profile-b')){throw 'Exact disposable profile required.'}
$roots=@()
$deadline=[DateTime]::UtcNow.AddSeconds(45)
do {
 $roots=@([FollowerNativeInput]::Roots([uint32]$OwnerPid,'DK Data Studio (Tauri preview)',[IntPtr]::Zero))
 if($roots.Count -gt 1){throw 'Ambiguous exact native root.'}
 if($roots.Count -eq 1){break}
 Start-Sleep -Milliseconds 150
}while([DateTime]::UtcNow -lt $deadline)
if($roots.Count -ne 1){throw 'The expected actual app root did not appear.'}
$root=$roots[0]
$until=[DateTime]::UtcNow.AddSeconds(8)
do{
 try{[FollowerNativeInput]::FocusOwned($root,[uint32]$OwnerPid);$focused=$true;break}catch{Start-Sleep -Milliseconds 300}
}while([DateTime]::UtcNow -lt $until)
if(!$focused){throw 'Exact actual window did not focus.'}
function MemoryRows{
 $uia=[Windows.Automation.AutomationElement]::FromHandle($root)
 if($uia.Current.ProcessId -ne $OwnerPid -or $uia.Current.NativeWindowHandle -ne $root.ToInt64()){throw 'Unexpected native root identity.'}
 $nodes=@($uia.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition))
 if($nodes.Count -gt 12000){throw 'Bounded exact memory UI hierarchy exceeded.'}
 $visible=@($nodes|Where-Object {!$_.Current.IsOffscreen})
 return ,$visible
}
function ExactDisplayedProfile($id){
 # Probe only this exact actual UI PID and its bounded WebView ancestor chain.
 # Do not enumerate by name, and never log command lines or paths.
 $cursor=$id
 for($i=0;$i -lt 5;$i++){
  $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$cursor" -ErrorAction SilentlyContinue
  if(!$proc -or $proc.Name -ine 'msedgewebview2.exe'){return $false}
  $match=[regex]::Match([string]$proc.CommandLine,'(?i)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))')
  if($match.Success){
   $value=@($match.Groups|Select-Object -Skip 1|Where-Object Success|ForEach-Object Value)[0]
   if([IO.Path]::GetFullPath($value) -ine $expected){return $false}
   return $true
  }
  if(!$proc.ParentProcessId -or $cursor -eq [int]$proc.ParentProcessId){return $false}
  $cursor=[int]$proc.ParentProcessId
 }
 return $false
}
function MemoryButton($rows){
 $found=@($rows|Where-Object {
  $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled -and
  ([string]$_.Current.Name -match '内存\s*(?:已归属|主进程|JS 堆)\s+')
 })
 if($found.Count -ne 1){return $null}
 return $found[0]
}
function SameMemoryElement($a,$b){
 $x=$a.GetRuntimeId();$y=$b.GetRuntimeId()
 return $x -and $y -and (($x -join ':') -ceq ($y -join ':'))
}
if($OpenPanel -and !(@(MemoryRows|Where-Object {$_.Current.AutomationId -ceq 'dkdsMemoryBreakdownPanel' -or $_.Current.AutomationId -ceq 'dkdsMemoryPanelTotal' -or $_.Current.Name -match '^(?:已归属私有|主进程私有)\s+'}).Count)){
 $until=[DateTime]::UtcNow.AddSeconds(55)
 do {
  $ok=$false
  try{
   $button=MemoryButton (MemoryRows)
   if($button -and ($AllowPartial -or [string]$button.Current.Name -match '内存\s*已归属\s+')){
    $rect=$button.Current.BoundingRectangle
    $point=[FollowerNativeInput]::HoverPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height)
    $hit=[Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($point.X,$point.Y))
    if(SameMemoryElement $button $hit){$ok=$true;break}
    $ancestor=$hit
    for($d=0;$d -lt 7;$d++){
     $ancestor=[Windows.Automation.TreeWalker]::RawViewWalker.GetParent($ancestor)
     if(!$ancestor){break}
     if(SameMemoryElement $button $ancestor){$ok=$true;break}
    }
    if($ok){break}
   }
  }catch [Windows.Automation.ElementNotAvailableException]{}
  Start-Sleep -Milliseconds 300
 }while([DateTime]::UtcNow -lt $until)
 if(!$ok){throw 'Owned physical memory status button not identified.'}
 # Never retry a click. Exact hit, current root and physical geometry verified.
 [FollowerNativeInput]::ClickPulseManager($root,[uint32]$OwnerPid,$rect.Left,$rect.Top,$rect.Width,$rect.Height,$point.X,$point.Y)
}
$until=[DateTime]::UtcNow.AddSeconds(28)
do{
 try{
  $rows=MemoryRows
  $button=MemoryButton $rows
  $captions=@($rows|ForEach-Object {[string]$_.Current.Name})
  $knownHost=@($captions|Where-Object {$_ -match ('^host\s*·\s*PID '+$OwnerPid+'\s*·\s*工作集')})
  $pids=@()
  foreach($caption in $captions){
   if($caption -match '^renderer\s*·\s*PID (\d+)\s*·\s*工作集'){
    $id=[int]$Matches[1]
    if($id -le 0 -or $id -eq $OwnerPid){throw 'Invalid displayed renderer PID.'}
    # Query only the already attested, displayed native row; no global scan.
    if(!(ExactDisplayedProfile $id)){throw 'Displayed renderer cannot be attributed to the exact independent fixture WebView profile.'}
    $pids+=,$id
   }
  }
  $pids=@($pids|Select-Object -Unique)
  $subtotal=@($captions|Where-Object {$_ -match '^已归属私有\s+'})
  $excluded=@($captions|Where-Object {$_ -ceq '仅主进程和已归属的 WebView2 渲染进程；未计入共享浏览器、GPU 等'})
  $hostOnly=@($captions|Where-Object {$_ -match '^主进程私有\s+'})
  if($knownHost.Count -ge 1 -and $button -and $pids.Count -ge 1 -and $subtotal.Count -ge 1 -and $excluded.Count -ge 1 -and [string]$button.Current.Name -match '内存\s*已归属\s+'){
   Write-Output ("MEMORY_OWNED_SAMPLE=attributed-subtotal;own-renderers="+$pids.Count+";host=1;shared-excluded=1")
   Write-Output ("MEMORY_OWNED_PID="+($pids -join ','));exit 0
  }
  if($AllowPartial -and $knownHost.Count -ge 1 -and $button -and $pids.Count -eq 0 -and $hostOnly.Count -ge 1 -and [string]$button.Current.Name -match '内存\s*主进程\s+'){
   Write-Output 'MEMORY_OWNED_SAMPLE=host-only;own-renderers=0;host=1;shared-excluded=1'
   Write-Output 'MEMORY_OWNED_PID=';exit 0
  }
 }catch [Windows.Automation.ElementNotAvailableException]{}
 Start-Sleep -Milliseconds 350
}while([DateTime]::UtcNow -lt $until)
throw 'Actual attributed memory subtotal/prior host fallback not observed.'
