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

For a paired CI experiment, build the production and control binaries once and
verify both SHA-256 values on each of two fresh, same-image Windows runners.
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
