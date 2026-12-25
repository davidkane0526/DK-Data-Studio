//! Host-independent typed paired project receiver. A host supplies only
//! an already approved exact scope plus independently live native owner
//! attestation; no consent UI, Tauri, generic route, path, or data writes.
use super::{Scope,ProjectPeer,Current,Instance,read_one};
use super::super::{reject,Result};
use std::{future::Future,net::SocketAddrV4,pin::Pin,sync::Arc,time::Duration};
use tokio::time::Instant;
pub(crate) type OwnerCurrent=Arc<dyn Fn()->Pin<Box<dyn Future<Output=bool>+Send>>+Send+Sync>;
pub(crate) struct ProjectReceiverCore{
    scope:Scope,
    target:SocketAddrV4,
    peer:Arc<ProjectPeer>,
    current:Current,
    owner:OwnerCurrent,
    expiry:Instant,
    instance:tokio::sync::Mutex<Option<Instance>>,
    typed:tokio::sync::Mutex<crate::lan_project_snapshot::remote_receiver::RemoteProjectSnapshot>,
    healthy:std::sync::atomic::AtomicBool,
    retired:std::sync::atomic::AtomicBool,
}
impl ProjectReceiverCore{
    // Called only by host-specific native adapter after its exact approval.
    pub(crate) async fn from_approved(scope:Scope,target:SocketAddrV4,peer:Arc<ProjectPeer>,current:Current,owner:OwnerCurrent)->Result<Self>{
        if !current()||!scope.current()||!scope.allows_port(target.port())||target.port()==0||
            !scope.admits(SocketAddrV4::new(scope.ip(),1),target.into())||!owner().await||!current()||!scope.current(){return Err(reject().into())}
        Ok(Self{scope,target,peer,current,owner,expiry:Instant::now()+Duration::from_secs(2*60*60),instance:tokio::sync::Mutex::new(None),typed:tokio::sync::Mutex::new(Default::default()),healthy:std::sync::atomic::AtomicBool::new(false),retired:std::sync::atomic::AtomicBool::new(false)})
    }
    pub(crate) fn retire(&self){
        self.retired.store(true,std::sync::atomic::Ordering::Release);
        self.healthy.store(false,std::sync::atomic::Ordering::Release);
        if let Ok(mut state)=self.typed.try_lock(){state.clear_view();}
    }
    fn live(&self)->bool{!self.retired.load(std::sync::atomic::Ordering::Acquire)&&(self.current)()&&self.scope.current()&&Instant::now()<self.expiry}
    // Raw wire bytes stay in this module. Only the bounded typed consumer
    // below may return verified public projection objects to a future IPC.
    async fn read_wire(&self,query:&[u8])->Result<Vec<u8>> {
        let live=||self.live();
        // Serialize the receiver's initial pin. No retry or error clears a
        // pinned instance; a replacement endpoint needs a new explicit view.
        let mut pinned=self.instance.try_lock().map_err(|_|reject())?;
        if !live() || !(self.owner)().await {return Err(reject().into())}
        let frame=read_one(&self.scope,self.target,&self.peer,query,*pinned,||live()).await?;
        if !live() || !(self.owner)().await || !live() {return Err(reject().into())}
        if let Some(instance)=*pinned {
            if frame.instance!=instance {return Err(reject().into())}
        } else { *pinned=Some(frame.instance); }
        Ok(frame.bytes)
    }
    pub(crate) fn connected(&self)->bool{!self.retired.load(std::sync::atomic::Ordering::Acquire)&&self.healthy.load(std::sync::atomic::Ordering::Acquire)}
    pub(crate) async fn active(&self)->bool{
        self.live()&&(self.owner)().await&&self.live()
    }
    pub(crate) async fn select_table(&self,artifact:&str,lifetime:u64,revision:u64)->Result<()> {
        let mut state=self.typed.try_lock().map_err(|_|reject())?;
        if !self.live()||!(self.owner)().await||!self.live(){
            self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(reject().into());
        }
        if !state.select(artifact,lifetime,revision) {return Err(reject().into())}
        Ok(())
    }
    pub(crate) async fn read(&self,request:crate::lan_project_snapshot::remote_receiver::RemoteRead)->Result<crate::lan_project_projection::ProjectOutput> {
        let mut state=self.typed.try_lock().map_err(|_|reject())?;
        let prepared=state.prepare(request).ok_or_else(reject)?;
        let query=prepared.query();
        let raw=match self.read_wire(query.as_bytes()).await {
            Ok(raw)=>raw,
            Err(err)=>{self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(err)},
        };
        let Some(output)=state.accept(prepared,&raw) else {
            self.healthy.store(false,std::sync::atomic::Ordering::Release);
            self.retired.store(true,std::sync::atomic::Ordering::Release);
            return Err(reject().into());
        };
        // Re-observe only after parsing/validation; scope may change during
        // even a bounded decode. Never expose an obsolete typed page.
        if !self.live()||!(self.owner)().await||!self.live(){
            self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(reject().into());
        }
        self.healthy.store(true,std::sync::atomic::Ordering::Release);
        Ok(output)
    }
}

