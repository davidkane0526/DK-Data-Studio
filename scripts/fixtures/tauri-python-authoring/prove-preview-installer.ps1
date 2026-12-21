# Optional unsigned installer proof on a disposable GitHub-hosted runner only.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true' -or $env:GITHUB_REF -ne 'refs/heads/feat/tauri-rust-desktop' -or
    -not [IO.Path]::IsPathFullyQualified([string]$env:RUNNER_TEMP)) {
  throw 'This unsigned installer proof is limited to the disposable feature-branch CI runner.'
}

$root = Join-Path $env:RUNNER_TEMP ('dkds-authoring-nsis-' + [Guid]::NewGuid())
$install = Join-Path $root 'installed'
if ($install -match '\s') { throw 'Use an isolated CI temp path without spaces for NSIS /D=.' }
$null = [IO.Directory]::CreateDirectory($root)
$staged = Join-Path $env:DKDS_TOP_CI_PYTHON_RESOURCE_ROOT 'dkds-python-embed'
$inventory = Get-Content -Raw -LiteralPath src-tauri/src/python-3.14.11-embed-amd64.inventory.json | ConvertFrom-Json -AsHashtable

function Assert-ResourceInventory([string]$directory) {
  $folder = Get-Item -LiteralPath $directory
  if (-not $folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Expected a plain verified runtime resource directory.'
  }
  $entries = @(Get-ChildItem -LiteralPath $folder.FullName -Force)
  if ($inventory.schema -ne 1 -or $inventory.dll -cne 'python314.dll' -or $entries.Count -ne $inventory.files.Count) {
    throw 'Compiler resource directory differs from the checked-in inventory.'
  }
  $expected = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($row in $inventory.files) {
    $name = [string]$row[0]
    if ($name -cnotmatch '\A[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\z' -or $name.EndsWith('.') -or -not $expected.Add($name)) {
      throw 'Invalid compiler inventory filename.'
    }
    $file = Get-Item -LiteralPath (Join-Path $folder.FullName $name)
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -gt 32MB -or
        (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -cne [Convert]::ToHexString([byte[]]$row[1])) {
      throw 'A compiler resource failed the checked-in inventory.'
    }
  }
  if (-not $expected.Contains('LICENSE.txt')) { throw 'Compiler license is absent.' }
}

function Wait-ProofProcess(
  [string]$exe, [string[]]$arguments, [int]$timeoutSeconds, [string]$logPrefix
) {
  $out = Join-Path $root "$logPrefix.out"
  $err = Join-Path $root "$logPrefix.err"
  $process = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $root -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  try {
    if (-not $process.WaitForExit($timeoutSeconds * 1000)) { throw "The isolated $logPrefix process timed out." }
    if ($process.ExitCode -ne 0) { throw "The isolated $logPrefix process failed." }
    return @(Get-Content -LiteralPath $out)
  } finally {
    if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $process.Dispose()
  }
}

