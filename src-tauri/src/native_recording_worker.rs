//! Proof-only recording actor. A single private native thread owns WinRT/MF.
//! No renderer command or general window/path admission is implemented here.
use super::{Apartment,Capture,OwnedTarget,R,encoder,frames};
use std::{path::PathBuf,sync::{Arc,atomic::{AtomicBool,Ordering},mpsc::{self,Receiver,SyncSender,RecvTimeoutError}},thread::{self,JoinHandle},time::{Duration,Instant}};
use windows::Win32::{Foundation::HWND,System::Threading::GetCurrentThreadId};
const POLL:Duration=Duration::from_millis(5);
// Leave time to finalize before the existing handle stream's five-minute age limit.
const LIMIT:Duration=Duration::from_secs(270);

// The only constructor is the disposable native fixture. The host must later
// replace this with an authenticated, revocable native main-window grant;
// neither a raw renderer HWND nor a caller path is accepted by any IPC.
pub(super) struct FixtureGrant{raw:usize,live:Arc<AtomicBool>}
impl FixtureGrant{
    pub(super) fn native_fixture(hwnd:HWND,live:Arc<AtomicBool>)->R<Self>{
        OwnedTarget{hwnd}.check()?;
        if !live.load(Ordering::Acquire){return Err("fixture grant revoked".into());}
        Ok(Self{raw:hwnd.0 as usize,live})
    }
    fn target(&self)->R<OwnedTarget>{
        if !self.live.load(Ordering::Acquire){return Err("fixture grant revoked".into());}
        let target=OwnedTarget{hwnd:HWND(self.raw as *mut _)};
        target.check()?;Ok(target)
    }
}
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub(super) enum Phase{Recording,Paused}
#[derive(Debug,Clone,PartialEq,Eq)]
pub(super) struct Stats{pub id:u64,pub phase:Phase,pub accepted:u32,pub last_qpc:i64,pub dropped:u64,pub thread:u32,pub width:usize,pub height:usize}
#[derive(Debug)]
pub(super) enum Reply{Started(Stats),Active(Stats),Finished(Stats,PathBuf,u32),Cancelled(u64),Idle,Failed(u64,String),Shutdown}
pub(super) enum Command{
    Start{grant:FixtureGrant,root:PathBuf,fps:u32},
    Pause(u64),Resume(u64),Stop(u64),Cancel(u64),Status,Shutdown,
}
type Request=(Command,SyncSender<R<Reply>>);
struct Session{
    grant:FixtureGrant,capture:Option<Capture>,writer:encoder::Encoder,clock:frames::FrameClock,
    stats:Stats,began:Instant,
}
impl Session{
    fn start(id:u64,grant:FixtureGrant,root:PathBuf,fps:u32)->R<Self>{
        let clock=frames::FrameClock::new(fps)?;
        let capture=Capture::start(grant.target()?)?;
        let width=capture.size.Width as usize;let height=capture.size.Height as usize;
        let writer=encoder::Encoder::new_handle(&root,width,height,fps,clock.period())?;
        Ok(Self{grant,capture:Some(capture),writer,clock,
            stats:Stats{id,phase:Phase::Recording,accepted:0,last_qpc:0,dropped:0,thread:unsafe{GetCurrentThreadId()},width,height},began:Instant::now()})
    }
    fn tick(&mut self)->R<()>{
        self.grant.target()?;
        if self.began.elapsed()>=LIMIT{return Err("native session time limit".into());}
        let Some(capture)=self.capture.as_ref() else{return Ok(())};
        if let Some(frame)=capture.frame()?{
            // Close on every result, including failed readback or timestamp validation.
            let sample=(||->R<_>{
                let stamp=frame.SystemRelativeTime().map_err(super::err)?.Duration;
                let data=capture.read_nv12(&frame)?;
                Ok((stamp,data))
            })();
            let close=frame.Close().map_err(super::err);
            let (stamp,data)=sample?;close?;
            // The synthetic fixture supplies known dark/light frames, never a
            // decoy or blank. Reject unexpected pixels after the first frame.
            let (w,h)=(self.stats.width,self.stats.height);
            let points=[data[(h/2)*w+w/2],data[(h/4)*w+w/4],data[(3*h/4)*w+3*w/4]];
            if !points.iter().all(|v|(35..=60).contains(v))&&!points.iter().all(|v|(185..=220).contains(v)){
                if self.stats.accepted==0{return Ok(());}
                return Err("unexpected fixture pixels".into());
            }
            if let Some(time)=self.clock.offer(stamp)?{
                self.writer.push(time,data)?;
                self.stats.accepted=self.stats.accepted.checked_add(1).ok_or("frame count overflow")?;
                self.stats.last_qpc=time;
            }
            self.stats.dropped=self.clock.dropped;
        }
        Ok(())
    }
    fn pause(&mut self)->R<Stats>{
        self.grant.target()?;
        if self.stats.phase!=Phase::Recording{return Err("not recording".into());}
        // Close WGC while paused; no captured frames or background readback.
        self.capture.take();
        self.stats.phase=Phase::Paused;Ok(self.stats.clone())
    }
    fn resume(&mut self)->R<Stats>{
        if self.stats.phase!=Phase::Paused{return Err("not paused".into());}
        let capture=Capture::start(self.grant.target()?)?;
        if (capture.size.Width as usize,capture.size.Height as usize)!=(self.stats.width,self.stats.height){
            return Err("capture resized while paused".into());
        }
        self.capture=Some(capture);
        // Retain the authentic timestamp gap, do not synthesize missing frames.
        self.stats.phase=Phase::Recording;Ok(self.stats.clone())
    }
    fn stop(mut self)->R<Reply>{
        self.grant.target()?;
        self.capture.take();
        let stats=self.stats.clone();
        let (path,frames)=self.writer.finish()?;
        if stats.accepted!=frames{return Err("written frame count mismatch".into());}
        Ok(Reply::Finished(stats,path,frames))
    }
}

