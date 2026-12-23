# Windows startup control (diagnostic only)

Stage the fixture into a new directory on a Windows build runner:

```powershell
$control = Join-Path $env:RUNNER_TEMP ("dkds-startup-control-" + [Guid]::NewGuid())
node scripts/fixtures/tauri-startup-control/stage.cjs $control
cargo +stable build --locked --release --manifest-path "$control/Cargo.toml" --features custom-protocol
```

It uses the unmodified production Cargo manifest and lock in a separate folder,
a config-declared hidden frameless window, the same trace implementation, and
one local inert HTML document with no capabilities, plugins, or app UI. The control
labels host setup and the actual observed local document navigation separately.
Missing `control-page-ready` is inconclusive, never a zero measurement.
Trigger the Windows smoke using a feature commit tagged `[startup-control-once]`
or the `startup_control_smoke` workflow dispatch input. It does not publish an artifact.

For a paired CI experiment, build the production and control binaries from the
same source and lockfile on each of two fresh Windows runners. Record both
SHA-256 values and compare before assuming byte-identical builds.
Run control then DKDS on one; reverse the sequence on the other. Use distinct,
equally fresh profile directories (do not reuse a profile between binaries).
Read the same fixed trace markers with an explicit timeout; compare
`tauri-builder-returned` to `host-setup` directly and report navigation end only
within each binary, not as equal semantics. Capture failures as partial traces.
The blank hidden control has no visible HWND to close through the DKDS
caption check; clean up only the owned fixture process, outside the timing
interval, and never allow its result to pass the production startup gate.
Cache warming is directional evidence, not identification of the particular
Windows/WebView2 subsystem responsible. Do not publish this executable.

The `DKDS native startup runtime A/B` workflow implements
the pair behind manual dispatch or `[startup-runtime-ab-once]` on the preview
branch. Both samples use the same checked-out commit, pinned Rust and Node
versions, and a new isolated WebView2 profile per binary. Nothing is uploaded. The app identities, executable asset sets, and
navigation semantics intentionally differ. A slow first control suggests a
shared host/runtime contribution, not a DKDS-only frontend bottleneck; two
samples cannot quantify absolute causality or exclude other sources of delay.
Only owned processes are stopped; this is not an OS cache reset. Both case
failures are preserved, and a second sample after failure is explicitly
labelled and must not be treated as a clean comparison.
