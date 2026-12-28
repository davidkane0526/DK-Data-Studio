# First installed launch isolation (signed Tauri 0.1.68 only)

This is a **held measurement-only** follow-up to completed matched signed E.126/T.68
run 52352942909. The same hosted Windows there showed a 7131 ms first Tauri window,
793 ms second (same profile), and 870 ms median in three new profiles after prior
launches. The 4143 ms median actual Tools measurement includes UIA observation;
it is not direct native readiness. Its separate later diagnostic trace showed
first WebView OS process 44 ms, host setup 544 ms, custom frame shown 1022 ms and
native workspace 2391 ms, but did not capture the initial installation launch.

Historical independent signed Tauri .61 study run 52231994252 on a different
hosted machine found first-window 5772 ms vs same-executable fresh profile 1179 ms;
its first run native `host-setup` was 5390 ms, later 755 ms, and the first three
owned WebView processes appeared 4789 vs 230 ms. Warm system reinstall gave 1231 ms.
These earlier values motivate a hypothesis, not a causal claim across machines.

This test runs one exact publicly signed .68 Setup on one fresh disposable
hosted Windows and repeats the previously proven first-show observation recipe:
first explicit launch within the same install, fresh profile B, reuse B, fresh C,
then reinstall same signed bytes to a different disposable path and fresh D.
No OS reboot, global cache flush, registry/trust/AV changes, network instruments,
user computer or user data. Reinstallation with warm OS is a different cohort,
not another first-boot launch. Original released binary trace records fixed
numeric stages only, and native C# observer tracks exact root and children
without UIA. A separate real physical Tools click is measured **after** native
workspace ready has been observed, with UIA call cost logged; it cannot influence
the earlier first-window and workspace marks. All stages reported in their own
clock domain (observer wall relative / Rust process-relative / Web document-relative).
The gap before `host-setup` includes runtime/window startup and the application's
small pre-mark setup steps; no source-level causal attribution without a later
controlled change. No claim system antivirus/first WebView DLL activity is the
cause from ambient observations alone. No product ref or release assets change.