try {
  # No installed resources or installer may be used until the reviewed static
  # inventory matches. The outer PSF archive was pinned in the earlier step.
  Assert-ResourceInventory $staged
  $resources = [ordered]@{}
  foreach ($row in $inventory.files) {
    $name = [string]$row[0]
    $sourceFile = (Get-Item -LiteralPath (Join-Path $staged $name)).FullName.Replace('\','/')
    # Use a per-file BundleResources map: no glob/directory flattening.
    $resources[$sourceFile] = "dkds-python-embed/$name"
  }
  $layout = [ordered]@{
    productName = 'DKDS Authoring Installer Proof'
    identifier = 'com.dk.datastudio.authoringinstallerproof'
    bundle = [ordered]@{
      active = $true
      targets = @('nsis')
      createUpdaterArtifacts = $false
      resources = $resources
      windows = [ordered]@{
        allowDowngrades = $false
        webviewInstallMode = @{ type = 'skip' }
        nsis = @{ installMode = 'currentUser' }
      }
    }
  }
  $config = Join-Path $root 'tauri.authoring-proof.json'
  $json = $layout | ConvertTo-Json -Depth 9 -Compress
  [IO.File]::WriteAllText($config, $json, [Text.UTF8Encoding]::new($false))
  $env:TAURI_CONFIG = $json
  $env:CARGO_TARGET_DIR = Join-Path $root 'target'
  cargo +stable build --locked --release --manifest-path src-tauri/Cargo.toml --features custom-protocol,top-ci
  if ($LASTEXITCODE -ne 0) { throw 'Isolated authoring preview build failed.' }
  npx --yes --package @tauri-apps/cli@2.12.1 tauri bundle --ci --no-sign --no-binary-patching --features custom-protocol,top-ci --bundles nsis --config $config
  if ($LASTEXITCODE -ne 0) { throw 'Isolated authoring preview installer failed to bundle.' }
  $installers = @(Get-ChildItem -Path (Join-Path $env:CARGO_TARGET_DIR 'release/bundle/nsis/*-setup.exe') -File)
  if ($installers.Count -ne 1 -or (Get-AuthenticodeSignature -FilePath $installers[0].FullName).Status -ne 'NotSigned') {
    throw 'Expected exactly one unsigned isolated authoring installer.'
  }

  $sentinel = Join-Path $root 'synthetic-project.json'
  [IO.File]::WriteAllText($sentinel, '{"fixture":"external synthetic project remains untouched"}')
  $sentinelHash = (Get-FileHash -LiteralPath $sentinel -Algorithm SHA256).Hash
  $env:APPDATA = Join-Path $root 'roaming'
  $env:LOCALAPPDATA = Join-Path $root 'local'
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $root 'webview'
  $env:DKDS_TOP_QA_DIR = Join-Path $root 'native-zip-fixture'
  $env:DKDS_TOP_QA_PHASE = 'authoring-resource'
  New-Item -ItemType Directory -Path @($env:APPDATA, $env:LOCALAPPDATA, $env:WEBVIEW2_USER_DATA_FOLDER, $env:DKDS_TOP_QA_DIR) | Out-Null
  $null = Wait-ProofProcess $installers[0].FullName @('/S', "/D=$install") 120 'setup'
  $resource = Join-Path $install 'dkds-python-embed'
  Assert-ResourceInventory $resource
  $exe = Join-Path $install 'dkds-tauri-desktop.exe'
  $uninstall = Join-Path $install 'uninstall.exe'
  if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or -not (Test-Path -LiteralPath $uninstall -PathType Leaf)) {
    throw 'Isolated setup did not place the executable and uninstaller in temp.'
  }
  $built = Join-Path $env:CARGO_TARGET_DIR 'release/dkds-tauri-desktop.exe'
  if ((Get-FileHash -LiteralPath $built -Algorithm SHA256).Hash -cne (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash) {
    throw 'The installed proof executable differs from the exact compiled executable.'
  }
  # Native code independently verifies the embedded immutable inventory before
  # the original WebView2 Plugin Manager authoring affordance can appear.
  $trace = @(Wait-ProofProcess $exe @('--authoring-resource-proof-present') 75 'preview')
  if (-not ($trace -match '^PASS native WebView2 authoring CTA \(verified resource visible\)$')) {
    throw 'The installed preview did not verify and open the authoring entry.'
  }
  $null = Wait-ProofProcess $uninstall @('/S') 120 'uninstall'
  # NSIS may launch a temporary uninstall child. The pinned template
  # deletes each resource file and allows empty directory removal at reboot.
  # Inspect actual installed files for a bounded period; do not remove them.
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  do {
    $exeRemains = Test-Path -LiteralPath $exe
    $uninstallerRemains = Test-Path -LiteralPath $uninstall
    $remaining = @($inventory.files | Where-Object {
      Test-Path -LiteralPath (Join-Path $resource ([string]$_[0]))
    })
    $nonempty = (Test-Path -LiteralPath $resource -PathType Container) -and
      @(Get-ChildItem -LiteralPath $resource -Force).Count -gt 0
    if (-not ($exeRemains -or $uninstallerRemains -or $remaining.Count -or $nonempty)) { break }
    Start-Sleep -Milliseconds 200
  } while ([DateTime]::UtcNow -lt $deadline)

  if (-not (Test-Path -LiteralPath $sentinel -PathType Leaf)) {
    throw 'Uninstall removed the independent synthetic project sentinel.'
  }
  if ((Get-FileHash -LiteralPath $sentinel -Algorithm SHA256).Hash -cne $sentinelHash) {
    throw 'Uninstall changed the independent synthetic project sentinel.'
  }
  if ($exeRemains) { throw 'Preview executable remains after bounded uninstall wait.' }
  if ($uninstallerRemains) { throw 'Preview uninstaller remains after bounded uninstall wait.' }
  if ($remaining.Count) { throw "Uninstall left $($remaining.Count) pinned compiler resource files." }
  if ($nonempty) { throw 'Uninstall left unexpected entries in the compiler resource folder.' }
  if (Test-Path -LiteralPath $resource -PathType Container) {
    Write-Output 'Compiler files removed; NSIS left an empty resource directory.'
  }
  Write-Output 'PASS unsigned installer: exact offline compiler inventory, actual installed Plugin Manager, uninstall and external-project preservation.'
} finally {
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
