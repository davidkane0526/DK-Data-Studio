//! Unexposed product-owned native recording worker. All WinRT/MF resources
//! belong to one dedicated thread. The only start authority is the exact
//! native reservation from CaptureState; no raw renderer handle or path.
use super::{Apartment,Capture,OwnedTarget,R,encoder,frames,target_preflight};
use super::super::{NativeReservation,NativeTarget};
use std::{path::PathBuf,sync::{Arc,atomic::{AtomicBool,Ordering},
    mpsc::{self,Receiver,SyncSender,RecvTimeoutError,TrySendError}},thread::{self,JoinHandle},time::{Duration,Instant}};
use windows::Win32::{Foundation::HWND,System::Threading::GetCurrentThreadId};
const POLL:Duration=Duration::from_millis(5);
const LIMIT:Duration=Duration::from_secs(270);

#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub(in crate::screenshot_ipc) enum Phase{Recording,Paused}
#[derive(Debug,Clone,PartialEq,Eq)]
pub(in crate::screenshot_ipc) struct Stats{
    pub id:u64,pub phase:Phase,pub accepted:u32,pub last_qpc:i64,pub dropped:u64,
    // width/height are the actual encoded MP4 dimensions; source_* is
    // the exact physical WGC item, before at most one edge pixel padding.
    pub thread:u32,pub width:usize,pub height:usize,
    pub source_width:usize,pub source_height:usize,
}
#[derive(Debug,Clone)]
pub(in crate::screenshot_ipc) struct PublishedPath{
    pub name:String,pub path:Option<PathBuf>,
    // Rename happened; even if the exact gate's cleanup ACK fails, never
    // represent this as an uncommitted/cancelled file.
    pub cleanup_error:Option<String>,
    pub window_resized:bool,
}
#[derive(Debug,Clone)]
pub(in crate::screenshot_ipc) enum HostReply{
    Started(Stats),Active(Stats),Finished(Stats,PublishedPath,u32),
    Cancelled(u64),Idle,Failed(u64,String),Shutdown,
    Preflight{width:usize,height:usize,supported:bool},
}
impl HostReply{
    fn terminal_id(&self)->Option<u64>{
        match self {
            Self::Finished(s,_,_)=>Some(s.id),
            Self::Failed(id,_)|Self::Cancelled(id)=>Some(*id),
            _=>None,
        }
    }
}
pub(in crate::screenshot_ipc) struct StartTicket{reservation:Option<NativeReservation>}
impl StartTicket{
    fn take(mut self)->NativeReservation{self.reservation.take().expect("start ticket consumed")}
    fn discard(&mut self)->R<()>{
        if let Some(reservation)=self.reservation.take(){reservation.worker_done()}else{Ok(())}
    }
}
impl Drop for StartTicket{fn drop(&mut self){let _=self.discard();}}
pub(in crate::screenshot_ipc) enum HostCommand{
    Start{ticket:StartTicket,name:String,fps:u32},
    Pause(u64),Resume(u64),Stop(u64),Cancel(u64),Status,Shutdown,
    Preflight(NativeTarget),
}
impl HostCommand{
    pub(in crate::screenshot_ipc) fn start(reservation:NativeReservation,name:String,fps:u32)->Self{
        Self::Start{ticket:StartTicket{reservation:Some(reservation)},name,fps}
    }
}
type Request=(HostCommand,SyncSender<R<HostReply>>);

// ACK owns exactly one reservation, and is the final field after native
// capture/encoder resources. Explicit normal cleanup reports errors;
// Drop is fail-closed for unwind/worker disconnection.
struct Owner{reservation:Option<NativeReservation>}
impl Owner{
    fn new(reservation:NativeReservation)->Self{Self{reservation:Some(reservation)}}
    fn get(&self)->&NativeReservation{self.reservation.as_ref().expect("recording owner released")}
    fn target(&self)->R<OwnedTarget>{
        if self.get().revoked(){return Err("原生录屏授权已撤销。".into());}
        let raw=self.get().target_hwnd()?;
        let target=OwnedTarget{hwnd:HWND(raw as *mut _)};
        target.check()?;Ok(target)
    }
    fn ack(&mut self)->R<()>{
        if let Some(reservation)=self.reservation.take(){reservation.worker_done()}else{Ok(())}
    }
}
impl Drop for Owner{fn drop(&mut self){let _=self.ack();}}

