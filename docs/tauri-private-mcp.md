# Windows Tauri: Studio MCP from another computer

The MCP listener does not bind to the LAN or internet. To reach it from another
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
