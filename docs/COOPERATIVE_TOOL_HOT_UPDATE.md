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
