# DKDS Tauri network preview

## LAN browser edition

Open **LAN Web** from the original menu or status bar. Choose the LAN IPv4 address of the computer, enable the service, and apply. The default address is loopback; select an address accessible to the other devices to use it beyond this computer. Copy the displayed address to enter the temporary four-digit Key manually, or scan the paired QR. Use **Rotate Key** to retire existing sessions, or **Stop** when finished. The server is off when the desktop starts and binds only the selected address. Automatic Windows Network, SSDP and mDNS discovery are not part of this preview.

This is the standalone browser edition, not a remote view of the desktop. A browser opens its own workspace; the server will not serve desktop projects, measurement files, desktop commands, or credentials. Use paired mode on a trusted local network. LAN browser pairing uses HTTP; do not forward the port or use it as an Internet-facing service. Firewall settings are not changed automatically.

## SMB

The SMB panel uses the existing Windows sign-in. Choose a UNC share in the native picker, then browse that selected directory and use the original import workbench. Opening a project reads a copy; it does not grant permission to overwrite the original on the share. There is no automatic subnet probing or server-side file write path. Native share selection and connection are to be verified on the target Windows setup.

## Cross-computer MCP

Use the existing MCP panel and the separately configured private HTTPS endpoint described in [Private Windows MCP via Tailscale Serve](tauri-private-mcp.md). The LAN browser port is not the MCP endpoint and does not grant MCP access.
