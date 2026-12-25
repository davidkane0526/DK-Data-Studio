//! Exact inherited native owner IO integration. The already attested control
//! owns the package handles; reader sees only read-only native owner lifetime,
//! writer uses the fixed frame kinds. No arbitrary fd/path/process/network.
#[cfg(windows)]
mod windows_io{
    use crate::{electron_owner_handshake::{poll_parent_frame,ParentPoll},electron_owner_router::{NativeInput,RouterIo},electron_package_owner::NativeOwnerLife,electron_pipe_writer::PipeWriter};
    use std::{sync::{Arc,atomic::{AtomicBool,Ordering}},thread,time::{Duration,Instant}};
    pub(crate) struct NativeReader{stop:Arc<AtomicBool>,task:Option<thread::JoinHandle<()>>}
    impl NativeReader{
        pub(crate) fn start(life:NativeOwnerLife,input:NativeInput)->Option<Self>{
            let stop=Arc::new(AtomicBool::new(false));let stopped=stop.clone();
            let task=thread::Builder::new().name("paired-owner-reader".into()).spawn(move||{
                while !stopped.load(Ordering::Acquire)&&life.current()&&input.current(){
                    match poll_parent_frame(&life){
                        ParentPoll::Idle=>thread::sleep(Duration::from_millis(5)),
                        ParentPoll::Closed=>break,
                        ParentPoll::Frame(frame)=>{
                            if !input.submit(frame,&||!stopped.load(Ordering::Acquire)&&life.current()){break}
                        }
                    }
                }
                input.close();
            }).ok()?;
            Some(Self{stop,task:Some(task)})
        }
        pub(crate) fn close(&mut self)->bool{
            self.stop.store(true,Ordering::Release);
            let Some(task)=self.task.as_ref() else{return true};
            let until=Instant::now()+Duration::from_millis(200);
            while !task.is_finished()&&Instant::now()<until{thread::sleep(Duration::from_millis(5));}
            if task.is_finished(){if let Some(task)=self.task.take(){let _=task.join();}true}else{false}
        }
    }
    impl Drop for NativeReader{fn drop(&mut self){let _=self.close();}}
    pub(crate) struct WriterOutcome{pub(crate) writer:PipeWriter,pub(crate) failed:bool}
    // Do not cancel the writer here. Closing the router first retires scoped
    // data/consent; the dedicated helper coordinator must then close its
    // command/actor and only afterwards cancel the returned pending writer.
    pub(crate) async fn pump_writer(mut io:RouterIo,mut writer:PipeWriter,life:NativeOwnerLife)->Option<WriterOutcome>{
        while let Some(frame)=io.helper().await{
            if !life.current(){io.stop();return Some(WriterOutcome{writer,failed:true})}
            let current=life.clone();let retired=io.retired();
            let result=tokio::task::spawn_blocking(move||{
                let ok=std::panic::catch_unwind(std::panic::AssertUnwindSafe(||writer.mux(frame,Instant::now()+Duration::from_secs(2),&||current.current()&&retired.has_changed().is_ok()&&!*retired.borrow()))).unwrap_or(false);
                (writer,ok)
            }).await;
            let Ok((returned,ok))=result else{io.stop();return None};writer=returned;
            if !ok{io.stop();return Some(WriterOutcome{writer,failed:true})}
        }
        io.stop();Some(WriterOutcome{writer,failed:false})
    }
}
#[cfg(windows)]
pub(crate) use windows_io::{NativeReader,pump_writer,WriterOutcome};
