# Tauri Windows preview update channel (experimental)

The preview is a separate install identity `com.dk.datastudio.tauripreview`, versioned with its own Tauri SemVer, not the DKDS Core version. It must never install a package from the Electron channel or generate `latest.yml`. Existing Electron release workflows and installers are unchanged.

The canonical preview channel descriptor is `updates/tauri-preview/channel.json`. The planned static HTTPS manifest is the exact `updates/tauri-preview/latest.json` path on `feat/tauri-rust-desktop`; immutable version tags are `dkds-tauri-preview-v<VERSION>`, and the only Windows x64 installer name is `DK-Data-Studio-Tauri-Preview-Setup-<VERSION>-x64.exe` with its Tauri updater signature. Preview tags do not match the Electron updater's `dkds-windows-v…-a…` pattern. Do not mark preview releases repo-wide Latest.

**Current state:** channel defined, but no signed production-key release exists and app in-app updates remain disabled. There is intentionally no dummy latest.json. The preview installer CI remains separate and unsigned in the Windows Authenticode sense.

- `scripts/tauri-preview-update-channel.cjs` stages a Tauri config overlay with one exact HTTPS endpoint, mandatory signed-version enforcement and NSIS updater artifacts. Its manifest generator only admits the dedicated installer naming scheme and passes exact bytes + signature + requested version through an independent verifier crate using the same minisign algorithm as Tauri updater 2.14.1.
- The optional hosted preview proof signs a temporary copy of the real CI installer with a fresh throwaway key, verifies the bytes and the version signed in the trusted comment, refuses the same signature advertised at another version and corrupted bytes, and deletes its entire temporary directory. It publishes neither the key nor an update manifest/release. A local synthetic-file proof tests plumbing only.
- For the first usable preview channel, a **durably backed-up dedicated Tauri updater key** and its public key must be provisioned; use separate protected CI secrets, never commit a private key or reuse a test key. The Windows Authenticode signer is a distinct assurance and must have its own accepted identity. The optional native plugin is pinned to tauri-plugin-updater 2.14.1 with `requireSignedVersion`; check and download are restricted to the DKDS preview bundled main view. The remaining implementation is a native install route preserving the project-close guard, followed by an actually installed disposable previous preview upgrading to the signed next version before enabling the feature.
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
returns unsupported and makes no network request. This does not yet enable an
update panel, arbitrary downloads or installation. The tagged Windows workflow runs a parallel opt-in native build and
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
revokes that stage, and stale completions cannot restore it. No install command,
file writes, updater plugin ACL, update panel activation, or unsigned-preview
network action is supplied. Actual signed production network/upgrade remains
unpublished pending the separate signed release and safe installation flow.
