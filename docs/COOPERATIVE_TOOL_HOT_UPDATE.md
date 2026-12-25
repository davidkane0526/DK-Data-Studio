# Cooperative idle tool hot replacement (first contract stage)

The Pulse Sampler tool is a real, project-owned analysis tool; it is **not**
an instrument driver. The 1.9.32 contract adds a reusable local cooperative
lifecycle without changing the native update admission boundary.

- Source owner: exact dedicated identity (plugin/version/activity/project/tab/
  owner/session/document generation). New commands, generation, extraction and
  export are blocked by an exact synchronous lease, only when there is no pending
  operation, transient unarchived result or unsaved parameter draft. The lease
  verifies the same serialized checkpoint and releases without cancelling jobs.
- Candidate: independently mounted staged renderer restores the same checkpoint.
  Ready/Commit/Publish verify immutable owner/receipt and snapshot, leave the
  runtime staged barrier raised until the host publishes; a rolled-back
  candidate remains inhibited. No hook changes project files, physical device
  state, installed package selector or measurement rows.
- First upgrade to this contract still requires the original supported channel;
  it does not pretend old versions already implement the new hooks.
- Existing real tests exercise pending extraction/export, actual waveform
  segment checkpoint preservation, stale identities, candidate mutation,
  staged operation rejection, host release and rollback.

## Native production prerequisites (not enabled by this change)

An ordinary external TOP candidate must draw its package only from the already
approved selected ZIP. `InstalledPlugins.hot_begin` currently holds the
`ActivityWindows.with_plugin_hot_idle` guard and prevents new TOP windows for a
trial; it does not admit open/window-owning packages. The independent TOP
candidate transport in `activity_windows.rs` is hosted fixture only, with a
hardcoded package, isolated WebView2 profile, checkpoint, version/digest and
one-use ticket; do not remove its guard as a shortcut.

For a production independent TOP candidate, retain the exact old active
revision, compare the already approved selected next version/digest and exact
immutable window/activity/task/dependency/Core/capability contract, set the
selector to the known-good old revision during trial, issue only candidate
script grants in the isolated profile, and publish the approved ZIP plus
owner-transfer receipt atomically. New opens must be inhibited for the exact
plugin only during trial. On abort or navigation, keep the old selection and
owner; on an unsupported pre-trial contract, leave the approved next selection
for normal restart. Use the existing dedicated owner/checkpoint contract and
candidate restore/Ready/Commit/Publish checks rather than a global main-window
shutdown or arbitrary renderer-supplied archive.

The distributed Pulse Sampler ID is reserved by the bundled catalog;
`plugin_stage.rs` currently rejects bundled IDs. A trusted bundled-override
route must independently attest the original catalog/package bytes and exact
noncritical allowed ID, version, approved signed ZIP, package scope and native
owner, then use the reviewed baseline descriptor with isolated candidate grant.
Never promote a bundled ID to generic external or allow arbitrary system/core
overrides. Closed-window tools likewise require a safe main registration
handoff and exact all-tab project witness; a closed TOP alone is not proof that
its main owner, tasks or state are idle.

## Ordinary route-only tools when no window is open

The native ordinary ZIP route has since acquired the exact isolated candidate
and authoritative registry handoff described above. A loaded **route-only**
external tool may now start the same approved transaction even when its
dedicated window is unopened. Its real user-approved ZIP remains the sole
source of a candidate: the native opener independently checks the in-process
old registration, unique activity, exact newer selected version and digest (or
the exact recorded retry), identical ownership metadata except version, and
the existing task-free ExternalActivity scope before allocating any hidden
owner. Final staged publication repeats those checks.

No generic plugin permission is added and no second approval is requested.
Only a registered, enabled, non-SUPER ordinary tool declaring
`top.cooperative-hot-update`, a route-only TOP, and live project hydration can
participate. A hidden, nonfocused transient begins on the current project tab
without changing the active activity. It is never created on web/Electron or
without a mounted project. An exact transient marker is transferred on native
candidate publication; a normal user open clears it, retaining their window.
On verified success or rollback the regular owner close/checkpoint handshake
retires only that marked transient; it cannot close an unrelated/user window.
A rejected or unsupported transaction leaves the existing approved ordinary
ZIP and normal restart behavior intact. No raw project measurement rows are
rewritten, no task is started automatically, and task-backed external ZIPs,
bundled IDs, and existing signed Pulse admission remain separate.

The hosted `[tauri-cooperative-route-proof]` also exercises a new actual
unopened SDK variant: real native ZIP chooser/approval, failed candidate,
exact retry, successful automatic owner publication and retirement, unchanged
main activity and protected synthetic rows, followed by actual restart and
normal selected child open/close. No synthetic approval/selector is used.
