//! Tauri-only paired project owner/consent adapter. The wire, typed
//! parent lease, endpoint actor and private interface remain host independent.
use super::{BoundProject,Scope,Current,ProjectPeer,ProjectEndpoint,Instance,read_one};
use super::super::{reject,Result};
use std::{net::SocketAddrV4,sync::Arc,time::Duration};
use tokio::time::{timeout_at,Instant};

#[cfg(windows)]
impl ProjectPeer {
    fn share_prompt(&self, bound:SocketAddrV4)->crate::confirm::Prompt {
        crate::confirm::Prompt::new("配对设备只读查看当前工程",
            "向指定已配对设备共享当前工程的流程、测试类型及现有和以后提交的公开科学数值表？对方只读；公开流程、测试和表列名称也会显示。不会转发其他工程、私有列、仪器命令、设置或凭据。最长 2 小时，同一配对设备可重新连接；切换工程、配对或连接地址变化、停止共享时立即撤销。这不是 MCP 授权。","共享")
            .row("共享端",bound.to_string())
            .row("配对设备",self.card.stable_peer.clone())
            .row("指纹",super::super::hex(self.fingerprint))
    }
    fn receive_prompt(&self,target:SocketAddrV4)->crate::confirm::Prompt {
        crate::confirm::Prompt::new("连接配对设备当前工程",
            "只读查看指定配对设备共享的当前工程；不会写入本机工程或操作仪器。请核对设备指纹及连接地址。最长 2 小时，切换当前工程、配对或地址变化时停止。","连接")
            .row("共享端",target.to_string())
            .row("配对设备",self.card.stable_peer.clone())
            .row("指纹",super::super::hex(self.fingerprint))
    }
}

// This adapter requires a current local paired-card/owner generation callback
// from the existing native Host; no renderer can construct an approved flag.
#[cfg(windows)]
pub(crate) async fn start_native(
    app:&tauri::AppHandle,main:&tauri::WebviewWindow,scope:Scope,port:u16,
    peer:Arc<ProjectPeer>,current:Current,
)->Result<Option<ProjectEndpoint>> {
    if main.label()!="main" || !main.is_focused().map_err(|_|reject())? {return Err(reject().into())}
    let bound=BoundProject::reserve(scope,port,peer,current)?;
    let Some(native)=crate::lan_project_native::open_paired_companion_view(
        app,main,bound.live.clone(),bound.peer.share_prompt(bound.addr),
    ).await.map_err(|_|reject())? else {return Ok(None)};
    let lease=native.lease().clone();
    let expiry=native.expiry();
    if !(bound.live)() || !lease.confirmed(expiry.min(Instant::now()+Duration::from_secs(2))).await {
        return Err(reject().into());
    }
    bound.activate(lease,expiry,native).map(Some)
}

#[cfg(windows)]
pub(crate) struct ProjectReceiver {
    scope:Scope,
    target:SocketAddrV4,
    peer:Arc<ProjectPeer>,
    current:Current,
    owner:crate::lan_project_native::ReceiverScope,
    expiry:Instant,
    instance:tokio::sync::Mutex<Option<Instance>>,
    typed:tokio::sync::Mutex<crate::lan_project_snapshot::remote_receiver::RemoteProjectSnapshot>,
    healthy:std::sync::atomic::AtomicBool,
    retired:std::sync::atomic::AtomicBool,
}
#[cfg(windows)]
impl ProjectReceiver {
    pub(crate) async fn open(app:&tauri::AppHandle,scope:Scope,target:SocketAddrV4,
        peer:Arc<ProjectPeer>,current:Current)->Result<Option<Self>> {
        if !current() || !scope.current() || !scope.allows_port(target.port()) || target.port()==0 ||
            !scope.admits(SocketAddrV4::new(scope.ip(),1),target.into()) {return Err(reject().into())}
        let owner=crate::lan_project_native::ReceiverScope::capture(app).await.ok_or_else(reject)?;
        if !owner.window().is_focused().map_err(|_|reject())? || !owner.current().await {return Err(reject().into())}
        let end=Instant::now()+Duration::from_secs(60);
        let Ok(answer)=timeout_at(end,crate::confirm::ask(owner.window(),peer.receive_prompt(target))).await else {return Ok(None)};
        if !answer.map_err(|_|reject())? {return Ok(None)}
        if !current() || !scope.current() ||
            !scope.admits(SocketAddrV4::new(scope.ip(),1),target.into()) || !owner.current().await {return Err(reject().into())}
        Ok(Some(Self{scope,target,peer,current,owner,expiry:Instant::now()+Duration::from_secs(2*60*60),instance:tokio::sync::Mutex::new(None),typed:tokio::sync::Mutex::new(Default::default()),healthy:std::sync::atomic::AtomicBool::new(false),retired:std::sync::atomic::AtomicBool::new(false)}))
    }
    // Raw wire bytes stay in this module. Only the bounded typed consumer
    // below may return verified public projection objects to a future IPC.
    async fn read_wire(&self,query:&[u8])->Result<Vec<u8>> {
        let live=||(self.current)() && self.scope.current() && Instant::now()<self.expiry;
        // Serialize the receiver's initial pin. No retry or error clears a
        // pinned instance; a replacement endpoint needs a new explicit view.
        let mut pinned=self.instance.try_lock().map_err(|_|reject())?;
        if !live() || !self.owner.current().await {return Err(reject().into())}
        let frame=read_one(&self.scope,self.target,&self.peer,query,*pinned,||live()).await?;
        if !live() || !self.owner.current().await || !live() {return Err(reject().into())}
        if let Some(instance)=*pinned {
            if frame.instance!=instance {return Err(reject().into())}
        } else { *pinned=Some(frame.instance); }
        Ok(frame.bytes)
    }
    pub(crate) fn connected(&self)->bool{self.healthy.load(std::sync::atomic::Ordering::Acquire)}
    pub(crate) async fn active(&self)->bool{
        !self.retired.load(std::sync::atomic::Ordering::Acquire) && (self.current)() && self.scope.current() &&
        Instant::now()<self.expiry && self.owner.current().await && (self.current)()
    }
    pub(crate) async fn select_table(&self,artifact:&str,lifetime:u64,revision:u64)->Result<()> {
        let mut state=self.typed.try_lock().map_err(|_|reject())?;
        if !(self.current)() || !self.scope.current() || Instant::now()>=self.expiry ||
            !self.owner.current().await || !(self.current)() {
            self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(reject().into());
        }
        if !state.select(artifact,lifetime,revision) {return Err(reject().into())}
        Ok(())
    }
    pub(crate) async fn read(&self,request:crate::lan_project_snapshot::remote_receiver::RemoteRead)->Result<crate::lan_web::ProjectOutput> {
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
        if !(self.current)() || !self.scope.current() || Instant::now()>=self.expiry ||
            !self.owner.current().await || !(self.current)() {
            self.healthy.store(false,std::sync::atomic::Ordering::Release);state.clear_view();return Err(reject().into());
        }
        self.healthy.store(true,std::sync::atomic::Ordering::Release);
        Ok(output)
    }
}

