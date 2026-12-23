# Hosted release build and disposable CI fixture only. No installed runtime or renderer calls this script.
param(
  [Parameter(Mandatory = $true)][string]$Destination,
  [Parameter(Mandatory = $true)][string]$EnvironmentFile
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Pin the published PSF Windows x64 embeddable distribution. Do not substitute
# the runner's Python, a different release, an arbitrary URL, or a mirror.
$source = [uri]'https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip'
$expectedArchive = '52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964'
$maxCompressed = 32MB
$maxFile = 32MB
$maxTotal = 64MB
$dll = 'python314.dll'

if (-not [IO.Path]::IsPathFullyQualified($Destination) -or (Test-Path -LiteralPath $Destination)) {
  throw 'Use a new absolute destination reserved for this acceptance run.'
}
$resource = Join-Path $Destination 'dkds-python-embed'
$null = [IO.Directory]::CreateDirectory($resource)
try {
  $archive = Join-Path $Destination 'verified-official-python.zip'
  $handler = [Net.Http.HttpClientHandler]::new()
  $handler.AllowAutoRedirect = $false
  $client = [Net.Http.HttpClient]::new($handler)
  $deadline = [Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds(60))
  try {
    $response = $client.GetAsync($source, [Net.Http.HttpCompletionOption]::ResponseHeadersRead, $deadline.Token).GetAwaiter().GetResult()
    try {
      if ([int]$response.StatusCode -ne 200) { throw 'The pinned PSF artifact was not served directly.' }
      $declared = $response.Content.Headers.ContentLength
      if ($null -ne $declared -and ($declared -lt 22 -or $declared -gt $maxCompressed)) {
        throw 'Pinned archive size is outside the acceptance limit.'
      }
      $remote = $response.Content.ReadAsStream($deadline.Token)
      try {
        $disk = [IO.File]::Open($archive, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try {
          $buffer = [byte[]]::new(65536)
          $count = 0L
          while (($n = $remote.ReadAsync($buffer, 0, $buffer.Length, $deadline.Token).GetAwaiter().GetResult()) -gt 0) {
            $count += $n
            if ($count -gt $maxCompressed) { throw 'Pinned archive exceeds the acceptance limit.' }
            $disk.Write($buffer, 0, $n)
          }
          if ($count -lt 22 -or ($null -ne $declared -and $count -ne $declared)) {
            throw 'Pinned archive transfer size differs from the response.'
          }
        } finally { $disk.Dispose() }
      } finally { $remote.Dispose() }
    } finally { $response.Dispose() }
  } finally { $deadline.Dispose(); $client.Dispose() }

  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -cne $expectedArchive) {
    throw 'Official archive differs from the published pinned SHA-256.'
  }
  Write-Output ('Verified pinned PSF CPython 3.14.11 Windows x64 archive SHA256 ' + $expectedArchive + ' (' + (Get-Item -LiteralPath $archive).Length + ' bytes).')
  # Nothing is extracted or used until the exact archive identity is verified.
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($archive)
  $entries = [Collections.Generic.Dictionary[string,IO.Compression.ZipArchiveEntry]]::new([StringComparer]::OrdinalIgnoreCase)
  try {
    if ($zip.Entries.Count -lt 6 -or $zip.Entries.Count -gt 128) { throw 'Unexpected resource inventory count.' }
    $total = 0L
    foreach ($entry in $zip.Entries) {
      $name = $entry.FullName
      $unixType = ($entry.ExternalAttributes -shr 16) -band 0xF000
      $dosFlags = $entry.ExternalAttributes -band 0xFFFF
      if ($name -cnotmatch '\A[A-Za-z0-9_][A-Za-z0-9._-]{0,99}\z' -or $name.EndsWith('.') -or
          $name -imatch '^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)' -or
          ($unixType -ne 0 -and $unixType -ne 0x8000) -or ($dosFlags -band 0x410) -ne 0 -or
          $entry.Length -lt 1 -or $entry.Length -gt $maxFile -or
          $entries.ContainsKey($name)) {
        throw 'The pinned archive contains an invalid, duplicate or non-flat resource.'
      }
      $total += $entry.Length
      if ($total -gt $maxTotal) { throw 'Embedded resources exceed their total size limit.' }
      $entries.Add($name, $entry)
    }
    foreach ($required in @('python.exe', 'python3.dll', $dll, 'python314.zip', 'python314._pth', 'LICENSE.txt')) {
      if (-not $entries.ContainsKey($required)) { throw "Pinned archive is missing $required." }
    }

    $files = [Collections.Generic.List[object]]::new()
    foreach ($name in ($entries.Keys | Sort-Object)) {
      $entry = $entries[$name]
      $destinationFile = Join-Path $resource $name
      $inputStream = $entry.Open()
      try {
        $outputStream = [IO.File]::Open($destinationFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try {
          $length = 0L
          while (($n = $inputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
            $length += $n
            if ($length -gt $entry.Length) { throw 'An entry expanded beyond its validated length.' }
            $outputStream.Write($buffer, 0, $n)
          }
          if ($length -ne $entry.Length) { throw 'An entry differs from its validated length.' }
        } finally { $outputStream.Dispose() }
      } finally { $inputStream.Dispose() }
      $digest = [int[]][Convert]::FromHexString((Get-FileHash -LiteralPath $destinationFile -Algorithm SHA256).Hash)
      $files.Add(@($name, $digest))
    }
  } finally { $zip.Dispose() }
  $inventory = Join-Path $Destination 'python-inventory.json'
  $document = [ordered]@{ schema = 1; dll = $dll; files = $files }
  [IO.File]::WriteAllText($inventory, ($document | ConvertTo-Json -Depth 5 -Compress), [Text.UTF8Encoding]::new($false))
  $inventoryHash = (Get-FileHash -LiteralPath $inventory -Algorithm SHA256).Hash.ToLowerInvariant()
  [IO.File]::AppendAllLines($EnvironmentFile, [string[]]@(
    "DKDS_TOP_CI_PYTHON_RESOURCE_ROOT=$Destination",
    "DKDS_TOP_CI_PYTHON_INVENTORY=$inventory",
    "DKDS_TOP_CI_PYTHON_INVENTORY_SHA256=$inventoryHash"
  ), [Text.UTF8Encoding]::new($false))
} catch {
  # This directory was created for and owned by only this CI fixture.
  Remove-Item -LiteralPath $Destination -Recurse -Force -ErrorAction SilentlyContinue
  throw
}
