# Disposable Windows-only Tailscale evidence

Copy both PowerShell files to scripts/tailscale-proof/ in an authorized feature
worktree and (only if deliberately chosen) install workflow-snippet.yml in
.github/workflows/. Run manually on a GitHub-hosted Windows runner restricted
to the exact DKDS feature branch. This folder is not installed or run by the
agent, and no production release assertion follows from it.

The proof installs a clean, version-pinned Tailscale 1.106.6 AMD64 MSI only in
that disposable guest. SHA-256 is taken from the official artifact checksum
and hard pinned to 9b7bef47bc3b6eb717118fc591413321eb0737c59b801c5347ec71dd25cab38b;
the fixture additionally requires valid Tailscale Authenticode. The host
administrator is used only for ordinary MSI add/remove and creating/removing
a temporary Windows standard account. No Tailnet login, machine authorization,
ACL changes, Serve/Funnel writes, port configuration, or production secrets.
The probe child verifies it is not an administrator and uses Windows'
default SCM/process/ProtectedPrefix pipe rights; it never requests elevation.

Expected successful (yet limited) marker:
DKDS_TAILSCALE_UNELEVATED_LOCAL_READ_ONLY_OK. The structured receipt contains
only exact daemon version, MSI digest, boolean PID/pipe and process-identity
proof, HTTP status, and a bounded disconnected config shape. If default access
is denied, the process can't be verified, the service remains offline, or the
read endpoint can't be authenticated, it fails closed and reports the stage.
A disconnected daemon can return no usable Serve config; no Running state,
node login, routing or signed/capability header claim is permitted from this
result. Report failure due to default privileges as a genuine deployment
blocker rather than editing an ACL or retrying as an administrator.

## Authoritative source versus executable evidence

- Stable official MSI:
  https://pkgs.tailscale.com/stable/tailscale-setup-1.106.6-amd64.msi.sha256
  and https://tailscale.com/docs/install/windows/msi
- v1.106.6 daemon LocalAPI:
  https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/localapi/localapi.go
  status uses PermitRead, including peers=false;
  https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/localapi/serve.go
  GET serve-config uses PermitRead, returns complete ServeConfig JSON/ETag,
  and writes are separate, not exercised here.
- v1.106.6 named-pipe authorization:
  https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/ipnauth/ipnauth_windows.go
  uses Windows client token and pipe process identity; the permitted Windows
  client's LocalAPI read rights and enforcement under Windows are in
  https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/ipnserver/server.go.
  Pipe server and TCP process identity require a real Windows witness.
- https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/serve.go lists TCP,
  Web, Services, AllowFunnel, Foreground; empty maps use omitempty.
- https://github.com/tailscale/tailscale/blob/v1.106.6/ipn/ipnlocal/serve.go
  uses Go ReverseProxy Rewrite, removes incoming identity header variants,
  restores WhoIs login only for actual non-tagged Tailnet peers, and marks
  Funnel. In this tag the protocol helper sets https only on TLS, not the
  newer main branch's explicit http branch. The Go ReverseProxy Rewrite docs
  stipulate forwarding headers are removed before Rewrite
  (https://pkg.go.dev/net/http/httputil#ReverseProxy). Verify with actual
  authenticated data plane, do not qualify an installed version from source
  alone or from the no-login proof.

## Separate real two-device acceptance (not this fixture)

After review, use an isolated authorized test Tailnet and two disposable
Windows guests with test accounts (never the user's profile). Preconfigure
one allowed private HTTPS route to the dedicated loopback listener, no Funnel.
Confirm real TLS/SAN, daemon connector PID/creation, genuine sanitized
login/proto/peer metadata even when spoofed headers are supplied by a test
peer, and rejection of wrong identity/no pair/plain HTTP/local impersonator.
Verify viewer reads only synthetic committed tables, matches opted-in account
and browser pair, and old grant fails after stop, logout or config generation
change; then test unsupported version fail-closed. Only an independently
reviewed result of both phases could justify a supported exact version.


### Hosted fixture hardening (v2)
The wrapper refuses detectable existing service, HKLM policy/registry or profile/
legacy SYSTEM state before downloading. The child holds one native process handle,
checks its nonzero creation time and SCM identity throughout, and permits the
Serve GET only after the authenticated pipe returns an explicitly disconnected
status with no tailnet, no node key and no assigned addresses. The wrapper
reconstructs a fixed evidence schema from at most 4096 result bytes and logs
only whitelisted values; reparses and unexpected file types fail closed.
Success is logged after cleanup, including waiting for forced child termination,
SID-scoped profile/account removal and successful MSI uninstall with no service
remaining. No production registration, permission changes or runtime enablement.

**v3:** Before installing, enumerate all already-loaded user registry hives
(including loaded SYSTEM and .DEFAULT) and refuse Tailscale Software/Policies
keys. Enumeration or read failure aborts. No hive is loaded and no policy
values are read or changed.


**v4:** Distinguish strict process open, creation timestamp, nonsignaled
wait, and same running SCM service. On failure only, compare documented
limited-query rights for process times/exit status, then try a separately
labelled PID-matched status GET (never Serve config). Neither diagnostic
can satisfy the acceptance gate. Windows defines SYNCHRONIZE as separate
from limited query and requires it for process waits; GetProcessTimes
and GetExitCodeProcess accept limited query. Exit code STILL_ACTIVE
alone is not equivalent to a nonsignaled wait (an exited process can
return 259). Use no changed Windows privileges or ACLs.
