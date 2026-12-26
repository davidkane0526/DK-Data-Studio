# Optional, uncached disposable hosted Windows acceptance. No service, firewall,
# directory case policy, authentication or credential changes.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:DKDS_SMB_PROOF_RUNNER -cne 'github-hosted') {
    throw 'Disposable hosted Windows only.'
}
if ((Get-Service -Name LanmanServer).Status -ne 'Running') {
    Write-Output 'UNVERIFIED loopback SMB: existing Windows Server service is not running.'
    exit 2
}
if (!(Get-SmbServerConfiguration).EnableSMB2Protocol) {
    Write-Output 'UNVERIFIED loopback SMB: existing SMB2 server is unavailable.'
    exit 2
}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
if (!$identity -or !$identity.User -or !$identity.Name) { throw 'Hosted token unavailable.' }
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Output 'UNVERIFIED loopback SMB: hosted identity cannot create a temporary read-only share.'
    exit 2
}
$runner=[IO.Path]::GetFullPath($env:RUNNER_TEMP)
if (!(Test-Path -LiteralPath $runner -PathType Container)) { throw 'Missing hosted runner root.' }
$name='dkds-smb-proof-'+[Guid]::NewGuid().ToString('N')
$root=Join-Path $runner $name
$unc='\\127.0.0.1\'+$name
$drive=$null
foreach ($letter in ('ZYXWVUTSRQP' -split '' | Where-Object { $_ })) {
    $candidate=$letter+':'
    if (!(Get-PSDrive -Name $letter -ErrorAction SilentlyContinue) -and
        !(Get-SmbMapping -LocalPath $candidate -ErrorAction SilentlyContinue) -and
        ![IO.Directory]::Exists($candidate+'\')) {
        $drive=$candidate
        break
    }
}
if (!$drive -or (Get-SmbShare -Name $name -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $root)) {
    throw 'No fresh isolated mapping or share name.'
}
$exitCode=-1
try {
    New-Item -Path (Join-Path $root 'OrdinalSample') -ItemType Directory -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $root 'OrdinalSample\sample.csv'),"x,y`n1,2`n",[Text.UTF8Encoding]::new($false))
    New-SmbShare -Name $name -Path $root -ReadAccess $identity.Name -CachingMode None -Temporary | Out-Null
    $share=Get-SmbShare -Name $name
    $rights=@(Get-SmbShareAccess -Name $name | Where-Object {$_.AccessControlType -eq 'Allow'})
    if ($share.Path -cne $root -or $rights.Count -ne 1 -or $rights[0].AccountName -ne $identity.Name -or $rights[0].AccessRight -ne 'Read') {
        throw 'Fixture read-only ACL mismatch.'
    }
    # Loopback only. Reuse the already logged-on Windows identity, no password.
    New-SmbMapping -LocalPath $drive -RemotePath $unc -Persistent $false | Out-Null
    $owned=Get-SmbMapping -LocalPath $drive
    if ($owned.RemotePath -cne $unc -or $owned.Status -ne 'OK') { throw 'Loopback map did not reach the exact temporary share.' }
    $env:DKDS_SMB_PROOF_UNC=$unc
    $env:DKDS_SMB_PROOF_DRIVE=$drive
    try {
        cargo +stable test --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol smb_files_ipc::typed_hint_tests -- --nocapture
        cargo +stable test --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol smb_files::smb_protocol_tests -- --nocapture
        $evidence=@(cargo +stable test --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol smb_files_ipc::tests::hosted_loopback_mapped_smb_proof -- --ignored --exact --nocapture)
        if ($evidence -cnotcontains 'PASS SMB loopback: Windows reported SMB/LanMan, mapped uppercase/lowercase import and ordinal folder isolation.') {
            throw 'Actual Windows loopback SMB evidence missing.'
        }
        if ($evidence -cnotcontains 'PASS SMB typed UNC loopback: explicit chosen path, verified SMB/LanMan read and no parent access.') { throw 'Actual typed UNC loopback evidence missing.' }
        if ($evidence -cnotcontains 'PASS actual Windows Shell SetFolder and explicit server-only read-only fixture share enumeration; no grant.') { throw 'Windows Shell explicit-server root witness missing.' }
        Write-Output 'PASS actual Windows Shell SetFolder and explicit server-only read-only fixture share enumeration; no grant.'
        Write-Output 'PASS SMB typed UNC loopback: explicit chosen path, verified SMB/LanMan read and no parent access.'
        Write-Output 'PASS SMB loopback: Windows reported SMB/LanMan, mapped uppercase/lowercase import and ordinal folder isolation.'
    } finally {
        Remove-Item Env:DKDS_SMB_PROOF_UNC,Env:DKDS_SMB_PROOF_DRIVE -ErrorAction SilentlyContinue
    }
    $exitCode=0
} finally {
    $closed=$true
    try {
        $owned=Get-SmbMapping -LocalPath $drive -ErrorAction SilentlyContinue
        if ($owned -and $owned.RemotePath -ceq $unc) { Remove-SmbMapping -LocalPath $drive -Force -Confirm:$false }
        elseif ($owned) { $closed=$false }
        $share=Get-SmbShare -Name $name -ErrorAction SilentlyContinue
        if ($share -and $share.Path -ceq $root) { Remove-SmbShare -Name $name -Force -Confirm:$false }
        elseif ($share) { $closed=$false }
        if ($closed -and (Test-Path -LiteralPath $root)) { Remove-Item -LiteralPath $root -Recurse -Force }
    } catch {$closed=$false}
    if ($closed) { Write-Output 'Temporary SMB fixture cleanup completed.' }
    else { Write-Output 'Temporary SMB fixture left to disposable runner; other mappings and shares were not touched.' }
}
exit $exitCode
