//! Host-independent paired current-project protocol and typed data model.
//! No listener starts at module load; no process or native host commands.
#[path="../../src-tauri/src/account_dpapi.rs"]
mod account_dpapi;
#[cfg(windows)]
#[path="../../src-tauri/src/mcp_peer_account_file.rs"]
mod mcp_peer_account_file;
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
#[path="../../src-tauri/src/mcp_peer_project_scope.rs"]
mod mcp_peer_project_scope;

#[cfg(feature="electron-native-host")]
mod electron_package_family;
#[cfg(feature="electron-native-host")]
mod electron_package_owner;
#[cfg(feature="electron-native-host")]
mod electron_local_control;
#[cfg(feature="electron-native-host")]
mod electron_native_consent;
#[cfg(feature="electron-native-host")]
mod electron_owner_handshake;
#[cfg(feature="electron-native-host")]
mod electron_pipe_writer;
#[cfg(feature="electron-native-host")]
mod electron_owner_mux;
#[cfg(feature="electron-native-host")]
mod electron_owner_router;
#[cfg(feature="electron-native-host")]
mod electron_owner_io;
#[cfg(feature="electron-native-host")]
mod electron_local_dispatch;
#[cfg(feature="electron-native-host")]
mod electron_owner_coordinator;
#[cfg(feature="electron-native-host")]
mod electron_native_profile;
#[cfg(feature="electron-native-host")]
pub fn verify_installed_electron_package_seal()->Option<String>{electron_package_owner::verified_installed_seal()}

// Fixed packaged-owner entry: the handshake validates both inherited pipes,
// signed package seal, exact parent identity and fresh echo before account use.
#[cfg(all(windows,feature="electron-native-host"))]
pub fn run_installed_electron_owner()->bool{
    let Some((control,writer))=electron_owner_handshake::establish() else{return false};
    let Ok(runtime)=tokio::runtime::Builder::new_current_thread().enable_all().build() else{return false};
    runtime.block_on(electron_owner_coordinator::run(control,writer,mcp_peer_challenge::local_account::LocalAccount::default()))
}