enum Geometry<T>{Unchanged(T),Resized}
struct Session{
    capture:Option<Capture>,writer:Option<encoder::Encoder>,owner:Owner,
    clock:frames::FrameClock,stats:Stats,name:String,began:Instant,paused_at:Option<Instant>,
}
impl Session{
    fn start(reservation:NativeReservation,requested_name:String,fps:u32)->R<Self>{
        // Owner is constructed before any WGC/MF session resource. Any
        // early error drops the subsequently created resources before ACK.
        let owner=Owner::new(reservation);
        // Shipping builds retain the exact supported range. Only this fork's
        // hosted synthetic unit test can ask the private worker for 60 FPS.
        if ![15,30].contains(&fps){
            #[cfg(not(test))]
            return Err("原生录屏仅支持已验证的 15/30 FPS。".into());
            #[cfg(test)]
            if fps!=60 || std::env::var("DKDS_PROBE_60HZ").ok().as_deref()!=Some("1"){
                return Err("原生录屏仅支持已验证的 15/30 FPS。".into());
            }
        }
        let name=encoder::unique_output_name(&requested_name)?;
        let clock=frames::FrameClock::new(fps)?;
        // Probe the exact live owned WGC item without starting capture.
        // Cold MF initialization can take hundreds of milliseconds; starting
        // WGC first queued a stale frame before the user-visible recording.
        let(source_width,source_height,_)=target_preflight(&owner.target()?)?;
        let(width,height)=frames::encoded_dimensions(source_width,source_height)?;
        let output=owner.get().with_directory(encoder::HandleOutput::from_directory)?;
        // Prepare private encoder before WGC; long COM initialization still
        // runs outside directory/lifecycle locks.
        let writer=encoder::Encoder::new_product(output,width,height,fps,clock.period())?;
        // The reservation may have been revoked or resized during setup.
        // Re-obtain the exact owned item, never reinterpret encoder geometry.
        // Early return drops capture and private writer before Owner ACK.
        let capture=Capture::start(owner.target()?)?;
        if (capture.size.Width as usize,capture.size.Height as usize)!=(source_width,source_height)||
           capture.encoded_size!=(width,height){
            return Err("录屏窗口尺寸在启动时已变化，请重试。".into());
        }
        owner.target()?;
        owner.get().started()?;
        let id=owner.get().session_id();
        Ok(Self{capture:Some(capture),writer:Some(writer),owner,clock,name,
            stats:Stats{id,phase:Phase::Recording,accepted:0,last_qpc:0,dropped:0,
                thread:unsafe{GetCurrentThreadId()},width,height,source_width,source_height},began:Instant::now(),paused_at:None})
    }
    fn tick(&mut self)->R<Geometry<()>>{
        self.owner.target()?;
        let Some(capture)=self.capture.as_ref() else{return Ok(Geometry::Unchanged(()))};
        if let Some(frame)=capture.frame()?{
            let sample=(||->R<_>{
                let stamp=frame.SystemRelativeTime().map_err(super::err)?.Duration;
                // Check every offered item's physical dimensions, including
                // frames that won't become samples. Preserve resize sealing.
                if !capture.frame_geometry_matches(&frame)?{return Ok(Geometry::Resized);}
                // Select source times before any GPU copy, CPU map, allocation
                // or NV12 conversion. Dropped frames need no pixel readback.
                let Some(time)=self.clock.offer(stamp)? else{return Ok(Geometry::Unchanged(None));};
                let Some(data)=capture.read_current_nv12(&frame)? else{return Ok(Geometry::Resized)};
                Ok(Geometry::Unchanged(Some((time,data))))
            })();
            let close=frame.Close().map_err(super::err);
            let sample=sample?;close?;
            // Recheck exact native ownership before committing accepted and
            // discarded samples alike. Normal revoke/resize semantics remain.
            self.owner.target()?;
            let sample=match sample{
                Geometry::Resized=>return Ok(Geometry::Resized),
                Geometry::Unchanged(value)=>value,
            };
            if let Some((time,data))=sample{
                self.writer.as_mut().ok_or("recording writer missing")?.push(time,data)?;
                #[cfg(test)]
                if self.stats.accepted==1{
                    println!("WGC PRODUCT FIRST ACCEPTED GAP: id={} source={}x{} firstGap100ns={time}",self.stats.id,self.stats.source_width,self.stats.source_height);
                }
                self.stats.accepted=self.stats.accepted.checked_add(1).ok_or("frame count overflow")?;
                self.stats.last_qpc=time;
            }
            self.stats.dropped=self.clock.dropped;
        }
        Ok(Geometry::Unchanged(()))
    }
    fn pause(&mut self)->R<Stats>{
        self.owner.target()?;
        if self.stats.phase!=Phase::Recording{return Err("当前未录屏。".into());}
        self.paused_at=Some(Instant::now());
        self.capture.take(); // no WGC while paused
        self.stats.phase=Phase::Paused;Ok(self.stats.clone())
    }
    fn resume(&mut self)->R<Geometry<Stats>>{
        if self.stats.phase!=Phase::Paused{return Err("录屏未暂停。".into());}
        // WGC timestamps and Instant are monotonic. Keep real capture jitter,
        // but remove deliberate pauses from the exported media timeline.
        let restart=Instant::now();
        let original=(self.stats.source_width,self.stats.source_height);
        let target=self.owner.target()?;
        let (w,h,_)=target_preflight(&target)?;
        if (w,h)!=original{return Ok(Geometry::Resized);}
        let capture=match Capture::start(target){
            Ok(capture)=>capture,
            Err(e)=>{
                // Catch a real resize while the native start was in flight
                // (including beyond supported bounds). Never reclassify a
                // revoke, invalid target, encoder failure or pipeline fault.
                let (w,h,_)=target_preflight(&self.owner.target()?)?;
                if (w,h)!=original{return Ok(Geometry::Resized);}
                return Err(e);
            }
        };
        if (capture.size.Width as usize,capture.size.Height as usize)!=(self.stats.source_width,self.stats.source_height)||
           capture.encoded_size!=(self.stats.width,self.stats.height){
            return Ok(Geometry::Resized);
        }
        let paused=self.paused_at.take().ok_or("missing recording pause timestamp")?;
        self.clock.exclude_pause(restart.duration_since(paused))?;
        self.capture=Some(capture);
        self.stats.phase=Phase::Recording;Ok(Geometry::Unchanged(self.stats.clone()))
    }
    fn cleanup(&mut self)->R<()>{
        self.capture.take();
        self.writer.take(); // drops native sink and uncommitted private file
        self.owner.ack()
    }
    fn cancel(mut self)->R<HostReply>{
        let id=self.stats.id;
        // Exact cancel may already have been requested by invalidation.
        // Revocation cannot skip actual cleanup/ACK.
        let cancel=self.owner.get().cancel();
        let cleanup=self.cleanup();
        cleanup?;
        cancel?;
        Ok(HostReply::Cancelled(id))
    }
    fn stop(mut self)->R<HostReply>{
        self.owner.target()?;
        self.owner.get().begin_stop()?;
        self.capture.take();
        let stats=self.stats.clone();
        let mut private=self.writer.take().ok_or("recording writer missing")?.finish_private()?;
        if stats.accepted!=private.written{return Err("written frame count mismatch".into());}
        self.owner.target()?;
        let written=private.written;
        // Exact session and directory lease serialize only the immediate
        // no-replace rename. Private encoder finalization/flush is complete.
        self.owner.get().publish(|directory|private.publish_once(directory,&self.name))?;
        let path=private.published_path();
        drop(private); // close committed file before actual completion ACK
        let cleanup_error=self.cleanup().err();
        Ok(HostReply::Finished(stats,PublishedPath{name:self.name.clone(),path,cleanup_error,window_resized:false},written))
    }
}
impl Drop for Session{fn drop(&mut self){let _=self.cleanup();}}

