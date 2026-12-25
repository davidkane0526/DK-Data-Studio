//! Hosted fixture binary only: uses exact production native owner handshake
//! and strict local namespace without enabling product owner entry/authority.
#[path="../electron_package_owner.rs"]
mod electron_package_owner;
#[path="../electron_local_control.rs"]
mod electron_local_control;
#[path="../electron_owner_handshake.rs"]
mod electron_owner_handshake;
#[path="../electron_pipe_writer.rs"]
mod electron_pipe_writer;
#[path="../../../src-tauri/src/mcp_peer_requests.rs"]
mod mcp_peer_requests;
#[cfg(windows)]
fn main(){
    use electron_local_control::LocalCommand;
    use mcp_peer_requests::{Request,ProjectRequest};
    use std::time::{Duration,Instant};
    if std::env::args_os().len()!=1{std::process::exit(70)}
    let Some((mut control,mut writer))=electron_owner_handshake::establish() else{std::process::exit(71)};
    loop{
        let Some(frame)=electron_owner_handshake::next_control_frame(&control,Instant::now()+Duration::from_secs(4)) else{
            control.close();std::process::exit(72)
        };
        let Some(row)=control.accept(&frame) else{control.close();std::process::exit(73)};
        // Only a synthetic typed status witness in this isolated native proof.
        // No production book, project, listener or user data.
        if matches!(&row.command,LocalCommand::Project(ProjectRequest::ReadRows{start:0,limit:100})){
            if !control.complete(row.sequence){control.close();std::process::exit(75)}
            // Fixed hosted-only backpressure witness; no remote data/listener.
            // The exact owning parent pauses stdout, so at least one write
            // must hit its bounded deadline. The retire callback must run and
            // control must close before the writer's own native cancellation.
            let payload=serde_json::to_vec(&serde_json::json!({"fixturePadding":"x".repeat(16000)})).unwrap();
            for _ in 0..128{
                let retired=std::cell::Cell::new(false);
                if electron_owner_handshake::control_reply(&mut control,&mut writer,&payload,Instant::now()+Duration::from_millis(250),||retired.set(true)).is_none(){
                    if !retired.get()||control.current(){std::process::exit(78)}
                    std::process::exit(77)
                }
            }
            std::process::exit(79)
        }
        if !matches!(row.command,LocalCommand::Peer(Request::Status{})){control.close();std::process::exit(74)}
        if !control.complete(row.sequence){control.close();std::process::exit(75)}
        let bytes=serde_json::to_vec(&serde_json::json!({"sequence":row.sequence,"status":"fixture-only"})).unwrap();
        if electron_owner_handshake::control_reply(&mut control,&mut writer,&bytes,Instant::now()+Duration::from_secs(1),||{}).is_none(){std::process::exit(76)}
    }
}
#[cfg(not(windows))]
fn main(){std::process::exit(70)}
