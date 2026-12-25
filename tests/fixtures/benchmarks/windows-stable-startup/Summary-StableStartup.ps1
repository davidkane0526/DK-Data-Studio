param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference='Stop'
$measure=@(Get-ChildItem -LiteralPath $Directory -Filter measurement.json -Recurse -File|ForEach-Object{
    Get-Content -Raw -LiteralPath $_.FullName|ConvertFrom-Json
})
if($measure.Count -ne 6){throw 'Expected six paired samples.'}
function N($n){([double]$n).ToString('0.0',[Globalization.CultureInfo]::InvariantCulture)}
function Median($xs){ $sorted=@($xs|Sort-Object); N $sorted[1] }
$lines=[Collections.Generic.List[string]]::new()
$lines.Add('# Stable Windows Portable vs Setup-installed startup')
$lines.Add('Three fresh hosted Windows guests per product, one A/B pair per guest, alternating order. Times in milliseconds. Setup installation excluded. Workspace readiness not measured.')
$lines.Add('')
$lines.Add('| Product | Pair | Order | Portable to host | Portable to visible main | Installed to visible main | Extra Portable | Same inner host + app | Authenticode | Defender real-time |')
$lines.Add('|---|---:|---|---:|---:|---:|---:|---|---|---|')
foreach($product in @('DKDS','DKTS')){
    $pairs=@($measure|Where-Object product -eq $product |Sort-Object pair)
    if((@($pairs.pair) -join ',') -ne '1,2,3'){throw 'Missing product/pair.'}
    foreach($p in $pairs){
        $portable=@($p.sample|Where-Object mode -eq portable)[0]
        $setup=@($p.sample|Where-Object mode -eq setup)[0]
        if(!$portable.verifiedExactInnerChromiumProfileArgument -or !$setup.verifiedExactInnerChromiumProfileArgument){
            throw 'A measured inner process did not prove its exact isolated Chromium profile argument.'
        }
        $same=[bool]($p.identicalHostExe -and $p.identicalApplicationAsar)
        $def=if($p.defender.available){[string]$p.defender.realtime}else{'Unobserved'}
        $lines.Add("| $product | $($p.pair) | $($p.order -join ' → ') | $(N $portable.launcherToObservedHostMs) | $(N $portable.launcherToVisibleMainMs) | $(N $setup.launcherToVisibleMainMs) | $(N $p.portableExtraVisibleMs) | $same | $($p.authenticodeStatus) | $def |")
    }
    $lines.Add("| $product | Median | paired deltas | $(Median @($pairs|ForEach-Object{($_.sample|Where-Object mode -eq portable).launcherToObservedHostMs})) | $(Median @($pairs|ForEach-Object{($_.sample|Where-Object mode -eq portable).launcherToVisibleMainMs})) | $(Median @($pairs|ForEach-Object{($_.sample|Where-Object mode -eq setup).launcherToVisibleMainMs})) | $(Median $pairs.portableExtraVisibleMs) | | | |")
}
$lines.Add('')
$lines.Add('Different inner executable/application hashes mean the result compares delivered binaries, not only wrapping. Official digest identity is not an Authenticode signature. Timing difference and a Defender status flag do not attribute delay to Defender.')
$lines|Add-Content -Encoding utf8 -LiteralPath $env:GITHUB_STEP_SUMMARY
$lines|Write-Host
