# Windows Tauri: Studio MCP from another computer

## Paired-device read-only MCP (Tauri 0.1.65)

This is a separate, native opt-in route. The ordinary Studio MCP listener
and its Tailscale mode below are unchanged. It is supported on Windows Tauri
only, not the Electron, web or Android clients. Standalone DKDS can receive
read-only metadata; to provide it, run DKTS with its active official 4200A
plugin. The current-test resource requires the projection in plugin 0.8.288
or later. Installing the host does **not** start a listener or grant access.

1. On both computers, open **AI Agent / MCP → 配对电脑**. Generate and
   exchange their pairing cards, check the full fingerprints independently,
   and confirm the pairing on each computer. Choose the paired computer and
   the actual interface on the same private network.
2. Select **连接状态（只读）** or **当前测试（只读）** under **配对 MCP** on
   both computers. On the DKTS provider open the 4200A page and click the
   corresponding **开放** button; the receiver enters its peer IPv4 address
   and the same dedicated MCP port (default 8769), then clicks **连接**.
   Each machine confirms the selected device, route and purpose locally.
3. On the receiving computer, click **复制 MCP 配置**. Use that local
   Streamable HTTP `/mcp` configuration in a compatible MCP client. The URL
   is loopback on the receiving machine, not the provider's LAN IP. Keep the
   copied token private; it is not a general Studio MCP token. No Tailscale
   setup is required for this paired route.

Status purpose exposes only `dkts_connection_status` (plugin version and
connected boolean, no arguments). Current-test purpose exposes only
`dkts://paired/current-test` with `resources/list` and `resources/read`: plugin
version, connection state, selected test type, run state/kind and row/point
counts, plus the shutdown-unknown flag. It has no tools capability. Neither
purpose exposes project or test names, measurement values, file operations,
commands, or instrument control. They are independent authorizations. Stop,
disconnect or revoke pairing when finished. The current-test scope also
ends when the original active project/tab changes; no new project is silently
shared. Restart does not reconnect this paired route automatically.

## Selected saved routine control (DKDS Tauri 0.1.66)

A third, separate purpose is available on Windows Tauri. It is not a
permission upgrade of either read-only purpose. DKDS is a receiving MCP
client adapter; an official DKTS Tauri host with the signed 0.8.290 (or
later compatible) 4200A bridge is required to provide this scope. No
Electron/web/Android host exposes this new private native capability.

Use the same mutual pairing and dedicated port procedure above, but select
**选定流程控制** on both computers. In DKTS, first open and save the exact
routine you intend to allow. DC system/point-by-point scan stages remain
supported. Starting in Tauri 0.1.69 with the verified DKTS 4200 plugin
0.8.292, the same native scope can also include a saved SMU fixed-bias
system-mode time test (ME1). Older hosts or plugins without the exact bound
time capability do not authorize that stage. This does not enable other
SMU time modes, PMU stages, or caller-supplied measurement parameters.
Click **开放选定流程 MCP** and verify the actual paired identity and displayed
saved stages and loop count. In the receiver, click **连接选定流程 MCP**, confirm
the separate purpose, then **复制 MCP 配置**. Both applications require their
own explicit native consent. Installing or restarting either host neither
opens this port nor authorizes any routine.

The four MCP tools are `dkts_selected_routine`,
`dkts_start_selected_routine`, `dkts_run_status`, and `dkts_stop_owned_run`.
Read the authorized selection first; use its exact selection token and a
stable request ID for a start. Query the resulting bounded receipt by run
token or original start request ID. Starting in Tauri 0.1.67, status also
returns the latest observed anonymous live row count. The native host polls
at most once per second when the original command mailbox is idle; the
status request never blocks on a renderer read. System-mode hardware may
only return a batch at completion, and a slow or unavailable renderer does
not fabricate progress. Terminal count and archive/shutdown receipts remain
authoritative. Stop accepts only a run owned by that scope. A stop receipt does not guarantee physical shutdown; an unknown
shutdown remains explicitly unknown. The scope cannot change the routine,
parameters, terminals, devices or previous measurement records, and it
cannot read raw scientific data. New actual measurements use append-only
publication with exact scientific-identity checks in the new host. Older
host versions retain ordinary plugin behavior but cannot expose this new
native control scope. Revoking, modifying the authorized routine, changing
project/tab, or losing exact ownership ends the scope; no auto-retry of an
uncertain run or automatic reauthorization is implied.

### Local interrupted-run recovery (Tauri 0.1.68; DKTS 4200 plugin 0.8.291 or newer with verified recovery binding)

An interrupted native run can leave a durable receipt requiring local review.
The settings page exposes a recovery diagnosis, retirement of a verified
unclaimed reservation, and verification of an existing claimed-run archive.
The operator must use the corresponding local action in the exact original
project; verification can be cancelled. The host checks the original opaque
run identity and the plugin's existing recovery/measurement archive before
finishing the recovery ledger. No run is resumed or restarted, no device
command is sent, and previous measurement bytes remain unchanged. The
archive and shutdown receipts retain their separate meanings; finishing
recovery does not claim physical shutdown. Missing, altered, or ambiguous
proof leaves the receipt pending. The explicit original local archive
verification is not a remote MCP tool and does not establish a new pairing
or authorize another routine. Older compatible plugin versions do not
expose the verified archive action.


## Ordinary Studio MCP via Tailscale Serve (unchanged)

The ordinary Studio MCP listener does not bind to the LAN or internet. To reach it from another
computer, use HTTPS with **Tailscale Serve**, within the same tailnet. Do not use
Tailscale Funnel, public port forwarding or a plain HTTP proxy. DKDS does not
install or change Tailscale, and does not start a shell.

1. On the DKDS host, enable HTTPS certificates in your tailnet and verify its
   access policy only permits the devices/users you intend to grant access.
   Both devices need Tailscale; the MCP client needs an authenticated user
   identity on that tailnet (tagged or anonymous clients are not supported).
2. Follow [Tailscale's Serve guide](https://tailscale.com/docs/features/tailscale-serve).
   In an administrator terminal on the DKDS host you can run
   `tailscale serve --https=443 http://127.0.0.1:8766`. Keep it running and use
   the HTTPS hostname Tailscale displays (for example,
   `https://computer.network.ts.net`).
3. Open **AI Agent / MCP** in DKDS. Enter a strong random Token (at least
   32 printable characters), and paste the HTTPS address with `/mcp` in
   **跨电脑（Tailscale Serve HTTPS，可选）**. Click **启动 MCP**. If already
   running, stop before changing mode or Token.
4. On the second computer, configure its MCP client for Streamable HTTP,
   using the copied HTTPS `/mcp` address and request header
   `x-dkds-token: <your Token>`. Do not put the token in the URL.
5. **停止** in DKDS disables MCP and closes the local listener. Quit the
   Serve foreground session or disable this mapping when finished with it.
   The cross-computer opt-in is session-only; after restarting DKDS, selecting
   the remote endpoint again is required. A previously saved local listener
   may still resume exactly as it did before, but rejects proxied requests.

The service remains bound to loopback. It accepts only the selected Serve
host, HTTPS forwarding and Tailscale user identity, plus the same DKDS Token.
The handler calls the existing Studio Kernel; it adds no project, device or
file permissions. Proxy metadata is used only on the trusted same-host loopback
hop; it does not establish permissions without the DKDS Token. Native MCP
clients should not send a browser Origin on the remote route.
