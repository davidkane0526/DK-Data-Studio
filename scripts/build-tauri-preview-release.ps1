param([Parameter(Mandatory=$true)][string]$Overlay, [string]$UiBaselineSnapshot, [string]$PythonResourceRoot)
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
try {
  # Keep the same renderer staging layout as the already-proven branch
  # installer. D3 is intentionally staged at its original node_modules URL;
  # `tauri build` rejects that directory even though no dependencies other
  # than its distributable script are copied. Compile and bundle separately.
  $env:TAURI_CONFIG = [IO.File]::ReadAllText($overlayPath)
  $env:DKDS_TAURI_TOP_PREVIEW = '1'
  node scripts/prepare-tauri-desktop.cjs
  if ($LASTEXITCODE -ne 0) { throw 'Preview renderer staging failed.' }
  if ($UiBaselineSnapshot) {
    node scripts/dkds-provenance.cjs snapshot dist/tauri-web package.json $UiBaselineSnapshot
    if ($LASTEXITCODE -ne 0) { throw 'Could not capture staged UI baseline before compilation.' }
  }
  cargo +stable build --locked --release --manifest-path src-tauri/Cargo.toml --features custom-protocol,experimental-top,preview-updater,native-project-sharing
  if ($LASTEXITCODE -ne 0) { throw 'Preview host build failed.' }
  npx --offline --yes --package @tauri-apps/cli@2.12.1 tauri bundle --ci --no-sign --no-binary-patching --features custom-protocol,experimental-top,preview-updater,native-project-sharing --bundles nsis --config $overlayPath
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
}
