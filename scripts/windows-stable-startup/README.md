## Stable Windows benchmark (test only)

Benchmark workflow patch is additive to experimental source b08c1d6; binaries remain stable.

Exact asset IDs, sizes and SHA-256 from [DKDS
v3.72.85](https://github.com/davidkane0526/DK-Data-Studio/releases/tag/v3.72.85)
and [DKTS v0.3.124/a540](https://github.com/davidkane0526/DK-Test-Studio/releases/tag/dkts-v0.3.124-a540).
Setup and Portable are public official pinned release artifacts, not branch builds.
Both exact GitHub Releases are marked prerelease. Verify that status, non-draft
status and the exact lightweight tag commit along with each pinned asset.
A separate disposable Ubuntu job verifies each exact PE's Authenticode
content digest/signature and trusted timestamp using the Ubuntu package
osslsigncode and a temporary per-asset PEM containing only the independently
pinned DK Studio publisher certificate. The TSA chain uses the separate
Ubuntu CA bundle. Extracting embedded public certs does not establish signer
identity: the verifier also enforces the exact actual signing leaf. The
job uploads only bounded evidence rows tied to the same commit/run attempt.
When retrying, rerun all jobs so the independent artifact belongs to the new attempt.
Ubuntu checks the installed verifier CLI first, then reports separately for
metadata, pinned asset bytes, and cryptographic verification without raw
URLs or credentials. Only the two exact GitHub API metadata calls carry
the job's ephemeral contents-read token; it is opaque and only checked for
safe bounded HTTP header encoding, never redirected or sent to release binary
downloads. Missing, unsafe, or refused credentials permit only a retry of the
same public metadata endpoint under the same pinned identity and asset
validation; signature/timestamp policy is unchanged.
The Windows job re-downloads and rehashes each PE and checks its actual
leaf. It accepts Windows Valid, or PowerShell UnknownError only when the
exact native WinVerifyTrust code is CERT_E_UNTRUSTEDROOT and the independent
cryptographic evidence matched. Missing, changed, unsigned or other
trust/status failures abort. There is no OS trust-store modification.
No secrets, antivirus changes, app bundle/source edits, signing or user data.

Three A/B pairs per product, one pair per fresh hosted Windows 2025 guest.
Orders Portable→Setup, Setup→Portable, Portable→Setup. Setup installation
occurs first in each guest into an explicit isolated directory and is timed
separately. Refuse auto-launch. Distinct TEMP/TMP/APPDATA/LOCALAPPDATA and
explicit Chromium profile per timed launch. Parse the actual inner Electron
argv with CommandLineToArgvW, require exactly one matching equals-form
scratch profile argument and reject a mismatch before declaring a comparison.
This does not assert that every Electron/Windows known-folder access was
redirected. The entire guest is disposable; no uninstall or user-profile
cleanup is claimed beyond runner teardown. These are cold process/profile
runs, not a clean OS reboot or certified cache-cold comparison. Installation
may warm its own bytes; the first sample may affect subsequent OS/scanner
caching. No flush or AV switch.

Metrics are launcher→verified Electron host creation/first observation→
visible owned Chrome main HWND. A real owning process must be a descendant
of the started launcher, with the expected basename and exact path beneath
this sample's fresh extraction or Setup root; no Chromium role subprocess.
Require a unique generation, Chrome_WidgetWin_1 not DWM-cloaked, minimum
client area and two consecutive stable observations. Timestamp is first
observation, not second. CIM/Win32 polling is not a high-resolution trace;
workspace readiness is not measured. Hash the actual inner PE and app.asar
after timing. Unmatched payloads compare distributed binaries, not just
wrappers. Missing or ambiguous host/window fails the pair.

Windows Defender flags describe guest context only. Delta combines extraction,
I/O, AV, application and OS cache; no result attributes the difference to
Defender. In a separate disposable diagnostic only, Microsoft
[New-MpPerformanceRecording](https://learn.microsoft.com/en-us/powershell/module/defenderperformance/new-mpperformancerecording)
and [Get-MpPerformanceReport](https://learn.microsoft.com/en-us/powershell/module/defenderperformance/get-mpperformancereport)
can make attribution stronger, if the exact image supports timed recording.
Filter to synthetic extraction path plus host span; do not upload raw ETL
by default, do not disable or exclude AV, and don't mix profiled runs into
the baseline. The workflow does not run that profiler.
