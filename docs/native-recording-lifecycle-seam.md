# Internal native recording lifecycle seam (not enabled)

The existing Tauri screenshot and WebM recording UI and commands remain unchanged when no future native session is reserved. No new renderer/Tauri command, model capability, background recording, path or HWND admission is added. The internal `CaptureState::reserve_native` seam must be called **only after trusted local user authorization** and must not be used with renderer-supplied authority. It verifies the owned visible non-minimized local main window, current page and exact selected folder nonce; its private scope contains only the page and folder identity, never a path or HWND. The merged seam returns the token plus the exact typed Arc of the retained Windows selected-directory lease. Lookup and reservation share one folder-lock interval; the lease is validated live before reservation and again at publication. No default/ambient destination is inferred by this seam.

## Admission and retirement

- Reserve holds the existing short-lived capture busy permit and legacy recording slot, confirms the current grant, then reserves one native token. Legacy Begin, screenshot/WebM frame capture and Update idle admission reject a live native reservation. With no reservation these legacy paths retain their current logic.
- Release the permit/legacy slot before sending Start to the native actor or waiting for any worker acknowledgment. If dispatch never reached a worker, mark the token done only after confirming no resources were allocated. A successful native Start ACK must match the token and call `started`. A rejected late ACK must cause cooperative cancellation of its worker.
- Normal stop calls `begin_stop` then sends the exact ID to the worker. The worker closes WGC, finalizes the private output and checks file integrity outside all lifecycle locks. The existing encoder finish must be split into a **private finalization** and **one no-replace publication** at this seam; do not call an encoder method that already publishes before the gate.
- Final publication uses `publish(token, rename_once)`, serializing that short atomic rename against page/close/cancel invalidation. The closure must use the already owned selected-directory lease, check the lease live under its own lock, and perform only the atomic no-replace handle rename. It must not wait on the worker/UI, finalize COM, query the CaptureState folder/legacy slot, or hold a renderer lock. Obtain a display path outside the gate. Revocation that wins the gate prevents the rename entirely; publication that wins first is committed and a later cancellation cannot delete it.
- User cancel marks the token revoked; the actor must observe both the lifecycle token and its selected-directory lease (including replacement). Navigation start and approved main close already call `CaptureState::reset`; reset revokes the token before page generation increments, drops legacy recording and clears/revokes its grant, including recovery of poisoned legacy/folder locks. Reset never waits for worker completion. Folder replacement under the same lock first invalidates the exact old scope (the token stays busy pending worker cleanup), then revokes the old lease, and installs the new grant. Future close integration should await a genuine cooperative worker cleanup acknowledgment before destroying the app if possible, asynchronously and without holding UI/registry locks. This inactive seam does not change close prompts or perform active capture.
- A cancelled/revoked/finalized token remains in the native slot until the exact worker completion ACK after all transient resources and unpublished output have been disposed. Only `worker_done` clears the matching token. A forgotten, timed-out or crashed worker stays busy rather than admitting an overlapping capture or updater: the owning host must implement bounded recovery/retirement. Do not treat synthetic ACKs as real completion.

Lock order is existing short capture permit → legacy slot → folder lookup (brief independent lease validation; released before taking lifecycle gate) → native gate during reserve; reset takes legacy slot → native gate and releases the native gate before clearing/revoking folder. Folder replacement takes folder → native gate (released before lease revoke); no native gate holder takes folder. Publication takes native gate → directory-lease lock only, never CaptureState. No worker wait under these locks. This is an internal admission/publication model, not a proof of native WGC/encoder, actor, handle lease or app performance.

## Unit evidence

Pure Rust dummy tests exercise duplicate and stale admission, late Start, stop/cancel sequencing, invalidation before rename, failed rename, failed worker Start, post-publication idempotence and linearization against a later reset. Additional CaptureState dummy/session tests verify native revocation and legacy folder clearing on reset, including legacy mutex poisoning. A Windows fixture opens two private temporary directories as actual typed leases, replaces the first while the session finalizes, verifies old lease and token revoked, busy remains until exact ACK and no rename closure executes. The successor also fails publication if its lease independently revokes even though its token remains current up to the call. Existing directory identity/rename/revoke tests are retained. The new tests use no capture, recording file, user folder or external communication; actual Windows actor and handle proofs remain separate.

## Native actor-facing adapter

The internal reservation is created from the host's exact registered bundled main
`WebviewWindow`, after existing local-main/page rights checks. It holds the
same lifecycle gate, exact folder lease, page/token, and process-owned visible
top-level HWND with its native thread identity. There is no renderer-originating
HWND, path, authorization token, or native route. Worker checks `target_hwnd()`
before WGC and calls `revoked()` between reads and before private finalization.
The Windows resize hook revokes on native minimization/visibility failure; the
worker's independent OS checks also catch hidden/destroyed/invalid targets.
Regained visibility cannot revive a revoked session. Navigation and approved
close still use the existing capture reset. A user-selected exact local folder
is required for this internal adapter, not for ordinary screenshots/WebM.

The worker owns the reservation and its exact `session_id()`. On successful
acquisition it calls `started()`, on stop `begin_stop()`; cancellation calls
`cancel()` without releasing admission. `with_directory` allows only short
handle-relative private preparation. After real native private finalization,
`publish` rechecks the exact target and live directory lease inside the
lifecycle publication gate, with a single atomic no-replace rename closure.
`worker_done()` is reserved for actual resource/private-output cleanup, or a
start dispatch that provably never transferred ownership. Stale callbacks never
release a successor's slot. No lock may be held while waiting for the worker.

The new unit tests exercise only the capability/state-machine callbacks
and native-attestation predicate, using test-only dummy targets and temporary
folders. They do not demonstrate WGC capture or MP4 output. The genuine worker
and HD proof are separate and must pass Windows CI before any future product
wiring. The engine module will be added with its isolated internal feature
when its independent source is merged. Current screenshot/WebM routes,
renderer, and UI are unchanged.
