//! Single bounded native stdout writer for the exact inherited owner pipe.
//! No arbitrary handle, caller-selected process, renderer or network route.
#[cfg(windows)]
mod native_writer{
    use std::{io::{self,Write},os::windows::io::AsRawHandle,sync::mpsc,thread,time::{Duration,Instant}};
    use windows_sys::Win32::System::IO::CancelSynchronousIo;
    use crate::electron_owner_mux::{HelperFrame,PROJECT_PAGE_CAP};
    const MAX_BYTES:usize=PROJECT_PAGE_CAP+1;
    const CANCEL_BUDGET:Duration=Duration::from_millis(150);
    struct Work{frame:Vec<u8>,done:mpsc::Sender<bool>}
    pub(crate) struct PipeWriter{send:Option<mpsc::SyncSender<Work>>,worker:Option<thread::JoinHandle<()>>,closed:bool}
    impl PipeWriter{
        // Only after exact native owner capture has verified the actual
        // inherited stdout pipe. No generic stream/handle supplied by caller.
        pub(crate) fn start()->Option<Self>{
            let(send,receive)=mpsc::sync_channel::<Work>(1);
            let worker=thread::Builder::new().name("paired-owner-writer".into()).spawn(move||{
                let mut out=io::stdout().lock();
                while let Ok(work)=receive.recv(){
                    let written=out.write_all(&(work.frame.len() as u32).to_le_bytes()).and_then(|_|out.write_all(&work.frame)).and_then(|_|out.flush()).is_ok();
                    let _=work.done.send(written);
                    if !written{break}
                }
            }).ok()?;
            Some(Self{send:Some(send),worker:Some(worker),closed:false})
        }
        fn fail(&mut self)->bool{self.closed=true;self.send.take();false}
        fn write(&mut self,bytes:&[u8],maximum:usize,deadline:Instant,current:&impl Fn()->bool)->bool{
            if self.closed||bytes.is_empty()||bytes.len()>maximum||maximum>MAX_BYTES||Instant::now()>=deadline||!current(){return self.fail()}
            let(done,answer)=mpsc::channel();
            let Some(send)=self.send.as_ref() else{return self.fail()};
            if send.try_send(Work{frame:bytes.to_vec(),done}).is_err(){return self.fail()}
            loop{
                if !current()||Instant::now()>=deadline{return self.fail()}
                let delay=deadline.saturating_duration_since(Instant::now()).min(Duration::from_millis(10));
                match answer.recv_timeout(delay){
                    Ok(true) if current()&&Instant::now()<deadline=>return true,
                    Ok(_)|Err(mpsc::RecvTimeoutError::Disconnected)=>{return self.fail()}
                    Err(mpsc::RecvTimeoutError::Timeout)=>{}
                }
            }
        }
        pub(crate) fn witness(&mut self,bytes:&[u8],deadline:Instant,current:&impl Fn()->bool)->bool{self.write(bytes,1024,deadline,current)}
        pub(crate) fn control(&mut self,bytes:&[u8],deadline:Instant,current:&impl Fn()->bool)->bool{self.write(bytes,16*1024,deadline,current)}
        pub(crate) fn mux(&mut self,frame:HelperFrame,deadline:Instant,current:&impl Fn()->bool)->bool{
            let maximum=frame.kind().cap()+1;let body=frame.body();self.write(&body,maximum,deadline,current)
        }
        /// Close the handoff and cancel only our own exact writer's pending
        /// synchronous I/O. Never wait indefinitely for another process.
        /// A failed write is terminal to the native owner session; the caller
        /// retires its actor and exits the dedicated helper even if cancellation
        /// could not settle this worker within the small cleanup budget.
        pub(crate) fn close(&mut self)->bool{
            self.closed=true;self.send.take();
            let Some(worker)=self.worker.as_ref() else{return true};
            if !worker.is_finished(){unsafe{CancelSynchronousIo(worker.as_raw_handle() as _);}}
            let deadline=Instant::now()+CANCEL_BUDGET;
            while !worker.is_finished()&&Instant::now()<deadline{
                thread::sleep(Duration::from_millis(5));
                if !worker.is_finished(){unsafe{CancelSynchronousIo(worker.as_raw_handle() as _);}}
            }
            if worker.is_finished(){if let Some(worker)=self.worker.take(){let _=worker.join();}true}else{false}
        }
    }
    impl Drop for PipeWriter{fn drop(&mut self){let _=self.close();}}
}
#[cfg(windows)]
pub(crate) use native_writer::PipeWriter;
