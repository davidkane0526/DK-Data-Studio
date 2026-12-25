//! Internal standalone native owner session coordinator. Product launcher
//! is separately gated. Every expected failure retires local/project
//! authority before native writer cancellation and dedicated helper exit.
#[cfg(windows)]
mod native{
    use crate::{electron_local_control::NativeControl,electron_pipe_writer::PipeWriter,electron_owner_router,electron_owner_io::{NativeReader,pump_writer},electron_local_dispatch::{LocalHost,drive_projection},mcp_peer_challenge::local_account::LocalAccount};
    use std::time::Duration;
    use tokio::{sync::mpsc,time::timeout};
    pub(crate) async fn run(control:NativeControl,writer:PipeWriter,account:LocalAccount)->bool{
        let life=control.life();
        let (io,local,projection)=electron_owner_router::start();
        let Some(mut reader)=NativeReader::start(life.clone(),io.native_input()) else{drop(control);drop(writer);return false};
        let (bridges,bridge_rx)=mpsc::channel(1);
        let mut local_task=tokio::spawn(LocalHost::new(control,account,bridges).run(local));
        let mut projection_task=tokio::spawn(drive_projection(projection,bridge_rx));
        let outcome=pump_writer(io,writer,life).await;
        // Router already stopped. LocalHost closes actual control/life and
        // awaits scoped endpoint/view retirement. If its bounded cleanup
        // cannot settle, abort drops the exact control and actor guards.
        let local_ok=match timeout(Duration::from_secs(3),&mut local_task).await{
            Ok(result)=>result.is_ok(),
            Err(_)=>{local_task.abort();let _=local_task.await;false},
        };
        let projection_ok=match timeout(Duration::from_secs(2),&mut projection_task).await{
            Ok(result)=>result.is_ok(),
            Err(_)=>{projection_task.abort();let _=projection_task.await;false},
        };
        let reader_ok=reader.close();
        let Some(mut outcome)=outcome else{return false};
        let writer_ok=outcome.writer.close();
        // Caller always exits this dedicated process, including a failed
        // bounded reader/writer cleanup. No application shutdown or generic
        // process lifecycle operation is exposed to the peer/renderer.
        !outcome.failed&&local_ok&&projection_ok&&reader_ok&&writer_ok
    }
}
#[cfg(windows)]
pub(crate) use native::run;