// Auto-stop and a user stop share finalization, owner revalidation and atomic
// no-replace publish. Keep just the terminal receipt: the renderer may poll
// after the writer is gone or send a final action racing this transition.
fn finish(session:Session)->HostReply{
    let id=session.stats.id;
    session.stop().unwrap_or_else(|e|HostReply::Failed(id,e))
}

fn finish_resized(session:Session)->HostReply{
    let mut receipt=finish(session); // same owner, no-replace and flush checks
    if let HostReply::Finished(_,path,_)=&mut receipt{path.window_resized=true;}
    receipt
}

fn run(rx:Receiver<Request>,started:SyncSender<R<()>>,live:Arc<AtomicBool>){
    let _apartment=match Apartment::start(){Ok(x)=>x,Err(e)=>{let _=started.send(Err(e));return;}};
    let _mf=match encoder::Mf::start(){Ok(x)=>x,Err(e)=>{let _=started.send(Err(e));return;}};
    if started.send(Ok(())).is_err(){return;}
    let mut active:Option<Session>=None;
    let mut terminal:Option<HostReply>=None;
    while live.load(Ordering::Acquire){
        match rx.recv_timeout(POLL){
            Ok((command,reply))=>{
                let mut quit=false;let mut unclaimed_start=false;
                let result=(||->R<HostReply>{
                    match command{
                        HostCommand::Start{mut ticket,name,fps}=>{
                            if active.is_some(){
                                // No new native resources were created.
                                ticket.discard()?;
                                return Err("已有原生录屏。".into());
                            }
                            let session=Session::start(ticket.take(),name,fps)?;
                            let stats=session.stats.clone();active=Some(session);
                            terminal=None;unclaimed_start=true;Ok(HostReply::Started(stats))
                        }
                        HostCommand::Preflight(target)=>{
                            if active.is_some(){return Err("已有原生录屏。".into());}
                            let hwnd=HWND(target.hwnd()? as *mut _);
                            let (width,height,supported)=target_preflight(&OwnedTarget{hwnd})?;
                            target.check()?;
                            Ok(HostReply::Preflight{width,height,supported})
                        }
                        HostCommand::Status=>Ok(if let Some(s)=active.as_ref(){HostReply::Active(s.stats.clone())}
                            else{terminal.clone().unwrap_or(HostReply::Idle)}),
                        HostCommand::Shutdown=>{
                            quit=true;
                            if let Some(mut session)=active.take(){session.cleanup()?;}
                            Ok(HostReply::Shutdown)
                        }
                        HostCommand::Pause(id)|HostCommand::Resume(id)|HostCommand::Stop(id)|HostCommand::Cancel(id)=>{
                            if active.as_ref().map(|s|s.stats.id)!=Some(id){
                                if active.is_none(){
                                    if let Some(receipt)=terminal.as_ref().filter(|r|r.terminal_id()==Some(id)){
                                        return Ok(receipt.clone());
                                    }
                                }
                                return Err("录屏会话已失效。".into());
                            }
                            match command{
                                HostCommand::Pause(_)|HostCommand::Resume(_)=>{
                                    let outcome=if matches!(command,HostCommand::Pause(_)){active.as_mut().unwrap().pause().map(Geometry::Unchanged)}else{active.as_mut().unwrap().resume()};
                                    match outcome{
                                        Ok(Geometry::Unchanged(s))=>Ok(HostReply::Active(s)),
                                        Ok(Geometry::Resized)=>Ok(finish_resized(active.take().unwrap())),
                                        Err(e)=>{
                                            let cleanup=active.take().unwrap().cleanup();
                                            let reason=match cleanup{Ok(())=>e,Err(cleanup)=>format!("{e}; 录屏清理确认失败：{cleanup}")};
                                            terminal=Some(HostReply::Failed(id,reason.clone()));
                                            Err(reason)
                                        }
                                    }
                                },
                                HostCommand::Stop(_)=>Ok(finish(active.take().unwrap())),
                                HostCommand::Cancel(_)=>active.take().unwrap().cancel(),
                                _=>unreachable!(),
                            }
                        }
                    }
                })();
                if let Ok(receipt)=&result{
                    if receipt.terminal_id().is_some(){terminal=Some(receipt.clone());}
                }
                if reply.send(result).is_err()&&unclaimed_start{active.take();}
                if quit{break;}
            }
            Err(RecvTimeoutError::Disconnected)=>break,
            Err(RecvTimeoutError::Timeout)=>{}
        }
        if !live.load(Ordering::Acquire){break;}
        // This wall-time bound remains active while paused, leaving headroom
        // to finalize before the independent private-stream age/size limits.
        if active.as_ref().is_some_and(|s|s.began.elapsed()>=LIMIT){
            terminal=Some(finish(active.take().unwrap()));
        }else if let Some(session)=active.as_mut(){
            match session.tick(){
                Ok(Geometry::Unchanged(()))=>{},
                Ok(Geometry::Resized)=>{terminal=Some(finish_resized(active.take().unwrap()));},
                Err(e)=>{
                    let id=session.stats.id;
                    let cleanup=active.take().unwrap().cleanup();
                    terminal=Some(HostReply::Failed(id,match cleanup{Ok(())=>e,Err(cleanup)=>format!("{e}; 录屏清理确认失败：{cleanup}")}));
                }
            }
        }
    }
    drop(active);
    // A Start racing shutdown can still be queued without any native
    // resources. Return its exact reservation before worker exits.
    while let Ok((command,reply))=rx.try_recv(){
        if let HostCommand::Start{mut ticket,..}=command{let _=ticket.discard();}
        let _=reply.send(Err("原生录屏工作线程已关闭。".into()));
    }
}
pub(in crate::screenshot_ipc) struct HostWorker{tx:Option<SyncSender<Request>>,live:Arc<AtomicBool>,thread:Option<JoinHandle<()>>}
impl HostWorker{
    pub(in crate::screenshot_ipc) fn spawn()->R<Self>{
        let (tx,rx)=mpsc::sync_channel(1);let (start,ready)=mpsc::sync_channel(1);
        let live=Arc::new(AtomicBool::new(true));let alive=live.clone();
        let thread=thread::Builder::new().name("dkds-native-wgc".into()).spawn(move||run(rx,start,alive)).map_err(|e|e.to_string())?;
        match ready.recv_timeout(Duration::from_secs(10)){
            Ok(Ok(()))=>Ok(Self{tx:Some(tx),live,thread:Some(thread)}),
            Ok(Err(e))=>Err(e),
            Err(e)=>{live.store(false,Ordering::Release);Err(e.to_string())}
        }
    }
    pub(in crate::screenshot_ipc) fn request(&self,command:HostCommand)->R<Receiver<R<HostReply>>>{
        let (reply,rx)=mpsc::sync_channel(1);
        let failed_request=match self.tx.as_ref(){
            Some(tx)=>match tx.try_send((command,reply)){
                Ok(())=>return Ok(rx),
                Err(TrySendError::Full(request))|Err(TrySendError::Disconnected(request))=>request,
            },
            None=>(command,reply),
        };
        if let HostCommand::Start{mut ticket,..}=failed_request.0{ticket.discard()?;}
        Err("原生录屏工作线程不可用或正在处理命令。".into())
    }
    // Only call from a blocking/non-UI thread after cooperative shutdown.
    pub(in crate::screenshot_ipc) fn join_after_shutdown(mut self)->R<()>{
        self.live.store(false,Ordering::Release);self.tx.take();
        self.thread.take().ok_or("worker closed")?.join().map_err(|_|"native recording worker panicked".into())
    }
}
impl Drop for HostWorker{
    fn drop(&mut self){self.live.store(false,Ordering::Release);self.tx.take();}
}
