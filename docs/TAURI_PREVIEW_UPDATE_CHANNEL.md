# Tauri Windows preview update channel (experimental)

The preview is a separate install identity `com.dk.datastudio.tauripreview`, versioned with its own Tauri SemVer, not the DKDS Core version. It must never install a package from the Electron channel or generate `latest.yml`. Existing Electron release workflows and installers are unchanged.

The canonical preview channel descriptor is `updates/tauri-preview/channel.json`. The planned static HTTPS manifest is the exact `updates/tauri-preview/latest.json` path on `feat/tauri-rust-desktop`; immutable version tags are `dkds-tauri-preview-v<VERSION>`, and the only Windows x64 installer name is `DK-Data-Studio-Tauri-Preview-Setup-<VERSION>-x64.exe` with its Tauri updater signature. Preview tags do not match the Electron updater's `dkds-windows-v…-a…` pattern. Do not mark preview releases repo-wide Latest.

**Current state:** channel defined, but no signed production-key release exists and app in-app updates remain disabled. There is intentionally no dummy latest.json. The preview installer CI remains separate and unsigned in the Windows Authenticode sense.

- `scripts/tauri-preview-update-channel.cjs` stages a Tauri config overlay with one exact HTTPS endpoint, mandatory signed-version enforcement and NSIS updater artifacts. Its manifest generator only admits the dedicated installer naming scheme and passes exact bytes + signature + requested version through an independent verifier crate using the same minisign algorithm as Tauri updater 2.14.1.
- The optional hosted preview proof signs a temporary copy of the real CI installer with a fresh throwaway key, verifies the bytes and the version signed in the trusted comment, refuses the same signature advertised at another version and corrupted bytes, and deletes its entire temporary directory. It publishes neither the key nor an update manifest/release. A local synthetic-file proof tests plumbing only.
- For the first usable preview channel, a **durably backed-up dedicated Tauri updater key** and its public key must be provisioned; use separate protected CI secrets, never commit a private key or reuse a test key. The Windows Authenticode signer is a distinct assurance and must have its own accepted identity. The optional native plugin is pinned to tauri-plugin-updater 2.14.1 with `requireSignedVersion`; check and download are restricted to the DKDS preview bundled main view. The native installation route uses the one-use project-close guard. It still requires a signed upgrade rehearsal and dedicated production-key provisioning.
- Once the release artifact is uploaded as a dedicated prerelease, generate the fully verified manifest from the immutable artifact with the matching public key. Publish the first/latest manifest only after the versioned asset is downloadable and verified; never replace a same-version artifact or silently switch the key. On signing failure or missing key, leave the prior working channel untouched. The manifest must not point to expiring GitHub Actions artifact links.

See [Tauri updater](https://v2.tauri.app/plugin/updater/) and [GitHub prereleases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).

### Native check integration

The next native host slice adds the optional Windows x86-64 `preview-updater`
feature pinned to Tauri updater 2.14.1. The generated signed build configuration
selects this feature and still requires a real public key. No generic updater ACL is
granted to either renderer. The narrow bundled-main command
`preview_update_status` checks application identity, embedded configuration,
one fixed HTTPS index, strict certificate handling, newer numeric versions and
the exact preview installer name/URL. A network response only announces an
update; it is not signed installer proof. The ordinary preview / DKTS shadow
returns unsupported and makes no network request. This older check slice alone did not enable the update panel, arbitrary downloads or installation. The tagged Windows workflow runs a parallel opt-in native build and
unsigned startup smoke; no secrets are needed for that check.

### Bounded native signed download

The fixed HTTPS index is fetched with a 64 KiB streaming body limit, zero
redirects and a bounded timeout. The native Tauri updater restores the resulting
metadata (the embedded trusted key and signed-version requirement are not
taken from JSON). `preview_update_download` resolves the current versioned asset
without renderer-provided URLs or paths, allows only a single HTTPS redirect to
GitHub's release-assets CDN, rejects partial/error responses and oversized or
truncated bodies, checks the PE envelope and calls native `Update::verify`.
The approved-channel installer cap matches the index builder (200 MiB).
A single process-wide network operation can stage one verified in-memory
package; starting another download or navigating/closing the main document
revokes that stage, and stale completions cannot restore it. The download command does not launch installation, accept arbitrary file writes or grant generic updater ACLs. Unsigned preview builds make no network request. Actual signed production network/upgrade remains
unpublished pending the separate signed release and safe installation flow.

### Install and independent product identity

The shared Core strictly maps the DKDS preview and DKTS preview identities to
different repository/index/tag/asset names; a DKTS preview must not use the DKDS
index. Neither unsigned preview activates the update UI. A separately signed
configuration must opt in. DKTS still needs its own signed build packaging and key.

A native install request confirms only the already-verified version, then reserves
a one-use install intent linked to the stage generation. The existing Core
all-project dirty-check and quit-participant protocol decides whether closing
is permitted, and the native response cannot switch intent or package. At
approved launch existing locks/permits require no live device sessions, pending
AI operation or MCP request, independent window, capture, project save or plugin
authoring operation. The Tauri updater's default pre-launch window hiding and
resource teardown are overridden so a rejected launcher does not discard the
open app; when a signed installer actually launches, Tauri on Windows exits and
starts the requested restart path. New installer bytes are not accepted from JS.
No previous project data is edited by the update. Actual signed installed-to-next
upgrade, launcher failure and signed UI interaction remain to be verified in
Windows; this source does not itself create a Releases feed or a private key.

### Release workflow activation (one-time administrator setup)

The dedicated branch workflow `.github/workflows/tauri-preview-release.yml`
does not publish on ordinary pushes. The release request uses
`updates/tauri-preview/signing-public-key.pub` (only the public key) and
`release-request.json` containing `version` and `publicKeySha256` (SHA-256 of the
UTF-8 base64 public-key text after trimming whitespace). Never commit a private
key or password. Create a distinct, backed-up Tauri signer key; configure the
GitHub **environment** `dkds-tauri-preview-release` with deployment branch limited
to `feat/tauri-rust-desktop` and appropriate administrator/reviewer controls:

- protected variable `DKDS_TAURI_UPDATER_PUBLIC_KEY_SHA256` (the reviewed public
  fingerprint, distinct from source-controlled request; not a secret);
- protected secrets `DKDS_TAURI_UPDATER_PRIVATE_KEY` and
  `DKDS_TAURI_UPDATER_PRIVATE_KEY_PASSWORD`.

The job builds with the pinned embedded public key and no private key. A separate
step signs the exact tested installer bytes with the already cached Tauri CLI.
The publisher independently re-verifies artifact and signed version against
the pinned key, creates only a dedicated draft prerelease, checks asset state,
publishes with repo-wide Latest false, verifies public downloads, and commits
the manifest last with expected branch head. The same exact published bytes
may resume a feed-only failure; if the branch advanced, reviewed
`resumeCommit` and explicit `[tauri-preview-recover-index]` handle the immutable
published release without replacing an artifact. No generic latest feed or
Electron tag is used. The first regular publication is explicitly requested by
`[tauri-preview-publish]` in the feature-branch commit; never add it to an
ordinary development commit.

`[tauri-preview-publish-proof]` runs a hosted rehearsal of the identical
build/install/manual-sign recipe with a disposable key, no GitHub write token
and no release/index mutation. Windows Authenticode assurance is separate and
not implied by updater minisign signing.
