param([Parameter(Mandatory=$true)][string]$Overlay, [string]$UiBaselineSnapshot, [string]$PythonResourceRoot, [switch]$OfficialHotMain, [switch]$PairedStatusMcp, [switch]$PairedTestContextMcp, [switch]$PairedSelectedRoutineMcp)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or -not $env:RUNNER_TEMP) { throw 'Hosted CI preview build only.' }
$overlayPath = (Resolve-Path -LiteralPath $Overlay).Path
$root = [IO.Path]::GetFullPath($env:RUNNER_TEMP)
if (-not $overlayPath.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Expected temporary preview overlay.' }
if ($PythonResourceRoot) {
  if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Bundled interpreter requires a hosted release runner.' }
  $resourceRoot = (Resolve-Path -LiteralPath $PythonResourceRoot).Path
  if (-not $resourceRoot.StartsWith($root + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Bundled interpreter must be staged under the hosted runner temp root.'
  }
  $resourceFolder = Get-Item -LiteralPath (Join-Path $resourceRoot 'dkds-python-embed')
  $reparse = @($resourceFolder) + @(Get-ChildItem -LiteralPath $resourceFolder.FullName -Force)
  if ($reparse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) { throw 'Unexpected compiler resource reparse point.' }
  $pinnedOverlay = Join-Path $root ('preview-overlay-python-' + [Guid]::NewGuid().ToString('N') + '.json')
  node scripts/tauri-preview-python-resource.cjs overlay $overlayPath $resourceRoot $pinnedOverlay
  if ($LASTEXITCODE -ne 0) { throw 'Cannot bind verified Python to the signed preview overlay.' }
  $overlayPath = $pinnedOverlay
}
$oldConfig = $env:TAURI_CONFIG
$oldTop = $env:DKDS_TAURI_TOP_PREVIEW
$oldHotMain = $env:DKDS_TAURI_OFFICIAL_HOT_MAIN
try {
  # Keep the same renderer staging layout as the already-proven branch
  # installer. D3 is intentionally staged at its original node_modules URL;
  # `tauri build` rejects that directory even though no dependencies other
  # than its distributable script are copied. Compile and bundle separately.
  $env:TAURI_CONFIG = [IO.File]::ReadAllText($overlayPath)
  $env:DKDS_TAURI_TOP_PREVIEW = '1'
  $features = 'custom-protocol,experimental-top,preview-updater,native-project-sharing,native-window-recording-internal,paired-peer'
  if ($OfficialHotMain) {
    if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Official DKTS main hot-update release requires the hosted signed release runner.' }
    $product = Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json
    $native = Get-Content -LiteralPath src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
    if ($product.name -cne 'dk-test-studio-host' -or $native.identifier -cne 'studio.dk.test.tauripreview' -or !(Test-Path -LiteralPath src-tauri/dkts-official-baseline-history.json -PathType Leaf)) { throw 'Exact branded DKTS baseline history is required for official hot-update release feature.' }
    if ($env:DKDS_MAIN_HOT_FIXTURE_MINIMAL -or $env:DKDS_MAIN_HOT_CONNECTIVITY_PROOF -or $env:DKDS_MAIN_HOT_SIGNED_PROOF -or $env:DKDS_PRODUCT_FULL_PROOF -or $env:DKDS_PRODUCT_E2E_CONNECTED -or $env:DKDS_PRODUCT_E2E_INTERRUPT) { throw 'A real DKTS release cannot contain a proof fixture.' }
    $env:DKDS_TAURI_OFFICIAL_HOT_MAIN = '1'
    $features += ',official-hot-main'
  } else {
    Remove-Item Env:DKDS_TAURI_OFFICIAL_HOT_MAIN -ErrorAction SilentlyContinue
  }
  # The additional one-tool paired MCP is not in the ordinary release feature
  # set. Only an explicitly reviewed release_request bool passes this switch.
  # Compilation grants no identity, purpose, session or network permission.
  if ($PairedTestContextMcp -and !$PairedStatusMcp) { throw 'Current-test MCP requires an explicit paired-status opt-in.' }
  if ($PairedSelectedRoutineMcp -and (!$PairedStatusMcp -or !$PairedTestContextMcp)) { throw 'Selected-routine MCP requires both explicit read-only paired MCP opt-ins.' }
  if ($PairedStatusMcp) {
    if ($env:RUNNER_ENVIRONMENT -cne 'github-hosted') { throw 'Opt-in paired status MCP release requires an isolated hosted runner.' }
    $product = Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json
    $native = Get-Content -LiteralPath src-tauri/tauri.conf.json -Raw | ConvertFrom-Json
    $exactDKDS = $product.name -ceq 'dk-data-studio' -and $native.identifier -ceq 'com.dk.datastudio.tauripreview'
    $exactDKTS = $product.name -ceq 'dk-test-studio-host' -and $native.identifier -ceq 'studio.dk.test.tauripreview'
    if (!$exactDKDS -and !$exactDKTS) { throw 'Opt-in paired MCP requires the exact reviewed product identity.' }
    if ($env:DKDS_TOP_QA_DIR -or $env:DKDS_TOP_QA_PHASE -or $env:DKDS_MAIN_HOT_FIXTURE_MINIMAL -or $env:DKDS_MAIN_HOT_CONNECTIVITY_PROOF -or $env:DKDS_MAIN_HOT_SIGNED_PROOF -or $env:DKDS_PRODUCT_FULL_PROOF -or $env:DKDS_PRODUCT_E2E_CONNECTED -or $env:DKDS_PRODUCT_E2E_INTERRUPT) { throw 'Paired status MCP signed product must not contain an active proof fixture.' }
    $features += ',paired-status-mcp-candidate'
    if ($PairedTestContextMcp) {
      if ($exactDKTS) {
        $manifest = Get-Content -LiteralPath src/plugins/dkts-4200a/plugin.json -Raw | ConvertFrom-Json
        if ($manifest.id -cne 'com.dkts.keithley-4200' -or $manifest.version -cnotmatch '^\d+\.\d+\.\d+$' -or [version]$manifest.version -le [version]'0.8.287' -or $manifest.scripts -cnotcontains 'paired-test-context.js' -or !(Test-Path -LiteralPath src/plugins/dkts-4200a/paired-test-context.js -PathType Leaf)) { throw 'The new canonical DKTS plugin with current-test projection is required.' }
      }
      $features += ',paired-test-context-candidate'
    }
    if ($PairedSelectedRoutineMcp) {
      # Only the actual normal native product feature. The generic DKDS host
      # is a receiver, not a branded signed 4200A provider. Branded builds
      # must include the official hot host and the canonical bridge package.
      if ($env:DKDS_PAIRED_PROOF -or $env:DKDS_PAIRED_SCOPE_PROOF_PORT -or $env:DKTS_PAIRED_RENDERER_SOURCE -or $env:DKDS_DC_TOP_TRACE) { throw 'Selected-routine product must not contain an active proof fixture.' }
      if ($exactDKTS) {
        if (!$OfficialHotMain) { throw 'Selected-routine provider requires the official branded main host.' }
        if ($manifest.id -cne 'com.dkts.keithley-4200' -or [version]$manifest.version -lt [version]'0.8.290' -or $manifest.scripts -cnotcontains 'paired-routine-bridge.js' -or !(Test-Path -LiteralPath src/plugins/dkts-4200a/paired-routine-bridge.js -PathType Leaf)) { throw 'The canonical DKTS plugin with the selected-routine bridge (0.8.290 or later) is required.' }
      }
      $features += ',paired-run-product-candidate'
    }
  }
  if ($features.Split(',') | Where-Object { $_ -cin @('top-ci','dkts-shadow-ci','paired-run-control-candidate','paired-run-renderer-candidate','paired-run-product-branded-proof','official-hot-main-proof') }) { throw 'Proof-only features are forbidden in a signed release.' }
  node scripts/prepare-tauri-desktop.cjs
  if ($LASTEXITCODE -ne 0) { throw 'Preview renderer staging failed.' }
  if ($OfficialHotMain) {
    $entry = Get-Content -LiteralPath dist/tauri-web/src/index.html -Raw
    if ($entry -notmatch 'tauri-main-hot-official-host\.js' -or $entry -match 'tauri-main-hot-update-host\.js') { throw 'Exact production official hot bridge was not staged, or a fixture bridge was staged.' }
  }
  if ($UiBaselineSnapshot) {
    node scripts/dkds-provenance.cjs snapshot dist/tauri-web package.json $UiBaselineSnapshot
    if ($LASTEXITCODE -ne 0) { throw 'Could not capture staged UI baseline before compilation.' }
  }
  cargo +stable build --locked --release --manifest-path src-tauri/Cargo.toml --features $features
  if ($LASTEXITCODE -ne 0) { throw 'Preview host build failed.' }
  npx --offline --yes --package @tauri-apps/cli@2.12.1 tauri bundle --ci --no-sign --no-binary-patching --features $features --bundles nsis --config $overlayPath
  if ($LASTEXITCODE -ne 0) { throw 'Preview NSIS bundling failed.' }
  if ($PythonResourceRoot) {
    node scripts/tauri-preview-python-resource.cjs verify $resourceRoot
    if ($LASTEXITCODE -ne 0) { throw 'Bundled interpreter changed while building the signed preview.' }
  }
  if ($UiBaselineSnapshot) {
    node scripts/dkds-provenance.cjs snapshot dist/tauri-web package.json $UiBaselineSnapshot
    if ($LASTEXITCODE -ne 0) { throw 'Staged UI baseline changed while building installer.' }
  }
} finally {
  $env:TAURI_CONFIG = $oldConfig
  $env:DKDS_TAURI_TOP_PREVIEW = $oldTop
  $env:DKDS_TAURI_OFFICIAL_HOT_MAIN = $oldHotMain
}
