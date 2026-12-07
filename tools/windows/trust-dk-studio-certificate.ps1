# Trusts the DK Studio code-signing certificate for the current Windows user.
# No administrator rights needed. Windows asks once to confirm the root certificate.
$ErrorActionPreference = 'Stop'
$expected = '1A4C0243E07E5F26E19E2ACACD2589A855D683B6'
$file = Join-Path $PSScriptRoot 'dk-studio-signing.cer'
$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($file)
if ($cert.Thumbprint -ne $expected) { throw "Certificate thumbprint mismatch: $($cert.Thumbprint)" }
foreach ($store in 'Root', 'TrustedPublisher') {
  if (-not (Test-Path "Cert:\CurrentUser\$store\$expected")) {
    Import-Certificate -FilePath $file -CertStoreLocation "Cert:\CurrentUser\$store" | Out-Null
  }
}
Write-Host "DK Studio certificate trusted for $env:USERNAME ($expected)"
