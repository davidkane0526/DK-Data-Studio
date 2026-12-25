//! Shared paired project socket actor. No Tauri runtime, UI, IPC, storage
//! or policy authority. Host supplies exact network scope, approved typed
//! lease, current authority and an owned lifetime guard.
use super::super::{reject,Result};
use super::wire::{NetworkScope,ReadLease,ProjectPeer,serve_one};
use std::{net::{SocketAddr,SocketAddrV4},sync::Arc,time::Duration};
use tokio::{net::TcpSocket,time::Instant};

// Owned endpoint lifecycle. Reserve an exact local address first, but do not
// listen until a distinct native project consent has returned a current
// attested lease. This actor is not wired to any IPC or startup path.
pub(super) type Current = Arc<dyn Fn() -> bool + Send + Sync>;
const SESSIONS: usize = 4;
pub(super) struct BoundProject<S> {
    socket: TcpSocket,
    scope: S,
    pub(super) addr: SocketAddrV4,
    pub(super) peer: Arc<ProjectPeer>,
    pub(super) live: Current,
    running: Arc<std::sync::atomic::AtomicBool>,
}
impl<S:NetworkScope+Copy+'static> BoundProject<S> {
    pub(super) fn reserve(scope:S, port:u16, peer:Arc<ProjectPeer>, current:Current) -> Result<Self> {
        use std::sync::atomic::{AtomicBool,Ordering};
        if !current() || !scope.current() || !scope.allows_port(port) { return Err(reject().into()) }
        let socket=TcpSocket::new_v4()?;
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawSocket;
            use windows_sys::Win32::Networking::WinSock::{setsockopt,SOCKET_ERROR,SOL_SOCKET,SO_EXCLUSIVEADDRUSE};
            let yes:i32=1;
            if unsafe { setsockopt(socket.as_raw_socket() as _,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,
                (&yes as *const i32).cast(),std::mem::size_of::<i32>() as i32) }==SOCKET_ERROR {
                return Err(std::io::Error::last_os_error().into());
            }
        }
        socket.bind(SocketAddrV4::new(scope.ip(),port).into())?;
        let SocketAddr::V4(addr)=socket.local_addr()? else { return Err(reject().into()) };
        if addr.ip()!=&scope.ip() || addr.port()==0 || (port!=0 && port!=addr.port()) || !scope.current() {
            return Err(reject().into());
        }
        let running=Arc::new(AtomicBool::new(true));
        let gate=running.clone();
        let live:Current=Arc::new(move || gate.load(Ordering::Acquire) && current() && scope.current());
        Ok(Self{socket,scope,addr,peer,live,running})
    }
    pub(super) fn activate<L:ReadLease+Clone+'static,G:Send+'static>(self,lease:L,expiry:Instant,lifetime_guard:G)->Result<ProjectEndpoint>{
        use std::sync::atomic::Ordering;
        use tokio::sync::{watch,Semaphore};
        if !(self.live)() || !lease.current() || Instant::now()>=expiry { return Err(reject().into()) }
        let mut instance=[0;32];
        getrandom::fill(&mut instance).map_err(|_|reject())?;
        if instance==[0;32] {return Err(reject().into())}
        let listener=self.socket.listen(SESSIONS as u32)?;
        if listener.local_addr()?!=self.addr.into() || !(self.live)() || !lease.current() {
            return Err(reject().into());
        }
        let addr=self.addr;
        let scope=self.scope;
        let peer=self.peer;
        let live=self.live;
        let running=self.running;
        let actor_running=running.clone();
        let (stop,mut stopped)=watch::channel(false);
        let task=tokio::spawn(async move {
            // The actor owns the native host's exact approval guard.
            // Returning or aborting drops it, never leaving a live grant.
            let _owner=lifetime_guard;
            let mut retired=lease.retired();
            let slots=Arc::new(Semaphore::new(SESSIONS));
            let mut jobs=tokio::task::JoinSet::new();
            let mut tick=tokio::time::interval(Duration::from_millis(250));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            while live() && lease.current() && Instant::now()<expiry {
                tokio::select! {biased;
                    _=stopped.wait_for(|flag|*flag)=>break,
                    _=retired.wait_for(|flag|*flag)=>break,
                    _=tokio::time::sleep_until(expiry)=>break,
                    _=tick.tick()=>{},
                    _=jobs.join_next(),if !jobs.is_empty()=>{},
                    accepted=listener.accept()=>{
                        let Ok((tcp,remote))=accepted else {break};
                        if !live() || !scope.admits(addr,remote) || tcp.local_addr().ok()!=Some(addr.into()) {continue}
                        let Ok(slot)=slots.clone().try_acquire_owned() else {continue};
                        let (peer,lease,live)=(peer.clone(),lease.clone(),live.clone());
                        jobs.spawn(async move{
                            let _slot=slot;
                            let _=serve_one(tcp,&scope,addr,&peer,&lease,instance,||live() && Instant::now()<expiry).await;
                        });
                    }
                }
            }
            actor_running.store(false,Ordering::Release);
            drop(listener);
            jobs.shutdown().await;
        });
        Ok(ProjectEndpoint{addr,running,stop,task:Some(task)})
    }
}

pub(crate) struct ProjectEndpoint {
    addr:SocketAddrV4,
    running:Arc<std::sync::atomic::AtomicBool>,
    stop:tokio::sync::watch::Sender<bool>,
    task:Option<tokio::task::JoinHandle<()>>,
}
impl ProjectEndpoint {
    pub(crate) fn addr(&self)->SocketAddrV4 { self.addr }
    pub(crate) fn running(&self)->bool {
        self.running.load(std::sync::atomic::Ordering::Acquire) && self.task.as_ref().is_some_and(|task|!task.is_finished())
    }
    fn stop_now(&self) {
        self.running.store(false,std::sync::atomic::Ordering::Release);
        self.stop.send_replace(true);
    }
    pub(crate) async fn stop(mut self) {
        self.stop_now();
        if let Some(task)=self.task.take() { let _=task.await; }
    }
}
impl Drop for ProjectEndpoint {
    fn drop(&mut self) {
        self.stop_now();
        if let Some(task)=self.task.take() { task.abort(); }
    }
}
