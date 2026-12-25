//! Host-independent paired current-project protocol and typed data model.
//! No listener starts at module load; no process or native host commands.
#[path="../../src-tauri/src/account_dpapi.rs"]
mod account_dpapi;
#[path="../../src-tauri/src/lan_project_companion.rs"]
mod lan_project_companion;
#[path="../../src-tauri/src/lan_project_companion_private.rs"]
mod lan_project_companion_private;
#[path="../../src-tauri/src/lan_project_projection.rs"]
mod lan_project_projection;
mod lan_project_snapshot;
#[path="../../src-tauri/src/mcp_peer_challenge.rs"]
mod mcp_peer_challenge;
#[path="../../src-tauri/src/mcp_peer_requests.rs"]
mod mcp_peer_requests;
