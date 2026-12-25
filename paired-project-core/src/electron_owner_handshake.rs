//! Production native owner handshake over the exact inherited Windows pipes.
//! No caller-provided path/handle/peer or renderer approval. No network,
//! account book or project permission is created by this handshake.
#[cfg(windows)]
mod windows_owner{
    use crate::electron_package_owner::{PackageSeal,PackagedOwner,OwnerWitness,NativeOwnerLife};
    use crate::electron_owner_mux::ParentFrame;
    use crate::electron_local_control::NativeControl;
    use crate::electron_pipe_writer::PipeWriter;
    use std::{thread,time::{Duration,Instant}};
    use windows_sys::Win32::{
        Foundation::{HANDLE,INVALID_HANDLE_VALUE},
        Storage::FileSystem::ReadFile,
        System::{Console::{GetStdHandle,STD_INPUT_HANDLE},Pipes::PeekNamedPipe},
    };
    const MAX_WITNESS_BYTES:usize=1024;
    const MAX_FRAME_BYTES:usize=16*1024;
    const HELLO_TIME:Duration=Duration::from_secs(3);
    fn input()->Option<HANDLE>{
        let handle=unsafe{GetStdHandle(STD_INPUT_HANDLE)};
        (!handle.is_null()&&handle!=INVALID_HANDLE_VALUE).then_some(handle)
    }
    // Unbuffered ReadFile limited to the already available bytes. Never consume
    // a later frame into an old reader's buffer or block waiting for more after
    // the exact owner has exited. All reads share the absolute deadline.
    fn read_exact(handle:HANDLE,mut dst:&mut[u8],deadline:Instant,current:&impl Fn()->bool)->Option<()>{
        while !dst.is_empty(){
            if Instant::now()>=deadline||!current(){return None}
            let mut available=0u32;
            if unsafe{PeekNamedPipe(handle,std::ptr::null_mut(),0,std::ptr::null_mut(),&mut available,std::ptr::null_mut())}==0{return None}
            let count=dst.len().min(available as usize);
            if count==0{thread::sleep(Duration::from_millis(5));continue}
            let mut read=0u32;
            if unsafe{ReadFile(handle,dst.as_mut_ptr(),count as u32,&mut read,std::ptr::null_mut())}==0||read==0||read as usize>count{return None}
            dst=&mut dst[read as usize..];
        }
        current().then_some(())
    }
    fn read_frame(handle:HANDLE,maximum:usize,deadline:Instant,current:&impl Fn()->bool)->Option<Vec<u8>>{
        let mut length=[0u8;4];read_exact(handle,&mut length,deadline,current)?;
        let length=u32::from_le_bytes(length) as usize;
        if length==0||length>maximum||maximum>MAX_FRAME_BYTES{return None}
        let mut bytes=vec![0u8;length];read_exact(handle,&mut bytes,deadline,current)?;
        Some(bytes)
    }
    pub(crate) fn establish()->Option<(NativeControl,PipeWriter)>{
        let seal=PackageSeal::embedded()?;
        let owner=PackagedOwner::capture(&seal)?;
        let input=input()?;
        let witness=serde_json::to_vec(owner.witness()).ok()?;
        let deadline=Instant::now()+HELLO_TIME;
        let mut writer=PipeWriter::start()?;
        if !writer.witness(&witness,deadline,&||owner.current()){return None}
        let echo:OwnerWitness=serde_json::from_slice(&read_frame(input,MAX_WITNESS_BYTES,deadline,&||owner.current())?).ok()?;
        Some((NativeControl::checked(owner,&echo)?,writer))
    }
    pub(crate) enum ParentPoll{Idle,Frame(ParentFrame),Closed}
    // A quiet owner pipe is not a revoked scope. Only an actual closed pipe,
    // dead OS owner, invalid namespace/header or partial-frame timeout closes.
    pub(crate) fn poll_parent_frame(life:&NativeOwnerLife)->ParentPoll{
        if !life.current(){return ParentPoll::Closed}
        let Some(handle)=input() else{return ParentPoll::Closed};
        let mut available=0u32;
        if unsafe{PeekNamedPipe(handle,std::ptr::null_mut(),0,std::ptr::null_mut(),&mut available,std::ptr::null_mut())}==0{return ParentPoll::Closed}
        if available==0{return ParentPoll::Idle}
        let deadline=Instant::now()+Duration::from_secs(4);let current=||life.current();
        let mut length=[0u8;4];let mut namespace=[0u8;1];
        if read_exact(handle,&mut length,deadline,&current).is_none()||read_exact(handle,&mut namespace,deadline,&current).is_none(){return ParentPoll::Closed}
        let Some((kind,count))=ParentFrame::checked_header(u32::from_le_bytes(length),namespace[0]) else{return ParentPoll::Closed};
        let mut bytes=vec![0;count];
        if read_exact(handle,&mut bytes,deadline,&current).is_none(){return ParentPoll::Closed}
        match ParentFrame::checked(kind,bytes){Some(frame)=>ParentPoll::Frame(frame),None=>ParentPoll::Closed}
    }
    pub(crate) fn next_control_frame(control:&NativeControl,deadline:Instant)->Option<Vec<u8>>{
        read_frame(input()?,MAX_FRAME_BYTES,deadline,&||control.current())
    }
    // Only an owner-validated command reply may use this frame writer. It
    // cannot establish or expand the paired project consent itself.
    pub(crate) fn control_reply(control:&mut NativeControl,writer:&mut PipeWriter,bytes:&[u8],deadline:Instant,retire:impl FnOnce())->Option<()>{
        if writer.control(bytes,deadline,&||control.current()){return Some(())}
        control.close();
        // Retire the exact actor/listener before canceling the outbound I/O.
        // The dedicated helper caller must then exit, even if this bounded
        // cancellation cannot settle the writer.
        retire();
        let _=writer.close();None
    }
}
#[cfg(windows)]
pub(crate) use windows_owner::{control_reply,establish,next_control_frame,poll_parent_frame,ParentPoll};