fn run(rx:Receiver<Request>,started:SyncSender<R<()>>,live:Arc<AtomicBool>){
    // All apartment-bound capture/encoder resources are created and destroyed
    // on this one thread. Drop the platform only on worker shutdown.
    let _apartment=match Apartment::start(){Ok(x)=>x,Err(e)=>{let _=started.send(Err(e));return;}};
    let _mf=match encoder::Mf::start(){Ok(x)=>x,Err(e)=>{let _=started.send(Err(e));return;}};
    if started.send(Ok(())).is_err(){return;}
    let mut active:Option<Session>=None;
    let mut failed:Option<(u64,String)>=None;
    let mut next=1u64;
    while live.load(Ordering::Acquire){
        match rx.recv_timeout(POLL){
            Ok((command,reply))=>{
                let mut quit=false;let mut unclaimed_start=false;
                let result=(||->R<Reply>{
                    match command{
                        Command::Start{grant,root,fps}=>{
                            if active.is_some(){return Err("native session already active".into());}
                            let id=next;next=next.checked_add(1).ok_or("session id overflow")?;
                            let session=Session::start(id,grant,root,fps)?;
                            let stats=session.stats.clone();active=Some(session);failed=None;unclaimed_start=true;
                            Ok(Reply::Started(stats))
                        }
                        Command::Status=>Ok(if let Some(s)=active.as_ref(){Reply::Active(s.stats.clone())}
                            else if let Some((id,e))=failed.as_ref(){Reply::Failed(*id,e.clone())}else{Reply::Idle}),
                        Command::Shutdown=>{active.take();quit=true;Ok(Reply::Shutdown)}
                        Command::Pause(id)|Command::Resume(id)|Command::Stop(id)|Command::Cancel(id)=>{
                            if active.as_ref().map(|s|s.stats.id)!=Some(id){return Err("stale or missing recording session".into());}
                            match command{
                                Command::Pause(_)=>Ok(Reply::Active(active.as_mut().unwrap().pause()?)),
                                Command::Resume(_)=>Ok(Reply::Active(active.as_mut().unwrap().resume()?)),
                                Command::Stop(_)=>active.take().unwrap().stop(),
                                Command::Cancel(_)=>{active.take();Ok(Reply::Cancelled(id))}
                                _=>unreachable!(),
                            }
                        }
                    }
                })();
                if reply.send(result).is_err()&&unclaimed_start{active.take();}
                if quit{break;}
            }
            Err(RecvTimeoutError::Disconnected)=>break,
            Err(RecvTimeoutError::Timeout)=>{}
        }
        if !live.load(Ordering::Acquire){break;}
        if let Some(session)=active.as_mut(){
            if let Err(e)=session.tick(){let id=session.stats.id;active.take();failed=Some((id,e));}
        }
    }
    drop(active); // capture then encoder, before MF/apartment teardown
}

pub(super) struct Worker{tx:Option<SyncSender<Request>>,live:Arc<AtomicBool>,thread:Option<JoinHandle<()>>}
impl Worker{
    pub(super) fn spawn()->R<Self>{
        let (tx,rx)=mpsc::sync_channel(1);let (start,ready)=mpsc::sync_channel(1);
        let live=Arc::new(AtomicBool::new(true));let alive=live.clone();
        let thread=thread::Builder::new().name("dkds-proof-wgc".into()).spawn(move||run(rx,start,alive)).map_err(|e|e.to_string())?;
        match ready.recv_timeout(Duration::from_secs(10)){
            Ok(Ok(()))=>Ok(Self{tx:Some(tx),live,thread:Some(thread)}),
            Ok(Err(e))=>Err(e),
            Err(e)=>{live.store(false,Ordering::Release);Err(e.to_string())}
        }
    }
    // Never queue unbounded requests or block the caller's UI thread. Caller
    // owns one-shot receiver, observes failure or disconnect distinctly.
    pub(super) fn request(&self,command:Command)->R<Receiver<R<Reply>>>{
        let (reply,rx)=mpsc::sync_channel(1);
        self.tx.as_ref().ok_or("worker closed")?.try_send((command,reply)).map_err(|e|e.to_string())?;
        Ok(rx)
    }
    pub(super) fn join_after_shutdown(mut self)->R<()>{
        self.live.store(false,Ordering::Release);self.tx.take();
        self.thread.take().ok_or("worker closed")?.join().map_err(|_|"native recording worker panicked".into())
    }
}
impl Drop for Worker{
    fn drop(&mut self){
        self.live.store(false,Ordering::Release);self.tx.take();
        // Never force-kill COM; the native worker cooperatively discards the
        // active private file and exits. Explicit test shutdown joins it.
    }
}
