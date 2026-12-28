# Desktop plugin resources
A resource is inert text in a Format 2 plugin ZIP (for this first recipe,
`resources/kult-v1.json`). It is not JavaScript, a command, an executable, a
plugin permission or a new required manifest field. Existing package readers
can inspect the ZIP without installing resources. Plugins may not provide
arbitrary CMD, PowerShell, executable names, arguments or filesystem paths.

The desktop host owns a registry of typed installation recipes in
`plugin-resource-recipes.json`. Each registered resource pins the plugin ID,
revision, platform, text asset, byte size, SHA-256, exact member names/sizes/
digests and fixed official download URL. The host checks the embedded member
first; if absent it may fetch the pinned URL with bounded size and redirects
disabled. A corrupted embedded resource is rejected, not silently replaced.
Only a host-owned installation adapter handles the validated member. The
first recipe contains the four DKTS KULT modules and its header, using the
fixed vendor KULT compiler from the actual local Windows installation.

On Windows, automatic background installation runs in private staging,
without a general shell API or plugin-supplied script, and waits while
Clarius/KXCI/UTMServer are active. It compiles in an isolated KULT user
directory, retains recognized previous libraries in local backups, and activates
only the named verified library resources. An installation receipt binds the
resource revision to installed source and DLL digests. Both desktop hosts
report resource state independently of plugin activation. The local process check is best-effort, not a vendor-supported maintenance lock; do not start Clarius or KXCI while activation is running; the actual
instrument's KXCI GD signature must still be verified before execution.

The host cannot use KXCI TCP or a file share alone to execute software on a
different Windows instrument. When the desktop host is not the KULT computer,
status is not-local. A separately authenticated instrument-side installer is
required for remote deployment. No resource installer may write, move or
delete measurement data or operate an instrument.

## Optional timed SMU range-v2 resource
The activated official 4200A package may also contain resources/kult-v2.json. This exact pinned asset is an optional embedded-only second recipe, not a fallback for any existing v1 asset and not downloaded for older packages. Its separately named DKTSsmuRangeV2 library never overwrites the existing DKTSsmu and DKTSCoRunCompile libraries or user files. Both installers share the fixed local lock and remain deferred while Clarius/KXCI/UTMServer run. Older packages remain fully compatible; an installed v1 does not prevent automatic v2 staging after a committed plugin update. The same scoped trusted retry operates only on failed or unavailable eligible resources; ready v1 is left alone. The card reports ready only once all eligible recipes are installed. Both libraries require actual instrument-side GD signature validation before test execution.
